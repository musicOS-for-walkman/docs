// Automated protocol & unit test suite for the musicOS WebUSB Installer.
// Run with: node docs/scripts/test-web-installer.mjs

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { gzipCompress } from '../.vitepress/theme/p8/p8Patcher.ts'
import {
  A_CLSE,
  A_CNXN,
  A_OKAY,
  A_OPEN,
  A_WRTE,
  ADB_CLASS,
  ADB_PROTOCOL,
  ADB_SUBCLASS,
  adbChecksum,
  AdbUsbConnection,
  encodeAdbHeader,
} from '../.vitepress/theme/webadb/adbTransport.ts'
import {
  inspectGzippedExt4,
  StreamingMd5,
  validateExt4Superblock,
} from '../.vitepress/theme/webadb/streamHash.ts'
import {
  detectWalkmanModel,
  parseProcEmmc,
  probeWalkman,
} from '../.vitepress/theme/webadb/walkmanOps.ts'

const enc = new TextEncoder()
const dec = new TextDecoder()

function u32le(buf, off) {
  return (buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16) | (buf[off + 3] << 24)) >>> 0
}

function writeU32le(buf, off, val) {
  buf[off] = val & 0xff
  buf[off + 1] = (val >>> 8) & 0xff
  buf[off + 2] = (val >>> 16) & 0xff
  buf[off + 3] = (val >>> 24) & 0xff
}

// ---------------------------------------------------------------------------
// 1. StreamingMd5 verification against Node crypto
// ---------------------------------------------------------------------------
function testStreamingMd5() {
  const sizes = [0, 1, 55, 56, 63, 64, 65, 128, 1024, 250000]
  for (const size of sizes) {
    const data = new Uint8Array(size)
    for (let i = 0; i < size; i++) data[i] = (i * 31 + 17) & 0xff
    const expected = createHash('md5').update(data).digest('hex')

    const h = new StreamingMd5()
    // Feed in awkward prime-sized chunks to stress internal 64-byte buffer
    for (let off = 0; off < size; off += 73) {
      h.update(data.subarray(off, Math.min(size, off + 73)))
    }
    assert.equal(h.digestHex(), expected, `StreamingMd5 failed for size=${size}`)
  }
  console.log('test-web-installer: StreamingMd5 PASS')
}

// ---------------------------------------------------------------------------
// 2. ext4 superblock & gzipped ext4 streaming inspection
// ---------------------------------------------------------------------------
async function testExt4Validation() {
  const img = new Uint8Array(64 * 1024)
  const sb = 1024
  // Magic 0xEF53 at sb + 0x38
  img[sb + 0x38] = 0x53
  img[sb + 0x39] = 0xef
  writeU32le(img, sb + 0x04, 16) // 16 blocks
  writeU32le(img, sb + 0x18, 2) // blockSize = 4096
  writeU32le(img, sb + 0x60, 0x0002) // filetype only (3.10 compatible)
  writeU32le(img, sb + 0x64, 0x0001) // sparse_super (3.10 compatible)
  img.set(enc.encode('musicos-rootfs'), sb + 0x78)

  const ok = validateExt4Superblock(img)
  assert.equal(ok.valid, true)
  assert.equal(ok.blockSize, 4096)
  assert.equal(ok.fsBytes, 65536)
  assert.equal(ok.volumeName, 'musicos-rootfs')
  assert.deepEqual(ok.unsupported310Features, [])

  // Gzipped inspection
  const gz = await gzipCompress(img)
  const gzInsp = await inspectGzippedExt4(gz)
  assert.equal(gzInsp.ext4.valid, true)
  assert.equal(gzInsp.uncompressedBytes, img.byteLength)
  assert.equal(gzInsp.uncompressedMd5, createHash('md5').update(img).digest('hex'))

  // Unsupported Linux 3.10 flags (64bit + metadata_csum + orphan_file)
  const bad = img.slice()
  writeU32le(bad, sb + 0x60, 0x0080)
  writeU32le(bad, sb + 0x64, 0x0400 | 0x4000)
  const badRes = validateExt4Superblock(bad)
  assert.equal(badRes.valid, false)
  assert.deepEqual(badRes.unsupported310Features, ['64bit', 'metadata_csum', 'orphan_file'])

  // Bad magic
  const garbage = new Uint8Array(4096)
  assert.equal(validateExt4Superblock(garbage).valid, false)

  console.log('test-web-installer: ext4 superblock + gzip stream validation PASS')
}

// ---------------------------------------------------------------------------
// 3. /proc/emmc & Walkman model parser
// ---------------------------------------------------------------------------
function testParsers() {
  const sampleEmmc = `partno:    start_sect   nr_sects  partition_name
emmc_p1: 00000400 00000002 "ebr1"
emmc_p8: 00010c00 00008000 "bootimg"
emmc_p27: 00283c00 00200000 "option3"
emmc_p29: 00497c00 018c1c00 "contents"
`
  const parts = parseProcEmmc(sampleEmmc)
  assert.equal(parts.length, 4)
  assert.equal(parts[1].part, 8)
  assert.equal(parts[1].name, 'bootimg')
  assert.equal(parts[1].bytes, 16 * 1024 * 1024)
  assert.equal(parts[2].name, 'option3')
  assert.equal(parts[2].bytes, 1024 * 1024 * 1024)

  assert.equal(detectWalkmanModel({ rawModel: 'NW-ZX300Series' }).model, 'zx300a')
  assert.equal(detectWalkmanModel({ rawModel: 'NW-WM1Z/WM1A', board: 'BBDMP2_linux' }).model, 'wm1a')
  assert.equal(detectWalkmanModel({ musicosRelease: 'board=zx300a\nversion=0.1' }).model, 'zx300a')
  console.log('test-web-installer: /proc/emmc & model detection PASS')
}

// ---------------------------------------------------------------------------
// 4. Mock Android 5.0 adbd USB device + full AdbUsbConnection end-to-end test
// ---------------------------------------------------------------------------
class MockAndroid5AdbdDevice {
  vendorId = 0x054c
  productId = 0x0b8b
  productName = 'Sony Walkman ADB Mock'
  opened = false
  configuration = null
  configurations = [
    {
      configurationValue: 1,
      interfaces: [
        {
          interfaceNumber: 0,
          alternates: [
            {
              alternateSetting: 0,
              interfaceClass: ADB_CLASS,
              interfaceSubclass: ADB_SUBCLASS,
              interfaceProtocol: ADB_PROTOCOL,
              endpoints: [
                { endpointNumber: 1, direction: 'in', type: 'bulk', packetSize: 512 },
                { endpointNumber: 1, direction: 'out', type: 'bulk', packetSize: 512 },
              ],
            },
          ],
        },
      ],
    },
  ]

  maxPayload = 4096 // Android 5.0 adbd limit
  zlpObservedCount = 0
  files = new Map()
  shellHandler = null

  #inQueue = []
  #inWaiter = null
  #expectPayloadFor = null
  #expectZlpNext = false
  #nextRemoteId = 100
  #syncStreams = new Map()

  async open() {
    this.opened = true
  }
  async close() {
    this.opened = false
    if (this.#inWaiter) {
      const w = this.#inWaiter
      this.#inWaiter = null
      w.reject(new Error('Device closed'))
    }
  }
  async selectConfiguration(v) {
    this.configuration = this.configurations.find((c) => c.configurationValue === v) || null
  }
  async claimInterface() {}
  async releaseInterface() {}
  async clearHalt() {}

  #pushIn(bytes) {
    if (this.#inWaiter) {
      const w = this.#inWaiter
      this.#inWaiter = null
      w.resolve({ status: 'ok', data: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) })
    } else {
      this.#inQueue.push(bytes)
    }
  }

  #sendAdbPacket(cmd, arg0, arg1, data = new Uint8Array(0)) {
    const hdr = encodeAdbHeader(cmd, arg0, arg1, data)
    this.#pushIn(hdr)
    if (data.byteLength > 0) {
      this.#pushIn(data)
    }
  }

  async transferIn(_ep, _len) {
    if (this.#inQueue.length > 0) {
      const next = this.#inQueue.shift()
      return { status: 'ok', data: new DataView(next.buffer, next.byteOffset, next.byteLength) }
    }
    return new Promise((resolve, reject) => {
      this.#inWaiter = { resolve, reject }
    })
  }

  async transferOut(_ep, data) {
    const bytes =
      data instanceof Uint8Array
        ? data
        : ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data)

    if (this.#expectZlpNext) {
      assert.equal(bytes.byteLength, 0, 'Expected ZLP after 512-byte aligned OUT transfer!')
      this.zlpObservedCount++
      this.#expectZlpNext = false
      return { status: 'ok', bytesWritten: 0 }
    }

    if (!this.#expectPayloadFor) {
      assert.equal(bytes.byteLength, 24, 'ADB header must be 24 bytes')
      const cmd = u32le(bytes, 0)
      const arg0 = u32le(bytes, 4)
      const arg1 = u32le(bytes, 8)
      const len = u32le(bytes, 12)
      const crc = u32le(bytes, 16)
      const magic = u32le(bytes, 20)
      assert.equal(magic, (cmd ^ 0xffffffff) >>> 0, 'ADB header magic invalid')
      if (len === 0) {
        this.#handleHostPacket(cmd, arg0, arg1, new Uint8Array(0))
      } else {
        this.#expectPayloadFor = { cmd, arg0, arg1, len, crc }
      }
      return { status: 'ok', bytesWritten: bytes.byteLength }
    }

    const p = this.#expectPayloadFor
    this.#expectPayloadFor = null
    assert.equal(bytes.byteLength, p.len, 'ADB payload length mismatch')
    assert.equal(adbChecksum(bytes), p.crc, 'ADB payload checksum mismatch')
    if (bytes.byteLength > 0 && bytes.byteLength % 512 === 0) {
      this.#expectZlpNext = true
    }
    this.#handleHostPacket(p.cmd, p.arg0, p.arg1, bytes)
    return { status: 'ok', bytesWritten: bytes.byteLength }
  }

  #handleHostPacket(cmd, arg0, arg1, data) {
    if (cmd === A_CNXN) {
      this.#sendAdbPacket(
        A_CNXN,
        0x01000000,
        this.maxPayload,
        enc.encode('device::ro.product.model=HAGOROMO_MODEL;\0')
      )
      return
    }
    if (cmd === A_OPEN) {
      const localId = arg0
      const remoteId = this.#nextRemoteId++
      const dest = dec.decode(data).replace(/\0+$/, '')
      this.#sendAdbPacket(A_OKAY, remoteId, localId)

      if (dest.startsWith('shell:')) {
        const command = dest.slice(6)
        const output = this.shellHandler ? this.shellHandler(command) : ''
        const outBytes = enc.encode(output)
        for (let off = 0; off < outBytes.byteLength; off += this.maxPayload) {
          this.#sendAdbPacket(
            A_WRTE,
            remoteId,
            localId,
            outBytes.subarray(off, Math.min(off + this.maxPayload, outBytes.byteLength))
          )
        }
        this.#sendAdbPacket(A_CLSE, remoteId, localId)
      } else if (dest === 'sync:') {
        this.#syncStreams.set(remoteId, {
          localId,
          buf: new Uint8Array(0),
          sendPath: null,
          sendChunks: [],
        })
      }
      return
    }
    if (cmd === A_WRTE) {
      const localId = arg0
      const remoteId = arg1
      this.#sendAdbPacket(A_OKAY, remoteId, localId)
      const st = this.#syncStreams.get(remoteId)
      if (!st) return
      const merged = new Uint8Array(st.buf.byteLength + data.byteLength)
      merged.set(st.buf, 0)
      merged.set(data, st.buf.byteLength)
      st.buf = merged
      this.#processSync(remoteId, st)
      return
    }
    if (cmd === A_CLSE) {
      this.#syncStreams.delete(arg1)
    }
  }

  #sendSyncStream(remoteId, localId, bytes) {
    for (let off = 0; off < bytes.byteLength; off += this.maxPayload) {
      this.#sendAdbPacket(
        A_WRTE,
        remoteId,
        localId,
        bytes.subarray(off, Math.min(off + this.maxPayload, bytes.byteLength))
      )
    }
  }

  #processSync(remoteId, st) {
    while (st.buf.byteLength >= 8) {
      const id = String.fromCharCode(st.buf[0], st.buf[1], st.buf[2], st.buf[3])
      const len = u32le(st.buf, 4)

      if (id === 'RECV') {
        if (st.buf.byteLength < 8 + len) return
        const path = dec.decode(st.buf.subarray(8, 8 + len))
        st.buf = st.buf.subarray(8 + len)
        const fileBytes = this.files.get(path)
        if (!fileBytes) {
          const msg = enc.encode('No such file')
          const fail = new Uint8Array(8 + msg.byteLength)
          fail.set(enc.encode('FAIL'), 0)
          writeU32le(fail, 4, msg.byteLength)
          fail.set(msg, 8)
          this.#sendSyncStream(remoteId, st.localId, fail)
          return
        }
        for (let off = 0; off < fileBytes.byteLength; off += 65536) {
          const slice = fileBytes.subarray(off, Math.min(off + 65536, fileBytes.byteLength))
          const frame = new Uint8Array(8 + slice.byteLength)
          frame.set(enc.encode('DATA'), 0)
          writeU32le(frame, 4, slice.byteLength)
          frame.set(slice, 8)
          this.#sendSyncStream(remoteId, st.localId, frame)
        }
        const done = new Uint8Array(8)
        done.set(enc.encode('DONE'), 0)
        this.#sendSyncStream(remoteId, st.localId, done)
      } else if (id === 'SEND') {
        if (st.buf.byteLength < 8 + len) return
        const spec = dec.decode(st.buf.subarray(8, 8 + len))
        st.buf = st.buf.subarray(8 + len)
        st.sendPath = spec.split(',')[0]
        st.sendChunks = []
      } else if (id === 'DATA') {
        if (st.buf.byteLength < 8 + len) return
        st.sendChunks.push(st.buf.slice(8, 8 + len))
        st.buf = st.buf.subarray(8 + len)
      } else if (id === 'DONE') {
        st.buf = st.buf.subarray(8)
        const total = st.sendChunks.reduce((s, c) => s + c.byteLength, 0)
        const out = new Uint8Array(total)
        let off = 0
        for (const c of st.sendChunks) {
          out.set(c, off)
          off += c.byteLength
        }
        if (st.sendPath) this.files.set(st.sendPath, out)
        const ok = new Uint8Array(8)
        ok.set(enc.encode('OKAY'), 0)
        this.#sendSyncStream(remoteId, st.localId, ok)
      } else {
        throw new Error(`Mock sync unknown id: ${id}`)
      }
    }
  }
}

async function testAdbProtocolAndProbe() {
  const mock = new MockAndroid5AdbdDevice()
  const sampleFile = new Uint8Array(150 * 1024 + 37)
  for (let i = 0; i < sampleFile.byteLength; i++) sampleFile[i] = (i * 19 + 3) & 0xff
  mock.files.set('/dev/block/mmcblk0p8', sampleFile)

  mock.shellHandler = (cmd) => {
    const tokenMatch = /(__MUSICOS_RC_\d+_\d+__)/.exec(cmd)
    const tok = tokenMatch ? tokenMatch[1] : '__TOK__'
    if (cmd.includes('@@ID@@')) {
      return (
        '@@ID@@\r\nuid=0(root) gid=0(root)\r\n' +
        '@@RELEASE@@\r\n' +
        '@@MODEL@@\r\nNW-ZX300Series\r\n' +
        '@@BOARD@@\r\nBBDMP3_linux\r\n' +
        '@@FW@@\r\n2.02\r\n' +
        '@@SERIAL@@\r\n10456CC5066281\r\n' +
        '@@ADB_PERSIST@@\r\n0\r\n' +
        '@@CMDLINE@@\r\nandroidboot.serialno=10456CC5066281\r\n' +
        '@@SECTORS@@\r\n31268864\r\n' +
        '@@EMMC@@\r\npartno: start_sect nr_sects partition_name\r\nemmc_p8: 00010c00 00008000 "bootimg"\r\nemmc_p27: 00283c00 00200000 "option3"\r\n' +
        '@@MOUNTS@@\r\n/emmc@option3 /opt3 ext4 ro,nodev 0 0\r\n/emmc@contents /contents vfat rw 0 0\r\n' +
        '@@LOOP0@@\r\n' +
        '@@BOOTDEF@@\r\n' +
        '@@SLOTA@@\r\n' +
        '@@SLOTB@@\r\n' +
        '@@DF_OPT3@@\r\nFilesystem 1K-blocks Used Available Use% Mounted\r\n/dev/block/mmcblk0p27 1014784 16384 998400 2% /opt3\r\n' +
        '@@DF_CONT@@\r\n' +
        '@@BUSYBOX@@\r\n/system/bin/busybox\r\n' +
        '@@GUNZIP@@\r\nbusybox gunzip\r\n' +
        '@@ADBENABLER@@\r\nyes\r\n' +
        '@@PS@@\r\nroot 123 1 /system/bin/diag_app\r\n' +
        `\r\n${tok}:0\r\n`
      )
    }
    if (cmd.includes('false')) {
      return `fail-output\r\n\r\n${tok}:1\r\n`
    }
    return `ok-output\r\n\r\n${tok}:0\r\n`
  }

  const conn = new AdbUsbConnection(mock)
  const banner = await conn.connect()
  assert.equal(conn.maxPayload, 4096)
  assert.ok(banner.includes('HAGOROMO_MODEL'))

  // Shell success + exit code failure
  const rOk = await conn.shell('echo ok')
  assert.equal(rOk.exitCode, 0)
  assert.equal(rOk.stdout, 'ok-output\n')

  const rFail = await conn.shell('false')
  assert.equal(rFail.exitCode, 1)
  assert.equal(rFail.stdout, 'fail-output\n')

  // Probe Walkman
  const info = await probeWalkman(conn)
  assert.equal(info.isRoot, true)
  assert.equal(info.env, 'stock-diag')
  assert.equal(info.model, 'zx300a')
  assert.equal(info.serial, '10456CC5066281')
  assert.equal(info.opt3Mounted, true)
  assert.equal(info.opt3Writable, false)
  assert.equal(info.gunzipCmd, 'busybox gunzip')
  assert.equal(info.hasAdbEnabler, true)
  assert.equal(info.partitions.length, 2)

  // Streaming syncPull across multiple 4096-byte WRTE & 64 KiB DATA chunks
  const md5 = new StreamingMd5()
  let pulledBytes = 0
  await conn.syncPull('/dev/block/mmcblk0p8', (chunk) => {
    md5.update(chunk)
    pulledBytes += chunk.byteLength
  })
  assert.equal(pulledBytes, sampleFile.byteLength)
  assert.equal(md5.digestHex(), createHash('md5').update(sampleFile).digest('hex'))

  // syncPull missing file error propagation
  await assert.rejects(
    () => conn.syncPull('/nonexistent', () => {}),
    /No such file/
  )

  // syncPush multi-chunk (> 64 KiB) with 4096-byte WRTE frames -> MUST trigger ZLP!
  const pushData = new Uint8Array(130 * 1024 + 19)
  for (let i = 0; i < pushData.byteLength; i++) pushData[i] = (i * 7 + 11) & 0xff
  await conn.syncPush('/contents/.musicos-web/test.bin', pushData, { mode: 0o100644 })
  assert.deepEqual(mock.files.get('/contents/.musicos-web/test.bin'), pushData)
  assert.ok(
    mock.zlpObservedCount > 0,
    `Expected ZLP transfers on 4096-byte aligned OUT packets, got ${mock.zlpObservedCount}`
  )

  await conn.close()
  console.log(
    `test-web-installer: AdbUsbConnection + ZLP (${mock.zlpObservedCount} ZLPs) + syncPull/syncPush + probeWalkman PASS`
  )
}

async function main() {
  testStreamingMd5()
  await testExt4Validation()
  testParsers()
  await testAdbProtocolAndProbe()
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

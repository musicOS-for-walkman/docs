// Automated unit & real-p8 parity test for the client-side P8 Patcher.
// Run with: node docs/scripts/test-p8-patcher.mjs

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  gzipCompress,
  inspectP8Image,
  md5Hex,
  packCpioNewc,
  parseCpioNewc,
  patchP8Image,
  sha256Hex,
} from '../.vitepress/theme/p8/p8Patcher.ts'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const OVERLAY_DIR = join(ROOT, 'public', 'p8-overlay')

function loadOverlay(device) {
  const manifest = JSON.parse(readFileSync(join(OVERLAY_DIR, 'manifest.json'), 'utf8'))
  const specs = [...manifest.common, ...manifest.devices[device].files]
  return specs.map((f) => {
    const data = new Uint8Array(readFileSync(join(OVERLAY_DIR, f.src)))
    const got = createHash('sha256').update(data).digest('hex')
    assert.equal(got, f.sha256, `manifest sha256 mismatch for ${f.src}`)
    return { path: f.path, mode: parseInt(f.mode, 8), data }
  })
}

// Build a synthetic SVR4 newc CPIO where /init and /sbin/ueventd are HARDLINKED
// (nlink=2, same ino=42, payload ONLY on the second entry) to verify our parser
// never produces a 0-byte /init.real!
function buildHardlinkedStockCpio(initPayload) {
  const enc = new TextEncoder()
  const hex8 = (v) => (v >>> 0).toString(16).toUpperCase().padStart(8, '0')
  const align4 = (n) => (n + 3) & ~3
  const chunks = []
  const emit = (name, ino, mode, nlink, data) => {
    const nb = enc.encode(name)
    const ns = nb.length + 1
    const h =
      '070701' +
      hex8(ino) +
      hex8(mode) +
      hex8(0) +
      hex8(0) +
      hex8(nlink) +
      hex8(0) +
      hex8(data.length) +
      hex8(0) +
      hex8(0) +
      hex8(0) +
      hex8(0) +
      hex8(ns) +
      hex8(0)
    const hl = align4(110 + ns)
    const dl = align4(data.length)
    const b = new Uint8Array(hl + dl)
    for (let i = 0; i < 110; i++) b[i] = h.charCodeAt(i)
    b.set(nb, 110)
    if (data.length) b.set(data, hl)
    chunks.push(b)
  }
  emit('sbin', 1, 0o040755, 2, new Uint8Array(0))
  // First entry of hardlink pair: filesize=0!
  emit('init', 42, 0o100755, 2, new Uint8Array(0))
  // Second entry carries the real binary payload!
  emit('sbin/ueventd', 42, 0o100755, 2, initPayload)
  emit('default.prop', 43, 0o100644, 1, enc.encode('ro.product.device=icx1288\n'))
  emit('lcd.ko', 44, 0o100644, 1, enc.encode('old-blob'))
  emit('TRAILER!!!', 0, 0, 1, new Uint8Array(0))
  const total = chunks.reduce((s, c) => s + c.length, 0)
  const out = new Uint8Array(total)
  let p = 0
  for (const c of chunks) {
    out.set(c, p)
    p += c.length
  }
  return out
}

async function buildSyntheticBoot(cpioBytes) {
  const page = 2048
  const kernel = new Uint8Array(4096)
  kernel.fill(0xaa)
  const rdGz = await gzipCompress(cpioBytes)
  const gap = new Uint8Array(512)
  const dvGap = new DataView(gap.buffer)
  dvGap.setUint32(0, 0x58881688, true)
  dvGap.setUint32(4, rdGz.length, true)

  const aligned = page + 4096
  const total = aligned + gap.length + rdGz.length + 1024
  const boot = new Uint8Array(total)
  boot.set(new TextEncoder().encode('ANDROID!'), 0)
  const dv = new DataView(boot.buffer)
  dv.setUint32(8, kernel.length, true)
  dv.setUint32(16, gap.length + rdGz.length, true)
  dv.setUint32(36, page, true)
  boot.set(kernel, page)
  boot.set(gap, aligned)
  boot.set(rdGz, aligned + gap.length)
  return boot
}

async function runTests() {
  // 1. Verify MD5 implementation against Node crypto.
  const sample = new TextEncoder().encode('musicOS p8 patcher test vector')
  assert.equal(md5Hex(sample), createHash('md5').update(sample).digest('hex'))
  assert.equal(
    await sha256Hex(sample),
    createHash('sha256').update(sample).digest('hex')
  )

  // 2. Verify hardlink preservation, legacy blob stripping, and idempotency.
  const zxOverlay = loadOverlay('zx300a')
  const wmOverlay = loadOverlay('wm1a')
  assert.equal(zxOverlay.length, 4)
  assert.equal(wmOverlay.length, 4)

  const stockInitBytes = new TextEncoder().encode('SONY-STOCK-INIT-ELF-PAYLOAD-12345')
  const synBoot = await buildSyntheticBoot(buildHardlinkedStockCpio(stockInitBytes))
  const insp = await inspectP8Image(synBoot)
  assert.equal(insp.state, 'stock')
  assert.equal(insp.detectedModel, 'zx300a')

  const patched1 = await patchP8Image(synBoot, zxOverlay)
  assert.equal(patched1.padded16mImage.length, 16 * 1024 * 1024)
  assert.equal(
    patched1.sha256Padded16m,
    createHash('sha256').update(patched1.padded16mImage).digest('hex')
  )
  assert.equal(
    patched1.md5Padded16m,
    createHash('md5').update(patched1.padded16mImage).digest('hex')
  )

  // Re-inspect patched output & confirm /init.real kept full hardlinked payload!
  const insp2 = await inspectP8Image(patched1.padded16mImage)
  assert.equal(insp2.state, 'musicos')
  assert.equal(insp2.kernelSha256, insp.kernelSha256)

  // Re-patch patched1 (idempotency test) and confirm /init.real is NEVER overwritten!
  const patched2 = await patchP8Image(patched1.padded16mImage, zxOverlay)
  const dv2 = new DataView(
    patched2.unpaddedImage.buffer,
    patched2.unpaddedImage.byteOffset
  )
  const rdOff2 = 2048 + 4096 + 512
  const mtkSize2 = dv2.getUint32(2048 + 4096 + 4, true)
  assert.equal(mtkSize2, patched2.newRamdiskGzipSize)
  assert.equal(dv2.getUint32(16, true), 512 + patched2.newRamdiskGzipSize)
  const ds = new DecompressionStream('gzip')
  const w = ds.writable.getWriter()
  w.write(patched2.unpaddedImage.subarray(rdOff2, rdOff2 + mtkSize2))
  w.close()
  const cpioChunks = []
  const r = ds.readable.getReader()
  while (true) {
    const { value, done } = await r.read()
    if (done) break
    cpioChunks.push(value)
  }
  const cpioBuf = Buffer.concat(cpioChunks)
  const finalEntries = parseCpioNewc(new Uint8Array(cpioBuf))
  const byName = new Map(finalEntries.map((e) => [e.name, e]))

  assert.deepEqual(byName.get('init.real').data, stockInitBytes)
  assert.equal(byName.get('init.real').mode, 0o100700)
  assert.equal(byName.get('sbin/ueventd').mode, 0o120777)
  assert.equal(new TextDecoder().decode(byName.get('sbin/ueventd').data), '/init.real')
  assert.equal(byName.has('lcd.ko'), false)
  assert.deepEqual(
    byName.get('bootui').data,
    zxOverlay.find((f) => f.path === 'bootui').data
  )
  assert.deepEqual(
    byName.get('bootshow').data,
    zxOverlay.find((f) => f.path === 'bootshow').data
  )
  console.log('test-p8-patcher: synthetic hardlink + idempotency PASS')

  // 3. Real stock NW-ZX300A p8 dump verification (if present locally).
  const realP8 = '/home/ntzyz/Projects/walkman/backup/20261130-clean-stock/parts/bootimg.img'
  if (existsSync(realP8)) {
    const raw = new Uint8Array(readFileSync(realP8))
    const ri = await inspectP8Image(raw)
    assert.equal(ri.state, 'stock')
    assert.equal(ri.pageSize, 2048)
    assert.equal(ri.gapSize, 512)
    const rp = await patchP8Image(raw, zxOverlay)
    assert.equal(rp.padded16mImage.length, 16 * 1024 * 1024)
    const riAfter = await inspectP8Image(rp.padded16mImage)
    assert.equal(riAfter.state, 'musicos')
    assert.equal(riAfter.kernelSha256, ri.kernelSha256)
    assert.equal(riAfter.gapSize, 512)
    console.log(
      `test-p8-patcher: real ZX300A stock p8 PASS (entries ${ri.entryCount} -> ${rp.newEntryCount}, unpadded ${(rp.unpaddedSize / 1048576).toFixed(2)} MiB, md5=${rp.md5Padded16m.slice(0, 12)}...)`
    )
  }
}

runTests().catch((err) => {
  console.error(err)
  process.exit(1)
})

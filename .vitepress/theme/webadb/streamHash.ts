// Streaming RFC 1321 MD5 + ext4 superblock validator for browser-side
// Walkman backups and rootfs flashing (zero external dependencies).

const MD5_K = new Uint32Array(64)
for (let i = 0; i < 64; i++) {
  MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
}

const MD5_S = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
]

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    (buf[off] |
      (buf[off + 1] << 8) |
      (buf[off + 2] << 16) |
      (buf[off + 3] << 24)) >>>
    0
  )
}

function readU16LE(buf: Uint8Array, off: number): number {
  return (buf[off] | (buf[off + 1] << 8)) >>> 0
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff
  buf[off + 1] = (val >>> 8) & 0xff
  buf[off + 2] = (val >>> 16) & 0xff
  buf[off + 3] = (val >>> 24) & 0xff
}

/**
 * Incremental RFC 1321 MD5 hasher that processes arbitrary byte chunks in O(1)
 * memory — safe for streaming 800 MiB+ eMMC partitions directly to disk.
 */
export class StreamingMd5 {
  private a0 = 0x67452301
  private b0 = 0xefcdab89
  private c0 = 0x98badcfe
  private d0 = 0x10325476
  private readonly buf = new Uint8Array(64)
  private bufLen = 0
  private totalBytes = 0
  private readonly m = new Uint32Array(16)
  private finalized = false

  update(chunk: Uint8Array): this {
    if (this.finalized) {
      throw new Error('StreamingMd5: cannot update after digestHex()')
    }
    let off = 0
    const len = chunk.byteLength
    this.totalBytes += len

    if (this.bufLen > 0) {
      const need = 64 - this.bufLen
      if (len < need) {
        this.buf.set(chunk, this.bufLen)
        this.bufLen += len
        return this
      }
      this.buf.set(chunk.subarray(0, need), this.bufLen)
      this.compress(this.buf, 0)
      this.bufLen = 0
      off = need
    }

    while (off + 64 <= len) {
      this.compress(chunk, off)
      off += 64
    }

    if (off < len) {
      this.buf.set(chunk.subarray(off), 0)
      this.bufLen = len - off
    }
    return this
  }

  private compress(block: Uint8Array, off: number): void {
    const m = this.m
    for (let j = 0; j < 16; j++) {
      m[j] = readU32LE(block, off + j * 4)
    }

    let a = this.a0
    let b = this.b0
    let c = this.c0
    let d = this.d0

    for (let i = 0; i < 64; i++) {
      let f = 0
      let g = 0
      if (i < 16) {
        f = (b & c) | (~b & d)
        g = i
      } else if (i < 32) {
        f = (d & b) | (~d & c)
        g = (5 * i + 1) & 15
      } else if (i < 48) {
        f = b ^ c ^ d
        g = (3 * i + 5) & 15
      } else {
        f = c ^ (b | ~d)
        g = (7 * i) & 15
      }
      const tmp = d
      d = c
      c = b
      const sum = (a + f + MD5_K[i] + m[g]) >>> 0
      const rot = ((sum << MD5_S[i]) | (sum >>> (32 - MD5_S[i]))) >>> 0
      b = (b + rot) >>> 0
      a = tmp
    }

    this.a0 = (this.a0 + a) >>> 0
    this.b0 = (this.b0 + b) >>> 0
    this.c0 = (this.c0 + c) >>> 0
    this.d0 = (this.d0 + d) >>> 0
  }

  digestHex(): string {
    if (this.finalized) {
      throw new Error('StreamingMd5: digestHex() already called')
    }
    this.finalized = true

    // Pad with 0x80 followed by zeros until length % 64 === 56, then 64-bit bit length LE.
    const padLen = this.bufLen < 56 ? 56 - this.bufLen : 120 - this.bufLen
    const tail = new Uint8Array(this.bufLen + padLen + 8)
    tail.set(this.buf.subarray(0, this.bufLen), 0)
    tail[this.bufLen] = 0x80

    const bitLenLo = (this.totalBytes * 8) >>> 0
    const bitLenHi = Math.floor((this.totalBytes * 8) / 0x100000000) >>> 0
    writeU32LE(tail, tail.length - 8, bitLenLo)
    writeU32LE(tail, tail.length - 4, bitLenHi)

    for (let off = 0; off < tail.length; off += 64) {
      this.compress(tail, off)
    }

    const out = new Uint8Array(16)
    writeU32LE(out, 0, this.a0)
    writeU32LE(out, 4, this.b0)
    writeU32LE(out, 8, this.c0)
    writeU32LE(out, 12, this.d0)
    return Array.from(out)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
  }
}

export interface Ext4ValidationResult {
  valid: boolean
  blockSize: number
  blocksCount: number
  fsBytes: number
  volumeName: string
  incompatFlags: number
  roCompatFlags: number
  unsupported310Features: string[]
  error?: string
}

const EXT4_INCOMPAT_64BIT = 0x0080
const EXT4_INCOMPAT_ENCRYPT = 0x10000
const EXT4_RO_COMPAT_METADATA_CSUM = 0x0400
const EXT4_RO_COMPAT_ORPHAN_FILE = 0x4000

/**
 * Inspect the ext2/3/4 superblock at byte offset 1024 and verify compatibility
 * with Sony's Linux 3.10.26 kernel (must not enable 64bit / metadata_csum /
 * orphan_file / encrypt).
 */
export function validateExt4Superblock(head: Uint8Array): Ext4ValidationResult {
  const empty: Ext4ValidationResult = {
    valid: false,
    blockSize: 0,
    blocksCount: 0,
    fsBytes: 0,
    volumeName: '',
    incompatFlags: 0,
    roCompatFlags: 0,
    unsupported310Features: [],
  }
  if (head.byteLength < 2048) {
    return { ...empty, error: 'Image is smaller than 2048 bytes (cannot contain ext4 superblock).' }
  }
  const sb = 1024
  const magic = readU16LE(head, sb + 0x38)
  if (magic !== 0xef53) {
    return {
      ...empty,
      error: `Not an ext2/ext3/ext4 filesystem image (expected superblock magic 0xEF53, got 0x${magic.toString(16).toUpperCase()}).`,
    }
  }
  const blocksCount = readU32LE(head, sb + 0x04)
  const logBlockSize = readU32LE(head, sb + 0x18)
  if (logBlockSize > 6) {
    return { ...empty, error: `Invalid ext4 s_log_block_size=${logBlockSize}` }
  }
  const blockSize = 1024 << logBlockSize
  const fsBytes = blocksCount * blockSize
  const incompatFlags = readU32LE(head, sb + 0x60)
  const roCompatFlags = readU32LE(head, sb + 0x64)

  const nameBytes = head.subarray(sb + 0x78, sb + 0x88)
  let nameEnd = 0
  while (nameEnd < nameBytes.length && nameBytes[nameEnd] !== 0) nameEnd++
  const volumeName = new TextDecoder('utf-8', { fatal: false })
    .decode(nameBytes.subarray(0, nameEnd))
    .trim()

  const unsupported310Features: string[] = []
  if (incompatFlags & EXT4_INCOMPAT_64BIT) unsupported310Features.push('64bit')
  if (incompatFlags & EXT4_INCOMPAT_ENCRYPT) unsupported310Features.push('encrypt')
  if (roCompatFlags & EXT4_RO_COMPAT_METADATA_CSUM) unsupported310Features.push('metadata_csum')
  if (roCompatFlags & EXT4_RO_COMPAT_ORPHAN_FILE) unsupported310Features.push('orphan_file')

  return {
    valid: unsupported310Features.length === 0,
    blockSize,
    blocksCount,
    fsBytes,
    volumeName,
    incompatFlags,
    roCompatFlags,
    unsupported310Features,
    error:
      unsupported310Features.length > 0
        ? `Image enables ext4 features unsupported by Linux 3.10.26: ${unsupported310Features.join(', ')}`
        : undefined,
  }
}

/**
 * Stream-decompress a gzipped rootfs Blob/Uint8Array just to inspect the first
 * 2048 bytes (ext4 superblock) and compute the exact uncompressed size & MD5
 * without retaining the entire 128 MiB uncompressed buffer in RAM.
 */
export async function inspectGzippedExt4(
  gzBytes: Uint8Array,
  onProgress?: (readCompressedBytes: number) => void
): Promise<{
  ext4: Ext4ValidationResult
  uncompressedBytes: number
  uncompressedMd5: string
}> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support DecompressionStream("gzip").')
  }
  const ds = new DecompressionStream('gzip')
  const writer = ds.writable.getWriter()
  const reader = ds.readable.getReader()

  const md5 = new StreamingMd5()
  const head = new Uint8Array(2048)
  let headFilled = 0
  let uncompressedBytes = 0

  const CHUNK = 512 * 1024
  const writePromise = (async () => {
    try {
      for (let off = 0; off < gzBytes.byteLength; off += CHUNK) {
        const end = Math.min(off + CHUNK, gzBytes.byteLength)
        const slice = new Uint8Array(end - off)
        slice.set(gzBytes.subarray(off, end))
        await writer.write(slice)
        onProgress?.(end)
      }
      await writer.close()
    } catch (err) {
      try {
        await writer.abort(err)
      } catch {
        // ignore abort error
      }
      throw err
    }
  })()

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        if (headFilled < head.byteLength) {
          const take = Math.min(value.byteLength, head.byteLength - headFilled)
          head.set(value.subarray(0, take), headFilled)
          headFilled += take
        }
        md5.update(value)
        uncompressedBytes += value.byteLength
      }
    }
    await writePromise
  } finally {
    reader.releaseLock()
  }

  return {
    ext4: validateExt4Superblock(head.subarray(0, headFilled)),
    uncompressedBytes,
    uncompressedMd5: md5.digestHex(),
  }
}

export function isGzipHeader(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 3 && bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08
}

// Pure client-side musicOS p8 (Android/MTK boot image + newc CPIO) patcher.
//
// Runs 100% locally in browser memory (or Node 18+ for tests) using native
// Web Streams (DecompressionStream / CompressionStream) and Web Crypto
// (crypto.subtle). Zero bytes of the user's p8 image ever leave the browser.
//
// Mirrors musicOS/scripts/fetch-device-assets.sh, initramfs/build.sh, and
// initramfs/mkboot.py.

const MTK_MAGIC = 0x58881688
const P8_LIMIT_BYTES = 16 * 1024 * 1024
const S_IFMT = 0o170000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

const LEGACY_BLOBS = new Set([
  'lcd.ko',
  'wm_key.ko',
  'lib/libMali_linux.so',
  'lib/libEGL.so',
  'lib/libEGL.so.1',
  'lib/libEGL.so.1.4',
  'lib/libGLESv2.so',
  'lib/libGLESv2.so.2',
  'lib/libGLESv2.so.2.0',
])

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8', { fatal: false })

export interface CpioEntry {
  name: string
  ino: number
  mode: number
  uid: number
  gid: number
  nlink: number
  mtime: number
  devmajor: number
  devminor: number
  rdevmajor: number
  rdevminor: number
  data: Uint8Array
}

export interface OverlayFileInput {
  path: string
  mode: number
  data: Uint8Array
}

export type DetectedModel = 'zx300a' | 'wm1a' | 'unknown'

export interface P8InspectResult {
  sourceSize: number
  strippedMtkOuterHeader: boolean
  pageSize: number
  kernelSize: number
  kernelSha256: string
  headerRamdiskSize: number
  ramdiskOffset: number
  gapSize: number
  ramdiskGzipSize: number
  ramdiskCpioSize: number
  ramdiskSha256: string
  entryCount: number
  state: 'stock' | 'musicos'
  detectedModel: DetectedModel
  detectedModelHint: string
  cmdline: string
}

export interface P8PatchResult {
  inspect: P8InspectResult
  unpaddedImage: Uint8Array
  padded16mImage: Uint8Array
  unpaddedSize: number
  newRamdiskGzipSize: number
  newRamdiskCpioSize: number
  newEntryCount: number
  sha256Padded16m: string
  md5Padded16m: string
  sha256Unpadded: string
  operations: string[]
}

function readU32LE(buf: Uint8Array, off: number): number {
  return (
    (buf[off] |
      (buf[off + 1] << 8) |
      (buf[off + 2] << 16) |
      (buf[off + 3] << 24)) >>>
    0
  )
}

function writeU32LE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = val & 0xff
  buf[off + 1] = (val >>> 8) & 0xff
  buf[off + 2] = (val >>> 16) & 0xff
  buf[off + 3] = (val >>> 24) & 0xff
}

function align4(n: number): number {
  return (n + 3) & ~3
}

function hex8(val: number): string {
  return (val >>> 0).toString(16).toUpperCase().padStart(8, '0')
}

function asciiAt(buf: Uint8Array, off: number, len: number): string {
  let s = ''
  for (let i = 0; i < len; i++) s += String.fromCharCode(buf[off + i])
  return s
}

function readCString(buf: Uint8Array, off: number, maxLen: number): string {
  let end = off
  const lim = Math.min(buf.length, off + maxLen)
  while (end < lim && buf[end] !== 0) end++
  return textDecoder.decode(buf.subarray(off, end)).trim()
}

function normalizeCpioPath(name: string): string {
  let s = name.replace(/^(\.\/)+/, '').replace(/^\/+/, '')
  while (s.endsWith('/') && s.length > 1) s = s.slice(0, -1)
  return s
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength)
  copy.set(data)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// Lightweight RFC 1321 MD5 so users can verify against `md5sum` / `flash_tool`.
export function md5Hex(input: Uint8Array): string {
  const k = new Uint32Array(64)
  for (let i = 0; i < 64; i++) {
    k[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0
  }
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ]

  const origLen = input.length
  const paddedLen = (((origLen + 8) >> 6) + 1) << 6
  const msg = new Uint8Array(paddedLen)
  msg.set(input)
  msg[origLen] = 0x80
  const bitLenLo = (origLen << 3) >>> 0
  const bitLenHi = Math.floor(origLen / 0x20000000) >>> 0
  writeU32LE(msg, paddedLen - 8, bitLenLo)
  writeU32LE(msg, paddedLen - 4, bitLenHi)

  let a0 = 0x67452301
  let b0 = 0xefcdab89
  let c0 = 0x98badcfe
  let d0 = 0x10325476

  const m = new Uint32Array(16)
  for (let off = 0; off < paddedLen; off += 64) {
    for (let j = 0; j < 16; j++) m[j] = readU32LE(msg, off + j * 4)
    let a = a0
    let b = b0
    let c = c0
    let d = d0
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
      const sum = (a + f + k[i] + m[g]) >>> 0
      const rot = ((sum << s[i]) | (sum >>> (32 - s[i]))) >>> 0
      b = (b + rot) >>> 0
      a = tmp
    }
    a0 = (a0 + a) >>> 0
    b0 = (b0 + b) >>> 0
    c0 = (c0 + c) >>> 0
    d0 = (d0 + d) >>> 0
  }

  const out = new Uint8Array(16)
  writeU32LE(out, 0, a0)
  writeU32LE(out, 4, b0)
  writeU32LE(out, 8, c0)
  writeU32LE(out, 12, d0)
  return Array.from(out)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

async function gunzipSlice(gz: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This browser does not support DecompressionStream("gzip").')
  }
  const ds = new DecompressionStream('gzip')
  const writer = ds.writable.getWriter()
  const copy = new Uint8Array(gz.byteLength)
  copy.set(gz)
  const writePromise = writer.write(copy).then(() => writer.close())
  const chunks: Uint8Array[] = []
  const reader = ds.readable.getReader()
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        total += value.byteLength
      }
    }
    await writePromise
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let pos = 0
  for (const c of chunks) {
    out.set(c, pos)
    pos += c.byteLength
  }
  return out
}

export async function gzipCompress(payload: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') {
    throw new Error('This browser does not support CompressionStream("gzip").')
  }
  const cs = new CompressionStream('gzip')
  const writer = cs.writable.getWriter()
  const copy = new Uint8Array(payload.byteLength)
  copy.set(payload)
  const writePromise = writer.write(copy).then(() => writer.close())
  const chunks: Uint8Array[] = []
  const reader = cs.readable.getReader()
  let total = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        total += value.byteLength
      }
    }
    await writePromise
  } finally {
    reader.releaseLock()
  }
  const out = new Uint8Array(total)
  let pos = 0
  for (const c of chunks) {
    out.set(c, pos)
    pos += c.byteLength
  }
  // Zero MTIME (bytes 4..7) and set Unix OS byte (9 = 3) for deterministic output.
  if (out.length >= 10) {
    out[4] = 0
    out[5] = 0
    out[6] = 0
    out[7] = 0
    out[9] = 3
  }
  return out
}

export function parseCpioNewc(cpio: Uint8Array): CpioEntry[] {
  const entries: CpioEntry[] = []
  let off = 0
  let sawTrailer = false

  while (off + 110 <= cpio.length) {
    const magic = asciiAt(cpio, off, 6)
    if (magic !== '070701' && magic !== '070702') {
      throw new Error(`Invalid CPIO newc magic "${magic}" at offset ${off}`)
    }
    const field = (idx: number) =>
      parseInt(asciiAt(cpio, off + 6 + idx * 8, 8), 16) >>> 0

    const ino = field(0)
    const mode = field(1)
    const uid = field(2)
    const gid = field(3)
    const nlink = field(4)
    const mtime = field(5)
    const filesize = field(6)
    const devmajor = field(7)
    const devminor = field(8)
    const rdevmajor = field(9)
    const rdevminor = field(10)
    const namesize = field(11)

    const nameStart = off + 110
    const dataStart = align4(nameStart + namesize)
    const nextOff = align4(dataStart + filesize)
    if (namesize === 0 || dataStart > cpio.length || nextOff > cpio.length) {
      throw new Error(`Truncated CPIO entry at offset ${off}`)
    }

    const rawName = textDecoder.decode(
      cpio.subarray(nameStart, nameStart + namesize - 1)
    )
    if (rawName === 'TRAILER!!!') {
      sawTrailer = true
      break
    }

    const name = normalizeCpioPath(rawName)
    if (name && name !== '.') {
      entries.push({
        name,
        ino,
        mode,
        uid,
        gid,
        nlink,
        mtime,
        devmajor,
        devminor,
        rdevmajor,
        rdevminor,
        data: cpio.slice(dataStart, dataStart + filesize),
      })
    }
    off = nextOff
  }

  if (!sawTrailer) {
    throw new Error('Ramdisk CPIO archive is missing TRAILER!!! (incomplete archive)')
  }

  // Resolve SVR4 newc hardlink groups: when nlink > 1 for regular files sharing
  // (devmajor, devminor, ino), only the last entry carries the file data.
  // Hydrate each entry's data so renaming /init or replacing /sbin/ueventd
  // never leaves a 0-byte /init.real!
  const linkData = new Map<string, Uint8Array>()
  for (const e of entries) {
    if ((e.mode & S_IFMT) === S_IFREG && e.nlink > 1 && e.data.length > 0) {
      const key = `${e.devmajor}:${e.devminor}:${e.ino}`
      linkData.set(key, e.data)
    }
  }
  for (const e of entries) {
    if ((e.mode & S_IFMT) === S_IFREG && e.nlink > 1 && e.data.length === 0) {
      const key = `${e.devmajor}:${e.devminor}:${e.ino}`
      const payload = linkData.get(key)
      if (payload) e.data = payload.slice()
    }
  }

  return entries
}

export function packCpioNewc(entries: CpioEntry[]): Uint8Array {
  // Emit each regular file cleanly with nlink=1 and unique inode numbers
  // (or preserve hardlink groups only when still sharing an inode).
  // Reassigning sequential unique inodes with nlink=1 for regular files is
  // completely valid in Linux initramfs (mirrors `cpio -o -H newc -R 0:0` on
  // extracted files) and prevents accidental cross-entry hardlink corruption.
  const chunks: Uint8Array[] = []
  let total = 0

  const emit = (
    name: string,
    ino: number,
    mode: number,
    nlink: number,
    mtime: number,
    rdevmajor: number,
    rdevminor: number,
    data: Uint8Array
  ) => {
    const nameBytes = textEncoder.encode(name)
    const namesize = nameBytes.length + 1
    const hdrStr =
      '070701' +
      hex8(ino) +
      hex8(mode) +
      hex8(0) + // uid = 0
      hex8(0) + // gid = 0
      hex8(nlink) +
      hex8(mtime) +
      hex8(data.length) +
      hex8(0) + // devmajor
      hex8(0) + // devminor
      hex8(rdevmajor) +
      hex8(rdevminor) +
      hex8(namesize) +
      hex8(0) // check
    const hdrLen = align4(110 + namesize)
    const dataLen = align4(data.length)
    const block = new Uint8Array(hdrLen + dataLen)
    for (let i = 0; i < 110; i++) block[i] = hdrStr.charCodeAt(i)
    block.set(nameBytes, 110)
    block[110 + nameBytes.length] = 0
    if (data.length > 0) block.set(data, hdrLen)
    chunks.push(block)
    total += block.length
  }

  let nextIno = 1
  for (const e of entries) {
    const isDir = (e.mode & S_IFMT) === 0o040000
    const nlink = isDir ? Math.max(2, e.nlink) : 1
    emit(
      e.name,
      nextIno++,
      e.mode,
      nlink,
      e.mtime,
      e.rdevmajor,
      e.rdevminor,
      e.data
    )
  }

  // Standard newc trailer
  emit('TRAILER!!!', 0, 0, 1, 0, 0, 0, new Uint8Array(0))

  const out = new Uint8Array(total)
  let pos = 0
  for (const c of chunks) {
    out.set(c, pos)
    pos += c.length
  }
  return out
}

interface ParsedBoot {
  sourceSize: number
  strippedMtkOuterHeader: boolean
  boot: Uint8Array
  page: number
  kernelSize: number
  headerRamdiskSize: number
  aligned: number
  rdOff: number
  gap: Uint8Array
  rdGz: Uint8Array
  cpioBytes: Uint8Array
  entries: CpioEntry[]
  cmdline: string
}

async function extractRamdiskGzip(
  boot: Uint8Array,
  rdOff: number,
  gap: Uint8Array,
  headerRamdiskSize: number
): Promise<{ rdGz: Uint8Array; cpioBytes: Uint8Array }> {
  const candidates: number[] = []
  const maxAvail = boot.length - rdOff

  if (gap.length >= 8 && readU32LE(gap, 0) === MTK_MAGIC) {
    const mtkSize = readU32LE(gap, 4)
    if (mtkSize > 18 && mtkSize <= maxAvail) candidates.push(mtkSize)
  }
  if (headerRamdiskSize > gap.length) {
    const sub = headerRamdiskSize - gap.length
    if (sub > 18 && sub <= maxAvail && !candidates.includes(sub)) {
      candidates.push(sub)
    }
  }
  if (
    headerRamdiskSize > 18 &&
    headerRamdiskSize <= maxAvail &&
    !candidates.includes(headerRamdiskSize)
  ) {
    candidates.push(headerRamdiskSize)
  }

  // Fallback: strip trailing zero-padding from the partition tail.
  let lastNz = boot.length - 1
  while (lastNz > rdOff + 18 && boot[lastNz] === 0) lastNz--
  for (let extra = 0; extra <= 4; extra++) {
    const len = lastNz - rdOff + 1 + extra
    if (len > 18 && len <= maxAvail && !candidates.includes(len)) {
      candidates.push(len)
    }
  }

  let lastErr: unknown = null
  for (const len of candidates) {
    const slice = boot.subarray(rdOff, rdOff + len)
    try {
      const cpioBytes = await gunzipSlice(slice)
      if (cpioBytes.length >= 110) {
        return { rdGz: slice.slice(), cpioBytes }
      }
    } catch (err) {
      lastErr = err
    }
  }

  throw new Error(
    `Failed to decompress ramdisk gzip stream: ${
      lastErr instanceof Error ? lastErr.message : String(lastErr)
    }`
  )
}

function detectModelFromBoot(
  cmdline: string,
  entries: CpioEntry[]
): { model: DetectedModel; hint: string } {
  const texts: string[] = [cmdline]
  for (const e of entries) {
    if (
      e.name === 'default.prop' ||
      e.name === 'init.rc' ||
      /^init\.[^/]+\.rc$/.test(e.name) ||
      /^ueventd\.[^/]+\.rc$/.test(e.name)
    ) {
      if (e.data.length > 0 && e.data.length <= 256 * 1024) {
        texts.push(textDecoder.decode(e.data))
      }
    }
  }
  const blob = texts.join('\n').toLowerCase()
  if (blob.includes('icx1288') || blob.includes('zx300')) {
    return { model: 'zx300a', hint: 'icx1288 / NW-ZX300A' }
  }
  if (
    blob.includes('icx1278') ||
    blob.includes('icx1277') ||
    blob.includes('wm1a') ||
    blob.includes('wm1z')
  ) {
    return { model: 'wm1a', hint: 'icx1277/1278 / NW-WM1A' }
  }
  return { model: 'unknown', hint: 'not explicitly tagged in ramdisk' }
}

async function parseBootImage(raw: Uint8Array): Promise<ParsedBoot> {
  if (raw.length < 4096) {
    throw new Error('File is too small to be a Walkman p8 boot image.')
  }
  let boot = raw
  let strippedMtkOuterHeader = false
  if (readU32LE(raw, 0) === MTK_MAGIC && raw.length > 512) {
    boot = raw.subarray(512)
    strippedMtkOuterHeader = true
  }
  if (asciiAt(boot, 0, 8) !== 'ANDROID!') {
    throw new Error(
      'Not an Android boot image (expected "ANDROID!" magic). Make sure you selected your p8 / bootimg.img backup.'
    )
  }

  const kernelSize = readU32LE(boot, 8)
  const headerRamdiskSize = readU32LE(boot, 16)
  const page = readU32LE(boot, 36)
  if (page !== 2048 && page !== 4096 && page !== 8192) {
    throw new Error(`Unexpected boot image page size: ${page}`)
  }
  if (kernelSize === 0 || page + kernelSize > boot.length) {
    throw new Error(
      `Invalid kernel size (${kernelSize} bytes) for ${boot.length}-byte image.`
    )
  }

  const aligned = page + Math.ceil(kernelSize / page) * page
  const scanEnd = Math.min(boot.length - 3, aligned + 16 * page)
  let rdOff = -1
  for (let i = aligned; i <= scanEnd; i++) {
    if (boot[i] === 0x1f && boot[i + 1] === 0x8b && boot[i + 2] === 0x08) {
      rdOff = i
      break
    }
  }
  if (rdOff < 0) {
    throw new Error('Ramdisk gzip header (1f 8b 08) not found after kernel.')
  }

  const gap = boot.slice(aligned, rdOff)
  const { rdGz, cpioBytes } = await extractRamdiskGzip(
    boot,
    rdOff,
    gap,
    headerRamdiskSize
  )
  const entries = parseCpioNewc(cpioBytes)
  if (!entries.some((e) => e.name === 'init')) {
    throw new Error('Extracted ramdisk has no /init binary.')
  }

  const cmdline = readCString(boot, 64, 512)
  return {
    sourceSize: raw.length,
    strippedMtkOuterHeader,
    boot,
    page,
    kernelSize,
    headerRamdiskSize,
    aligned,
    rdOff,
    gap,
    rdGz,
    cpioBytes,
    entries,
    cmdline,
  }
}

export async function inspectP8Image(raw: Uint8Array): Promise<P8InspectResult> {
  const parsed = await parseBootImage(raw)
  const kernel = parsed.boot.subarray(
    parsed.page,
    parsed.page + parsed.kernelSize
  )
  const isMusicos = parsed.entries.some(
    (e) =>
      e.name === 'init.real' ||
      e.name === 'bootui' ||
      e.name === 'boot.sh' ||
      e.name === 'm1.sh'
  )
  const { model, hint } = detectModelFromBoot(parsed.cmdline, parsed.entries)

  return {
    sourceSize: parsed.sourceSize,
    strippedMtkOuterHeader: parsed.strippedMtkOuterHeader,
    pageSize: parsed.page,
    kernelSize: parsed.kernelSize,
    kernelSha256: await sha256Hex(kernel),
    headerRamdiskSize: parsed.headerRamdiskSize,
    ramdiskOffset: parsed.rdOff,
    gapSize: parsed.gap.length,
    ramdiskGzipSize: parsed.rdGz.length,
    ramdiskCpioSize: parsed.cpioBytes.length,
    ramdiskSha256: await sha256Hex(parsed.rdGz),
    entryCount: parsed.entries.length,
    state: isMusicos ? 'musicos' : 'stock',
    detectedModel: model,
    detectedModelHint: hint,
    cmdline: parsed.cmdline,
  }
}

export async function patchP8Image(
  raw: Uint8Array,
  overlayFiles: OverlayFileInput[]
): Promise<P8PatchResult> {
  const parsed = await parseBootImage(raw)
  const inspect = await inspectP8Image(raw)
  const operations: string[] = []

  const entryMap = new Map<string, CpioEntry>()
  const order: string[] = []
  const putEntry = (entry: CpioEntry) => {
    if (!entryMap.has(entry.name)) order.push(entry.name)
    entryMap.set(entry.name, entry)
  }

  for (const e of parsed.entries) {
    if (LEGACY_BLOBS.has(e.name)) {
      operations.push(`Removed legacy embedded blob /${e.name}`)
      continue
    }
    putEntry({ ...e, data: e.data.slice() })
  }

  // 1. Preserve stock Sony /init as /init.real (mode 0700) if not already present.
  const hasInitReal = entryMap.has('init.real')
  if (!hasInitReal) {
    const stockInit = entryMap.get('init')
    if (!stockInit || stockInit.data.length === 0) {
      throw new Error('Stock /init entry is missing or empty.')
    }
    putEntry({
      ...stockInit,
      name: 'init.real',
      mode: S_IFREG | 0o700,
      nlink: 1,
      data: stockInit.data.slice(),
    })
    operations.push(
      `Preserved stock /init -> /init.real (${stockInit.data.length} bytes, mode 0700)`
    )
  } else {
    const existing = entryMap.get('init.real')!
    existing.mode = S_IFREG | 0o700
    existing.nlink = 1
    operations.push(
      `Kept existing /init.real (${existing.data.length} bytes, mode 0700)`
    )
  }

  // 2. Ensure /sbin directory exists and replace /sbin/ueventd with symlink -> /init.real.
  if (!entryMap.has('sbin')) {
    putEntry({
      name: 'sbin',
      ino: 0,
      mode: 0o040755,
      uid: 0,
      gid: 0,
      nlink: 2,
      mtime: 0,
      devmajor: 0,
      devminor: 0,
      rdevmajor: 0,
      rdevminor: 0,
      data: new Uint8Array(0),
    })
  }
  putEntry({
    name: 'sbin/ueventd',
    ino: 0,
    mode: S_IFLNK | 0o777,
    uid: 0,
    gid: 0,
    nlink: 1,
    mtime: 0,
    devmajor: 0,
    devminor: 0,
    rdevmajor: 0,
    rdevminor: 0,
    data: textEncoder.encode('/init.real'),
  })
  operations.push('Linked /sbin/ueventd -> /init.real')

  // 3. Install open-source musicOS overlay files (init, boot.sh, bootui, bootshow).
  for (const ov of overlayFiles) {
    const norm = normalizeCpioPath(ov.path)
    if (!norm || norm.includes('..')) {
      throw new Error(`Invalid overlay path: ${ov.path}`)
    }
    putEntry({
      name: norm,
      ino: 0,
      mode: S_IFREG | (ov.mode & 0o7777),
      uid: 0,
      gid: 0,
      nlink: 1,
      mtime: 0,
      devmajor: 0,
      devminor: 0,
      rdevmajor: 0,
      rdevminor: 0,
      data: ov.data.slice(),
    })
    operations.push(`Installed /${norm} (${ov.data.length} bytes)`)
  }

  const finalEntries = order
    .map((k) => entryMap.get(k))
    .filter((e): e is CpioEntry => Boolean(e))

  // 4. Repack CPIO + gzip.
  const newCpio = packCpioNewc(finalEntries)
  const newRdGz = await gzipCompress(newCpio)

  // 5. Rebuild Android + MTK boot image (mirrors initramfs/mkboot.py).
  const page = parsed.page
  const kernel = parsed.boot.subarray(page, page + parsed.kernelSize)
  const aligned = parsed.aligned
  const gap = parsed.gap.slice()
  if (gap.length >= 8) {
    writeU32LE(gap, 4, newRdGz.length)
  }

  const rdPad = (page - (newRdGz.length % page)) % page
  const totalUnpadded = aligned + gap.length + newRdGz.length + rdPad
  if (totalUnpadded > P8_LIMIT_BYTES) {
    throw new Error(
      `Patched boot image (${totalUnpadded} bytes) exceeds 16 MiB p8 partition limit.`
    )
  }

  const unpadded = new Uint8Array(totalUnpadded)
  unpadded.set(parsed.boot.subarray(0, page), 0)
  unpadded.set(kernel, page)
  unpadded.set(gap, aligned)
  unpadded.set(newRdGz, aligned + gap.length)

  writeU32LE(unpadded, 8, kernel.length)
  writeU32LE(unpadded, 16, gap.length + newRdGz.length)
  writeU32LE(unpadded, 24, 0)

  const padded16m = new Uint8Array(P8_LIMIT_BYTES)
  padded16m.set(unpadded, 0)

  operations.push(
    `Repacked 16 MiB p8 image (unpadded ${totalUnpadded} bytes, ramdisk ${newRdGz.length} bytes)`
  )

  return {
    inspect,
    unpaddedImage: unpadded,
    padded16mImage: padded16m,
    unpaddedSize: totalUnpadded,
    newRamdiskGzipSize: newRdGz.length,
    newRamdiskCpioSize: newCpio.length,
    newEntryCount: finalEntries.length,
    sha256Padded16m: await sha256Hex(padded16m),
    md5Padded16m: md5Hex(padded16m),
    sha256Unpadded: await sha256Hex(unpadded),
    operations,
  }
}

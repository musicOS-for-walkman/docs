// High-level Sony MT8590 Walkman operations over WebUSB ADB:
//   - Device probe (model, OS/mode, serial, partition table, A/B slot status)
//   - Streaming firmware backup (100% compatible with musicOS/tools/recovery/verify.sh)
//   - Local in-browser p8 (initrd) read, patch, stage, MD5-verify, write & read-back verify
//   - Rootfs ext4/ext4.gz validation, A/B slot flashing, MD5 verify & boot.default switch

import {
  inspectP8Image,
  md5Hex,
  patchP8Image,
  sha256Hex,
  type OverlayFileInput,
  type P8InspectResult,
  type P8PatchResult,
} from '../p8/p8Patcher.ts'
import { AdbUsbConnection } from './adbTransport.ts'
import {
  inspectGzippedExt4,
  isGzipHeader,
  StreamingMd5,
  validateExt4Superblock,
  type Ext4ValidationResult,
} from './streamHash.ts'

export type WalkmanModel = 'zx300a' | 'wm1a' | 'unknown'
export type WalkmanEnv = 'stock' | 'stock-diag' | 'musicos' | 'unknown'
export type RootfsSlot = 'a' | 'b'

export interface EmmcPartition {
  part: number
  name: string
  startSector: number
  sectors: number
  bytes: number
  startHex: string
  sectorsHex: string
}

export interface WalkmanDeviceInfo {
  uid: number
  isRoot: boolean
  env: WalkmanEnv
  model: WalkmanModel
  modelLabel: string
  rawModel: string
  board: string
  firmware: string
  serial: string
  emmcBytes: number
  emmcSectors: number
  partitions: EmmcPartition[]
  rawProcEmmc: string
  mountsText: string
  activeSlot: RootfsSlot | null
  bootDefault: string
  slotASize: number | null
  slotBSize: number | null
  opt3Mounted: boolean
  opt3Writable: boolean
  opt3FreeKb: number | null
  contentsMounted: boolean
  contentsFreeKb: number | null
  hasBusybox: boolean
  gunzipCmd: string | null
  hasAdbEnabler: boolean
  stockAdbPersistent: boolean
  musicosRelease: string
}

// Minimal File System Access API interfaces (no external @types package required).
export interface FsWritableLike {
  write(data: BufferSource | Blob | string): Promise<void>
  close(): Promise<void>
  abort?(reason?: unknown): Promise<void>
}

export interface FsFileHandleLike {
  createWritable(): Promise<FsWritableLike>
}

export interface FsDirectoryHandleLike {
  name: string
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FsDirectoryHandleLike>
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FsFileHandleLike>
}

export const ESSENTIAL_PART_NAMES = new Set([
  'ebr1',
  'pro_info',
  'nvram',
  'seccfg',
  'uboot',
  'bootimg',
  'recovery',
  'misc',
  'nvp',
])

export function parseProcEmmc(text: string): EmmcPartition[] {
  const parts: EmmcPartition[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const m = /^emmc_p(\d+):\s+([0-9a-fA-F]+)\s+([0-9a-fA-F]+)\s+"([^"]+)"/.exec(
      rawLine.trim()
    )
    if (!m) continue
    const part = Number(m[1])
    const startHex = m[2].toLowerCase()
    const sectorsHex = m[3].toLowerCase()
    const name = m[4]
    const startSector = parseInt(startHex, 16)
    const sectors = parseInt(sectorsHex, 16)
    parts.push({
      part,
      name,
      startSector,
      sectors,
      bytes: sectors * 512,
      startHex,
      sectorsHex,
    })
  }
  return parts.sort((a, b) => a.part - b.part)
}

export function detectWalkmanModel(hints: {
  rawModel?: string
  board?: string
  musicosRelease?: string
  cmdline?: string
}): { model: WalkmanModel; label: string } {
  const blob = [
    hints.rawModel || '',
    hints.board || '',
    hints.musicosRelease || '',
    hints.cmdline || '',
  ]
    .join('\n')
    .toLowerCase()

  if (
    blob.includes('zx300') ||
    blob.includes('bbdmp3') ||
    blob.includes('icx1288')
  ) {
    return { model: 'zx300a', label: 'Sony NW-ZX300A / ZX300' }
  }
  if (
    blob.includes('wm1a') ||
    blob.includes('wm1z') ||
    blob.includes('bbdmp2') ||
    blob.includes('icx1277') ||
    blob.includes('icx1278')
  ) {
    return { model: 'wm1a', label: 'Sony NW-WM1A / WM1Z' }
  }
  return { model: 'unknown', label: hints.rawModel || 'Unknown Walkman' }
}

function parseFirstMd5(output: string): string {
  const m = /\b([0-9a-fA-F]{32})\b/.exec(output)
  return m ? m[1].toLowerCase() : ''
}

function parseDfAvailKb(dfOutput: string): number | null {
  const lines = dfOutput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  // Expect header + data line; BusyBox `df -k` columns: Filesystem 1K-blocks Used Available Use% Mounted
  // Android 5 toolbox `df` uses human units (991M 16M 975M); prefer `busybox df -k` or parse suffixes.
  for (let i = lines.length - 1; i >= 0; i--) {
    const cols = lines[i].split(/\s+/)
    if (cols.length >= 4 && !/^(Filesystem|1K-blocks)/i.test(cols[0])) {
      // Check BusyBox df -k format (numeric column 3 = Available KB)
      if (/^\d+$/.test(cols[3])) {
        return Number(cols[3])
      }
      // Toolbox df format: /opt3 991M 16M 975M 4096 (column 3 has K/M/G suffix)
      const m = /^(\d+(?:\.\d+)?)([KMG])?$/i.exec(cols[3])
      if (m) {
        const val = parseFloat(m[1])
        const unit = (m[2] || 'K').toUpperCase()
        if (unit === 'G') return Math.round(val * 1024 * 1024)
        if (unit === 'M') return Math.round(val * 1024)
        return Math.round(val)
      }
    }
  }
  return null
}

function parseMountInfo(mountsText: string, mountPoint: string): { mounted: boolean; rw: boolean } {
  for (const line of mountsText.split(/\r?\n/)) {
    const cols = line.trim().split(/\s+/)
    if (cols.length >= 4 && cols[1] === mountPoint) {
      const opts = cols[3].split(',')
      return { mounted: true, rw: opts.includes('rw') }
    }
  }
  return { mounted: false, rw: false }
}

async function deviceMd5(adb: AdbUsbConnection, remotePath: string): Promise<string> {
  const res = await adb.shell(
    `(md5sum '${remotePath}' 2>/dev/null || busybox md5sum '${remotePath}' 2>/dev/null)`
  )
  const hash = parseFirstMd5(res.stdout)
  if (!hash) {
    throw new Error(`Could not compute md5sum of ${remotePath} on device: ${res.stdout.trim()}`)
  }
  return hash
}

async function safeRm(adb: AdbUsbConnection, remotePath: string): Promise<void> {
  await adb.shell(`busybox rm -f '${remotePath}' 2>/dev/null || rm '${remotePath}' 2>/dev/null || true`)
}

export async function ensureContentsMountedRw(adb: AdbUsbConnection): Promise<void> {
  const res = await adb.shell(`
if ! grep -q ' /contents ' /proc/mounts 2>/dev/null; then
  mkdir -p /contents 2>/dev/null || true
  mount -t vfat -o rw /dev/block/mmcblk0p29 /contents 2>/dev/null || busybox mount -t vfat -o rw /dev/block/mmcblk0p29 /contents
fi
mkdir -p /contents/.musicos-web /contents/musicOS
`)
  if (res.exitCode !== 0) {
    throw new Error(`Failed to mount /contents rw: ${res.stdout.trim()}`)
  }
}

export async function ensureOpt3MountedRw(adb: AdbUsbConnection): Promise<void> {
  const res = await adb.shell(`
if grep -q ' /opt3 ' /proc/mounts 2>/dev/null; then
  mount -o remount,rw /opt3 2>/dev/null || busybox mount -o remount,rw /opt3 2>/dev/null || true
else
  mkdir -p /opt3 2>/dev/null || true
  mount -t ext4 -o rw /dev/block/mmcblk0p27 /opt3 2>/dev/null || busybox mount -t ext4 -o rw /dev/block/mmcblk0p27 /opt3
fi
mkdir -p /opt3/musicOS
touch /opt3/musicOS/.web_rw_test && (busybox rm -f /opt3/musicOS/.web_rw_test 2>/dev/null || rm /opt3/musicOS/.web_rw_test 2>/dev/null || true)
`)
  if (res.exitCode !== 0) {
    throw new Error(`Failed to mount /opt3 (p27) read-write: ${res.stdout.trim()}`)
  }
}

export async function probeWalkman(adb: AdbUsbConnection): Promise<WalkmanDeviceInfo> {
  const probeScript = `
echo "@@ID@@"; id
echo "@@RELEASE@@"; cat /etc/musicos-release 2>/dev/null || true
echo "@@MODEL@@"; getprop ro.model.number 2>/dev/null || true
echo "@@BOARD@@"; getprop ro.product.board 2>/dev/null || true
echo "@@FW@@"; getprop ro.sony.version 2>/dev/null || true
echo "@@SERIAL@@"; getprop ro.serialno 2>/dev/null || true
echo "@@ADB_PERSIST@@"; getprop persist.sys.sony.icx.adb 2>/dev/null || true
echo "@@CMDLINE@@"; cat /proc/cmdline 2>/dev/null || true
echo "@@SECTORS@@"; cat /sys/block/mmcblk0/size 2>/dev/null || echo 0
echo "@@EMMC@@"; cat /proc/emmc 2>/dev/null || true
echo "@@MOUNTS@@"; cat /proc/mounts 2>/dev/null || true
echo "@@LOOP0@@"; cat /sys/block/loop0/loop/backing_file 2>/dev/null || losetup /dev/loop0 2>/dev/null || true
echo "@@BOOTDEF@@"; cat /contents/musicOS/boot.default 2>/dev/null || true
echo "@@SLOTA@@"; wc -c < /opt3/musicOS/rootfs-a.ext4 2>/dev/null || echo ""
echo "@@SLOTB@@"; wc -c < /opt3/musicOS/rootfs-b.ext4 2>/dev/null || echo ""
echo "@@DF_OPT3@@"; busybox df -k /opt3 2>/dev/null || df /opt3 2>/dev/null || true
echo "@@DF_CONT@@"; busybox df -k /contents 2>/dev/null || df /contents 2>/dev/null || true
echo "@@BUSYBOX@@"; command -v busybox 2>/dev/null || ([ -x /sbin/busybox ] && echo /sbin/busybox) || ([ -x /system/bin/busybox ] && echo /system/bin/busybox) || true
echo "@@GUNZIP@@"; (command -v gunzip >/dev/null 2>&1 && echo gunzip) || (busybox --list 2>/dev/null | grep -qx gunzip && echo "busybox gunzip") || ([ -x /sbin/busybox ] && /sbin/busybox --list 2>/dev/null | grep -qx gunzip && echo "/sbin/busybox gunzip") || true
echo "@@ADBENABLER@@"; [ -x /system/vendor/sony/bin/AdbEnabler ] && echo yes || echo no
echo "@@PS@@"; ps 2>/dev/null | grep -i diag || true
`
  const res = await adb.shell(probeScript)
  const sections = parseSections(res.stdout)

  const idText = sections.ID || ''
  const uidMatch = /uid=(\d+)/.exec(idText)
  const uid = uidMatch ? Number(uidMatch[1]) : -1
  const isRoot = uid === 0

  const musicosRelease = (sections.RELEASE || '').trim()
  const rawModel = (sections.MODEL || '').trim()
  const board = (sections.BOARD || '').trim()
  const firmware = (sections.FW || '').trim()
  let serial = (sections.SERIAL || '').trim()
  const cmdline = (sections.CMDLINE || '').trim()
  if (!serial || serial === '0123456789ABCDEF') {
    const sm = /androidboot\.serialno=([^\s]+)/.exec(cmdline)
    if (sm) serial = sm[1]
  }
  const emmcSectors = Number((sections.SECTORS || '0').trim()) || 0
  const emmcBytes = emmcSectors * 512
  const rawProcEmmc = (sections.EMMC || '').trim()
  const partitions = parseProcEmmc(rawProcEmmc)
  const mountsText = sections.MOUNTS || ''

  let env: WalkmanEnv = 'unknown'
  if (musicosRelease) {
    env = 'musicos'
  } else if (rawModel || firmware) {
    const psDiag = (sections.PS || '').toLowerCase()
    const isDiag =
      psDiag.includes('diag') ||
      cmdline.toLowerCase().includes('diag') ||
      !mountsText.includes(' /opt3 ')
    env = isDiag ? 'stock-diag' : 'stock'
  }

  const { model, label } = detectWalkmanModel({
    rawModel,
    board,
    musicosRelease,
    cmdline,
  })

  const loop0 = (sections.LOOP0 || '').trim()
  let activeSlot: RootfsSlot | null = null
  if (env === 'musicos') {
    if (loop0.includes('rootfs-a.ext4')) activeSlot = 'a'
    else if (loop0.includes('rootfs-b.ext4')) activeSlot = 'b'
  }

  const bootDefault = (sections.BOOTDEF || '').trim()
  const slotAStr = (sections.SLOTA || '').trim()
  const slotBStr = (sections.SLOTB || '').trim()
  const slotASize = /^\d+$/.test(slotAStr) ? Number(slotAStr) : null
  const slotBSize = /^\d+$/.test(slotBStr) ? Number(slotBStr) : null

  const opt3Mount = parseMountInfo(mountsText, '/opt3')
  const contentsMount = parseMountInfo(mountsText, '/contents')

  const hasBusybox = Boolean((sections.BUSYBOX || '').trim())
  const gunzipLine = (sections.GUNZIP || '').trim().split(/\r?\n/)[0]?.trim() || ''

  return {
    uid,
    isRoot,
    env,
    model,
    modelLabel: label,
    rawModel,
    board,
    firmware:
      firmware ||
      (/^version=(.+)$/m.exec(musicosRelease)?.[1] ??
        /^git_rev=(.+)$/m.exec(musicosRelease)?.[1] ??
        ''),
    serial,
    emmcBytes,
    emmcSectors,
    partitions,
    rawProcEmmc,
    mountsText,
    activeSlot,
    bootDefault,
    slotASize,
    slotBSize,
    opt3Mounted: opt3Mount.mounted,
    opt3Writable: opt3Mount.rw,
    opt3FreeKb: parseDfAvailKb(sections.DF_OPT3 || ''),
    contentsMounted: contentsMount.mounted,
    contentsFreeKb: parseDfAvailKb(sections.DF_CONT || ''),
    hasBusybox,
    gunzipCmd: gunzipLine || null,
    hasAdbEnabler: (sections.ADBENABLER || '').trim() === 'yes',
    stockAdbPersistent: (sections.ADB_PERSIST || '').trim() === '1',
    musicosRelease,
  }
}

export function parseSections(stdout: string): Record<string, string> {
  const map: Record<string, string> = {}
  let current = ''
  let lines: string[] = []
  for (const line of stdout.split('\n')) {
    const m = /^@@([A-Z0-9_]+)@@$/.exec(line.trim())
    if (m) {
      if (current) map[current] = lines.join('\n')
      current = m[1]
      lines = []
    } else if (current) {
      lines.push(line)
    }
  }
  if (current) map[current] = lines.join('\n')
  return map
}

export type BackupMode = 'full' | 'essential'

export interface BackupItemStatus {
  id: string
  label: string
  remotePath: string
  expectedBytes: number
  transferredBytes: number
  status: 'pending' | 'running' | 'verifying' | 'ok' | 'failed'
  md5?: string
  error?: string
}

export interface BackupProgressEvent {
  items: BackupItemStatus[]
  currentIndex: number
  overallTransferred: number
  overallTotal: number
  speedBytesPerSec: number
  message: string
}

export interface BackupResult {
  mode: BackupMode
  folderName: string
  manifestJson: string
  bootimgBytes: Uint8Array | null
  bootimgMd5: string | null
  inMemoryFiles?: Map<string, Uint8Array>
  items: BackupItemStatus[]
  totalBytes: number
}

async function writeTextToDir(
  dir: FsDirectoryHandleLike,
  fileName: string,
  content: string
): Promise<void> {
  const fh = await dir.getFileHandle(fileName, { create: true })
  const w = await fh.createWritable()
  await w.write(content)
  await w.close()
}

export async function backupWalkman(
  adb: AdbUsbConnection,
  info: WalkmanDeviceInfo,
  options: {
    mode: BackupMode
    dirHandle?: FsDirectoryHandleLike | null
    signal?: AbortSignal
    onProgress?: (ev: BackupProgressEvent) => void
    onLog?: (msg: string) => void
  }
): Promise<BackupResult> {
  if (!info.isRoot) {
    throw new Error('Root ADB (uid=0) is required to read raw eMMC partitions.')
  }
  if (info.partitions.length === 0) {
    throw new Error('Device /proc/emmc partition list is empty; cannot perform backup.')
  }
  if (options.mode === 'full' && !options.dirHandle) {
    throw new Error(
      'Full firmware backup (~2.3 GiB) requires selecting a local folder (File System Access API) to stream partitions directly to disk.'
    )
  }

  await ensureContentsMountedRw(adb)

  const targetParts = info.partitions.filter((p) => {
    if (p.name === 'contents') return false
    if (options.mode === 'essential') return ESSENTIAL_PART_NAMES.has(p.name)
    return true
  })

  const stamp = new Date()
    .toISOString()
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .slice(0, 15)
  const folderName = `walkman-backup-${info.model}-${info.serial || 'device'}-${stamp}`

  let rootDir: FsDirectoryHandleLike | null = null
  let partsDir: FsDirectoryHandleLike | null = null
  let metaDir: FsDirectoryHandleLike | null = null
  const inMemoryFiles = options.dirHandle ? undefined : new Map<string, Uint8Array>()

  if (options.dirHandle) {
    rootDir = await options.dirHandle.getDirectoryHandle(folderName, { create: true })
    partsDir = await rootDir.getDirectoryHandle('parts', { create: true })
    metaDir = await rootDir.getDirectoryHandle('meta', { create: true })
  }

  const log = (msg: string) => options.onLog?.(msg)
  log(`Starting ${options.mode} backup into ${folderName} (${targetParts.length} partitions)`)

  // 1. Collect device metadata text (same info as backup.sh).
  const metaCmd = `
echo "== getprop =="; getprop 2>/dev/null || true
echo ""; echo "== /etc/musicos-release =="; cat /etc/musicos-release 2>/dev/null || true
echo ""; echo "== /proc/emmc =="; cat /proc/emmc 2>/dev/null || true
echo ""; echo "== /proc/partitions =="; cat /proc/partitions 2>/dev/null || true
echo ""; echo "== df =="; busybox df -k 2>/dev/null || df 2>/dev/null || true
echo ""; echo "== eMMC ids =="
for f in size device/name device/cid device/fwrev device/hwrev device/manfid device/serial; do
  echo "$f: $(cat /sys/block/mmcblk0/$f 2>/dev/null || true)"
done
echo ""; echo "== cmdline =="; cat /proc/cmdline 2>/dev/null || true
echo ""; echo "== mounts =="; cat /proc/mounts 2>/dev/null || true
`
  const metaRes = await adb.shell(metaCmd)
  const partitionsTsv = info.partitions
    .map((p) => `${p.name}\t${p.startHex}\t${p.sectorsHex}\t${p.part}`)
    .join('\n') + '\n'

  if (metaDir) {
    await writeTextToDir(metaDir, 'device.txt', metaRes.stdout)
    await writeTextToDir(metaDir, 'proc_emmc.txt', info.rawProcEmmc + '\n')
    await writeTextToDir(metaDir, 'partitions.tsv', partitionsTsv)
  } else if (inMemoryFiles) {
    const enc = new TextEncoder()
    inMemoryFiles.set('meta/device.txt', enc.encode(metaRes.stdout))
    inMemoryFiles.set('meta/proc_emmc.txt', enc.encode(info.rawProcEmmc + '\n'))
    inMemoryFiles.set('meta/partitions.tsv', enc.encode(partitionsTsv))
  }

  // Build item queue: disk_head, boot0, boot1, optional disk_tail, and partitions.
  const canDumpTail = info.hasBusybox && info.emmcSectors > 2048
  const items: BackupItemStatus[] = [
    {
      id: 'disk_head',
      label: 'disk_head.img (MBR + EBR)',
      remotePath: '/contents/.musicos-web/disk_head.bin',
      expectedBytes: 4 * 1024 * 1024,
      transferredBytes: 0,
      status: 'pending',
    },
    {
      id: 'boot0',
      label: 'boot0.img (Preloader)',
      remotePath: '/dev/block/mmcblk0boot0',
      expectedBytes: 4 * 1024 * 1024,
      transferredBytes: 0,
      status: 'pending',
    },
    {
      id: 'boot1',
      label: 'boot1.img',
      remotePath: '/dev/block/mmcblk0boot1',
      expectedBytes: 4 * 1024 * 1024,
      transferredBytes: 0,
      status: 'pending',
    },
  ]
  if (canDumpTail) {
    items.push({
      id: 'disk_tail',
      label: 'disk_tail.img (Last 1 MiB)',
      remotePath: '/contents/.musicos-web/disk_tail.bin',
      expectedBytes: 1 * 1024 * 1024,
      transferredBytes: 0,
      status: 'pending',
    })
  }
  for (const p of targetParts) {
    items.push({
      id: `p${p.part}`,
      label: `p${p.part} ${p.name}`,
      remotePath: `/dev/block/mmcblk0p${p.part}`,
      expectedBytes: p.bytes,
      transferredBytes: 0,
      status: 'pending',
    })
  }

  const overallTotal = items.reduce((s, it) => s + it.expectedBytes, 0)
  let completedBytes = 0
  let bootimgBytes: Uint8Array | null = null
  let bootimgMd5: string | null = null
  const partMd5s = new Map<number, string>()
  const extraEntries: Array<{ name: string; bytes: number; md5: string }> = []

  const emit = (idx: number, speed: number, message: string) => {
    const curBytes = items[idx]?.transferredBytes ?? 0
    options.onProgress?.({
      items: items.map((x) => ({ ...x })),
      currentIndex: idx,
      overallTransferred: completedBytes + curBytes,
      overallTotal,
      speedBytesPerSec: speed,
      message,
    })
  }

  const pullWithRetry = async (
    idx: number,
    saveDir: FsDirectoryHandleLike | null,
    fileName: string,
    memKey: string,
    verifyDevicePath: string,
    keepInMemoryCopy = false
  ): Promise<{ md5: string; bytes: number; memCopy: Uint8Array | null }> => {
    const item = items[idx]
    let lastErr: unknown = null

    for (let attempt = 1; attempt <= 3; attempt++) {
      if (options.signal?.aborted) throw new Error('Backup aborted by user')
      item.status = 'running'
      item.transferredBytes = 0
      item.error = undefined
      emit(idx, 0, `Reading ${item.label} (attempt ${attempt}/3)…`)

      const md5 = new StreamingMd5()
      const memChunks: Uint8Array[] = []
      let writable: FsWritableLike | null = null
      const t0 = performance.now()
      let lastEmit = 0

      try {
        if (saveDir) {
          const fh = await saveDir.getFileHandle(fileName, { create: true })
          writable = await fh.createWritable()
        }

        const gotBytes = await adb.syncPull(
          item.remotePath,
          async (chunk) => {
            md5.update(chunk)
            if (writable) {
              const copy = new Uint8Array(chunk.byteLength)
              copy.set(chunk)
              await writable.write(copy)
            }
            if (!writable || keepInMemoryCopy) {
              memChunks.push(chunk.slice())
            }
          },
          (p) => {
            item.transferredBytes = p.transferredBytes
            const now = performance.now()
            if (now - lastEmit >= 120) {
              lastEmit = now
              const dt = Math.max(0.05, (now - t0) / 1000)
              emit(idx, p.transferredBytes / dt, `Reading ${item.label}…`)
            }
          },
          item.expectedBytes,
          options.signal
        )

        if (writable) {
          await writable.close()
          writable = null
        }

        if (gotBytes !== item.expectedBytes) {
          throw new Error(`Size mismatch: got ${gotBytes} bytes, expected ${item.expectedBytes}`)
        }

        item.status = 'verifying'
        emit(idx, 0, `Verifying MD5 for ${item.label}…`)
        const hostMd5 = md5.digestHex()
        const devMd5 = await deviceMd5(adb, verifyDevicePath)
        if (hostMd5 !== devMd5) {
          throw new Error(`MD5 mismatch (device=${devMd5.slice(0, 12)} host=${hostMd5.slice(0, 12)})`)
        }

        let memCopy: Uint8Array | null = null
        if (memChunks.length > 0) {
          memCopy = new Uint8Array(gotBytes)
          let off = 0
          for (const c of memChunks) {
            memCopy.set(c, off)
            off += c.byteLength
          }
          if (inMemoryFiles) inMemoryFiles.set(memKey, memCopy)
        }

        item.status = 'ok'
        item.md5 = hostMd5
        item.transferredBytes = gotBytes
        completedBytes += gotBytes
        emit(idx, 0, `Verified ${item.label} (${hostMd5.slice(0, 12)}…)`)
        log(`OK ${item.label}: ${gotBytes} bytes, md5=${hostMd5}`)
        return { md5: hostMd5, bytes: gotBytes, memCopy }
      } catch (err) {
        if (writable) {
          try {
            await writable.abort?.(err)
          } catch {
            // ignore
          }
        }
        lastErr = err
        log(`Retry ${attempt}/3 failed for ${item.label}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }

    item.status = 'failed'
    item.error = lastErr instanceof Error ? lastErr.message : String(lastErr)
    emit(idx, 0, `Failed ${item.label}: ${item.error}`)
    throw new Error(`Backup failed for ${item.label}: ${item.error}`)
  }

  await adb.shell('sync || true')

  // Execute queued backup items in order.
  for (let i = 0; i < items.length; i++) {
    const it = items[i]
    if (it.id === 'disk_head') {
      log('Dumping first 4 MiB of mmcblk0 (MBR/EBR)…')
      const ddRes = await adb.shell(
        'dd if=/dev/block/mmcblk0 of=/contents/.musicos-web/disk_head.bin bs=1048576 count=4 && sync'
      )
      if (ddRes.exitCode !== 0) {
        throw new Error(`Failed to dump disk_head.img: ${ddRes.stdout.trim()}`)
      }
      try {
        const res = await pullWithRetry(
          i,
          rootDir,
          'disk_head.img',
          'disk_head.img',
          '/contents/.musicos-web/disk_head.bin'
        )
        extraEntries.push({ name: 'disk_head', bytes: res.bytes, md5: res.md5 })
      } finally {
        await safeRm(adb, '/contents/.musicos-web/disk_head.bin')
      }
    } else if (it.id === 'boot0' || it.id === 'boot1') {
      const res = await pullWithRetry(i, rootDir, `${it.id}.img`, `${it.id}.img`, it.remotePath)
      extraEntries.push({ name: it.id, bytes: res.bytes, md5: res.md5 })
    } else if (it.id === 'disk_tail') {
      const skipMib = Math.floor(info.emmcSectors / 2048) - 1
      log(`Dumping last 1 MiB of mmcblk0 (skip=${skipMib} MiB)…`)
      const ddRes = await adb.shell(
        `busybox dd if=/dev/block/mmcblk0 of=/contents/.musicos-web/disk_tail.bin bs=1048576 skip=${skipMib} count=1 && sync`
      )
      if (ddRes.exitCode !== 0) {
        throw new Error(`Failed to dump disk_tail.img: ${ddRes.stdout.trim()}`)
      }
      try {
        const res = await pullWithRetry(
          i,
          rootDir,
          'disk_tail.img',
          'disk_tail.img',
          '/contents/.musicos-web/disk_tail.bin'
        )
        extraEntries.push({ name: 'disk_tail', bytes: res.bytes, md5: res.md5 })
      } finally {
        await safeRm(adb, '/contents/.musicos-web/disk_tail.bin')
      }
    } else {
      const partNo = Number(it.id.slice(1))
      const p = targetParts.find((x) => x.part === partNo)!
      const isBootImg = p.name === 'bootimg' || p.part === 8
      const res = await pullWithRetry(
        i,
        partsDir,
        `${p.name}.img`,
        `parts/${p.name}.img`,
        it.remotePath,
        isBootImg
      )
      partMd5s.set(p.part, res.md5)
      if (isBootImg && res.memCopy) {
        bootimgBytes = res.memCopy
        bootimgMd5 = res.md5
      }
    }
  }

  const manifest = {
    created: new Date().toISOString(),
    tool: 'musicos-web-installer',
    mode: options.mode,
    model: info.rawModel || info.modelLabel,
    firmware: info.firmware || 'unknown',
    serial: info.serial || 'unknown',
    emmc_bytes: info.emmcBytes,
    note:
      options.mode === 'full'
        ? 'p29/contents is not dumped as a raw image; compatible with musicOS/tools/recovery/verify.sh'
        : 'essential partitions backup (calibration + boot chain + p8)',
    partitions: targetParts.map((p) => ({
      part: p.part,
      name: p.name,
      start_sector: p.startSector,
      sectors: p.sectors,
      bytes: p.bytes,
      md5: partMd5s.get(p.part) || '',
      file: `parts/${p.name}.img`,
    })),
    extra: extraEntries,
  }
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n'

  if (rootDir) {
    await writeTextToDir(rootDir, 'manifest.json', manifestJson)
  } else if (inMemoryFiles) {
    inMemoryFiles.set('manifest.json', new TextEncoder().encode(manifestJson))
  }

  log(`Backup complete: ${folderName} (${(completedBytes / 1048576).toFixed(2)} MiB verified)`)
  return {
    mode: options.mode,
    folderName,
    manifestJson,
    bootimgBytes,
    bootimgMd5,
    inMemoryFiles,
    items,
    totalBytes: completedBytes,
  }
}

export async function pullVerifiedP8(
  adb: AdbUsbConnection,
  onProgress?: (transferred: number, total: number) => void,
  signal?: AbortSignal
): Promise<{ rawBytes: Uint8Array; md5: string; inspect: P8InspectResult }> {
  const P8_SIZE = 16 * 1024 * 1024
  const rawBytes = await adb.syncPullToBuffer(
    '/dev/block/mmcblk0p8',
    (p) => onProgress?.(p.transferredBytes, P8_SIZE),
    P8_SIZE,
    signal
  )
  if (rawBytes.byteLength !== P8_SIZE) {
    throw new Error(`Expected 16 MiB from /dev/block/mmcblk0p8, got ${rawBytes.byteLength} bytes`)
  }
  const hostMd5 = md5Hex(rawBytes)
  const devMd5 = await deviceMd5(adb, '/dev/block/mmcblk0p8')
  if (hostMd5 !== devMd5) {
    throw new Error(`p8 read MD5 mismatch (device=${devMd5}, host=${hostMd5})`)
  }
  const inspect = await inspectP8Image(rawBytes)
  return { rawBytes, md5: hostMd5, inspect }
}

export async function patchP8Locally(
  rawBytes: Uint8Array,
  overlayFiles: OverlayFileInput[]
): Promise<P8PatchResult> {
  return patchP8Image(rawBytes, overlayFiles)
}

export interface FlashStepProgress {
  phase: 'preflight' | 'push' | 'verify-stage' | 'write' | 'verify-target' | 'cleanup' | 'done'
  transferredBytes?: number
  totalBytes?: number
  message: string
}

/**
 * Safely flash a 16 MiB boot image (patched musicOS initrd OR original stock
 * bootimg.img for rollback) to /dev/block/mmcblk0p8 over Root ADB.
 * Mirrors musicOS/tools/recovery/restore.sh:
 *   1. Check p8 is not mounted
 *   2. Push to /contents/.musicos-web/bootimg.stage.img
 *   3. Verify staged file size == 16 MiB and MD5 matches expected
 *   4. dd bs=1048576 to /dev/block/mmcblk0p8 + sync
 *   5. Read-back md5sum /dev/block/mmcblk0p8 and verify exact match
 */
export async function flashP8ImageOverAdb(
  adb: AdbUsbConnection,
  image16m: Uint8Array,
  expectedMd5: string,
  options?: {
    signal?: AbortSignal
    onProgress?: (p: FlashStepProgress) => void
    onLog?: (msg: string) => void
  }
): Promise<void> {
  const P8_SIZE = 16 * 1024 * 1024
  if (image16m.byteLength !== P8_SIZE) {
    throw new Error(`p8 image must be exactly ${P8_SIZE} bytes (got ${image16m.byteLength})`)
  }
  const actualMd5 = md5Hex(image16m)
  if (actualMd5 !== expectedMd5.toLowerCase()) {
    throw new Error(`Local p8 image MD5 mismatch before push (${actualMd5} != ${expectedMd5})`)
  }

  const log = (m: string) => options?.onLog?.(m)
  options?.onProgress?.({ phase: 'preflight', message: 'Checking /proc/mounts and /contents…' })

  const mountCheck = await adb.shell("grep -q ' /dev/block/mmcblk0p8 ' /proc/mounts && echo mounted || echo free")
  if (mountCheck.stdout.trim() === 'mounted') {
    throw new Error('Refusing to write p8: /dev/block/mmcblk0p8 appears in /proc/mounts.')
  }
  await ensureContentsMountedRw(adb)

  const stagePath = '/contents/.musicos-web/bootimg.stage.img'
  log(`Pushing 16 MiB image to ${stagePath} (md5=${actualMd5})…`)
  options?.onProgress?.({
    phase: 'push',
    transferredBytes: 0,
    totalBytes: P8_SIZE,
    message: 'Uploading 16 MiB initrd image to device staging area…',
  })

  await adb.syncPush(stagePath, image16m, {
    mode: 0o100644,
    signal: options?.signal,
    onProgress: (p) =>
      options?.onProgress?.({
        phase: 'push',
        transferredBytes: p.transferredBytes,
        totalBytes: P8_SIZE,
        message: 'Uploading 16 MiB initrd image to device staging area…',
      }),
  })

  try {
    options?.onProgress?.({
      phase: 'verify-stage',
      message: 'Verifying staged image MD5 on device before writing p8…',
    })
    const stageSizeRes = await adb.shell(`wc -c < '${stagePath}'`)
    const stageSize = Number(stageSizeRes.stdout.trim())
    if (stageSize !== P8_SIZE) {
      throw new Error(`Staged p8 file size mismatch on device (${stageSize} != ${P8_SIZE}); p8 untouched.`)
    }
    const stageMd5 = await deviceMd5(adb, stagePath)
    if (stageMd5 !== actualMd5) {
      throw new Error(
        `Staged p8 MD5 mismatch on device (${stageMd5} != ${actualMd5}); aborting before touching p8.`
      )
    }
    log(`Staged image verified on device (md5=${stageMd5}). Writing /dev/block/mmcblk0p8…`)

    options?.onProgress?.({
      phase: 'write',
      message: 'Writing /dev/block/mmcblk0p8 (do not unplug USB)…',
    })
    const ddRes = await adb.shell(
      `dd if='${stagePath}' of=/dev/block/mmcblk0p8 bs=1048576 && sync`
    )
    if (ddRes.exitCode !== 0) {
      throw new Error(`dd to /dev/block/mmcblk0p8 failed: ${ddRes.stdout.trim()}`)
    }

    options?.onProgress?.({
      phase: 'verify-target',
      message: 'Reading back /dev/block/mmcblk0p8 to verify MD5…',
    })
    const readbackMd5 = await deviceMd5(adb, '/dev/block/mmcblk0p8')
    if (readbackMd5 !== actualMd5) {
      throw new Error(
        `CRITICAL: Read-back MD5 mismatch on /dev/block/mmcblk0p8 (got=${readbackMd5}, expected=${actualMd5}). DO NOT REBOOT — retry writing p8 or restore your stock bootimg.img now!`
      )
    }
    log(`p8 write verified! /dev/block/mmcblk0p8 md5=${readbackMd5}`)
  } finally {
    options?.onProgress?.({ phase: 'cleanup', message: 'Cleaning up staging file…' })
    await safeRm(adb, stagePath)
    await adb.shell('sync || true')
  }

  options?.onProgress?.({ phase: 'done', message: 'p8 (initrd) written and verified.' })
}

export interface InspectedRootfs {
  fileName: string
  rawBytes: Uint8Array
  compressed: boolean
  rawSha256: string
  rawMd5: string
  uncompressedBytes: number
  uncompressedMd5: string
  ext4: Ext4ValidationResult
  filenameModelHint: WalkmanModel
}

export async function inspectRootfsFile(
  fileName: string,
  bytes: Uint8Array,
  onProgress?: (pct: number) => void
): Promise<InspectedRootfs> {
  onProgress?.(5)
  const rawSha256 = await sha256Hex(bytes)
  const rawMd5 = md5Hex(bytes)
  const compressed = isGzipHeader(bytes)

  let ext4: Ext4ValidationResult
  let uncompressedBytes: number
  let uncompressedMd5: string

  if (compressed) {
    const info = await inspectGzippedExt4(bytes, (read) => {
      onProgress?.(10 + Math.round((read / Math.max(1, bytes.byteLength)) * 85))
    })
    ext4 = info.ext4
    uncompressedBytes = info.uncompressedBytes
    uncompressedMd5 = info.uncompressedMd5
  } else {
    ext4 = validateExt4Superblock(bytes)
    uncompressedBytes = bytes.byteLength
    uncompressedMd5 = rawMd5
    onProgress?.(95)
  }

  const lower = fileName.toLowerCase()
  let filenameModelHint: WalkmanModel = 'unknown'
  if (lower.includes('zx300')) filenameModelHint = 'zx300a'
  else if (lower.includes('wm1a') || lower.includes('wm1z')) filenameModelHint = 'wm1a'

  onProgress?.(100)
  return {
    fileName,
    rawBytes: bytes,
    compressed,
    rawSha256,
    rawMd5,
    uncompressedBytes,
    uncompressedMd5,
    ext4,
    filenameModelHint,
  }
}

export interface RootfsFlashOptions {
  rootfs: InspectedRootfs
  targetSlot: RootfsSlot
  alsoCopyStandby: boolean
  setDefaultSlot: boolean
  deviceInfo: WalkmanDeviceInfo
  signal?: AbortSignal
  onProgress?: (p: FlashStepProgress) => void
  onLog?: (msg: string) => void
}

/**
 * Flash a musicOS rootfs image (`.ext4.gz` or raw `.ext4`) into
 * `/opt3/musicOS/rootfs-{a,b}.ext4` with full MD5 verification and atomic swap.
 * Works under both stock Sony / diag mode and running musicOS.
 */
export async function flashRootfsOverAdb(
  adb: AdbUsbConnection,
  options: RootfsFlashOptions
): Promise<void> {
  const { rootfs, targetSlot, alsoCopyStandby, setDefaultSlot, deviceInfo } = options
  const log = (m: string) => options.onLog?.(m)

  if (!rootfs.ext4.valid) {
    throw new Error(rootfs.ext4.error || 'Selected file is not a valid Linux 3.10 ext4 image.')
  }
  if (deviceInfo.activeSlot === targetSlot) {
    throw new Error(
      `Slot ${targetSlot.toUpperCase()} is currently active (loop-mounted). Select the inactive slot instead.`
    )
  }
  const standbySlot: RootfsSlot = targetSlot === 'a' ? 'b' : 'a'
  const copyStandby = alsoCopyStandby && deviceInfo.activeSlot !== standbySlot

  options.onProgress?.({
    phase: 'preflight',
    message: 'Mounting /opt3 (p27) read-write and checking free space…',
  })
  await ensureContentsMountedRw(adb)
  await ensureOpt3MountedRw(adb)

  const targetFinal = `/opt3/musicOS/rootfs-${targetSlot}.ext4`
  const targetNew = `/opt3/musicOS/rootfs-${targetSlot}.ext4.new`
  const targetPrev = `/opt3/musicOS/rootfs-${targetSlot}.ext4.prev`
  const stageGz = `/contents/.musicos-web/rootfs-${targetSlot}.ext4.gz`

  // Remove any stale partial temp files before checking available space on /opt3.
  await safeRm(adb, targetNew)
  const dfRes = await adb.shell('busybox df -k /opt3 2>/dev/null || df /opt3 2>/dev/null || true')
  const availKb = parseDfAvailKb(dfRes.stdout)
  const neededKb =
    Math.ceil((rootfs.uncompressedBytes * (copyStandby ? 2 : 1)) / 1024) + 16 * 1024
  if (availKb !== null && availKb < neededKb) {
    throw new Error(
      `Insufficient free space on /opt3 (p27): ${(availKb / 1024).toFixed(1)} MiB available, ${(neededKb / 1024).toFixed(1)} MiB required.`
    )
  }

  // Decide whether to push compressed .gz + gunzip on device, or push raw .ext4 directly.
  const canOnDeviceGunzip = rootfs.compressed && Boolean(deviceInfo.gunzipCmd)

  try {
    if (canOnDeviceGunzip) {
      log(
        `Pushing compressed rootfs (${(rootfs.rawBytes.byteLength / 1048576).toFixed(2)} MiB) to ${stageGz}…`
      )
      options.onProgress?.({
        phase: 'push',
        transferredBytes: 0,
        totalBytes: rootfs.rawBytes.byteLength,
        message: 'Uploading compressed rootfs (.ext4.gz) to device…',
      })
      await adb.syncPush(stageGz, rootfs.rawBytes, {
        mode: 0o100644,
        signal: options.signal,
        onProgress: (p) =>
          options.onProgress?.({
            phase: 'push',
            transferredBytes: p.transferredBytes,
            totalBytes: rootfs.rawBytes.byteLength,
            message: 'Uploading compressed rootfs (.ext4.gz) to device…',
          }),
      })

      options.onProgress?.({
        phase: 'verify-stage',
        message: 'Verifying uploaded .ext4.gz MD5 on device…',
      })
      const gzDevMd5 = await deviceMd5(adb, stageGz)
      if (gzDevMd5 !== rootfs.rawMd5) {
        throw new Error(`Uploaded .ext4.gz MD5 mismatch (device=${gzDevMd5}, host=${rootfs.rawMd5})`)
      }
      log(`Compressed archive verified (md5=${gzDevMd5}). Decompressing into ${targetNew}…`)

      options.onProgress?.({
        phase: 'write',
        message: `Decompressing rootfs into Slot ${targetSlot.toUpperCase()} (/opt3/musicOS/)…`,
      })
      const gunzipRes = await adb.shell(
        `${deviceInfo.gunzipCmd} -c '${stageGz}' > '${targetNew}' && sync`
      )
      if (gunzipRes.exitCode !== 0) {
        throw new Error(`On-device gunzip failed: ${gunzipRes.stdout.trim()}`)
      }
    } else {
      // Either user supplied an uncompressed .ext4 or device lacks gunzip -> decompress in browser if needed.
      let rawExt4 = rootfs.rawBytes
      if (rootfs.compressed) {
        options.onProgress?.({
          phase: 'preflight',
          message: 'Decompressing .ext4.gz locally in browser…',
        })
        const ds = new DecompressionStream('gzip')
        const w = ds.writable.getWriter()
        const copy = new Uint8Array(rootfs.rawBytes.byteLength)
        copy.set(rootfs.rawBytes)
        const wp = w.write(copy).then(() => w.close())
        const chunks: Uint8Array[] = []
        let tot = 0
        const r = ds.readable.getReader()
        while (true) {
          const { value, done } = await r.read()
          if (done) break
          if (value) {
            chunks.push(value)
            tot += value.byteLength
          }
        }
        await wp
        rawExt4 = new Uint8Array(tot)
        let off = 0
        for (const c of chunks) {
          rawExt4.set(c, off)
          off += c.byteLength
        }
      }

      log(`Pushing uncompressed ext4 (${(rawExt4.byteLength / 1048576).toFixed(2)} MiB) to ${targetNew}…`)
      options.onProgress?.({
        phase: 'push',
        transferredBytes: 0,
        totalBytes: rawExt4.byteLength,
        message: `Uploading rootfs directly to Slot ${targetSlot.toUpperCase()}…`,
      })
      await adb.syncPush(targetNew, rawExt4, {
        mode: 0o100644,
        signal: options.signal,
        onProgress: (p) =>
          options.onProgress?.({
            phase: 'push',
            transferredBytes: p.transferredBytes,
            totalBytes: rawExt4.byteLength,
            message: `Uploading rootfs directly to Slot ${targetSlot.toUpperCase()}…`,
          }),
      })
      await adb.shell('sync || true')
    }

    options.onProgress?.({
      phase: 'verify-target',
      message: `Verifying Slot ${targetSlot.toUpperCase()} ext4 MD5 on device…`,
    })
    const ext4DevMd5 = await deviceMd5(adb, targetNew)
    if (ext4DevMd5 !== rootfs.uncompressedMd5) {
      await safeRm(adb, targetNew)
      throw new Error(
        `Slot ${targetSlot.toUpperCase()} ext4 MD5 mismatch (device=${ext4DevMd5}, expected=${rootfs.uncompressedMd5})`
      )
    }
    log(`Slot ${targetSlot.toUpperCase()} ext4 verified (md5=${ext4DevMd5}). Swapping atomically…`)

    const swapRes = await adb.shell(`
if [ -f '${targetFinal}' ]; then
  mv '${targetFinal}' '${targetPrev}' 2>/dev/null || true
fi
mv '${targetNew}' '${targetFinal}' && sync
`)
    if (swapRes.exitCode !== 0) {
      throw new Error(`Atomic slot swap failed: ${swapRes.stdout.trim()}`)
    }

    if (copyStandby) {
      const standbyFinal = `/opt3/musicOS/rootfs-${standbySlot}.ext4`
      const standbyNew = `/opt3/musicOS/rootfs-${standbySlot}.ext4.new`
      options.onProgress?.({
        phase: 'write',
        message: `Copying verified rootfs to standby Slot ${standbySlot.toUpperCase()}…`,
      })
      log(`Copying ${targetFinal} -> ${standbyFinal} as standby slot…`)
      const cpRes = await adb.shell(
        `cp '${targetFinal}' '${standbyNew}' && sync`
      )
      if (cpRes.exitCode !== 0) {
        throw new Error(`Failed copying standby slot: ${cpRes.stdout.trim()}`)
      }
      const sbMd5 = await deviceMd5(adb, standbyNew)
      if (sbMd5 !== rootfs.uncompressedMd5) {
        await safeRm(adb, standbyNew)
        throw new Error(`Standby slot MD5 mismatch (${sbMd5} != ${rootfs.uncompressedMd5})`)
      }
      await adb.shell(`mv '${standbyNew}' '${standbyFinal}' && sync`)
      log(`Standby Slot ${standbySlot.toUpperCase()} verified (md5=${sbMd5}).`)
    }

    if (setDefaultSlot) {
      const defRes = await adb.shell(`
echo ${targetSlot} > /contents/musicOS/boot.default
busybox rm -f /contents/musicOS/boot.once 2>/dev/null || rm /contents/musicOS/boot.once 2>/dev/null || true
sync
`)
      if (defRes.exitCode !== 0) {
        throw new Error(`Failed writing /contents/musicOS/boot.default: ${defRes.stdout.trim()}`)
      }
      log(`Set default boot slot to Slot ${targetSlot.toUpperCase()}.`)
    }
  } finally {
    options.onProgress?.({ phase: 'cleanup', message: 'Cleaning up temporary staging files…' })
    if (canOnDeviceGunzip) {
      await safeRm(adb, stageGz)
    }
    await adb.shell('sync || true')
  }

  options.onProgress?.({
    phase: 'done',
    message: `Rootfs installed to Slot ${targetSlot.toUpperCase()} and verified.`,
  })
}

export async function enablePersistentStockAdb(adb: AdbUsbConnection): Promise<void> {
  const res = await adb.shell('/system/vendor/sony/bin/AdbEnabler && sync')
  if (res.exitCode !== 0) {
    throw new Error(`AdbEnabler failed: ${res.stdout.trim()}`)
  }
}

export async function rebootWalkman(adb: AdbUsbConnection, env: WalkmanEnv): Promise<void> {
  try {
    if (env === 'musicos') {
      await adb.shell('sync && (musicos-shutdown reboot || reboot)')
    } else {
      await adb.shell('sync && reboot')
    }
  } catch {
    // Reboot drops USB immediately; transport disconnect is expected.
  }
}

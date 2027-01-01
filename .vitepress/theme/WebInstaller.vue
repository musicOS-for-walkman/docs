<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import {
  inspectP8Image,
  md5Hex,
  sha256Hex,
  type OverlayFileInput,
  type P8InspectResult,
  type P8PatchResult,
} from './p8/p8Patcher'
import {
  AdbUsbConnection,
  isFileSystemAccessSupported,
  isWebUsbSupported,
  requestWalkmanAdbDevice,
} from './webadb/adbTransport'
import {
  backupWalkman,
  enablePersistentStockAdb,
  flashP8ImageOverAdb,
  flashRootfsOverAdb,
  inspectRootfsFile,
  patchP8Locally,
  probeWalkman,
  pullVerifiedP8,
  rebootWalkman,
  type BackupMode,
  type BackupProgressEvent,
  type BackupResult,
  type FlashStepProgress,
  type FsDirectoryHandleLike,
  type InspectedRootfs,
  type RootfsSlot,
  type WalkmanDeviceInfo,
} from './webadb/walkmanOps'

interface OverlayManifestFile {
  src: string
  path: string
  mode: string
  size: number
  sha256: string
}

interface OverlayManifest {
  schema: number
  git_rev: string
  git_sha: string
  built_at: string
  common: OverlayManifestFile[]
  devices: Record<
    string,
    {
      name: string
      panel_w: number
      panel_h: number
      files: OverlayManifestFile[]
    }
  >
}

interface ReleaseAsset {
  name: string
  size: number
  downloadUrl: string
  githubUrl: string
}

interface OnlineRelease {
  tag: string
  name: string
  publishedAt: string
  prerelease: boolean
  htmlUrl: string
  assets: ReleaseAsset[]
}

const props = withDefaults(defineProps<{ lang?: 'en' | 'zh' }>(), {
  lang: 'en',
})
const isZh = computed(() => props.lang === 'zh')

// Browser capabilities (initialized in onMounted for VitePress SSG safety)
const webUsbOk = ref(true)
const fsAccessOk = ref(true)
const secureContextOk = ref(true)

// Overlay manifest for Step 3 (p8)
const overlayManifest = ref<OverlayManifest | null>(null)
const overlayManifestError = ref('')
const overlayCache = new Map<string, OverlayFileInput[]>()

// Online releases for Step 4 (rootfs)
const onlineReleases = ref<OnlineRelease[]>([])
const selectedReleaseTag = ref('')
const loadingReleases = ref(false)
const downloadingRelease = ref(false)
const releaseDownloadPct = ref(0)
const releaseError = ref('')

// Connection & device state (Step 1)
let adbConn: AdbUsbConnection | null = null
const connecting = ref(false)
const connected = ref(false)
const connectError = ref('')
const deviceInfo = ref<WalkmanDeviceInfo | null>(null)
const manualModel = ref<'zx300a' | 'wm1a'>('zx300a')
const enablingPersistAdb = ref(false)
const persistAdbMsg = ref('')

// Backup state (Step 2)
const backupMode = ref<BackupMode>('full')
const backingUp = ref(false)
const backupProgress = ref<BackupProgressEvent | null>(null)
const backupResult = ref<BackupResult | null>(null)
const backupError = ref('')
const hasExistingBackupAck = ref(false)
let backupAbort: AbortController | null = null

// p8 initrd state (Step 3)
const readingP8 = ref(false)
const p8ReadPct = ref(0)
const p8RawBytes = ref<Uint8Array | null>(null)
const p8RawMd5 = ref('')
const p8Inspect = ref<P8InspectResult | null>(null)
const p8PatchResult = ref<P8PatchResult | null>(null)
const p8Patching = ref(false)
const p8Flashing = ref(false)
const p8FlashProgress = ref<FlashStepProgress | null>(null)
const p8FlashedOk = ref(false)
const p8Error = ref('')
const restoreStockFile = ref<File | null>(null)
const restoreStockError = ref('')
const restoreStockOk = ref(false)

// Rootfs state (Step 4)
const rootfsDragging = ref(false)
const rootfsInspecting = ref(false)
const rootfsInspectPct = ref(0)
const rootfsInfo = ref<InspectedRootfs | null>(null)
const expectedSha256 = ref('')
const targetSlot = ref<RootfsSlot>('a')
const alsoCopyStandby = ref(true)
const setDefaultSlot = ref(true)
const rootfsFlashing = ref(false)
const rootfsFlashProgress = ref<FlashStepProgress | null>(null)
const rootfsFlashedOk = ref(false)
const rootfsError = ref('')

// Reboot & activity log (Step 5)
const rebooting = ref(false)
const rebootSent = ref(false)
const logs = ref<string[]>([])
const copiedLog = ref(false)

// Wizard navigation state
type StepId = 1 | 2 | 3 | 4 | 5
const currentStep = ref<StepId>(1)

const isBusy = computed(
  () =>
    connecting.value ||
    backingUp.value ||
    readingP8.value ||
    p8Patching.value ||
    p8Flashing.value ||
    downloadingRelease.value ||
    rootfsInspecting.value ||
    rootfsFlashing.value ||
    rebooting.value
)

const stepDone = computed<Record<StepId, boolean>>(() => ({
  1: connected.value && Boolean(deviceInfo.value?.isRoot),
  2: Boolean(backupResult.value) || hasExistingBackupAck.value,
  3: p8FlashedOk.value || p8Inspect.value?.state === 'musicos',
  4: rootfsFlashedOk.value || Boolean(deviceInfo.value?.slotASize || deviceInfo.value?.slotBSize),
  5: rebootSent.value,
}))

const wizardSteps = computed(() => [
  {
    id: 1 as StepId,
    short: isZh.value ? '连接设备' : 'Connect',
    done: stepDone.value[1],
  },
  {
    id: 2 as StepId,
    short: isZh.value ? '备份固件' : 'Backup',
    done: stepDone.value[2],
  },
  {
    id: 3 as StepId,
    short: isZh.value ? '引导补丁' : 'initrd (p8)',
    done: stepDone.value[3],
  },
  {
    id: 4 as StepId,
    short: isZh.value ? '写入系统' : 'Rootfs',
    done: stepDone.value[4],
  },
  {
    id: 5 as StepId,
    short: isZh.value ? '重启完成' : 'Reboot',
    done: stepDone.value[5],
  },
])

function goToStep(step: StepId) {
  if (isBusy.value) return
  currentStep.value = step
}

function prevStep() {
  if (isBusy.value || currentStep.value <= 1) return
  currentStep.value = (currentStep.value - 1) as StepId
}

function nextStep() {
  if (isBusy.value || currentStep.value >= 5) return
  currentStep.value = (currentStep.value + 1) as StepId
}

function addLog(msg: string) {
  const ts = new Date().toTimeString().slice(0, 8)
  logs.value.push(`[${ts}] ${msg}`)
  if (logs.value.length > 400) logs.value.shift()
}

function formatBytes(n: number): string {
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(2)} GiB`
  if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${n} B`
}

function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return ''
  return `${(bps / 1048576).toFixed(2)} MB/s`
}

const activeModel = computed<'zx300a' | 'wm1a'>(() => {
  if (deviceInfo.value?.model === 'zx300a' || deviceInfo.value?.model === 'wm1a') {
    return deviceInfo.value.model
  }
  return manualModel.value
})

const canFlashP8 = computed(
  () =>
    connected.value &&
    Boolean(deviceInfo.value?.isRoot) &&
    Boolean(p8PatchResult.value) &&
    (Boolean(backupResult.value) || hasExistingBackupAck.value) &&
    !p8Flashing.value &&
    !backingUp.value &&
    !rootfsFlashing.value
)

const sha256CheckState = computed<'none' | 'match' | 'mismatch'>(() => {
  const exp = expectedSha256.value.trim().toLowerCase().split(/\s+/)[0]
  if (!exp || !rootfsInfo.value) return 'none'
  return exp === rootfsInfo.value.rawSha256 ? 'match' : 'mismatch'
})

const rootfsModelMismatch = computed(() => {
  if (!rootfsInfo.value || !deviceInfo.value) return false
  const hint = rootfsInfo.value.filenameModelHint
  return hint !== 'unknown' && hint !== activeModel.value
})

const p8ModelMismatch = computed(() => {
  if (!p8Inspect.value) return false
  const det = p8Inspect.value.detectedModel
  return det !== 'unknown' && det !== activeModel.value
})

const matchingReleaseAsset = computed<ReleaseAsset | null>(() => {
  const rel = onlineReleases.value.find((r) => r.tag === selectedReleaseTag.value)
  if (!rel) return null
  const m = activeModel.value
  return (
    rel.assets.find(
      (a) => a.name.toLowerCase().includes(m) && (a.name.endsWith('.ext4.gz') || a.name.endsWith('.ext4'))
    ) || null
  )
})

const matchingReleaseShaAsset = computed<ReleaseAsset | null>(() => {
  const rel = onlineReleases.value.find((r) => r.tag === selectedReleaseTag.value)
  if (!rel) return null
  return rel.assets.find((a) => a.name === 'SHA256SUMS.txt') || null
})

const backupOverallPct = computed(() => {
  if (!backupProgress.value || !backupProgress.value.overallTotal) return 0
  return Math.min(
    100,
    Math.round((backupProgress.value.overallTransferred / backupProgress.value.overallTotal) * 100)
  )
})

const p8PushPct = computed(() => {
  const p = p8FlashProgress.value
  if (!p) return 0
  if (p.phase === 'done') return 100
  if (p.phase === 'verify-target' || p.phase === 'cleanup') return 92
  if (p.phase === 'write') return 78
  if (p.phase === 'verify-stage') return 68
  if (p.phase === 'push' && p.totalBytes) {
    return 10 + Math.round(((p.transferredBytes || 0) / p.totalBytes) * 55)
  }
  return 5
})

const rootfsPushPct = computed(() => {
  const p = rootfsFlashProgress.value
  if (!p) return 0
  if (p.phase === 'done') return 100
  if (p.phase === 'cleanup') return 96
  if (p.phase === 'verify-target') return 88
  if (p.phase === 'write') return 72
  if (p.phase === 'verify-stage') return 62
  if (p.phase === 'push' && p.totalBytes) {
    return 10 + Math.round(((p.transferredBytes || 0) / p.totalBytes) * 50)
  }
  return 5
})

const t = computed(() =>
  isZh.value
    ? {
        privacyTitle: '100% 浏览器本地直连（WebUSB）— 绝不上传任何备份或固件',
        privacyBody:
          '本安装器直接在浏览器中通过 WebUSB 与 Walkman 的 Root ADB 通信。备份镜像直接流式写入你的本机磁盘，initrd 补丁在浏览器内存中完成，绝不上传至任何服务器。注意：WebUSB 适用于可进入 Root ADB（含原厂 diag 模式）的日常安装与升级；若设备完全无法开机，仍需通过 MediaTek Preloader（flash_tool）救砖。',
        capWebUsb: 'WebUSB',
        capFs: '目录流式写入',
        capHttps: '安全上下文',
        supported: '支持',
        unsupported: '不支持',
        browserWarn:
          '当前浏览器不支持 WebUSB。请使用桌面端 Chromium 内核浏览器（Chrome、Edge、Brave 或 Chromium）通过 HTTPS 或 localhost 打开本页。',
        prepSummary: '连接前准备：进入原厂 diag 模式与系统权限',
        step1Title: '1. 连接 Walkman（WebUSB Root ADB）',
        step2Title: '2. 抓取并校验设备备份',
        step3Title: '3. 在线打补丁并写入 initrd（p8 / bootui）',
        step4Title: '4. 写入 musicOS Rootfs（p27 A/B 槽位）',
        step5Title: '5. 重启进入 musicOS',
        connectBtn: '连接 Walkman',
        connectingBtn: '正在握手并读取设备信息…',
        disconnectBtn: '断开连接',
        refreshBtn: '刷新状态',
        enablePersistAdb: '在正常原厂系统中持久化开启 ADB（AdbEnabler）',
        persistAdbDone: '已开启持久化原厂 ADB（重启回原厂系统后仍可直接连接）',
        modeFull: '完整固件区备份（约 2.3 GiB，强烈推荐）',
        modeFullDesc:
          '流式保存 boot0、boot1、disk_head、disk_tail 与全部 p1..p28（不含 p29 音乐区）+ manifest.json，目录结构 100% 兼容 verify.sh 与 restore.sh。',
        modeEssential: '精简关键分区备份（约 55 MiB）',
        modeEssentialDesc:
          '仅备份单机校准区（pro_info、nvram、seccfg、nvp）与引导链（boot0/1、disk_head、ebr1、uboot、bootimg、recovery、misc）。',
        startBackupBtn: '选择保存目录并开始备份',
        startEssentialDlBtn: '开始精简备份（内存暂存）',
        cancelBtn: '取消',
        skipBackupAck: '我已为这台设备完成过离线校验通过的完整备份（解锁写入 p8）',
        readP8Btn: '从设备读取当前 p8（16 MiB）',
        patchP8Btn: '在浏览器本地生成 bootui 补丁镜像',
        flashP8Btn: '写入补丁 initrd 到设备（p8）',
        dlStockP8: '下载原厂 bootimg.img',
        dlPatchedP8: '下载 16 MiB 补丁镜像',
        restoreP8Summary: '高级：从本地备份文件恢复原厂 bootimg.img（卸载 bootui）',
        restoreP8Btn: '将选中的 16 MiB bootimg.img 写回 p8',
        rootfsDropTitle: '点击选择或拖放 rootfs-a.ext4.gz / .ext4（可一并拖入 .sha256）',
        rootfsDropSub:
          '支持从 GitHub Releases 或 GitHub Actions（rootfs.yml）下载的对应机型镜像，本地校验 ext4 与 Linux 3.10 兼容性',
        onlineReleaseTitle: '或直接在线拉取官方 Release Rootfs',
        onlineReleaseBtn: '下载并校验此版本 Rootfs',
        noOnlineRelease:
          '当前尚无可直接在线拉取的正式 GitHub Release（或本地预览环境未启用 Pages 代理），请从上方链接下载 CI 构建产物后拖入下方区域。',
        shaInputLabel: '可选：预期 SHA-256（核对压缩包完整性）',
        slotLabel: '目标写入槽位（p27 /opt3/musicOS/）',
        copyStandby: '同时复制一份到备用槽（首次安装推荐，双槽热备）',
        setDefault: '设为默认启动槽（写入 /contents/musicOS/boot.default）',
        flashRootfsBtn: '写入 Rootfs 到槽位',
        rebootBtn: '立即重启 Walkman',
        logSummary: '操作与传输日志',
        copyLog: '复制日志',
        copied: '已复制',
      }
    : {
        privacyTitle: '100% Local In-Browser over WebUSB — Zero Server Uploads',
        privacyBody:
          'This installer talks directly to your Walkman over WebUSB Root ADB inside your browser. Backups stream straight to your local disk and initrd patching runs locally in memory — nothing is ever uploaded. Note: WebUSB covers normal installation and updates over Root ADB (including stock diag mode); MediaTek Preloader (flash_tool) remains the hardware recovery path if the player cannot boot.',
        capWebUsb: 'WebUSB',
        capFs: 'Direct Folder Streaming',
        capHttps: 'Secure Context',
        supported: 'Supported',
        unsupported: 'Unavailable',
        browserWarn:
          'WebUSB is not available in this browser. Open this page over HTTPS (or localhost) in a desktop Chromium-based browser (Chrome, Edge, Brave, or Chromium).',
        prepSummary: 'Prerequisites: Entering Stock diag Mode & USB Permissions',
        step1Title: '1. Connect Walkman (WebUSB Root ADB)',
        step2Title: '2. Back Up & Verify Device Firmware',
        step3Title: '3. Patch & Write initrd (p8 / bootui)',
        step4Title: '4. Install musicOS Rootfs (p27 A/B Slot)',
        step5Title: '5. Reboot into musicOS',
        connectBtn: 'Connect Walkman',
        connectingBtn: 'Handshaking & probing device…',
        disconnectBtn: 'Disconnect',
        refreshBtn: 'Refresh',
        enablePersistAdb: 'Enable Persistent ADB in Stock OS (AdbEnabler)',
        persistAdbDone: 'Persistent stock ADB enabled (survives reboot into normal stock OS)',
        modeFull: 'Full Firmware Backup (~2.3 GiB, Strongly Recommended)',
        modeFullDesc:
          'Streams boot0, boot1, disk_head, disk_tail, and all p1..p28 (skips p29 music) + manifest.json directly to a local folder. 100% compatible with verify.sh and restore.sh.',
        modeEssential: 'Essential Calibration & Boot Backup (~55 MiB)',
        modeEssentialDesc:
          'Backs up device-unique partitions (pro_info, nvram, seccfg, nvp) plus boot chain (boot0/1, disk_head, ebr1, uboot, bootimg, recovery, misc).',
        startBackupBtn: 'Choose Backup Folder & Start Backup',
        startEssentialDlBtn: 'Start Essential Backup (In-Memory)',
        cancelBtn: 'Cancel',
        skipBackupAck:
          'I already have a verified full backup for this exact Walkman (unlock p8 write)',
        readP8Btn: 'Read Current p8 from Device (16 MiB)',
        patchP8Btn: 'Generate Patched bootui initrd Locally',
        flashP8Btn: 'Write Patched initrd to Walkman (p8)',
        dlStockP8: 'Download Original bootimg.img',
        dlPatchedP8: 'Download 16 MiB Patched Image',
        restoreP8Summary: 'Advanced: Restore Original Stock bootimg.img (Remove bootui)',
        restoreP8Btn: 'Flash Selected 16 MiB bootimg.img to p8',
        rootfsDropTitle: 'Click to choose or drop rootfs-a.ext4.gz / .ext4 (plus optional .sha256)',
        rootfsDropSub:
          'Accepts device-matched rootfs builds from GitHub Releases or GitHub Actions (rootfs.yml); validates ext4 superblock & Linux 3.10 feature flags locally',
        onlineReleaseTitle: 'Or Fetch an Official Release Rootfs Directly',
        onlineReleaseBtn: 'Download & Verify Release Rootfs',
        noOnlineRelease:
          'No published official GitHub Release rootfs is available via same-origin proxy yet (or running in local VitePress dev mode). Download a CI rootfs artifact from the links above and drop it below.',
        shaInputLabel: 'Optional: Expected SHA-256 (verified against archive)',
        slotLabel: 'Target Slot (p27 /opt3/musicOS/)',
        copyStandby: 'Also copy to standby slot (recommended for first install)',
        setDefault: 'Set as default boot slot (/contents/musicOS/boot.default)',
        flashRootfsBtn: 'Write Rootfs to Slot',
        rebootBtn: 'Reboot Walkman Now',
        logSummary: 'Live Activity & Transfer Log',
        copyLog: 'Copy Log',
        copied: 'Copied',
      }
)

onMounted(async () => {
  webUsbOk.value = isWebUsbSupported()
  fsAccessOk.value = isFileSystemAccessSupported()
  secureContextOk.value = typeof window !== 'undefined' ? window.isSecureContext : true
  if (!fsAccessOk.value) {
    backupMode.value = 'essential'
  }

  // Load p8 initrd overlay manifest
  try {
    const resp = await fetch('/p8-overlay/manifest.json', { cache: 'no-cache' })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    overlayManifest.value = (await resp.json()) as OverlayManifest
  } catch (err) {
    overlayManifestError.value =
      err instanceof Error ? err.message : 'Failed to load /p8-overlay/manifest.json'
  }

  // Probe optional same-origin release listing (available on Cloudflare Pages)
  loadingReleases.value = true
  try {
    const resp = await fetch('/api/musicos-releases', { cache: 'no-cache' })
    if (resp.ok) {
      const data = (await resp.json()) as { releases?: OnlineRelease[] }
      onlineReleases.value = data.releases || []
      if (onlineReleases.value.length > 0) {
        selectedReleaseTag.value = onlineReleases.value[0].tag
      }
    }
  } catch {
    // Expected in local vitepress dev without Pages Functions
  } finally {
    loadingReleases.value = false
  }
})

onBeforeUnmount(() => {
  backupAbort?.abort()
  if (adbConn) {
    void adbConn.close()
    adbConn = null
  }
})

function triggerDownload(bytes: Uint8Array, name: string) {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const blob = new Blob([copy.buffer], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

function formatUsbError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err)
  if (raw.includes('No device selected') || raw.includes('NotFoundError')) {
    return isZh.value ? '未选择 USB 设备。' : 'No USB device selected.'
  }
  if (raw.includes('Unable to claim interface') || raw.includes('busy') || raw.includes('NetworkError')) {
    return isZh.value
      ? `无法占用 ADB USB 接口（${raw}）。请先在终端执行 adb kill-server 释放本机占用，并确认已配置 Linux udev 规则（054c）或 Windows WinUSB 驱动。`
      : `Unable to claim ADB USB interface (${raw}). Run "adb kill-server" first to release the device, and verify Linux udev rules (054c) or Windows WinUSB driver.`
  }
  if (raw.includes('Access denied') || raw.includes('SecurityError')) {
    return isZh.value
      ? `USB 访问被系统拒绝（${raw}）。Linux 请添加 054c udev 规则并重新插拔；Windows 请通过 Zadig 为 ADB Interface 安装 WinUSB 驱动。`
      : `USB permission denied (${raw}). On Linux, install the 054c udev rule and replug; on Windows, bind WinUSB to the ADB Interface using Zadig.`
  }
  return raw
}

async function refreshDeviceInfo() {
  if (!adbConn || !adbConn.isOpen) return
  const info = await probeWalkman(adbConn)
  deviceInfo.value = info
  if (info.model === 'zx300a' || info.model === 'wm1a') {
    manualModel.value = info.model
  }
  // Auto-select safe target slot: if running musicOS, pick the INACTIVE slot!
  if (info.activeSlot === 'a') {
    targetSlot.value = 'b'
    alsoCopyStandby.value = false
  } else if (info.activeSlot === 'b') {
    targetSlot.value = 'a'
    alsoCopyStandby.value = false
  } else {
    targetSlot.value = 'a'
    alsoCopyStandby.value = info.slotASize === null && info.slotBSize === null
  }
  addLog(
    `Connected: ${info.modelLabel} (${info.env}, serial=${info.serial || 'unknown'}, uid=${info.uid}, p1..p${info.partitions.length})`
  )
}

async function connectDevice() {
  connectError.value = ''
  persistAdbMsg.value = ''
  rebootSent.value = false
  connecting.value = true
  try {
    if (adbConn) {
      await adbConn.close()
      adbConn = null
    }
    const usbDev = await requestWalkmanAdbDevice()
    addLog(
      `Selected USB device ${usbDev.vendorId.toString(16).padStart(4, '0')}:${usbDev.productId
        .toString(16)
        .padStart(4, '0')} (${usbDev.productName || 'Walkman'})`
    )
    const conn = new AdbUsbConnection(usbDev)
    conn.onDisconnect((err) => {
      addLog(`USB disconnected: ${err.message}`)
      connected.value = false
      adbConn = null
    })
    const banner = await conn.connect()
    adbConn = conn
    connected.value = true
    addLog(`ADB handshake OK (maxPayload=${conn.maxPayload}, banner="${banner}")`)
    await refreshDeviceInfo()
  } catch (err) {
    connectError.value = formatUsbError(err)
    addLog(`Connect failed: ${connectError.value}`)
    connected.value = false
  } finally {
    connecting.value = false
  }
}

async function disconnectDevice() {
  backupAbort?.abort()
  if (adbConn) {
    await adbConn.close()
    adbConn = null
  }
  connected.value = false
  deviceInfo.value = null
  addLog('Disconnected from Walkman.')
}

async function runAdbEnabler() {
  if (!adbConn || !deviceInfo.value) return
  enablingPersistAdb.value = true
  persistAdbMsg.value = ''
  try {
    await enablePersistentStockAdb(adbConn)
    persistAdbMsg.value = t.value.persistAdbDone
    addLog('Ran /system/vendor/sony/bin/AdbEnabler successfully.')
    await refreshDeviceInfo()
  } catch (err) {
    connectError.value = err instanceof Error ? err.message : String(err)
  } finally {
    enablingPersistAdb.value = false
  }
}

async function startBackup() {
  if (!adbConn || !deviceInfo.value) return
  backupError.value = ''
  backupResult.value = null
  backupProgress.value = null

  let dirHandle: FsDirectoryHandleLike | null = null
  if (fsAccessOk.value) {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (opts?: { mode?: string }) => Promise<FsDirectoryHandleLike>
        }
      ).showDirectoryPicker
      dirHandle = await picker({ mode: 'readwrite' })
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (msg.includes('AbortError') || msg.includes('aborted')) return
      backupError.value = msg
      return
    }
  } else if (backupMode.value === 'full') {
    backupError.value = isZh.value
      ? '当前浏览器不支持 showDirectoryPicker，无法流式写入 2.3 GiB 完整备份，请改选精简备份或换用桌面端 Chrome / Edge。'
      : 'This browser lacks showDirectoryPicker required for streaming a 2.3 GiB full backup. Use desktop Chrome/Edge or select Essential Backup.'
    return
  }

  backingUp.value = true
  backupAbort = new AbortController()
  try {
    const res = await backupWalkman(adbConn, deviceInfo.value, {
      mode: backupMode.value,
      dirHandle,
      signal: backupAbort.signal,
      onProgress: (ev) => {
        backupProgress.value = ev
      },
      onLog: addLog,
    })
    backupResult.value = res
    // Reuse verified bootimg.img immediately for Step 3!
    if (res.bootimgBytes && res.bootimgMd5) {
      p8RawBytes.value = res.bootimgBytes
      p8RawMd5.value = res.bootimgMd5
      p8Inspect.value = await inspectP8Image(res.bootimgBytes)
      p8PatchResult.value = null
      p8FlashedOk.value = false
      addLog(`Reused verified bootimg.img from backup for Step 3 (state=${p8Inspect.value.state}).`)
    }
  } catch (err) {
    backupError.value = err instanceof Error ? err.message : String(err)
    addLog(`Backup error: ${backupError.value}`)
  } finally {
    backingUp.value = false
    backupAbort = null
  }
}

function cancelBackup() {
  backupAbort?.abort()
}

function downloadEssentialInMemory() {
  if (!backupResult.value?.inMemoryFiles) return
  // Download bootimg.img & manifest.json individually if folder API was unavailable.
  const boot = backupResult.value.inMemoryFiles.get('parts/bootimg.img')
  if (boot) triggerDownload(boot, 'bootimg.img')
  const man = backupResult.value.inMemoryFiles.get('manifest.json')
  if (man) triggerDownload(man, 'manifest.json')
}

async function fetchVerifiedOverlay(dev: 'zx300a' | 'wm1a'): Promise<OverlayFileInput[]> {
  const cached = overlayCache.get(dev)
  if (cached) return cached
  if (!overlayManifest.value || !overlayManifest.value.devices[dev]) {
    throw new Error(`Overlay manifest missing device "${dev}".`)
  }
  const specs = [...overlayManifest.value.common, ...overlayManifest.value.devices[dev].files]
  const loaded: OverlayFileInput[] = []
  for (const spec of specs) {
    const resp = await fetch(`/p8-overlay/${spec.src}`)
    if (!resp.ok) throw new Error(`Failed to fetch /p8-overlay/${spec.src} (HTTP ${resp.status})`)
    const data = new Uint8Array(await resp.arrayBuffer())
    const gotSha = await sha256Hex(data)
    if (gotSha !== spec.sha256) {
      throw new Error(
        `SHA-256 mismatch for ${spec.src}: expected ${spec.sha256.slice(0, 12)}, got ${gotSha.slice(0, 12)}`
      )
    }
    loaded.push({
      path: spec.path,
      mode: parseInt(spec.mode, 8),
      data,
    })
  }
  overlayCache.set(dev, loaded)
  return loaded
}

async function readP8FromDevice() {
  if (!adbConn) return
  p8Error.value = ''
  p8PatchResult.value = null
  p8FlashedOk.value = false
  readingP8.value = true
  p8ReadPct.value = 0
  try {
    addLog('Pulling /dev/block/mmcblk0p8 (16 MiB) for inspection…')
    const { rawBytes, md5, inspect } = await pullVerifiedP8(adbConn, (got, total) => {
      p8ReadPct.value = Math.min(100, Math.round((got / total) * 100))
    })
    p8RawBytes.value = rawBytes
    p8RawMd5.value = md5
    p8Inspect.value = inspect
    addLog(`Read p8 verified (md5=${md5}, state=${inspect.state}, detect=${inspect.detectedModelHint})`)
  } catch (err) {
    p8Error.value = err instanceof Error ? err.message : String(err)
    addLog(`Read p8 failed: ${p8Error.value}`)
  } finally {
    readingP8.value = false
  }
}

async function generatePatchedP8() {
  if (!p8RawBytes.value || !overlayManifest.value) return
  p8Error.value = ''
  p8PatchResult.value = null
  p8FlashedOk.value = false
  p8Patching.value = true
  try {
    const dev = activeModel.value
    const overlayFiles = await fetchVerifiedOverlay(dev)
    p8PatchResult.value = await patchP8Locally(p8RawBytes.value, overlayFiles)
    addLog(
      `Generated patched p8 for ${dev} locally (unpadded=${formatBytes(p8PatchResult.value.unpaddedSize)}, md5=${p8PatchResult.value.md5Padded16m})`
    )
  } catch (err) {
    p8Error.value = err instanceof Error ? err.message : String(err)
    addLog(`Local p8 patch failed: ${p8Error.value}`)
  } finally {
    p8Patching.value = false
  }
}

async function writePatchedP8ToDevice() {
  if (!adbConn || !p8PatchResult.value) return
  p8Error.value = ''
  p8Flashing.value = true
  p8FlashedOk.value = false
  p8FlashProgress.value = null
  try {
    await flashP8ImageOverAdb(
      adbConn,
      p8PatchResult.value.padded16mImage,
      p8PatchResult.value.md5Padded16m,
      {
        onProgress: (p) => {
          p8FlashProgress.value = p
        },
        onLog: addLog,
      }
    )
    p8FlashedOk.value = true
  } catch (err) {
    p8Error.value = err instanceof Error ? err.message : String(err)
    addLog(`p8 write failed: ${p8Error.value}`)
  } finally {
    p8Flashing.value = false
  }
}

function onRestoreStockFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  restoreStockFile.value = input.files?.[0] || null
  restoreStockError.value = ''
  restoreStockOk.value = false
}

async function writeStockP8Restore() {
  if (!adbConn || !restoreStockFile.value) return
  restoreStockError.value = ''
  restoreStockOk.value = false
  p8Flashing.value = true
  p8FlashProgress.value = null
  try {
    const bytes = new Uint8Array(await restoreStockFile.value.arrayBuffer())
    if (bytes.byteLength !== 16 * 1024 * 1024) {
      throw new Error(
        isZh.value
          ? `原厂 bootimg.img 必须严格为 16 MiB（当前为 ${formatBytes(bytes.byteLength)}）。`
          : `Stock bootimg.img must be exactly 16 MiB (got ${formatBytes(bytes.byteLength)}).`
      )
    }
    const insp = await inspectP8Image(bytes)
    addLog(`Restoring stock p8 (${restoreStockFile.value.name}, state=${insp.state})…`)
    await flashP8ImageOverAdb(adbConn, bytes, md5Hex(bytes), {
      onProgress: (p) => {
        p8FlashProgress.value = p
      },
      onLog: addLog,
    })
    restoreStockOk.value = true
  } catch (err) {
    restoreStockError.value = err instanceof Error ? err.message : String(err)
    addLog(`Stock p8 restore failed: ${restoreStockError.value}`)
  } finally {
    p8Flashing.value = false
  }
}

async function handleRootfsFiles(fileList: FileList | File[]) {
  const files = Array.from(fileList)
  if (files.length === 0) return

  // If user dropped a .sha256 companion file alongside the rootfs, parse it automatically!
  const shaFile = files.find((f) => f.name.endsWith('.sha256') || f.name === 'SHA256SUMS.txt')
  const imgFile = files.find((f) => f !== shaFile) || files[0]

  if (shaFile) {
    const text = await shaFile.text()
    const matchLine = text
      .split(/\r?\n/)
      .find((l) => l.includes(imgFile.name)) || text.split(/\r?\n/)[0]
    const hex = /\b([0-9a-fA-F]{64})\b/.exec(matchLine || '')?.[1]
    if (hex) expectedSha256.value = hex.toLowerCase()
  }

  if (imgFile === shaFile) return

  rootfsError.value = ''
  rootfsInfo.value = null
  rootfsFlashedOk.value = false
  rootfsInspecting.value = true
  rootfsInspectPct.value = 0

  try {
    if (imgFile.size > 260 * 1024 * 1024) {
      throw new Error(
        isZh.value
          ? '文件超过 260 MiB，请确认你选择的是 musicOS rootfs 镜像（.ext4.gz 约 35–60 MiB 或 .ext4 128 MiB）。'
          : 'File exceeds 260 MiB. Select a musicOS rootfs image (~35–60 MiB .ext4.gz or 128 MiB .ext4).'
      )
    }
    const bytes = new Uint8Array(await imgFile.arrayBuffer())
    const info = await inspectRootfsFile(imgFile.name, bytes, (pct) => {
      rootfsInspectPct.value = pct
    })
    rootfsInfo.value = info
    addLog(
      `Inspected rootfs ${info.fileName}: compressed=${info.compressed}, ext4=${info.ext4.valid ? 'OK' : 'INVALID'}, uncompressed=${formatBytes(info.uncompressedBytes)}, md5=${info.uncompressedMd5}`
    )
    if (!info.ext4.valid) {
      rootfsError.value = info.ext4.error || 'Invalid ext4 image'
    }
  } catch (err) {
    rootfsError.value = err instanceof Error ? err.message : String(err)
  } finally {
    rootfsInspecting.value = false
  }
}

function onRootfsFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  if (input.files) void handleRootfsFiles(input.files)
}

function onRootfsDrop(ev: DragEvent) {
  rootfsDragging.value = false
  if (ev.dataTransfer?.files) void handleRootfsFiles(ev.dataTransfer.files)
}

async function downloadOnlineRelease() {
  const asset = matchingReleaseAsset.value
  if (!asset) return
  releaseError.value = ''
  rootfsError.value = ''
  rootfsInfo.value = null
  rootfsFlashedOk.value = false
  downloadingRelease.value = true
  releaseDownloadPct.value = 0

  try {
    // 1. Fetch SHA256SUMS.txt if present
    if (matchingReleaseShaAsset.value) {
      const shaResp = await fetch(matchingReleaseShaAsset.value.downloadUrl)
      if (shaResp.ok) {
        const text = await shaResp.text()
        const line = text.split(/\r?\n/).find((l) => l.includes(asset.name))
        const hex = /\b([0-9a-fA-F]{64})\b/.exec(line || '')?.[1]
        if (hex) expectedSha256.value = hex.toLowerCase()
      }
    }

    // 2. Stream-download the rootfs asset with progress
    addLog(`Downloading ${asset.name} (${formatBytes(asset.size)})…`)
    const resp = await fetch(asset.downloadUrl)
    if (!resp.ok || !resp.body) {
      throw new Error(`HTTP ${resp.status} while downloading ${asset.name}`)
    }
    const total = Number(resp.headers.get('Content-Length')) || asset.size || 0
    const reader = resp.body.getReader()
    const chunks: Uint8Array[] = []
    let received = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      if (value) {
        chunks.push(value)
        received += value.byteLength
        if (total > 0) {
          releaseDownloadPct.value = Math.min(100, Math.round((received / total) * 100))
        }
      }
    }
    const merged = new Uint8Array(received)
    let off = 0
    for (const c of chunks) {
      merged.set(c, off)
      off += c.byteLength
    }

    rootfsInspecting.value = true
    const info = await inspectRootfsFile(asset.name, merged, (pct) => {
      rootfsInspectPct.value = pct
    })
    rootfsInfo.value = info
    if (!info.ext4.valid) {
      rootfsError.value = info.ext4.error || 'Invalid ext4 image'
    } else if (sha256CheckState.value === 'mismatch') {
      rootfsError.value = isZh.value
        ? '下载的 Rootfs SHA-256 与 SHA256SUMS.txt 不匹配，已中止！'
        : 'Downloaded rootfs SHA-256 does not match SHA256SUMS.txt!'
    }
    addLog(`Downloaded & inspected ${asset.name} (sha256=${info.rawSha256.slice(0, 16)}…)`)
  } catch (err) {
    releaseError.value = err instanceof Error ? err.message : String(err)
  } finally {
    downloadingRelease.value = false
    rootfsInspecting.value = false
  }
}

async function writeRootfsToDevice() {
  if (!adbConn || !deviceInfo.value || !rootfsInfo.value) return
  if (sha256CheckState.value === 'mismatch') {
    rootfsError.value = isZh.value
      ? 'SHA-256 校验不匹配，拒绝写入设备！'
      : 'SHA-256 mismatch — refusing to flash!'
    return
  }
  rootfsError.value = ''
  rootfsFlashing.value = true
  rootfsFlashedOk.value = false
  rootfsFlashProgress.value = null
  try {
    await flashRootfsOverAdb(adbConn, {
      rootfs: rootfsInfo.value,
      targetSlot: targetSlot.value,
      alsoCopyStandby: alsoCopyStandby.value,
      setDefaultSlot: setDefaultSlot.value,
      deviceInfo: deviceInfo.value,
      onProgress: (p) => {
        rootfsFlashProgress.value = p
      },
      onLog: addLog,
    })
    rootfsFlashedOk.value = true
    await refreshDeviceInfo()
  } catch (err) {
    rootfsError.value = err instanceof Error ? err.message : String(err)
    addLog(`Rootfs flash failed: ${rootfsError.value}`)
  } finally {
    rootfsFlashing.value = false
  }
}

async function doReboot() {
  if (!adbConn || !deviceInfo.value) return
  rebooting.value = true
  try {
    addLog('Sending reboot command to Walkman…')
    await rebootWalkman(adbConn, deviceInfo.value.env)
    rebootSent.value = true
    await disconnectDevice()
  } finally {
    rebooting.value = false
  }
}

async function copyLogs() {
  try {
    await navigator.clipboard.writeText(logs.value.join('\n'))
    copiedLog.value = true
    setTimeout(() => {
      copiedLog.value = false
    }, 1800)
  } catch {
    // ignore
  }
}
</script>

<template>
  <div class="wi-root">
    <!-- Compact Top Status & Capability Strip -->
    <div class="wi-topbar">
      <div class="wi-topbar-left">
        <span class="wi-local-tag">
          🔒 {{ isZh ? '100% 本地 WebUSB 处理 · 绝不上传镜像' : '100% Local WebUSB · Zero Uploads' }}
        </span>
        <span v-if="connected && deviceInfo" class="wi-pill" :class="deviceInfo.isRoot ? 'ok' : 'warn'">
          {{ deviceInfo.modelLabel }} · {{ deviceInfo.env }} · uid={{ deviceInfo.uid }}
        </span>
        <span v-else class="wi-pill neutral">
          {{ isZh ? '未连接设备' : 'Not Connected' }}
        </span>
      </div>
      <div class="wi-caps">
        <span class="wi-pill" :class="webUsbOk ? 'ok' : 'bad'">
          {{ t.capWebUsb }} {{ webUsbOk ? '✓' : '✗' }}
        </span>
        <span class="wi-pill" :class="fsAccessOk ? 'ok' : 'warn'">
          {{ t.capFs }} {{ fsAccessOk ? '✓' : '—' }}
        </span>
        <span class="wi-pill" :class="secureContextOk ? 'ok' : 'bad'">
          {{ t.capHttps }} {{ secureContextOk ? '✓' : '✗' }}
        </span>
        <button
          v-if="connected"
          type="button"
          class="wi-btn secondary xs"
          :disabled="isBusy"
          @click="disconnectDevice"
        >
          {{ t.disconnectBtn }}
        </button>
      </div>
    </div>

    <div v-if="!webUsbOk || !secureContextOk" class="wi-error">
      {{ t.browserWarn }}
    </div>

    <!-- Wizard Stepper Progress Bar -->
    <nav class="wi-stepper" :aria-label="isZh ? '安装向导步骤' : 'Installation Wizard Steps'">
      <ol class="wi-stepper-list">
        <li
          v-for="step in wizardSteps"
          :key="step.id"
          class="wi-stepper-item"
          :class="{
            'seg-done': step.done && step.id < 5,
            'seg-passed': !step.done && step.id < currentStep && step.id < 5,
          }"
        >
          <button
            type="button"
            class="wi-step-node"
            :class="{
              active: currentStep === step.id,
              done: step.done && currentStep !== step.id,
              'active-done': step.done && currentStep === step.id,
            }"
            :aria-current="currentStep === step.id ? 'step' : undefined"
            :disabled="isBusy"
            @click="goToStep(step.id)"
          >
            <span class="wi-step-circle">
              {{ step.done ? '✓' : step.id }}
            </span>
            <span class="wi-step-label">{{ step.short }}</span>
          </button>
        </li>
      </ol>
    </nav>

    <!-- ACTIVE STEP PANEL -->
    <div class="wi-stage">
      <!-- STEP 1: CONNECT -->
      <section v-if="currentStep === 1" class="wi-card" :class="{ 'wi-card-done': stepDone[1] }">
        <div class="wi-step-header">
          <div class="wi-step-title">{{ t.step1Title }}</div>
          <span v-if="connected && deviceInfo?.isRoot" class="wi-badge ok">
            {{ isZh ? '已连接（Root）' : 'Connected (Root)' }}
          </span>
          <span v-else-if="connected" class="wi-badge warn">
            {{ isZh ? '非 Root' : 'Non-Root' }}
          </span>
        </div>

        <p class="wi-step-desc">
          {{
            isZh
              ? '将处于原厂 diag 模式或已装 musicOS 的 Walkman 通过 USB 连接电脑，点击下方按钮建立浏览器直连（需先执行 adb kill-server）。'
              : 'Plug in your Walkman in stock diag mode (or running musicOS) and click below to connect directly over WebUSB (stop any local adb server first).'
          }}
        </p>

        <div class="wi-btn-row">
          <button
            v-if="!connected"
            type="button"
            class="wi-btn primary"
            :disabled="!webUsbOk || !secureContextOk || connecting"
            @click="connectDevice"
          >
            {{ connecting ? t.connectingBtn : t.connectBtn }}
          </button>
          <template v-else>
            <button type="button" class="wi-btn secondary" :disabled="isBusy" @click="refreshDeviceInfo">
              {{ t.refreshBtn }}
            </button>
            <button type="button" class="wi-btn secondary" :disabled="isBusy" @click="disconnectDevice">
              {{ t.disconnectBtn }}
            </button>
          </template>
        </div>

        <div v-if="connectError" class="wi-error">{{ connectError }}</div>

        <div v-if="deviceInfo" class="wi-meta-grid">
          <div>
            <span class="wi-k">{{ isZh ? '机型' : 'Model' }}</span>
            <span class="wi-v">{{ deviceInfo.modelLabel }}</span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '当前运行模式' : 'Current Environment' }}</span>
            <span class="wi-v">
              <code v-if="deviceInfo.env === 'stock-diag'">Stock Sony (diag)</code>
              <code v-else-if="deviceInfo.env === 'stock'">Stock Sony</code>
              <code v-else-if="deviceInfo.env === 'musicos'">musicOS</code>
              <code v-else>Unknown</code>
            </span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '序列号' : 'Serial' }}</span>
            <span class="wi-v"><code>{{ deviceInfo.serial || 'unknown' }}</code></span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '固件 / 版本' : 'Firmware / Release' }}</span>
            <span class="wi-v"><code>{{ deviceInfo.firmware || '—' }}</code></span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? 'eMMC 容量 / 分区数' : 'eMMC / Partitions' }}</span>
            <span class="wi-v">
              <code>{{ formatBytes(deviceInfo.emmcBytes) }}</code> ({{ deviceInfo.partitions.length }})
            </span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? 'Root ADB 权限' : 'Root ADB' }}</span>
            <span class="wi-v">
              <code>uid={{ deviceInfo.uid }}</code>
              {{ deviceInfo.isRoot ? '✓' : '✗' }}
            </span>
          </div>
          <div class="wi-span-2">
            <span class="wi-k">{{ isZh ? 'musicOS A/B 槽位状态（p27 /opt3）' : 'musicOS A/B Slots (p27 /opt3)' }}</span>
            <span class="wi-v wi-slot-summary">
              <code>Slot A: {{ deviceInfo.slotASize ? formatBytes(deviceInfo.slotASize) : (isZh ? '未安装' : 'empty') }}{{ deviceInfo.activeSlot === 'a' ? ' [ACTIVE]' : '' }}</code>
              <code>Slot B: {{ deviceInfo.slotBSize ? formatBytes(deviceInfo.slotBSize) : (isZh ? '未安装' : 'empty') }}{{ deviceInfo.activeSlot === 'b' ? ' [ACTIVE]' : '' }}</code>
              <code>boot.default={{ deviceInfo.bootDefault || '—' }}</code>
            </span>
          </div>
        </div>

        <div v-if="deviceInfo && !deviceInfo.isRoot" class="wi-error">
          {{
            isZh
              ? '当前 ADB 不是 uid=0 (root)，无法读写分区。请按下方指引通过原厂 diag 模式进入 Root ADB。'
              : 'Current ADB session is not uid=0 (root). Enter stock diag mode as described below to obtain Root ADB.'
          }}
        </div>

        <div v-if="deviceInfo && deviceInfo.model === 'unknown'" class="wi-warn">
          <span>{{ isZh ? '未能自动识别机型，请手动确认：' : 'Could not auto-detect model; select manually:' }}</span>
          <div class="wi-inline-radios">
            <label><input type="radio" value="zx300a" v-model="manualModel" /> NW-ZX300A (480×800)</label>
            <label><input type="radio" value="wm1a" v-model="manualModel" /> NW-WM1A (480×854)</label>
          </div>
        </div>

        <div
          v-if="deviceInfo && deviceInfo.isRoot && deviceInfo.hasAdbEnabler && !deviceInfo.stockAdbPersistent"
          class="wi-sub-action"
        >
          <button
            type="button"
            class="wi-btn secondary sm"
            :disabled="enablingPersistAdb"
            @click="runAdbEnabler"
          >
            {{ t.enablePersistAdb }}
          </button>
        </div>
        <div v-if="persistAdbMsg" class="wi-ok-box">{{ persistAdbMsg }}</div>

        <!-- Prerequisites Drawer tucked inside Step 1 -->
        <details class="wi-prep" :open="!connected">
          <summary>{{ t.prepSummary }}</summary>
          <div class="wi-prep-body" v-if="isZh">
            <ol>
              <li>
                <strong>在 Walkman 上进入 Root ADB</strong>（无需电脑工具）：在原厂系统打开
                <strong>设置 → 设备信息（Unit Information）</strong>，拨开侧面 <strong>HOLD</strong>，按顺序按
                <code>Vol+ ×5</code> → <code>Vol- ×5</code> → <code>Prev ×3</code> → <code>Play ×1</code> → <code>Next ×3</code>，再关闭
                <strong>HOLD</strong> 自动重启进入带 Root ADB 的 <code>diag</code> 模式（完整图文见
                <a href="/zh/modding/enable-adb">激活 Root ADB</a>）。如已安装 musicOS，直接插线即可。
              </li>
              <li>
                <strong>释放本机 ADB 占用</strong>：如本机跑过 <code>adb</code>，先执行 <code>adb kill-server</code>。
              </li>
              <li>
                <strong>系统 USB 权限</strong>：Linux 添加 Sony <code>054c</code> udev 规则（<a href="/zh/modding/host-setup">配置方法</a>）；Windows 如权限报错用 <a href="https://zadig.akeo.ie/" target="_blank" rel="noopener">Zadig</a> 给 <code>ADB Interface</code> 装 <code>WinUSB</code>；macOS 即插即用。
              </li>
            </ol>
          </div>
          <div class="wi-prep-body" v-else>
            <ol>
              <li>
                <strong>Enable Root ADB on the Walkman</strong> (no PC tools needed): in stock Sony OS open
                <strong>Settings → Other → Unit Information</strong>, slide <strong>HOLD ON</strong>, press
                <code>Vol+ ×5</code> → <code>Vol- ×5</code> → <code>Prev ×3</code> → <code>Play ×1</code> → <code>Next ×3</code>, then slide
                <strong>HOLD OFF</strong> to reboot into built-in <code>diag</code> mode (screenshots in
                <a href="/modding/enable-adb">Enabling Root ADB</a>). If already running musicOS, just plug in USB.
              </li>
              <li>
                <strong>Release local ADB daemon</strong>: if you ran <code>adb</code> locally, stop it with <code>adb kill-server</code>.
              </li>
              <li>
                <strong>OS USB permissions</strong>: Linux needs a Sony <code>054c</code> udev rule (<a href="/modding/host-setup">Host Setup</a>); Windows users bind <code>WinUSB</code> to <code>ADB Interface</code> with <a href="https://zadig.akeo.ie/" target="_blank" rel="noopener">Zadig</a>; macOS works out of the box.
              </li>
            </ol>
          </div>
        </details>
      </section>

      <!-- STEP 2: BACKUP -->
      <section v-else-if="currentStep === 2" class="wi-card" :class="{ 'wi-card-done': stepDone[2] }">
        <div class="wi-step-header">
          <div class="wi-step-title">{{ t.step2Title }}</div>
          <span v-if="backupResult" class="wi-badge ok">
            {{ isZh ? '已校验完成' : 'Verified' }} ({{ formatBytes(backupResult.totalBytes) }})
          </span>
        </div>

        <div v-if="!connected || !deviceInfo?.isRoot" class="wi-inline-notice">
          <span>{{ isZh ? '请先在第 1 步连接具备 Root ADB 的 Walkman。' : 'Connect your Walkman with Root ADB in Step 1 first.' }}</span>
          <button type="button" class="wi-btn secondary xs" @click="goToStep(1)">
            {{ isZh ? '前往第 1 步' : 'Go to Step 1' }}
          </button>
        </div>

        <div class="wi-mode-grid">
          <label class="wi-mode-card" :class="{ active: backupMode === 'full', disabled: !fsAccessOk }">
            <input type="radio" value="full" v-model="backupMode" :disabled="backingUp || !fsAccessOk" />
            <div>
              <strong>{{ t.modeFull }}</strong>
              <p>{{ t.modeFullDesc }}</p>
            </div>
          </label>
          <label class="wi-mode-card" :class="{ active: backupMode === 'essential' }">
            <input type="radio" value="essential" v-model="backupMode" :disabled="backingUp" />
            <div>
              <strong>{{ t.modeEssential }}</strong>
              <p>{{ t.modeEssentialDesc }}</p>
            </div>
          </label>
        </div>

        <div class="wi-btn-row">
          <button
            type="button"
            class="wi-btn primary"
            :disabled="!connected || !deviceInfo?.isRoot || isBusy"
            @click="startBackup"
          >
            {{ fsAccessOk ? t.startBackupBtn : t.startEssentialDlBtn }}
          </button>
          <button v-if="backingUp" type="button" class="wi-btn danger" @click="cancelBackup">
            {{ t.cancelBtn }}
          </button>
          <button
            v-if="backupResult?.inMemoryFiles"
            type="button"
            class="wi-btn secondary"
            @click="downloadEssentialInMemory"
          >
            ⬇ {{ isZh ? '下载 bootimg.img 与 manifest.json' : 'Download bootimg.img & manifest.json' }}
          </button>
        </div>

        <div v-if="backupProgress" class="wi-progress-wrap">
          <div class="wi-progress-meta">
            <span>{{ backupProgress.message }}</span>
            <span>
              {{ formatBytes(backupProgress.overallTransferred) }} / {{ formatBytes(backupProgress.overallTotal) }}
              ({{ backupOverallPct }}%)
              <template v-if="backupProgress.speedBytesPerSec"> · {{ formatSpeed(backupProgress.speedBytesPerSec) }}</template>
            </span>
          </div>
          <div class="wi-bar"><div class="wi-bar-fill" :style="{ width: `${backupOverallPct}%` }" /></div>

          <div class="wi-part-list">
            <div v-for="item in backupProgress.items" :key="item.id" class="wi-part-row">
              <span class="wi-part-name">{{ item.label }}</span>
              <span class="wi-part-size">{{ formatBytes(item.expectedBytes) }}</span>
              <span class="wi-part-status" :class="item.status">
                <template v-if="item.status === 'ok'">✓ {{ item.md5?.slice(0, 10) }}</template>
                <template v-else-if="item.status === 'running'">
                  {{ Math.round((item.transferredBytes / Math.max(1, item.expectedBytes)) * 100) }}%
                </template>
                <template v-else-if="item.status === 'verifying'">MD5…</template>
                <template v-else-if="item.status === 'failed'">✗ {{ item.error }}</template>
                <template v-else>—</template>
              </span>
            </div>
          </div>
        </div>

        <div v-if="backupError" class="wi-error">{{ backupError }}</div>

        <div v-if="backupResult" class="wi-ok-box">
          {{
            isZh
              ? `备份已完成并逐分区通过设备端 MD5 校验：${backupResult.folderName}。请另存副本到 NAS 或移动硬盘，也可使用 musicOS/tools/recovery/verify.sh 随时复验。`
              : `Backup completed and MD5-verified against device: ${backupResult.folderName}. Copy it to external storage; you can re-verify anytime with musicOS/tools/recovery/verify.sh.`
          }}
        </div>

        <label v-if="!backupResult" class="wi-check-row">
          <input type="checkbox" v-model="hasExistingBackupAck" />
          <span>{{ t.skipBackupAck }}</span>
        </label>
      </section>

      <!-- STEP 3: PATCH & FLASH P8 INITRD -->
      <section v-else-if="currentStep === 3" class="wi-card" :class="{ 'wi-card-done': stepDone[3] }">
        <div class="wi-step-header">
          <div class="wi-step-title">{{ t.step3Title }}</div>
          <span v-if="p8FlashedOk" class="wi-badge ok">
            {{ isZh ? '已写入并校验' : 'Flashed & Verified' }}
          </span>
        </div>

        <div v-if="!connected || !deviceInfo?.isRoot" class="wi-inline-notice">
          <span>{{ isZh ? '请先在第 1 步连接具备 Root ADB 的 Walkman。' : 'Connect your Walkman with Root ADB in Step 1 first.' }}</span>
          <button type="button" class="wi-btn secondary xs" @click="goToStep(1)">
            {{ isZh ? '前往第 1 步' : 'Go to Step 1' }}
          </button>
        </div>

        <div class="wi-overlay-bar" v-if="overlayManifest">
          <span class="wi-badge ok">{{ isZh ? 'bootui 补丁组件就绪' : 'bootui overlay ready' }}</span>
          <code>git={{ overlayManifest.git_rev }}</code>
          <span class="wi-muted">({{ activeModel.toUpperCase() }} · SHA-256)</span>
        </div>
        <div v-else-if="overlayManifestError" class="wi-error">{{ overlayManifestError }}</div>

        <div class="wi-btn-row">
          <button
            type="button"
            class="wi-btn secondary"
            :disabled="!connected || !deviceInfo?.isRoot || isBusy"
            @click="readP8FromDevice"
          >
            {{
              readingP8
                ? `${isZh ? '正在读取 p8' : 'Reading p8'} (${p8ReadPct}%)…`
                : p8RawBytes
                  ? (isZh ? '重新读取当前 p8' : 'Re-read Current p8')
                  : t.readP8Btn
            }}
          </button>
          <button
            type="button"
            class="wi-btn secondary"
            :disabled="!p8RawBytes || !overlayManifest || isBusy"
            @click="generatePatchedP8"
          >
            {{ p8Patching ? (isZh ? '本地打包中…' : 'Patching locally…') : t.patchP8Btn }}
          </button>
          <button
            v-if="p8RawBytes"
            type="button"
            class="wi-btn secondary sm"
            @click="triggerDownload(p8RawBytes, `bootimg-${activeModel}-stock.img`)"
          >
            ⬇ {{ t.dlStockP8 }}
          </button>
        </div>

        <div v-if="p8Inspect" class="wi-meta-grid">
          <div>
            <span class="wi-k">{{ isZh ? '当前 p8 状态' : 'Current p8 State' }}</span>
            <span class="wi-v">
              {{
                p8Inspect.state === 'stock'
                  ? (isZh ? '纯净原厂 Sony ramdisk' : 'Pristine stock Sony ramdisk')
                  : (isZh ? '已含 musicOS bootui（可幂等更新）' : 'Existing musicOS bootui (idempotent update)')
              }}
            </span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '机型特征 / 页大小' : 'Detected Model / Page' }}</span>
            <span class="wi-v">{{ p8Inspect.detectedModelHint }} · <code>{{ p8Inspect.pageSize }} B</code></span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '内核大小 / MTK Gap' : 'Kernel / MTK Gap' }}</span>
            <span class="wi-v"><code>{{ formatBytes(p8Inspect.kernelSize) }}</code> / <code>{{ p8Inspect.gapSize }} B</code></span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? '原 p8 MD5' : 'Source p8 MD5' }}</span>
            <span class="wi-v"><code class="wi-hash">{{ p8RawMd5 }}</code></span>
          </div>
        </div>

        <div v-if="p8ModelMismatch" class="wi-warn">
          {{
            isZh
              ? `警告：p8 镜像特征 (${p8Inspect?.detectedModelHint}) 与所选目标机型 (${activeModel}) 不一致，请先核对机型后再写入！`
              : `Warning: p8 ramdisk signature (${p8Inspect?.detectedModelHint}) differs from target model (${activeModel}). Verify model before flashing!`
          }}
        </div>

        <div v-if="p8PatchResult" class="wi-patch-ready">
          <div class="wi-meta-grid">
            <div>
              <span class="wi-k">{{ isZh ? '生成镜像大小（未补零 / 刷写）' : 'Patched Size (unpadded / flash)' }}</span>
              <span class="wi-v"><code>{{ formatBytes(p8PatchResult.unpaddedSize) }} / 16.00 MiB</code></span>
            </div>
            <div>
              <span class="wi-k">{{ isZh ? '补丁镜像 MD5' : 'Patched 16 MiB MD5' }}</span>
              <span class="wi-v"><code class="wi-hash">{{ p8PatchResult.md5Padded16m }}</code></span>
            </div>
          </div>

          <div class="wi-btn-row">
            <button
              type="button"
              class="wi-btn primary"
              :disabled="!canFlashP8"
              @click="writePatchedP8ToDevice"
            >
              {{ p8Flashing ? (isZh ? '正在安全写入并回读校验 p8…' : 'Flashing & verifying p8…') : t.flashP8Btn }}
            </button>
            <button
              type="button"
              class="wi-btn secondary"
              @click="triggerDownload(p8PatchResult.padded16mImage, `boot-initramfs-${activeModel}-16m.img`)"
            >
              ⬇ {{ t.dlPatchedP8 }}
            </button>
          </div>
          <div v-if="!backupResult && !hasExistingBackupAck" class="wi-inline-notice">
            <span>
              {{
                isZh
                  ? '请先在第 2 步完成备份（或勾选确认已有校验备份）后再解锁写入 p8。'
                  : 'Complete Step 2 backup (or confirm an existing verified backup) to unlock writing p8.'
              }}
            </span>
            <button type="button" class="wi-btn secondary xs" @click="goToStep(2)">
              {{ isZh ? '回到第 2 步' : 'Go to Step 2' }}
            </button>
          </div>
        </div>

        <div v-if="p8FlashProgress" class="wi-progress-wrap">
          <div class="wi-progress-meta">
            <span>{{ p8FlashProgress.message }}</span>
            <span>{{ p8PushPct }}%</span>
          </div>
          <div class="wi-bar"><div class="wi-bar-fill" :style="{ width: `${p8PushPct}%` }" /></div>
        </div>

        <div v-if="p8Error" class="wi-error">{{ p8Error }}</div>
        <div v-if="p8FlashedOk" class="wi-ok-box">
          {{
            isZh
              ? 'p8（bootui initrd）已成功写入 /dev/block/mmcblk0p8 并通过整块回读 MD5 校验！'
              : 'p8 (bootui initrd) written to /dev/block/mmcblk0p8 and verified via full read-back MD5!'
          }}
        </div>

        <details class="wi-sub-details">
          <summary>{{ t.restoreP8Summary }}</summary>
          <div class="wi-sub-details-body">
            <input type="file" accept=".img,.bin,application/octet-stream" @change="onRestoreStockFileChange" />
            <button
              type="button"
              class="wi-btn danger sm"
              :disabled="!connected || !deviceInfo?.isRoot || !restoreStockFile || isBusy"
              @click="writeStockP8Restore"
            >
              {{ t.restoreP8Btn }}
            </button>
            <div v-if="restoreStockError" class="wi-error">{{ restoreStockError }}</div>
            <div v-if="restoreStockOk" class="wi-ok-box">
              {{ isZh ? '原厂 bootimg.img 已写回 p8 并通过回读 MD5 校验。' : 'Original bootimg.img restored to p8 and verified.' }}
            </div>
          </div>
        </details>
      </section>

      <!-- STEP 4: INSTALL ROOTFS -->
      <section v-else-if="currentStep === 4" class="wi-card" :class="{ 'wi-card-done': stepDone[4] }">
        <div class="wi-step-header">
          <div class="wi-step-title">{{ t.step4Title }}</div>
          <span v-if="rootfsFlashedOk" class="wi-badge ok">
            {{ isZh ? `已写入槽位 ${targetSlot.toUpperCase()}` : `Slot ${targetSlot.toUpperCase()} Ready` }}
          </span>
        </div>

        <div v-if="!connected || !deviceInfo?.isRoot" class="wi-inline-notice">
          <span>{{ isZh ? '请先在第 1 步连接具备 Root ADB 的 Walkman。' : 'Connect your Walkman with Root ADB in Step 1 first.' }}</span>
          <button type="button" class="wi-btn secondary xs" @click="goToStep(1)">
            {{ isZh ? '前往第 1 步' : 'Go to Step 1' }}
          </button>
        </div>

        <div class="wi-release-links">
          <span>{{ isZh ? '获取预构建 Rootfs 镜像：' : 'Get prebuilt rootfs images:' }}</span>
          <a href="https://github.com/musicOS-for-walkman/musicOS/releases" target="_blank" rel="noopener">GitHub Releases</a>
          <span>·</span>
          <a href="https://github.com/musicOS-for-walkman/musicOS/actions/workflows/rootfs.yml" target="_blank" rel="noopener">
            GitHub Actions (<code>rootfs.yml</code>)
          </a>
        </div>

        <!-- Optional Online Release Picker (works when official releases exist on CF Pages) -->
        <div v-if="onlineReleases.length > 0" class="wi-online-box">
          <div class="wi-sub-title">{{ t.onlineReleaseTitle }}</div>
          <div class="wi-btn-row">
            <select v-model="selectedReleaseTag" class="wi-select" :disabled="downloadingRelease">
              <option v-for="rel in onlineReleases" :key="rel.tag" :value="rel.tag">
                {{ rel.name }} ({{ rel.tag }})
              </option>
            </select>
            <button
              type="button"
              class="wi-btn secondary"
              :disabled="!matchingReleaseAsset || isBusy"
              @click="downloadOnlineRelease"
            >
              {{
                downloadingRelease
                  ? `${isZh ? '下载中' : 'Downloading'} (${releaseDownloadPct}%)…`
                  : `${t.onlineReleaseBtn} (${activeModel.toUpperCase()})`
              }}
            </button>
          </div>
          <div v-if="releaseError" class="wi-error">{{ releaseError }}</div>
        </div>
        <p v-else-if="!loadingReleases" class="wi-muted">{{ t.noOnlineRelease }}</p>

        <!-- Local Rootfs Dropzone -->
        <label
          class="wi-dropzone"
          :class="{ dragging: rootfsDragging }"
          @dragover.prevent="rootfsDragging = true"
          @dragleave.prevent="rootfsDragging = false"
          @drop.prevent="onRootfsDrop"
        >
          <input type="file" multiple accept=".gz,.ext4,.sha256,.txt,application/gzip,application/octet-stream" @change="onRootfsFileChange" />
          <div class="wi-drop-title">
            {{
              rootfsInspecting
                ? `${isZh ? '正在本地校验 ext4 与计算哈希' : 'Inspecting ext4 & hashing locally'} (${rootfsInspectPct}%)…`
                : rootfsInfo?.fileName || t.rootfsDropTitle
            }}
          </div>
          <div class="wi-drop-sub">{{ t.rootfsDropSub }}</div>
        </label>

        <div class="wi-sha-row">
          <label class="wi-k" for="wi-sha-input">{{ t.shaInputLabel }}</label>
          <input
            id="wi-sha-input"
            v-model="expectedSha256"
            type="text"
            class="wi-input"
            placeholder="64-hex SHA-256..."
          />
          <span v-if="sha256CheckState === 'match'" class="wi-badge ok">SHA-256 ✓</span>
          <span v-else-if="sha256CheckState === 'mismatch'" class="wi-badge bad">SHA-256 ✗</span>
        </div>

        <div v-if="rootfsInfo" class="wi-meta-grid">
          <div>
            <span class="wi-k">{{ isZh ? '压缩 / 解压大小' : 'Archive / Uncompressed' }}</span>
            <span class="wi-v">
              <code>{{ formatBytes(rootfsInfo.rawBytes.byteLength) }}</code> →
              <code>{{ formatBytes(rootfsInfo.uncompressedBytes) }}</code>
            </span>
          </div>
          <div>
            <span class="wi-k">{{ isZh ? 'ext4 3.10 兼容性检查' : 'ext4 / Linux 3.10 Check' }}</span>
            <span class="wi-v">
              <span v-if="rootfsInfo.ext4.valid" class="wi-badge ok">
                OK (block={{ rootfsInfo.ext4.blockSize }} B)
              </span>
              <span v-else class="wi-badge bad">INVALID</span>
            </span>
          </div>
          <div class="wi-span-2">
            <span class="wi-k">{{ isZh ? '解压后 ext4 MD5（将与设备端核对）' : 'Uncompressed ext4 MD5 (verified on device)' }}</span>
            <code class="wi-hash">{{ rootfsInfo.uncompressedMd5 }}</code>
          </div>
          <div class="wi-span-2">
            <span class="wi-k">SHA-256</span>
            <code class="wi-hash">{{ rootfsInfo.rawSha256 }}</code>
          </div>
        </div>

        <div v-if="rootfsModelMismatch" class="wi-warn">
          {{
            isZh
              ? `警告：所选 Rootfs 文件名指向 ${rootfsInfo?.filenameModelHint.toUpperCase()}，与当前连接的 ${activeModel.toUpperCase()} 不一致！混刷会导致屏幕分辨率与内核模块不匹配。`
              : `Warning: filename suggests ${rootfsInfo?.filenameModelHint.toUpperCase()}, which differs from connected device ${activeModel.toUpperCase()}! Flashing the wrong model breaks display geometry and kernel modules.`
          }}
        </div>

        <!-- Target Slot Controls -->
        <div class="wi-slot-controls">
          <div class="wi-k">{{ t.slotLabel }}</div>
          <div class="wi-inline-radios">
            <label :class="{ disabled: deviceInfo?.activeSlot === 'a' }">
              <input
                type="radio"
                value="a"
                v-model="targetSlot"
                :disabled="deviceInfo?.activeSlot === 'a' || rootfsFlashing"
              />
              Slot A (<code>rootfs-a.ext4</code>)
              <span v-if="deviceInfo?.activeSlot === 'a'" class="wi-badge warn">ACTIVE</span>
            </label>
            <label :class="{ disabled: deviceInfo?.activeSlot === 'b' }">
              <input
                type="radio"
                value="b"
                v-model="targetSlot"
                :disabled="deviceInfo?.activeSlot === 'b' || rootfsFlashing"
              />
              Slot B (<code>rootfs-b.ext4</code>)
              <span v-if="deviceInfo?.activeSlot === 'b'" class="wi-badge warn">ACTIVE</span>
            </label>
          </div>

          <label class="wi-check-row" v-if="deviceInfo?.activeSlot === null || !deviceInfo">
            <input type="checkbox" v-model="alsoCopyStandby" :disabled="rootfsFlashing" />
            <span>{{ t.copyStandby }}</span>
          </label>
          <label class="wi-check-row">
            <input type="checkbox" v-model="setDefaultSlot" :disabled="rootfsFlashing" />
            <span>{{ t.setDefault }}</span>
          </label>
        </div>

        <div class="wi-btn-row">
          <button
            type="button"
            class="wi-btn primary"
            :disabled="
              !connected ||
              !deviceInfo?.isRoot ||
              !rootfsInfo ||
              !rootfsInfo.ext4.valid ||
              sha256CheckState === 'mismatch' ||
              isBusy
            "
            @click="writeRootfsToDevice"
          >
            {{
              rootfsFlashing
                ? (isZh ? `正在写入并校验槽位 ${targetSlot.toUpperCase()}…` : `Flashing & verifying Slot ${targetSlot.toUpperCase()}…`)
                : `${t.flashRootfsBtn} ${targetSlot.toUpperCase()}`
            }}
          </button>
        </div>

        <div v-if="rootfsFlashProgress" class="wi-progress-wrap">
          <div class="wi-progress-meta">
            <span>{{ rootfsFlashProgress.message }}</span>
            <span>{{ rootfsPushPct }}%</span>
          </div>
          <div class="wi-bar"><div class="wi-bar-fill" :style="{ width: `${rootfsPushPct}%` }" /></div>
        </div>

        <div v-if="rootfsError" class="wi-error">{{ rootfsError }}</div>
        <div v-if="rootfsFlashedOk" class="wi-ok-box">
          {{
            isZh
              ? `Rootfs 已成功写入 /opt3/musicOS/rootfs-${targetSlot}.ext4 并通过设备端 MD5 校验！`
              : `Rootfs installed to /opt3/musicOS/rootfs-${targetSlot}.ext4 and verified on device via MD5!`
          }}
        </div>
      </section>

      <!-- STEP 5: REBOOT & COMPLETE -->
      <section v-else class="wi-card" :class="{ 'wi-card-done': stepDone[5] }">
        <div class="wi-step-header">
          <div class="wi-step-title">{{ t.step5Title }}</div>
        </div>

        <ul class="wi-checklist">
          <li :class="{ done: stepDone[2] }">
            <span>{{ stepDone[2] ? '✓' : '○' }} {{ isZh ? '设备固件备份已就绪' : 'Device firmware backup ready' }}</span>
            <button v-if="!stepDone[2]" type="button" class="wi-link-btn" @click="goToStep(2)">
              {{ isZh ? '去完成' : 'Open Step 2' }}
            </button>
          </li>
          <li :class="{ done: stepDone[3] }">
            <span>{{ stepDone[3] ? '✓' : '○' }} {{ isZh ? 'p8（bootui initrd）已安装' : 'p8 (bootui initrd) installed' }}</span>
            <button v-if="!stepDone[3]" type="button" class="wi-link-btn" @click="goToStep(3)">
              {{ isZh ? '去完成' : 'Open Step 3' }}
            </button>
          </li>
          <li :class="{ done: stepDone[4] }">
            <span>{{ stepDone[4] ? '✓' : '○' }} {{ isZh ? 'p27 musicOS Rootfs 槽位已就绪' : 'p27 musicOS rootfs slot ready' }}</span>
            <button v-if="!stepDone[4]" type="button" class="wi-link-btn" @click="goToStep(4)">
              {{ isZh ? '去完成' : 'Open Step 4' }}
            </button>
          </li>
        </ul>

        <div class="wi-btn-row">
          <button
            type="button"
            class="wi-btn primary"
            :disabled="!connected || !deviceInfo?.isRoot || isBusy"
            @click="doReboot"
          >
            {{ rebooting ? (isZh ? '正在发送重启指令…' : 'Rebooting…') : t.rebootBtn }}
          </button>
        </div>

        <div v-if="rebootSent" class="wi-ok-box">
          {{
            isZh
              ? '已发送重启指令！开机后你将看到 musicOS boot menu，倒计时结束（或点击屏幕）即可进入 musicOS。'
              : 'Reboot command sent! You should now see the musicOS boot menu and boot straight into musicOS.'
          }}
        </div>

        <div class="wi-note-box">
          <template v-if="isZh">
            <strong>关于 <code>diag</code> 诊断模式的提示：</strong>
            刷入 <code>p8</code> 后重启会先进入 <code>bootui</code> 菜单，可直接启动 musicOS；若以后在 <code>bootui</code> 中切回原厂 Sony 系统时仍进入 <code>Diagnosis APP</code>，在诊断菜单里选 <code>Reboot → Reboot (normal) → Next（[OK]）→ Play/Pause</code> 即可恢复正常原厂界面。
          </template>
          <template v-else>
            <strong>Note on <code>diag</code> mode:</strong>
            After flashing <code>p8</code>, rebooting brings up <code>bootui</code> so you can boot straight into musicOS. If you later boot Stock Sony from <code>bootui</code> and still land in <code>Diagnosis APP</code>, exit normally via <code>Reboot → Reboot (normal) → Next ([OK]) → Play/Pause</code>.
          </template>
        </div>
      </section>

      <!-- Wizard Footer Navigation -->
      <div class="wi-wizard-footer">
        <button
          type="button"
          class="wi-btn secondary"
          :disabled="currentStep === 1 || isBusy"
          @click="prevStep"
        >
          ← {{ isZh ? '上一步' : 'Back' }}
        </button>
        <span class="wi-wizard-counter">
          {{ isZh ? `步骤 ${currentStep} / 5` : `Step ${currentStep} of 5` }}
        </span>
        <button
          v-if="currentStep < 5"
          type="button"
          class="wi-btn"
          :class="stepDone[currentStep] ? 'primary' : 'secondary'"
          :disabled="isBusy"
          @click="nextStep"
        >
          {{ isZh ? '下一步' : 'Next' }} →
        </button>
        <button
          v-else
          type="button"
          class="wi-btn secondary"
          :disabled="isBusy"
          @click="goToStep(1)"
        >
          {{ isZh ? '返回第 1 步' : 'Back to Step 1' }}
        </button>
      </div>
    </div>

    <!-- LIVE LOG -->
    <details class="wi-logs">
      <summary>{{ t.logSummary }} ({{ logs.length }})</summary>
      <div class="wi-log-bar">
        <button type="button" class="wi-btn secondary sm" @click="copyLogs" :disabled="logs.length === 0">
          {{ copiedLog ? t.copied : t.copyLog }}
        </button>
      </div>
      <pre class="wi-log-pre">{{ logs.join('\n') || (isZh ? '尚无日志。' : 'No activity yet.') }}</pre>
    </details>
  </div>
</template>

<style scoped>
.wi-root {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin: 16px 0;
}
.wi-topbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.wi-topbar-left {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.wi-local-tag {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--vp-c-green-1, #10b981);
}
.wi-caps {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
.wi-pill,
.wi-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12px;
  font-weight: 600;
}
.wi-pill.neutral {
  background: var(--vp-c-default-soft, rgba(142, 150, 170, 0.14));
  color: var(--vp-c-text-2);
}
.wi-pill.ok,
.wi-badge.ok {
  background: var(--vp-c-green-soft, rgba(16, 185, 129, 0.16));
  color: var(--vp-c-green-1, #10b981);
}
.wi-pill.warn,
.wi-badge.warn {
  background: var(--vp-c-yellow-soft, rgba(234, 179, 8, 0.16));
  color: var(--vp-c-yellow-1, #ca8a04);
}
.wi-pill.bad,
.wi-badge.bad {
  background: var(--vp-c-red-soft, rgba(239, 68, 68, 0.16));
  color: var(--vp-c-red-1, #ef4444);
}
/* Horizontal Installation Wizard Stepper */
.wi-stepper {
  padding: 14px 10px 10px;
  border-radius: 10px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.wi-stepper-list {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  list-style: none;
  margin: 0 !important;
  padding: 0 !important;
}
.wi-stepper-item {
  position: relative;
  margin: 0 !important;
  padding: 0 !important;
  display: flex;
  justify-content: center;
}
.wi-stepper-item:not(:last-child)::after {
  content: '';
  position: absolute;
  top: 16px;
  left: calc(50% + 20px);
  right: calc(-50% + 20px);
  height: 2px;
  border-radius: 999px;
  background: var(--vp-c-divider);
  pointer-events: none;
  transition: background-color 0.2s ease;
}
.wi-stepper-item.seg-done:not(:last-child)::after {
  background: var(--vp-c-green-2, #10b981);
}
.wi-stepper-item.seg-passed:not(:last-child)::after {
  background: var(--vp-c-brand-1);
}
.wi-step-node {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 2px 4px;
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--vp-c-text-2);
  transition: color 0.15s;
}
.wi-step-node:disabled {
  cursor: not-allowed;
  opacity: 0.7;
}
.wi-step-circle {
  width: 30px;
  height: 30px;
  border-radius: 999px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  font-weight: 700;
  border: 2px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-2);
  transition: background-color 0.15s, border-color 0.15s, color 0.15s, box-shadow 0.15s;
}
.wi-step-node:hover:not(:disabled) .wi-step-circle {
  border-color: var(--vp-c-brand-1);
}
.wi-step-node.active {
  color: var(--vp-c-text-1);
}
.wi-step-node.active .wi-step-circle {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white, #fff);
  box-shadow: 0 0 0 4px var(--vp-c-brand-soft);
}
.wi-step-node.done {
  color: var(--vp-c-green-1, #10b981);
}
.wi-step-node.done .wi-step-circle {
  border-color: var(--vp-c-green-2, #10b981);
  background: var(--vp-c-green-2, #10b981);
  color: #fff;
}
.wi-step-node.active-done {
  color: var(--vp-c-text-1);
}
.wi-step-node.active-done .wi-step-circle {
  border-color: var(--vp-c-green-2, #10b981);
  background: var(--vp-c-green-2, #10b981);
  color: #fff;
  box-shadow: 0 0 0 4px var(--vp-c-green-soft, rgba(16, 185, 129, 0.22));
}
.wi-step-label {
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 100%;
}
.wi-stage {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.wi-step-desc {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.wi-inline-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-yellow-2, #eab308);
  background: var(--vp-c-yellow-soft, rgba(234, 179, 8, 0.12));
  font-size: 13px;
}
.wi-wizard-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
}
.wi-wizard-counter {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--vp-c-text-2);
}
.wi-link-btn {
  border: none;
  background: transparent;
  color: var(--vp-c-brand-1);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  padding: 0 4px;
  text-decoration: underline;
}
.wi-prep {
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  border-radius: 8px;
  padding: 10px 14px;
  font-size: 13px;
}
.wi-prep summary {
  cursor: pointer;
  font-weight: 600;
  color: var(--vp-c-text-1);
}
.wi-prep-body {
  margin-top: 10px;
  color: var(--vp-c-text-2);
  line-height: 1.65;
}
.wi-prep-body ol,
.wi-prep-body ul {
  margin: 6px 0;
  padding-left: 20px;
}
.wi-card {
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  border-radius: 10px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.wi-card-done {
  border-color: var(--vp-c-green-2, #10b981);
}
.wi-step-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
}
.wi-step-title {
  font-weight: 700;
  font-size: 15.5px;
}
.wi-btn-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
}
.wi-btn {
  padding: 9px 16px;
  border-radius: 8px;
  border: 1px solid transparent;
  font-weight: 600;
  font-size: 13.5px;
  cursor: pointer;
  transition: opacity 0.15s, border-color 0.15s;
}
.wi-btn.sm {
  padding: 6px 12px;
  font-size: 12.5px;
}
.wi-btn.xs {
  padding: 4px 10px;
  font-size: 12px;
}
.wi-btn.primary {
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white, #fff);
}
.wi-btn.secondary {
  border-color: var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
}
.wi-btn.danger {
  background: var(--vp-c-red-2, #ef4444);
  color: #fff;
}
.wi-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.wi-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
  gap: 10px;
}
.wi-meta-grid > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
}
.wi-span-2 {
  grid-column: 1 / -1;
}
.wi-k {
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.wi-v {
  font-size: 13px;
  font-weight: 500;
}
.wi-slot-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.wi-hash {
  font-size: 12px;
  word-break: break-all;
}
.wi-mode-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px;
}
.wi-mode-card {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  padding: 12px;
  border-radius: 8px;
  border: 1.5px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  cursor: pointer;
}
.wi-mode-card.active {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.wi-mode-card.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.wi-mode-card strong {
  font-size: 13.5px;
  display: block;
  margin-bottom: 4px;
}
.wi-mode-card p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--vp-c-text-2);
}
.wi-progress-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wi-progress-meta {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  flex-wrap: wrap;
}
.wi-bar {
  width: 100%;
  height: 8px;
  border-radius: 999px;
  background: var(--vp-c-divider);
  overflow: hidden;
}
.wi-bar-fill {
  height: 100%;
  background: var(--vp-c-brand-1);
  transition: width 0.15s ease;
}
.wi-part-list {
  max-height: 220px;
  overflow-y: auto;
  border: 1px solid var(--vp-c-divider);
  border-radius: 8px;
  background: var(--vp-c-bg);
  padding: 6px 10px;
  font-size: 12px;
  font-family: var(--vp-font-family-mono);
}
.wi-part-row {
  display: grid;
  grid-template-columns: 1fr auto auto;
  gap: 10px;
  padding: 3px 0;
  border-bottom: 1px dashed var(--vp-c-divider);
}
.wi-part-row:last-child {
  border-bottom: none;
}
.wi-part-size {
  color: var(--vp-c-text-2);
}
.wi-part-status.ok {
  color: var(--vp-c-green-1, #10b981);
}
.wi-part-status.running,
.wi-part-status.verifying {
  color: var(--vp-c-brand-1);
}
.wi-part-status.failed {
  color: var(--vp-c-red-1, #ef4444);
}
.wi-dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 22px 16px;
  border: 2px dashed var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  cursor: pointer;
  text-align: center;
  transition: border-color 0.15s, background-color 0.15s;
}
.wi-dropzone input {
  display: none;
}
.wi-dropzone.dragging,
.wi-dropzone:hover {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.wi-drop-title {
  font-weight: 600;
  font-size: 14px;
}
.wi-drop-sub {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}
.wi-release-links {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 13px;
  color: var(--vp-c-text-2);
}
.wi-online-box {
  padding: 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.wi-sub-title {
  font-size: 13px;
  font-weight: 600;
}
.wi-select,
.wi-input {
  padding: 7px 10px;
  border-radius: 7px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 13px;
}
.wi-sha-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.wi-sha-row .wi-input {
  flex: 1 1 260px;
  font-family: var(--vp-font-family-mono);
  font-size: 12px;
}
.wi-slot-controls {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
}
.wi-inline-radios {
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 13px;
}
.wi-inline-radios label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
}
.wi-inline-radios label.disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.wi-check-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  cursor: pointer;
  color: var(--vp-c-text-2);
}
.wi-overlay-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.wi-patch-ready {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.wi-sub-action {
  margin-top: 2px;
}
.wi-sub-details {
  font-size: 13px;
  color: var(--vp-c-text-2);
}
.wi-sub-details summary {
  cursor: pointer;
}
.wi-sub-details-body {
  margin-top: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: flex-start;
}
.wi-checklist {
  list-style: none;
  padding: 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13.5px;
}
.wi-checklist li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.wi-checklist li.done {
  color: var(--vp-c-green-1, #10b981);
  font-weight: 600;
}
@media (max-width: 600px) {
  .wi-step-label {
    font-size: 11px;
  }
  .wi-step-circle {
    width: 26px;
    height: 26px;
    font-size: 12px;
  }
  .wi-stepper-item:not(:last-child)::after {
    top: 14px;
    left: calc(50% + 17px);
    right: calc(-50% + 17px);
  }
}
.wi-warn {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-yellow-2, #eab308);
  background: var(--vp-c-yellow-soft, rgba(234, 179, 8, 0.12));
  font-size: 13px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.wi-error {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-red-2, #ef4444);
  background: var(--vp-c-red-soft, rgba(239, 68, 68, 0.12));
  color: var(--vp-c-red-1, #ef4444);
  font-size: 13px;
}
.wi-ok-box {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-green-2, #10b981);
  background: var(--vp-c-green-soft, rgba(16, 185, 129, 0.12));
  font-size: 13px;
}
.wi-note-box {
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  font-size: 13px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.wi-muted {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  margin: 0;
}
.wi-logs {
  border: 1px solid var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg-soft);
  padding: 10px 14px;
  font-size: 12.5px;
}
.wi-logs summary {
  cursor: pointer;
  font-weight: 600;
}
.wi-log-bar {
  margin: 8px 0 6px;
}
.wi-log-pre {
  margin: 0;
  max-height: 240px;
  overflow: auto;
  padding: 10px;
  border-radius: 6px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
  font-size: 11.5px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-all;
}
</style>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import {
  inspectP8Image,
  patchP8Image,
  sha256Hex,
  type OverlayFileInput,
  type P8InspectResult,
  type P8PatchResult,
} from './p8/p8Patcher'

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

const props = withDefaults(defineProps<{ lang?: 'en' | 'zh' }>(), {
  lang: 'en',
})

const isZh = computed(() => props.lang === 'zh')

const selectedDevice = ref<'zx300a' | 'wm1a'>('zx300a')
const manifest = ref<OverlayManifest | null>(null)
const manifestError = ref('')

const fileName = ref('')
const rawBytes = ref<Uint8Array | null>(null)
const inspect = ref<P8InspectResult | null>(null)
const inspectError = ref('')
const dragging = ref(false)

const patching = ref(false)
const patchError = ref('')
const result = ref<P8PatchResult | null>(null)
const copiedKey = ref('')

const overlayCache = new Map<string, OverlayFileInput[]>()

const t = computed(() =>
  isZh.value
    ? {
        privacyTitle: '100% 浏览器本地处理 — 绝不上传你的固件镜像',
        privacyBody:
          '你拖入的 p8 / bootimg.img 仅在当前浏览器内存中完成解包、CPIO 补丁与重打包，不会上传到任何服务器。页面加载完成后甚至可以断开网络离线运行，也欢迎打开浏览器 DevTools → Network 面板核实零上传请求。',
        step1: '1. 选择 Walkman 机型',
        step2: '2. 选择或拖入原厂 p8 备份镜像（bootimg.img）',
        step3: '3. 本地生成补丁镜像',
        dropTitle: '点击选择或将 bootimg.img（p8 备份）拖放到此处',
        dropSub: '支持从全机备份获取的 parts/bootimg.img（≤ 16 MiB），也支持已补丁的旧版 musicOS p8',
        overlayReady: '开源 Overlay 就绪',
        overlayLoading: '正在加载开源 initramfs overlay 清单…',
        stateStock: '纯净原厂 Sony ramdisk',
        stateMusicos: '已含 musicOS 补丁的 ramdisk（将保留 /init.real 幂等更新）',
        modelMismatch:
          '警告：从镜像特征检测到机型疑似为 {detected}，与当前所选机型不一致，请仔细核对后再刷入！',
        patchBtn: '在浏览器本地生成 p8 补丁镜像',
        patchingBtn: '正在本地解包、补丁并重打包…',
        download16m: '下载 16 MiB 刷写镜像',
        downloadUnpadded: '下载未补零镜像',
        copied: '已复制',
        copy: '复制',
        flashTitle: '刷入命令参考（Preloader 模式）',
        flashHint:
          '先在主机运行下方命令等待连接，再将 Walkman 彻底关机，按住「音量- + 播放/暂停」不放并插入 USB：',
        opsTitle: '本次本地执行的补丁步骤',
        metaPage: '页大小',
        metaKernel: '内核大小',
        metaGap: 'MTK ROOTFS 头',
        metaEntries: 'CPIO 条目数',
        metaState: '镜像状态',
        metaDetect: '机型特征',
        metaKernelSha: '内核 SHA-256（原样保留）',
        outSize: '未补零 / 刷写镜像大小',
        outRamdisk: '新 Ramdisk（gzip / cpio）',
        outSha: '16 MiB 镜像 SHA-256',
        outMd5: '16 MiB 镜像 MD5',
      }
    : {
        privacyTitle: '100% Local In-Browser Processing — Zero Server Uploads',
        privacyBody:
          'Your p8 / bootimg.img disk image is NEVER uploaded to any server. All Android/MTK header parsing, newc CPIO patching, gzip recompression, and 16 MiB repacking run strictly inside your browser memory. After the page loads, you can even go offline and inspect DevTools → Network to confirm zero upload traffic.',
        step1: '1. Select Walkman Model',
        step2: '2. Choose or Drop Your Stock p8 Backup (bootimg.img)',
        step3: '3. Patch & Download Locally',
        dropTitle: 'Click to choose or drag & drop bootimg.img (p8 backup) here',
        dropSub:
          'Accepts stock parts/bootimg.img (≤ 16 MiB) or an existing musicOS p8 image for idempotent updates',
        overlayReady: 'Open-source overlay ready',
        overlayLoading: 'Loading open-source initramfs overlay manifest…',
        stateStock: 'Pristine stock Sony ramdisk',
        stateMusicos: 'Existing musicOS ramdisk (will preserve /init.real idempotently)',
        modelMismatch:
          'Warning: ramdisk signatures look like {detected}, which differs from your selected model. Double-check before flashing!',
        patchBtn: 'Patch p8 Locally in Browser',
        patchingBtn: 'Patching & repacking locally…',
        download16m: 'Download 16 MiB Flash Image',
        downloadUnpadded: 'Download Unpadded Image',
        copied: 'Copied',
        copy: 'Copy',
        flashTitle: 'Flash Command (MediaTek Preloader)',
        flashHint:
          'Start the command on your host first, then power off the Walkman completely, hold Volume - + Play/Pause, and plug in USB:',
        opsTitle: 'Local Patch Operations Performed',
        metaPage: 'Page Size',
        metaKernel: 'Kernel Size',
        metaGap: 'MTK ROOTFS Gap',
        metaEntries: 'CPIO Entries',
        metaState: 'Ramdisk State',
        metaDetect: 'Detected Model',
        metaKernelSha: 'Kernel SHA-256 (preserved verbatim)',
        outSize: 'Unpadded / Flash Image Size',
        outRamdisk: 'New Ramdisk (gzip / cpio)',
        outSha: '16 MiB Image SHA-256',
        outMd5: '16 MiB Image MD5',
      }
)

const outFileName16m = computed(() =>
  selectedDevice.value === 'wm1a'
    ? 'boot-initramfs-wm1a-16m.img'
    : 'boot-initramfs-zx300a-16m.img'
)

const outFileNameUnpadded = computed(() =>
  selectedDevice.value === 'wm1a'
    ? 'boot-initramfs-wm1a.img'
    : 'boot-initramfs-zx300a.img'
)

const flashCmd = computed(
  () =>
    `flash_tool -n -d DA.bin -a 0x2180000 -l 0x1000000 -R -F ${outFileName16m.value}`
)

const modelMismatchText = computed(() => {
  if (!inspect.value) return ''
  const det = inspect.value.detectedModel
  if (det === 'unknown' || det === selectedDevice.value) return ''
  return t.value.modelMismatch.replace('{detected}', inspect.value.detectedModelHint)
})

function formatBytes(n: number): string {
  if (n >= 1048576) return `${(n / 1048576).toFixed(2)} MiB`
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`
  return `${n} B`
}

onMounted(async () => {
  try {
    const resp = await fetch('/p8-overlay/manifest.json', { cache: 'no-cache' })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
    manifest.value = (await resp.json()) as OverlayManifest
  } catch (err) {
    manifestError.value =
      err instanceof Error ? err.message : 'Failed to load /p8-overlay/manifest.json'
  }
})

async function handleFile(file: File | undefined) {
  if (!file) return
  fileName.value = file.name
  inspect.value = null
  inspectError.value = ''
  result.value = null
  patchError.value = ''

  if (file.size > 32 * 1024 * 1024) {
    inspectError.value = isZh.value
      ? '文件超过 32 MiB，请确认你选择的是 p8（bootimg.img，通常为 16 MiB）而非整盘备份。'
      : 'File exceeds 32 MiB. Please select your p8 / bootimg.img (normally 16 MiB), not a full eMMC dump.'
    return
  }

  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const info = await inspectP8Image(bytes)
    rawBytes.value = bytes
    inspect.value = info
    if (info.detectedModel === 'zx300a' || info.detectedModel === 'wm1a') {
      selectedDevice.value = info.detectedModel
    }
  } catch (err) {
    rawBytes.value = null
    inspectError.value = err instanceof Error ? err.message : String(err)
  }
}

function onFileChange(ev: Event) {
  const input = ev.target as HTMLInputElement
  void handleFile(input.files?.[0])
}

function onDrop(ev: DragEvent) {
  dragging.value = false
  void handleFile(ev.dataTransfer?.files?.[0])
}

async function fetchVerifiedOverlay(dev: 'zx300a' | 'wm1a'): Promise<OverlayFileInput[]> {
  const cached = overlayCache.get(dev)
  if (cached) return cached
  if (!manifest.value || !manifest.value.devices[dev]) {
    throw new Error(`Overlay manifest missing device "${dev}".`)
  }
  const specs = [...manifest.value.common, ...manifest.value.devices[dev].files]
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

async function runPatch() {
  if (!rawBytes.value || !manifest.value) return
  patching.value = true
  patchError.value = ''
  result.value = null
  try {
    const overlayFiles = await fetchVerifiedOverlay(selectedDevice.value)
    result.value = await patchP8Image(rawBytes.value, overlayFiles)
  } catch (err) {
    patchError.value = err instanceof Error ? err.message : String(err)
  } finally {
    patching.value = false
  }
}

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

async function copyText(key: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedKey.value = key
    setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = ''
    }, 1800)
  } catch {
    // ignore clipboard errors in restricted contexts
  }
}
</script>

<template>
  <div class="p8-tool">
    <div class="p8-privacy">
      <div class="p8-privacy-title">🔒 {{ t.privacyTitle }}</div>
      <p class="p8-privacy-body">{{ t.privacyBody }}</p>
    </div>

    <div class="p8-card">
      <div class="p8-step-title">{{ t.step1 }}</div>
      <div class="p8-models">
        <button
          type="button"
          class="p8-model-btn"
          :class="{ active: selectedDevice === 'zx300a' }"
          @click="selectedDevice = 'zx300a'; result = null"
        >
          <strong>Sony NW-ZX300A</strong>
          <span>480 × 800 (`PANEL_H=800`)</span>
        </button>
        <button
          type="button"
          class="p8-model-btn"
          :class="{ active: selectedDevice === 'wm1a' }"
          @click="selectedDevice = 'wm1a'; result = null"
        >
          <strong>Sony NW-WM1A</strong>
          <span>480 × 854 (`PANEL_H=854`)</span>
        </button>
      </div>
      <div class="p8-overlay-bar" v-if="manifest">
        <span class="p8-badge-ok">{{ t.overlayReady }}</span>
        <code>git={{ manifest.git_rev }}</code>
        <span class="p8-muted">
          ({{ manifest.common.length + (manifest.devices[selectedDevice]?.files.length ?? 0) }} open-source files, SHA-256 verified)
        </span>
      </div>
      <div class="p8-error" v-else-if="manifestError">{{ manifestError }}</div>
      <div class="p8-muted" v-else>{{ t.overlayLoading }}</div>
    </div>

    <div class="p8-card">
      <div class="p8-step-title">{{ t.step2 }}</div>
      <label
        class="p8-dropzone"
        :class="{ dragging }"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDrop"
      >
        <input type="file" accept=".img,.bin,application/octet-stream" @change="onFileChange" />
        <div class="p8-drop-title">{{ fileName || t.dropTitle }}</div>
        <div class="p8-drop-sub">{{ t.dropSub }}</div>
      </label>

      <div class="p8-error" v-if="inspectError">{{ inspectError }}</div>

      <div v-if="inspect" class="p8-meta-grid">
        <div>
          <span class="p8-k">{{ t.metaState }}</span>
          <span class="p8-v">{{ inspect.state === 'stock' ? t.stateStock : t.stateMusicos }}</span>
        </div>
        <div>
          <span class="p8-k">{{ t.metaDetect }}</span>
          <span class="p8-v">{{ inspect.detectedModelHint }}</span>
        </div>
        <div>
          <span class="p8-k">{{ t.metaPage }}</span>
          <span class="p8-v"><code>{{ inspect.pageSize }} B</code></span>
        </div>
        <div>
          <span class="p8-k">{{ t.metaKernel }}</span>
          <span class="p8-v"><code>{{ formatBytes(inspect.kernelSize) }}</code></span>
        </div>
        <div>
          <span class="p8-k">{{ t.metaGap }}</span>
          <span class="p8-v"><code>{{ inspect.gapSize }} B</code></span>
        </div>
        <div>
          <span class="p8-k">{{ t.metaEntries }}</span>
          <span class="p8-v"><code>{{ inspect.entryCount }}</code></span>
        </div>
        <div class="p8-span-2">
          <span class="p8-k">{{ t.metaKernelSha }}</span>
          <code class="p8-hash">{{ inspect.kernelSha256 }}</code>
        </div>
      </div>

      <div v-if="modelMismatchText" class="p8-warn">⚠️ {{ modelMismatchText }}</div>
    </div>

    <div class="p8-card">
      <div class="p8-step-title">{{ t.step3 }}</div>
      <button
        type="button"
        class="p8-primary-btn"
        :disabled="!inspect || !manifest || patching"
        @click="runPatch"
      >
        {{ patching ? t.patchingBtn : t.patchBtn }}
      </button>

      <div class="p8-error" v-if="patchError">{{ patchError }}</div>

      <div v-if="result" class="p8-result">
        <div class="p8-download-row">
          <button
            type="button"
            class="p8-dl-btn"
            @click="triggerDownload(result.padded16mImage, outFileName16m)"
          >
            ⬇ {{ t.download16m }} ({{ outFileName16m }})
          </button>
          <button
            type="button"
            class="p8-dl-secondary"
            @click="triggerDownload(result.unpaddedImage, outFileNameUnpadded)"
          >
            {{ t.downloadUnpadded }} ({{ formatBytes(result.unpaddedSize) }})
          </button>
        </div>

        <div class="p8-meta-grid">
          <div>
            <span class="p8-k">{{ t.outSize }}</span>
            <span class="p8-v"><code>{{ formatBytes(result.unpaddedSize) }} / 16.00 MiB</code></span>
          </div>
          <div>
            <span class="p8-k">{{ t.outRamdisk }}</span>
            <span class="p8-v">
              <code>{{ formatBytes(result.newRamdiskGzipSize) }} / {{ formatBytes(result.newRamdiskCpioSize) }}</code>
            </span>
          </div>
          <div class="p8-span-2">
            <span class="p8-k">{{ t.outSha }}</span>
            <div class="p8-copy-line">
              <code class="p8-hash">{{ result.sha256Padded16m }}</code>
              <button type="button" class="p8-copy-btn" @click="copyText('sha', result!.sha256Padded16m)">
                {{ copiedKey === 'sha' ? t.copied : t.copy }}
              </button>
            </div>
          </div>
          <div class="p8-span-2">
            <span class="p8-k">{{ t.outMd5 }}</span>
            <div class="p8-copy-line">
              <code class="p8-hash">{{ result.md5Padded16m }}</code>
              <button type="button" class="p8-copy-btn" @click="copyText('md5', result!.md5Padded16m)">
                {{ copiedKey === 'md5' ? t.copied : t.copy }}
              </button>
            </div>
          </div>
        </div>

        <div class="p8-flash-box">
          <div class="p8-sub-title">{{ t.flashTitle }}</div>
          <p class="p8-muted">{{ t.flashHint }}</p>
          <div class="p8-copy-line">
            <code class="p8-hash">{{ flashCmd }}</code>
            <button type="button" class="p8-copy-btn" @click="copyText('cmd', flashCmd)">
              {{ copiedKey === 'cmd' ? t.copied : t.copy }}
            </button>
          </div>
        </div>

        <details class="p8-ops">
          <summary>{{ t.opsTitle }} ({{ result.operations.length }})</summary>
          <ul>
            <li v-for="(op, idx) in result.operations" :key="idx"><code>{{ op }}</code></li>
          </ul>
        </details>
      </div>
    </div>
  </div>
</template>

<style scoped>
.p8-tool {
  display: flex;
  flex-direction: column;
  gap: 16px;
  margin: 20px 0;
}
.p8-privacy {
  border: 1px solid var(--vp-c-green-2, #10b981);
  background: var(--vp-c-green-soft, rgba(16, 185, 129, 0.1));
  border-radius: 10px;
  padding: 14px 16px;
}
.p8-privacy-title {
  font-weight: 700;
  font-size: 15px;
  color: var(--vp-c-text-1);
  margin-bottom: 6px;
}
.p8-privacy-body {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--vp-c-text-2);
}
.p8-card {
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg-soft);
  border-radius: 10px;
  padding: 16px;
}
.p8-step-title {
  font-weight: 700;
  font-size: 15px;
  margin-bottom: 12px;
}
.p8-models {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
  margin-bottom: 12px;
}
.p8-model-btn {
  display: flex;
  flex-direction: column;
  gap: 4px;
  text-align: left;
  padding: 12px 14px;
  border-radius: 8px;
  border: 1.5px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  cursor: pointer;
  transition: border-color 0.15s, background-color 0.15s;
}
.p8-model-btn span {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}
.p8-model-btn.active {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.p8-overlay-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
}
.p8-badge-ok {
  background: var(--vp-c-green-soft, rgba(16, 185, 129, 0.16));
  color: var(--vp-c-green-1, #10b981);
  padding: 2px 8px;
  border-radius: 999px;
  font-weight: 600;
}
.p8-dropzone {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px 16px;
  border: 2px dashed var(--vp-c-divider);
  border-radius: 10px;
  background: var(--vp-c-bg);
  cursor: pointer;
  text-align: center;
  transition: border-color 0.15s, background-color 0.15s;
}
.p8-dropzone input {
  display: none;
}
.p8-dropzone.dragging,
.p8-dropzone:hover {
  border-color: var(--vp-c-brand-1);
  background: var(--vp-c-brand-soft);
}
.p8-drop-title {
  font-weight: 600;
  font-size: 14px;
}
.p8-drop-sub {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
}
.p8-meta-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
  gap: 10px;
  margin-top: 14px;
}
.p8-meta-grid > div {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
}
.p8-span-2 {
  grid-column: 1 / -1;
}
.p8-k {
  font-size: 11.5px;
  color: var(--vp-c-text-2);
}
.p8-v {
  font-size: 13px;
  font-weight: 500;
}
.p8-hash {
  font-size: 12px;
  word-break: break-all;
}
.p8-warn {
  margin-top: 12px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-yellow-2, #eab308);
  background: var(--vp-c-yellow-soft, rgba(234, 179, 8, 0.12));
  font-size: 13px;
}
.p8-error {
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-red-2, #ef4444);
  background: var(--vp-c-red-soft, rgba(239, 68, 68, 0.12));
  color: var(--vp-c-red-1, #ef4444);
  font-size: 13px;
}
.p8-primary-btn,
.p8-dl-btn {
  padding: 10px 18px;
  border-radius: 8px;
  border: none;
  background: var(--vp-c-brand-1);
  color: var(--vp-c-white, #fff);
  font-weight: 600;
  font-size: 14px;
  cursor: pointer;
}
.p8-primary-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.p8-result {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.p8-download-row {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.p8-dl-secondary,
.p8-copy-btn {
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--vp-c-divider);
  background: var(--vp-c-bg);
  color: var(--vp-c-text-1);
  font-size: 12.5px;
  cursor: pointer;
}
.p8-copy-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.p8-flash-box {
  padding: 12px;
  border-radius: 8px;
  background: var(--vp-c-bg);
  border: 1px solid var(--vp-c-divider);
}
.p8-sub-title {
  font-weight: 600;
  font-size: 13.5px;
  margin-bottom: 4px;
}
.p8-muted {
  font-size: 12.5px;
  color: var(--vp-c-text-2);
  margin: 4px 0 8px;
}
.p8-ops {
  font-size: 12.5px;
}
.p8-ops summary {
  cursor: pointer;
  color: var(--vp-c-text-2);
}
.p8-ops ul {
  margin: 8px 0 0;
  padding-left: 18px;
}
</style>

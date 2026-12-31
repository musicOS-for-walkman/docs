// Fetch the rolling musicOS open-source p8 initramfs overlay bundle into a
// target directory (defaults to public/p8-overlay/ when run directly, or
// .vitepress/dist/p8-overlay/ when invoked from VitePress buildEnd).
//
// Env overrides:
//   P8_OVERLAY_URL         direct tarball URL
//   SKIP_P8_OVERLAY_FETCH=1  skip remote fetch and keep bundled public/p8-overlay/

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_DIR = join(ROOT, 'public', 'p8-overlay')
const TMP_TAR = join(ROOT, '.vitepress', 'cache', 'musicos-initramfs-overlay.tar.gz')
const REPO = process.env.P8_OVERLAY_REPO || 'musicOS-for-walkman/musicOS'
const TAG = process.env.P8_OVERLAY_TAG || 'initramfs-overlay-latest'
const ASSET_NAME = 'musicos-initramfs-overlay.tar.gz'
const PUBLIC_URL =
  process.env.P8_OVERLAY_URL ||
  `https://github.com/${REPO}/releases/download/${TAG}/${ASSET_NAME}`

const REQUIRED_FILES = [
  'manifest.json',
  'common/init',
  'common/boot.sh',
  'zx300a/bootui',
  'zx300a/bootshow',
  'wm1a/bootui',
  'wm1a/bootshow',
]

function hasValidOverlay(dir) {
  return REQUIRED_FILES.every((name) => {
    const p = join(dir, name)
    return existsSync(p) && statSync(p).size > 0
  })
}

export async function fetchP8Overlay(targetDir = DEFAULT_DIR) {
  if (process.env.SKIP_P8_OVERLAY_FETCH === '1') {
    console.log('[fetch-p8-overlay] SKIP_P8_OVERLAY_FETCH=1; keeping existing overlay.')
    return
  }

  let buf
  try {
    console.log(`[fetch-p8-overlay] Checking ${PUBLIC_URL}`)
    const resp = await fetch(PUBLIC_URL, {
      redirect: 'follow',
      headers: { 'User-Agent': 'musicos-docs-build' },
    })
    if (!resp.ok) {
      if (hasValidOverlay(targetDir)) {
        console.warn(
          `[fetch-p8-overlay] Remote overlay unavailable (HTTP ${resp.status}); keeping bundled ${targetDir}.`
        )
        return
      }
      throw new Error(`HTTP ${resp.status} ${resp.statusText}`)
    }
    buf = Buffer.from(await resp.arrayBuffer())
  } catch (err) {
    if (hasValidOverlay(targetDir)) {
      console.warn(
        `[fetch-p8-overlay] Remote overlay fetch failed (${err.message}); keeping bundled ${targetDir}.`
      )
      return
    }
    console.warn(`[fetch-p8-overlay] Unable to fetch p8 overlay (${err.message}).`)
    return
  }

  mkdirSync(dirname(TMP_TAR), { recursive: true })
  writeFileSync(TMP_TAR, buf)

  const stageDir = `${targetDir}.stage`
  rmSync(stageDir, { recursive: true, force: true })
  mkdirSync(stageDir, { recursive: true })
  execFileSync('tar', ['-xzf', TMP_TAR, '-C', stageDir], { stdio: 'inherit' })
  rmSync(TMP_TAR, { force: true })

  if (!hasValidOverlay(stageDir)) {
    rmSync(stageDir, { recursive: true, force: true })
    throw new Error('[fetch-p8-overlay] Extracted overlay is missing required files.')
  }

  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })
  execFileSync('cp', ['-a', `${stageDir}/.`, targetDir], { stdio: 'inherit' })
  rmSync(stageDir, { recursive: true, force: true })
  console.log(`[fetch-p8-overlay] Updated ${targetDir} (${(buf.length / 1024).toFixed(1)} KiB archive)`)
}

const isCli =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isCli) {
  fetchP8Overlay(process.argv[2] || DEFAULT_DIR).catch((err) => {
    console.error(`[fetch-p8-overlay] Error: ${err.message}`)
    process.exit(1)
  })
}

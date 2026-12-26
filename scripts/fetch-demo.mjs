#!/usr/bin/env node
// Fetch the rolling musicOS WebAssembly demo bundle into public/demo/
// before VitePress builds the site.
//
// Env overrides:
//   WASM_DEMO_URL        direct tarball URL (overrides GitHub release lookup)
//   GITHUB_TOKEN         optional token (needed while musicOS-for-walkman/musicOS is private)
//   SKIP_DEMO_FETCH=1    skip download (useful for fast offline doc edits)
//   REQUIRE_DEMO_FETCH=1 fail the build if the download fails

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEMO_DIR = join(ROOT, 'public', 'demo')
const TMP_TAR = join(ROOT, '.vitepress', 'cache', 'musicos-wasm-demo.tar.gz')
const REPO = process.env.WASM_DEMO_REPO || 'musicOS-for-walkman/musicOS'
const TAG = process.env.WASM_DEMO_TAG || 'wasm-demo-latest'
const ASSET_NAME = 'musicos-wasm-demo.tar.gz'
const PUBLIC_URL =
  process.env.WASM_DEMO_URL ||
  `https://github.com/${REPO}/releases/download/${TAG}/${ASSET_NAME}`
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

const REQUIRED_FILES = [
  'index.html',
  'index.js',
  'index.wasm',
  'index.data',
  'wasm-audio-worklet.js',
]

if (process.env.SKIP_DEMO_FETCH === '1') {
  console.log('[fetch-demo] SKIP_DEMO_FETCH=1; skipping.')
  process.exit(0)
}

async function fetchArchive() {
  if (TOKEN && !process.env.WASM_DEMO_URL) {
    const apiUrl = `https://api.github.com/repos/${REPO}/releases/tags/${TAG}`
    console.log(`[fetch-demo] Querying GitHub API ${apiUrl}`)
    const metaResp = await fetch(apiUrl, {
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'musicos-docs-build',
      },
    })
    if (!metaResp.ok) {
      return { ok: false, reason: `GitHub API HTTP ${metaResp.status} ${metaResp.statusText}` }
    }
    const release = await metaResp.json()
    const asset = (release.assets || []).find((a) => a.name === ASSET_NAME)
    if (!asset || !asset.url) {
      return { ok: false, reason: `asset ${ASSET_NAME} not found in release ${TAG}` }
    }
    console.log(`[fetch-demo] Downloading asset via GitHub API (${(asset.size / 1048576).toFixed(2)} MiB)`)
    const binResp = await fetch(asset.url, {
      redirect: 'follow',
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        Accept: 'application/octet-stream',
        'User-Agent': 'musicos-docs-build',
      },
    })
    if (!binResp.ok) {
      return { ok: false, reason: `Asset HTTP ${binResp.status} ${binResp.statusText}` }
    }
    return { ok: true, buf: Buffer.from(await binResp.arrayBuffer()) }
  }

  console.log(`[fetch-demo] Downloading ${PUBLIC_URL}`)
  const resp = await fetch(PUBLIC_URL, {
    redirect: 'follow',
    headers: { 'User-Agent': 'musicos-docs-build' },
  })
  if (!resp.ok) {
    return { ok: false, reason: `HTTP ${resp.status} ${resp.statusText}` }
  }
  return { ok: true, buf: Buffer.from(await resp.arrayBuffer()) }
}

async function main() {
  let result
  try {
    result = await fetchArchive()
  } catch (err) {
    handleUnavailable(`network error: ${err.message}`)
    return
  }

  if (!result.ok) {
    handleUnavailable(result.reason)
    return
  }

  mkdirSync(dirname(TMP_TAR), { recursive: true })
  writeFileSync(TMP_TAR, result.buf)

  rmSync(DEMO_DIR, { recursive: true, force: true })
  mkdirSync(DEMO_DIR, { recursive: true })
  execFileSync('tar', ['-xzf', TMP_TAR, '-C', DEMO_DIR], { stdio: 'inherit' })
  rmSync(TMP_TAR, { force: true })

  for (const name of REQUIRED_FILES) {
    const p = join(DEMO_DIR, name)
    if (!existsSync(p) || statSync(p).size === 0) {
      throw new Error(`extracted bundle is missing or empty: ${name}`)
    }
  }
  console.log(`[fetch-demo] Ready in public/demo/ (${(result.buf.length / 1048576).toFixed(2)} MiB archive)`)
}

function handleUnavailable(reason) {
  const msg = `[fetch-demo] Unable to fetch WASM demo (${reason}).`
  if (process.env.REQUIRE_DEMO_FETCH === '1') {
    console.error(msg)
    process.exit(1)
  }
  if (existsSync(join(DEMO_DIR, 'index.html'))) {
    console.warn(`${msg} Keeping existing public/demo/.`)
  } else {
    console.warn(`${msg} Continuing build without /demo/ bundle.`)
  }
}

main().catch((err) => {
  console.error(`[fetch-demo] Error: ${err.message}`)
  process.exit(1)
})

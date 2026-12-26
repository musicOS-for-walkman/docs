// Fetch the rolling musicOS WebAssembly demo bundle into a target directory
// (defaults to public/demo/ when run directly, or .vitepress/dist/demo/ when
// invoked from VitePress buildEnd).
//
// Env overrides:
//   WASM_DEMO_URL        direct tarball URL (overrides GitHub release lookup)
//   DEMO_MEDIA_BASE_URL  remote media root URL (e.g. Cloudflare R2 bucket with manifest.json)
//   GITHUB_TOKEN         optional token (only needed if musicOS repo is private)
//   SKIP_DEMO_FETCH=1    skip download (useful for fast offline doc edits)
//   REQUIRE_DEMO_FETCH=1 fail the build if the download fails (auto-enabled on CF_PAGES=1)

import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_DEMO_DIR = join(ROOT, 'public', 'demo')
const TMP_TAR = join(ROOT, '.vitepress', 'cache', 'musicos-wasm-demo.tar.gz')
const REPO = process.env.WASM_DEMO_REPO || 'musicOS-for-walkman/musicOS'
const TAG = process.env.WASM_DEMO_TAG || 'wasm-demo-latest'
const ASSET_NAME = 'musicos-wasm-demo.tar.gz'
const PUBLIC_URL =
  process.env.WASM_DEMO_URL ||
  `https://github.com/${REPO}/releases/download/${TAG}/${ASSET_NAME}`
const DEFAULT_MEDIA_BASE = 'https://media.musicos.ntzyz.io/'
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || ''

const REQUIRED_FILES = [
  'index.html',
  'index.js',
  'index.wasm',
  'index.data',
  'wasm-audio-worklet.js',
]

function hasValidBundle(dir) {
  return REQUIRED_FILES.every((name) => {
    const p = join(dir, name)
    return existsSync(p) && statSync(p).size > 0
  })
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

export async function fetchDemo(targetDir = DEFAULT_DEMO_DIR) {
  if (process.env.SKIP_DEMO_FETCH === '1') {
    console.log('[fetch-demo] SKIP_DEMO_FETCH=1; skipping.')
    return
  }
  if (hasValidBundle(targetDir)) {
    console.log(`[fetch-demo] Bundle already present in ${targetDir}; reusing.`)
    return
  }

  const required =
    process.env.REQUIRE_DEMO_FETCH === '1' || process.env.CF_PAGES === '1'

  let result
  try {
    result = await fetchArchive()
  } catch (err) {
    handleUnavailable(`network error: ${err.message}`, targetDir, required)
    return
  }

  if (!result.ok) {
    handleUnavailable(result.reason, targetDir, required)
    return
  }

  mkdirSync(dirname(TMP_TAR), { recursive: true })
  writeFileSync(TMP_TAR, result.buf)

  rmSync(targetDir, { recursive: true, force: true })
  mkdirSync(targetDir, { recursive: true })
  execFileSync('tar', ['-xzf', TMP_TAR, '-C', targetDir], { stdio: 'inherit' })
  rmSync(TMP_TAR, { force: true })

  for (const name of REQUIRED_FILES) {
    const p = join(targetDir, name)
    if (!existsSync(p) || statSync(p).size === 0) {
      throw new Error(`extracted bundle is missing or empty: ${name}`)
    }
  }

  // Stamp index.js with a content hash so returning browsers and CDN caches
  // never mix a cached index.js with a freshly deployed index.wasm.
  // Match both quoted and Emscripten-minified unquoted src=index.js attributes.
  const version = createHash('sha256')
    .update(readFileSync(join(targetDir, 'index.js')))
    .update(readFileSync(join(targetDir, 'index.wasm')))
    .digest('hex')
    .slice(0, 10)
  const htmlPath = join(targetDir, 'index.html')
  const html = readFileSync(htmlPath, 'utf8')
  let stamped = html.replace(
    /\bsrc=(["']?)index\.js(?:\?[^"'\s>]*)?\1/,
    `src="index.js?v=${version}"`
  )
  if (stamped === html) {
    throw new Error('failed to stamp index.js script tag in index.html')
  }
  const mediaBase = (process.env.DEMO_MEDIA_BASE_URL ?? DEFAULT_MEDIA_BASE).trim()
  if (mediaBase) {
    const withMedia = stamped.replace('__MUSICOS_MEDIA_BASE__', mediaBase)
    if (withMedia === stamped) {
      throw new Error('failed to stamp __MUSICOS_MEDIA_BASE__ in index.html')
    }
    stamped = withMedia
    console.log(`[fetch-demo] Configured remote media base: ${mediaBase}`)
  }
  writeFileSync(htmlPath, stamped, 'utf8')
  console.log(`[fetch-demo] Ready in ${targetDir} (${(result.buf.length / 1048576).toFixed(2)} MiB archive, v=${version})`)
}

function handleUnavailable(reason, targetDir, required) {
  const msg = `[fetch-demo] Unable to fetch WASM demo (${reason}).`
  if (required) {
    throw new Error(msg)
  }
  if (existsSync(join(targetDir, 'index.html'))) {
    console.warn(`${msg} Keeping existing ${targetDir}.`)
  } else {
    console.warn(`${msg} Continuing build without /demo/ bundle.`)
  }
}

const isCli =
  process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isCli) {
  fetchDemo(process.argv[2] || DEFAULT_DEMO_DIR).catch((err) => {
    console.error(`[fetch-demo] Error: ${err.message}`)
    process.exit(1)
  })
}

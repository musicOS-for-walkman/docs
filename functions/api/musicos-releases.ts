// Cloudflare Pages Function: same-origin listing of official musicOS rootfs
// releases from github.com/musicOS-for-walkman/musicOS so the Web Installer
// can offer one-click online rootfs downloads without GitHub CORS failures.

const REPO = 'musicOS-for-walkman/musicOS'
const IGNORED_TAGS = new Set(['wasm-demo-latest', 'initramfs-overlay-latest'])

interface GitHubAsset {
  name: string
  size: number
  browser_download_url: string
}

interface GitHubRelease {
  tag_name: string
  name: string
  published_at: string
  prerelease: boolean
  draft: boolean
  html_url: string
  assets: GitHubAsset[]
}

export async function onRequestGet(): Promise<Response> {
  try {
    const resp = await fetch(
      `https://api.github.com/repos/${REPO}/releases?per_page=15`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'musicos-web-installer',
        },
      }
    )
    if (!resp.ok) {
      return Response.json(
        { releases: [], error: `GitHub API returned HTTP ${resp.status}` },
        { status: 502, headers: { 'Cache-Control': 'no-store' } }
      )
    }
    const raw = (await resp.json()) as GitHubRelease[]
    const releases = raw
      .filter((r) => !r.draft && !IGNORED_TAGS.has(r.tag_name))
      .map((r) => {
        const assets = (r.assets || [])
          .filter(
            (a) =>
              a.name.endsWith('.ext4.gz') ||
              a.name.endsWith('.ext4') ||
              a.name === 'SHA256SUMS.txt' ||
              a.name.endsWith('.sha256')
          )
          .map((a) => ({
            name: a.name,
            size: a.size,
            downloadUrl: `/api/musicos-asset?tag=${encodeURIComponent(r.tag_name)}&name=${encodeURIComponent(a.name)}`,
            githubUrl: a.browser_download_url,
          }))
        return {
          tag: r.tag_name,
          name: r.name || r.tag_name,
          publishedAt: r.published_at,
          prerelease: r.prerelease,
          htmlUrl: r.html_url,
          assets,
        }
      })
      .filter((r) => r.assets.some((a) => a.name.endsWith('.ext4.gz') || a.name.endsWith('.ext4')))

    return Response.json(
      { releases },
      {
        headers: {
          'Cache-Control': 'public, max-age=300',
        },
      }
    )
  } catch (err) {
    return Response.json(
      { releases: [], error: err instanceof Error ? err.message : String(err) },
      { status: 502, headers: { 'Cache-Control': 'no-store' } }
    )
  }
}

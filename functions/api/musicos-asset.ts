// Cloudflare Pages Function: strictly allowlisted streaming proxy for
// musicOS-for-walkman/musicOS GitHub Release assets so browsers can fetch
// rootfs images & SHA256SUMS.txt same-origin without CORS blocks.

const REPO = 'musicOS-for-walkman/musicOS'
const SAFE_SEGMENT = /^[A-Za-z0-9._-]+$/

export async function onRequestGet(context: { request: Request }): Promise<Response> {
  const url = new URL(context.request.url)
  const tag = url.searchParams.get('tag') || ''
  const name = url.searchParams.get('name') || ''

  if (!SAFE_SEGMENT.test(tag) || !SAFE_SEGMENT.test(name)) {
    return new Response('Invalid tag or asset name', { status: 400 })
  }
  if (
    !name.endsWith('.ext4.gz') &&
    !name.endsWith('.ext4') &&
    !name.endsWith('.sha256') &&
    name !== 'SHA256SUMS.txt'
  ) {
    return new Response('Asset type not allowed', { status: 403 })
  }

  const upstreamUrl = `https://github.com/${REPO}/releases/download/${encodeURIComponent(tag)}/${encodeURIComponent(name)}`
  const upstream = await fetch(upstreamUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'musicos-web-installer' },
  })
  if (!upstream.ok || !upstream.body) {
    return new Response(`Upstream returned HTTP ${upstream.status}`, {
      status: upstream.status === 404 ? 404 : 502,
    })
  }

  const headers = new Headers()
  headers.set(
    'Content-Type',
    name.endsWith('.txt') || name.endsWith('.sha256')
      ? 'text/plain; charset=utf-8'
      : 'application/octet-stream'
  )
  const contentLength = upstream.headers.get('Content-Length')
  if (contentLength) headers.set('Content-Length', contentLength)
  headers.set('Cache-Control', 'public, max-age=3600')

  return new Response(upstream.body, {
    status: 200,
    headers,
  })
}

// Cloudflare Pages Function: when the front end is served by Cloudflare Pages,
// every /api request on voxmidi.com comes here and is passed on to the home PC
// through the tunnel hostname in API_ORIGIN (for example https://api.voxmidi.com).
// The site keeps one address, so sign-in and downloads work as before.
//
// Settings in the Pages project (Settings > Variables and secrets):
//   API_ORIGIN   the tunnel hostname, https://...
//   PROXY_KEY    a long random secret, the same value as PAGES_PROXY_KEY in
//                backend/.env on the PC. It lets nginx trust the visitor
//                address this function passes on, so request limits stay
//                per visitor.
//
// When the PC is off or the tunnel is down, the browser gets a short JSON
// answer with offline: true, and the app shows its offline notice.

const OFFLINE_STATUSES = new Set([502, 503, 504, 520, 521, 522, 523, 524, 525, 526, 530])
// Headers Cloudflare sets itself or that would point the request at the wrong host
const DROP = ['host', 'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'x-forwarded-for', 'x-real-ip', 'x-voxmidi-client-ip', 'x-voxmidi-proxy-key']

export function offlineResponse() {
  return new Response(
    JSON.stringify({
      offline: true,
      detail: "VoxMIDI's studio computer is offline right now. Your songs are safe, so please try again in a little while.",
    }),
    { status: 503, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'retry-after': '60' } },
  )
}

export async function proxy(request, env, fetchFn = fetch) {
  if (!env.API_ORIGIN) return offlineResponse()
  const url = new URL(request.url)
  const target = new URL(url.pathname + url.search, env.API_ORIGIN)

  const headers = new Headers(request.headers)
  const visitor = request.headers.get('cf-connecting-ip') || ''
  for (const h of DROP) headers.delete(h)
  if (visitor) headers.set('x-voxmidi-client-ip', visitor)
  if (env.PROXY_KEY) headers.set('x-voxmidi-proxy-key', env.PROXY_KEY)

  const method = request.method.toUpperCase()
  const init = { method, headers, redirect: 'manual' }
  if (method !== 'GET' && method !== 'HEAD') {
    init.body = request.body
    init.duplex = 'half'
  }

  let res
  try {
    res = await fetchFn(target.toString(), init)
  } catch {
    return offlineResponse()
  }
  // Cloudflare's own error pages (tunnel down, PC unreachable) are HTML; the
  // backend's own errors are JSON and pass through unchanged.
  const type = res.headers.get('content-type') || ''
  if (OFFLINE_STATUSES.has(res.status) && !type.includes('application/json')) return offlineResponse()
  return res
}

export const onRequest = ({ request, env }) => proxy(request, env)

// Is the studio computer (the backend on the home PC) reachable? The front end
// can load from Cloudflare Pages while the PC is off, so the app checks and
// shows a notice instead of failing on every button.

const OFFLINE_STATUSES = [502, 503, 504, 520, 521, 522, 523, 524, 530]

export async function checkServer(fetchFn = fetch, timeoutMs = 8000) {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null
  try {
    const res = await fetchFn('/api/health', { cache: 'no-store', signal: ctrl?.signal })
    if (res.ok) return true
    if (!OFFLINE_STATUSES.includes(res.status)) return true // the server answered, even if with an error
    const body = await res.json().catch(() => null)
    // A JSON answer from the backend itself means it is up; Cloudflare's error
    // pages and the Pages proxy's offline answer mean it is not.
    return Boolean(body) && body.offline !== true
  } catch {
    return false
  } finally {
    if (timer) clearTimeout(timer)
  }
}

// Watches the server: checks now, then every 60 s while up and every 15 s
// while down, and again when the browser comes back online. Returns a stop function.
export function watchServer(onChange, { fetchFn = fetch, upMs = 60_000, downMs = 15_000 } = {}) {
  let stopped = false
  let timer = null
  let last = null
  const run = async () => {
    if (stopped) return
    const up = await checkServer(fetchFn)
    if (stopped) return
    if (up !== last) {
      last = up
      onChange(up)
    }
    timer = setTimeout(run, up ? upMs : downMs)
  }
  const recheck = () => {
    clearTimeout(timer)
    run()
  }
  window.addEventListener('online', recheck)
  window.addEventListener('voxmidi:recheck-server', recheck)
  run()
  return () => {
    stopped = true
    clearTimeout(timer)
    window.removeEventListener('online', recheck)
    window.removeEventListener('voxmidi:recheck-server', recheck)
  }
}

// Sends the browser's crashes to the server (POST /api/client-errors), which
// logs them and passes them to error tracking when that's set up. At most 5
// reports per page load, and never anything typed in the app.
const IGNORE = [/ResizeObserver loop/, /Loading chunk .* failed/, /AbortError/]
let sent = 0

export function report(message, stack = '', send = (body) => navigator.sendBeacon?.('/api/client-errors', new Blob([body], { type: 'application/json' }))) {
  const msg = String(message || '').slice(0, 500)
  if (!msg || sent >= 5 || IGNORE.some((r) => r.test(msg))) return false
  sent += 1
  try {
    send(JSON.stringify({ message: msg, stack: String(stack || '').slice(0, 2000), where: location.pathname }))
  } catch {
    // reporting must never cause another error
  }
  return true
}

export function resetForTests() {
  sent = 0
}

export function installErrorReporting() {
  if (import.meta.env.DEV || import.meta.env.MODE === 'test') return
  window.addEventListener('error', (e) => report(e.message, e.error?.stack))
  window.addEventListener('unhandledrejection', (e) => report(e.reason?.message || String(e.reason), e.reason?.stack))
}

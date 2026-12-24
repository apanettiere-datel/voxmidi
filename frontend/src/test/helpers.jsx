import { vi } from 'vitest'
import { render } from '@testing-library/react'
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom'
import App from '@/App'
import AuthProvider from '@/components/voxmidi/AuthProvider'
import { AuthFetchProvider } from '@/lib/authFetch.jsx'
import { JobsProvider } from '@/lib/JobsContext.jsx'
import compose from './fixtures/compose.json'

const USAGE = { used: 0, limit: 50, remaining: 50, reset_date: '2027-01-01', total_spend: 0 }

function json(body, status = 200) {
  return Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }))
}

// A stand-in API: answers the calls each screen makes on load, plus compose.
export function installFetch(overrides = {}) {
  const calls = []
  const fetch = vi.fn((input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url
    const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0]
    const method = (init.method || 'GET').toUpperCase()
    calls.push(`${method} ${path}`)
    const key = `${method} ${path}`
    if (overrides[key]) return overrides[key](init)
    if (path === '/api/usage') return json(USAGE)
    if (key === 'POST /api/studio/compose') return json({ ...compose, usage: { ...USAGE, used: 1, remaining: 49 } })
    if (key === 'GET /api/studio/projects') return json({ projects: [] })
    if (key === 'POST /api/studio/projects') return json({ id: 'p1', name: 'Test song', updated_at: new Date().toISOString() })
    if (path.startsWith('/api/studio/projects/')) return json({ id: 'p1' })
    if (path === '/api/library' || path === '/api/presets') return json([])
    if (path.startsWith('/api/status/')) return json({ status: 'complete', progress: 100, result: {} })
    return json({})
  })
  globalThis.fetch = fetch
  window.fetch = fetch
  return { fetch, calls }
}

export let currentPath = '/'
export let go = () => {}
function PathSpy() {
  currentPath = useLocation().pathname
  go = useNavigate()
  return null
}

export function renderApp(path) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <AuthFetchProvider>
          <JobsProvider>
            <App />
            <PathSpy />
          </JobsProvider>
        </AuthFetchProvider>
      </AuthProvider>
    </MemoryRouter>
  )
}

// Collects console.error output and uncaught errors so a test can fail on them.
export function watchErrors() {
  const errors = []
  const orig = console.error
  console.error = (...args) => { errors.push(args.map(String).join(' ').slice(0, 500)); }
  const onErr = (e) => errors.push(`uncaught: ${e.message || e.reason}`)
  window.addEventListener('error', onErr)
  window.addEventListener('unhandledrejection', onErr)
  return {
    errors,
    stop() { console.error = orig; window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onErr) },
  }
}

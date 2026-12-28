import { describe, it, expect, vi } from 'vitest'
import { proxy } from '../../functions/api/[[path]].js'

const env = { API_ORIGIN: 'https://api.example.test', PROXY_KEY: 'secret-key' }

function req(path, init = {}) {
  return new Request(`https://voxmidi.test${path}`, {
    headers: { 'cf-connecting-ip': '203.0.113.9', authorization: 'Bearer t', 'x-voxmidi-proxy-key': 'forged' },
    ...init,
  })
}

describe('Cloudflare Pages /api proxy', () => {
  it('passes the request to the tunnel host with the visitor and key', async () => {
    const fetchFn = vi.fn(async () => new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))
    const res = await proxy(req('/api/library?x=1'), env, fetchFn)
    expect(res.status).toBe(200)
    const [url, init] = fetchFn.mock.calls[0]
    expect(url).toBe('https://api.example.test/api/library?x=1')
    expect(init.headers.get('authorization')).toBe('Bearer t')
    expect(init.headers.get('x-voxmidi-client-ip')).toBe('203.0.113.9')
    expect(init.headers.get('x-voxmidi-proxy-key')).toBe('secret-key') // a forged key from the browser is replaced
    expect(init.headers.get('cf-connecting-ip')).toBeNull()
    expect(init.body).toBeUndefined()
  })

  it('sends a POST body on', async () => {
    const fetchFn = vi.fn(async (_u, init) => new Response(await new Response(init.body).text(), { status: 200 }))
    const res = await proxy(req('/api/studio/projects', { method: 'POST', body: 'hello' }), env, fetchFn)
    expect(await res.text()).toBe('hello')
  })

  it('answers offline when the PC cannot be reached', async () => {
    const res = await proxy(req('/api/health'), env, async () => { throw new Error('connect failed') })
    expect(res.status).toBe(503)
    expect((await res.json()).offline).toBe(true)
  })

  it("turns Cloudflare's tunnel error page into the offline answer", async () => {
    const res = await proxy(req('/api/health'), env, async () => new Response('<html>1033</html>', { status: 530, headers: { 'content-type': 'text/html' } }))
    expect((await res.json()).offline).toBe(true)
  })

  it("passes the backend's own JSON errors through", async () => {
    const res = await proxy(req('/api/health/deep'), env, async () => new Response('{"ok":false}', { status: 503, headers: { 'content-type': 'application/json' } }))
    expect(await res.json()).toEqual({ ok: false })
  })

  it('without a sending key it sends none, and with no API_ORIGIN it is offline', async () => {
    const fetchFn = vi.fn(async () => new Response('', { status: 200 }))
    await proxy(req('/api/usage'), { API_ORIGIN: env.API_ORIGIN }, fetchFn)
    expect(fetchFn.mock.calls[0][1].headers.get('x-voxmidi-proxy-key')).toBeNull()
    const res = await proxy(req('/api/usage'), {}, fetchFn)
    expect(res.status).toBe(503)
  })
})

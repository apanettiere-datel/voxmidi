import { describe, it, expect } from 'vitest'
import { checkServer } from '../lib/serverStatus'

const json = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

describe('checkServer', () => {
  it('is up when /api/health answers', async () => {
    expect(await checkServer(json(200, { status: 'ok' }))).toBe(true)
  })
  it('is down when the request fails', async () => {
    expect(await checkServer(async () => { throw new TypeError('Failed to fetch') })).toBe(false)
  })
  it("is down on Cloudflare's error pages", async () => {
    expect(await checkServer(async () => new Response('<html>522</html>', { status: 522 }))).toBe(false)
    expect(await checkServer(async () => new Response('<html>1033</html>', { status: 530 }))).toBe(false)
  })
  it("is down on the Pages proxy's offline answer", async () => {
    expect(await checkServer(json(503, { offline: true }))).toBe(false)
  })
  it('is up when the backend itself answers with an error', async () => {
    expect(await checkServer(json(503, { detail: 'busy' }))).toBe(true)
    expect(await checkServer(json(500, { detail: 'oops' }))).toBe(true)
  })
})

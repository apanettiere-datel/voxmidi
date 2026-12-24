// Smoke tests: every screen mounts without crashing or logging errors, in dev
// mode (no Clerk key) with a stand-in API.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { screen, waitFor, fireEvent } from '@testing-library/react'
import { act } from '@testing-library/react'
import * as h from './helpers'
const { installFetch, renderApp, watchErrors } = h

const SCREENS = [
  ['/', 'Generate Beat'],
  ['/describe', 'Generate Beat'],
  ['/record', null],
  ['/tap', null],
  ['/song', null],
  ['/song/drums', null],
  ['/song/roll', null],
  ['/riff', null],
  ['/generate', null],
  ['/jam', null],
  ['/drums', null],
  ['/midi', null],
  ['/library', null],
  ['/settings', null],
  ['/share/abc123', null],
]

let watch
beforeEach(() => { localStorage.clear(); installFetch(); watch = watchErrors() })
afterEach(() => watch.stop())

describe('every screen opens', () => {
  for (const [path, text] of SCREENS) {
    it(path, async () => {
      renderApp(path)
      // pages load on first visit, so wait until the loading note is gone
      await waitFor(() => expect(screen.queryByText('Loading...')).toBeNull(), { timeout: 5000 })
      await new Promise((r) => setTimeout(r, 50))
      expect(document.body.textContent.length).toBeGreaterThan(20)
      if (text) expect(screen.getAllByText(text).length).toBeGreaterThan(0)
      expect(watch.errors).toEqual([])
    })
  }
})

describe('a song from words', () => {
  it('describes a beat, opens it, then every song screen opens with it', async () => {
    const { calls } = installFetch()
    renderApp('/describe')
    fireEvent.change(screen.getByPlaceholderText(/late night drive/i), { target: { value: 'chill lo-fi beat with soft keys, 85 bpm' } })
    fireEvent.click(screen.getByText('Generate Beat'))
    const open = await screen.findByText('Open the song', {}, { timeout: 4000 })
    expect(calls).toContain('POST /api/studio/compose')
    fireEvent.click(open)
    await waitFor(() => expect(h.currentPath).toBe('/song'))
    expect(document.body.textContent).toMatch(/drums/i)
    // Transport: play then stop on the fake audio engine
    await act(async () => { fireEvent.click(screen.getByTitle('Play (space)')); await new Promise((r) => setTimeout(r, 100)) })
    await act(async () => { fireEvent.click(screen.getByTitle('Stop')); await new Promise((r) => setTimeout(r, 20)) })
    for (const path of ['/song/drums', '/song/roll', '/riff', '/record', '/tap', '/describe', '/song']) {
      await act(async () => { h.go(path); await new Promise((r) => setTimeout(r, 50)) })
      expect(h.currentPath).toBe(path)
    }
    expect(watch.errors).toEqual([])
  })
})

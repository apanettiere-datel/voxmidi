import { expect } from '@playwright/test'

export const STORE_KEY = 'voxmidi.studio.project.v1'

// Collect page errors and failed API calls; tests assert the list stays empty.
export function watch(page) {
  const problems = []
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`) })
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500 && !r.url().match(/\/api\/(studio\/(ask|song)\/ai|ai-generate-lyrics|enhance-prompt)/)) problems.push(`HTTP ${r.status()} ${r.url()}`) })
  return problems
}

// Short songs keep the offline audio renders (export, band, AI parts) quick.
export async function shortSongs(page, sections = [['Verse', 2], ['Chorus', 2]]) {
  await page.route('**/api/studio/compose', async (route) => {
    const body = JSON.parse(route.request().postData() || '{}')
    if (!body.structure) body.structure = sections.map(([kind, bars]) => ({ kind, bars }))
    await route.continue({ postData: JSON.stringify(body) })
  })
}

export async function makeSong(page, prompt = 'chill lo-fi beat with soft keys, 85 bpm') {
  await go(page, '/describe')
  await page.getByPlaceholder(/late night drive/i).fill(prompt)
  await page.getByRole('button', { name: /Generate Beat/ }).click()
  await page.getByRole('button', { name: 'Open the song' }).click()
  await expect(page).toHaveURL(/\/song$/)
  await loaded(page)
}

// Pages load their code on first visit: wait until the loading note is gone.
export async function loaded(page) {
  await expect(page.getByText('Loading...', { exact: true })).toHaveCount(0, { timeout: 20_000 })
}
export async function go(page, url) {
  await page.goto(url)
  await loaded(page)
}

const read = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || 'null'), STORE_KEY)
// The studio saves to localStorage a moment after each change, so wait for it.
export async function project(page) {
  let p = null
  await expect.poll(async () => (p = await read(page)) !== null, { timeout: 10_000 }).toBe(true)
  return p
}
export const noteCount = async (page) => (await project(page)).tracks.reduce((a, t) => a + t.notes.length, 0)
export const takeIds = async (page) => (await project(page)).tracks.flatMap((t) => (t.clips || []).map((c) => c.takeId))

// Phone sizes have touch; the computer sizes (Chrome and Safari's engine) don't
export const isTouch = (testInfo) => !!testInfo.project.use.hasTouch

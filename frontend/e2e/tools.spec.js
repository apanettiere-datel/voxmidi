import { test, expect } from '@playwright/test'
import { watch, go } from './helpers'
import { fakeInterface } from './fakeInterface'

async function recordFor(page, ms) {
  await page.getByRole('button', { name: 'Start recording' }).first().click()
  await page.waitForTimeout(ms)
  await page.getByRole('button', { name: 'Stop recording' }).first().click()
  await expect(page.getByText('Re-record')).toBeVisible()
}

test('Song Generator makes an instrumental (stand-in)', async ({ page }) => {
  const problems = watch(page)
  await go(page, '/generate')
  await page.locator('textarea').first().fill('A chill summer vibe with acoustic guitar and soft drums')
  await page.getByText('Instrumental only').click()
  await page.getByRole('button', { name: /^Generate/ }).last().click()
  await expect(page.getByRole('button', { name: /Remix/ })).toBeVisible({ timeout: 60_000 })
  expect(problems).toEqual([])
})

test('Jam generates parts around a recorded riff (stand-in)', async ({ page, browserName }) => {
  const problems = watch(page)
  // Safari's engine has no fake microphone of its own
  if (browserName === 'webkit') await fakeInterface(page, { left: 220 })
  await go(page, '/jam')
  await recordFor(page, 3000)
  await page.getByRole('button', { name: /Generate parts/ }).click()
  await expect(page.getByText(/your riff/i).first()).toBeVisible({ timeout: 60_000 })
  expect(problems).toEqual([])
})

test('Beatbox drums turns a recording into a grid', async ({ page, browserName }) => {
  const problems = watch(page)
  // Safari's engine has no fake microphone of its own
  if (browserName === 'webkit') await fakeInterface(page, { left: 220 })
  await go(page, '/drums')
  await recordFor(page, 3000)
  await page.getByRole('button', { name: /Analyze beatbox/ }).click()
  await expect(page.getByText(/BPM · 1\/16 steps/)).toBeVisible({ timeout: 30_000 })
  expect(problems).toEqual([])
})

test('MIDI Workshop: AI generate downloads MIDI, reference finds notes', async ({ page }) => {
  const problems = watch(page)
  await go(page, '/midi')
  await page.locator('textarea').first().fill('Dark trap beat 140bpm with haunting melody')
  await page.getByRole('button', { name: /^Generate/ }).last().click()
  const dl = page.getByRole('link', { name: 'Download MIDI' }).first()
  await expect(dl).toBeVisible({ timeout: 30_000 })
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()])
  expect(download.suggestedFilename()).toMatch(/\.mid$/)

  await go(page, '/midi')
  await page.getByRole('button', { name: /Reference/ }).first().click()
  await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/riff.wav')
  await page.getByRole('button', { name: /Convert|Transcribe|Extract/ }).first().click()
  await expect(page.getByText(/[1-9]\d* track\(s\)/)).toBeVisible({ timeout: 90_000 })
  expect(problems).toEqual([])
})

test('a Song Generator result opens in the studio, and the Library lists studio songs', async ({ page }) => {
  const problems = watch(page)
  await go(page, '/generate')
  await page.locator('textarea').first().fill('A chill summer vibe with acoustic guitar and soft drums')
  await page.getByText('Instrumental only').click()
  await page.getByRole('button', { name: /^Generate/ }).last().click()
  await page.getByRole('button', { name: 'Open in the studio' }).first().click({ timeout: 60_000 })
  await expect(page).toHaveURL(/\/song$/)
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.project.v1') || 'null')?.tracks?.filter((t) => t.notes?.length).length || 0)).toBeGreaterThan(1)
  // Save it, then find it under Studio songs in the Library and open it from there
  await page.getByRole('button', { name: /song/i }).filter({ hasText: /Pop|Generated|song/ }).first().click()
  await page.getByRole('button', { name: /^Save( song)?$/ }).first().click()
  await expect(page.getByText(/Saved "/)).toBeVisible()
  await go(page, '/library')
  const studio = page.getByRole('region', { name: 'Studio songs' })
  await expect(studio).toBeVisible()
  await studio.getByRole('button').first().click()
  await expect(page).toHaveURL(/\/song$/)
  // Every Library entry has a preview player or real audio
  await go(page, '/library')
  await expect(page.locator('audio').first()).toBeAttached()
  expect(problems).toEqual([])
})

// iPhone Safari can't record WebM, only MP4/AAC. Make this browser behave the
// same way and check that a recording still goes up, named .m4a, and works.
test('a recording in MP4, as iPhone Safari makes, uploads and analyzes', async ({ page, browserName }) => {
  const problems = watch(page)
  // Safari's engine has no fake microphone of its own
  if (browserName === 'webkit') await fakeInterface(page, { left: 220 })
  await page.addInitScript(() => {
    const real = MediaRecorder.isTypeSupported.bind(MediaRecorder)
    MediaRecorder.isTypeSupported = (t) => !/webm|ogg/.test(t) && real(t)
    window.__uploads = []
    const append = FormData.prototype.append
    FormData.prototype.append = function (name, value, filename) {
      if (value instanceof Blob) window.__uploads.push({ name, filename, type: value.type })
      return append.apply(this, arguments)
    }
  })
  await go(page, '/drums')
  await recordFor(page, 3000)
  await page.getByRole('button', { name: /Analyze beatbox/ }).click()
  await expect.poll(() => page.evaluate(() => window.__uploads)).toEqual([expect.objectContaining({ name: 'beatbox', filename: 'beatbox.m4a', type: expect.stringMatching(/^audio\/mp4/) })])
  await expect(page.getByText(/BPM · 1\/16 steps/)).toBeVisible({ timeout: 30_000 })
  expect(problems).toEqual([])
})

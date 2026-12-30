import { test, expect } from '@playwright/test'
import fs from 'fs'
import { watch, shortSongs, makeSong, project, noteCount, takeIds, isTouch, go } from './helpers'
import { fakeInterface } from './fakeInterface'

test.beforeEach(async ({ page }) => { await shortSongs(page) })

test('describe a beat, play it and export valid files', async ({ page }) => {
  const problems = watch(page)
  await makeSong(page)
  await expect.poll(async () => (await project(page)).tracks.map((t) => t.name).join()).toMatch(/Drums.*Chords.*Melody/)
  await page.getByTitle('Play (space)').click()
  await page.waitForTimeout(500)
  await page.getByTitle('Stop').click()
  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('.mid')
  await expect(dialog).toContainText('_mix.wav')
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export Files' }).click()])
  expect(download.suggestedFilename()).toMatch(/\.zip$/)
  const bytes = fs.readFileSync(await download.path())
  expect(bytes.subarray(0, 4).toString('hex')).toBe('504b0304') // a zip
  const names = bytes.toString('latin1').match(/[\w-]+\.(mid|wav|json)/g)
  expect(names.some((n) => n.endsWith('.mid'))).toBeTruthy()
  expect(names.some((n) => n.endsWith('_mix.wav'))).toBeTruthy()
  expect(problems).toEqual([])
})

test('piano roll: tap or click adds a note, a finger swipe only scrolls', async ({ page, browserName }, testInfo) => {
  // The finger swipe is sent through Chrome's own touch input
  test.skip(browserName === 'webkit' && isTouch(testInfo), 'touch swipe needs Chrome')
  const problems = watch(page)
  await makeSong(page)
  await go(page, '/song/roll')
  const grid = page.locator('div.cursor-crosshair').first()
  const before = await noteCount(page)
  if (isTouch(testInfo)) {
    const box = await grid.boundingBox()
    const cdp = await page.context().newCDPSession(page)
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
    await touch('touchStart', box.x + 150, box.y + 200)
    for (let i = 1; i <= 8; i++) await touch('touchMove', box.x + 150 - i * 12, box.y + 200 - i * 15)
    await touch('touchEnd')
    await page.waitForTimeout(200)
    expect(await noteCount(page)).toBe(before)
    await grid.tap({ position: { x: 30, y: 30 } })
  } else {
    await grid.click({ position: { x: 30, y: 30 } })
  }
  await expect.poll(() => noteCount(page)).toBe(before + 1)
  expect(problems).toEqual([])
})

test('drum editor: toggle a step and undo it', async ({ page }) => {
  const problems = watch(page)
  await makeSong(page)
  await go(page, '/song/drums')
  const hits = async () => Number((await page.getByText(/\d+ hits/).first().innerText()).match(/\d+/)[0])
  const before = await hits()
  const label = await page.getByText('Snare', { exact: true }).first().boundingBox()
  await page.mouse.click(label.x + label.width + 60, label.y + label.height / 2)
  await expect.poll(hits).toBe(before + 1)
  await page.getByTitle('Undo').click()
  await expect.poll(hits).toBe(before)
  expect(problems).toEqual([])
})

test('record a take with the microphone and place it', async ({ page, browserName }) => {
  const problems = watch(page)
  // Safari's engine has no fake microphone of its own
  if (browserName === 'webkit') await fakeInterface(page, { left: 220 })
  await makeSong(page)
  await go(page, '/record')
  await page.getByRole('button', { name: 'Guitar or keys' }).first().click()
  const before = (await takeIds(page)).length
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await page.waitForTimeout(8000)
  const stop = page.getByRole('button', { name: 'Stop recording' })
  if (await stop.isVisible()) await stop.click()
  // With a song open, the take lands on its track straight away
  await expect.poll(async () => (await takeIds(page)).length).toBe(before + 1)
  // and can still be placed again from the takes list
  await page.getByRole('button', { name: 'Use this take' }).click()
  await expect(page).toHaveURL(/\/song$/)
  await expect.poll(async () => (await takeIds(page)).length).toBe(before + 2)
  expect(problems).toEqual([])
})

test('tap a groove with K, S and H', async ({ page }) => {
  const problems = watch(page)
  await makeSong(page)
  await go(page, '/tap')
  for (const k of 'kshkhshk') { await page.keyboard.press(k); await page.waitForTimeout(120) }
  await expect(page.getByText('Captured onsets: 8')).toBeVisible()
  await page.getByRole('button', { name: 'Snap to the grid' }).click()
  await expect(page).toHaveURL(/\/song$/)
  expect(problems).toEqual([])
})

test('build a band around an uploaded riff', async ({ page }) => {
  const problems = watch(page)
  await go(page, '/riff')
  await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/riff.wav')
  await expect(page.getByText(/100 BPM · A minor/)).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: /Confirm/ }).first().click()
  await page.getByRole('button', { name: 'Build the Band' }).click()
  await expect(page).toHaveURL(/\/song$/)
  await expect.poll(async () => (await project(page)).tempo).toBe(100)
  expect(problems).toEqual([])
})

test('AI tools place their stand-in results', async ({ page }, testInfo) => {
  test.setTimeout(240_000)
  const problems = watch(page)
  await makeSong(page)
  const names = async () => (await project(page)).tracks.map((t) => t.name)

  // Ask: ElevenLabs adds an AI audio track
  if (!(await page.getByPlaceholder(/hi-hats busier|Describe a part/).count())) await page.getByRole('button', { name: 'Ask', exact: true }).first().click()
  await page.getByRole('button', { name: 'ElevenLabs' }).first().click()
  await page.getByPlaceholder(/Describe a part to generate/).fill('dark pulsing synth bass')
  await page.getByRole('button', { name: 'Generate', exact: true }).last().click()
  await expect.poll(async () => (await project(page)).tracks.filter((t) => t.kind === 'audio' && t.clips?.length).length, { timeout: 60_000 }).toBeGreaterThan(0)

  // On phones the Ask panel is a sheet over the timeline: close it first
  if (isTouch(testInfo)) await page.getByRole('button', { name: /close/i }).first().click().catch(() => {})

  // Band: adds a guitar stem
  await page.getByRole('button', { name: '+ Band' }).click()
  await page.getByRole('button', { name: 'Add Guitar' }).click()
  await expect.poll(names, { timeout: 60_000 }).toContain('Guitar')
  await expect.poll(async () => (await project(page)).tracks.find((t) => t.id === 'band_guitar')?.clips?.length || 0, { timeout: 60_000 }).toBe(1)

  // Drum editor: real drums preview
  await go(page, '/song/drums')
  await page.getByRole('button', { name: /Make Real Drums/ }).click()
  await expect(page.getByText(/Preview only/)).toBeVisible({ timeout: 60_000 })

  // Piano roll: real instrument, AI cover and polish each replace the take
  await go(page, '/song/roll')
  const open = page.getByText(/Make .* sound real/).first()
  if (await open.count()) await open.click()
  for (const name of ['Real Instrument', 'AI Cover', 'Polish with AI']) {
    const before = (await takeIds(page)).join()
    await page.getByRole('button', { name, exact: true }).click()
    await expect.poll(async () => (await takeIds(page)).join(), { timeout: 60_000 }).not.toBe(before)
    await expect(page.getByRole('button', { name, exact: true })).toBeEnabled({ timeout: 60_000 })
  }
  expect(problems).toEqual([])
})

test('save the song and find it in the song list', async ({ page }) => {
  const problems = watch(page)
  await makeSong(page)
  await page.getByRole('button', { name: /Chill lo-fi/ }).first().click()
  await page.getByRole('button', { name: /^Save( song)?$/ }).first().click()
  await expect(page.getByText(/Saved "/)).toBeVisible()
  // Start a fresh browser session on the song, then find it under Your songs
  await page.evaluate(() => localStorage.clear())
  await makeSong(page, 'dark trap beat in F# minor, 140 bpm')
  await page.getByRole('button', { name: /Dark trap/ }).first().click()
  await expect(page.getByText('Your songs')).toBeVisible()
  await expect(page.getByText(/Chill lo-fi/).first()).toBeVisible()
  expect(problems).toEqual([])
})

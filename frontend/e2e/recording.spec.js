import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'
import { fakeInterface } from './fakeInterface'

// Recording with an audio interface. The browser here uses a fake microphone
// (a pretend two-input interface with a tone on each input), so these check
// the flow, not a real Scarlett.

test('audio settings: buffer and monitoring stay set, and the input can be opened', async ({ page }) => {
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660, level: 0.99 })
  await go(page, '/settings/audio')
  await expect(page.getByRole('heading', { name: 'Audio and recording' })).toBeVisible()
  await expect(page.getByTestId('browser-support')).toContainText('both inputs')
  await page.getByLabel('Buffer').selectOption('balanced')
  await page.getByRole('switch', { name: 'Monitoring' }).click()
  await page.getByRole('button', { name: /Check my inputs|Allow microphone access/ }).click()
  await expect(page.getByTestId('input-channels')).toBeVisible()
  await page.reload()
  await expect(page.getByLabel('Buffer')).toHaveValue('balanced')
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.audio.v1')))
  expect(saved).toMatchObject({ latency: 'balanced', monitor: true })
  await page.getByLabel('Recording delay in milliseconds').fill('42')
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.latency')))).toBe(42)
  expect(problems).toEqual([])
})

test('record an armed input straight onto a new track, then fade and turn it down', async ({ page }) => {
  test.setTimeout(120_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660, level: 0.99 })
  await shortSongs(page)
  await makeSong(page)
  await go(page, '/record')
  await page.getByRole('button', { name: 'Turn on inputs' }).click()
  const row = page.getByTestId('input-1')
  await expect(row).toBeVisible()
  await expect(row.getByRole('button', { name: 'Arm Input 1' })).toHaveAttribute('aria-pressed', 'true')
  // A signal at full scale shows the clip warning on that input
  await expect(row.getByRole('alert')).toContainText('turn the input 1 gain knob down')
  await expect(page.getByTestId('tuner')).toBeVisible()
  await page.getByRole('switch', { name: 'Monitoring' }).click()
  await expect(page.getByText(/Use headphones/)).toBeVisible()
  await page.getByRole('switch', { name: 'Monitoring' }).click()

  const before = (await project(page)).tracks.length
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await page.waitForTimeout(6000)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByText(/Recorded onto/)).toBeVisible()
  await expect.poll(async () => (await project(page)).tracks.length).toBe(before + 1)
  const track = (await project(page)).tracks.at(-1)
  expect(track.kind).toBe('audio')
  expect(track.name).toMatch(/Input 1/)
  expect(track.clips).toHaveLength(1)

  // Select the clip on the timeline and edit it
  await go(page, '/song')
  await page.locator('[data-clip]').last().dispatchEvent('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
  const panel = page.getByRole('region', { name: 'Selected recording' })
  await expect(panel).toBeVisible()
  // Dragging a slider is one undo step, however far it moves
  const fade = panel.getByLabel('Fade out')
  const fb = await fade.boundingBox()
  await page.mouse.move(fb.x + 2, fb.y + fb.height / 2)
  await page.mouse.down()
  for (let i = 1; i <= 8; i++) await page.mouse.move(fb.x + 2 + i * (fb.width / 10), fb.y + fb.height / 2)
  await page.mouse.up()
  await expect.poll(async () => (await project(page)).tracks.at(-1).clips[0].fadeOut || 0).toBeGreaterThan(0)
  const steps = (await project(page)).history.filter((h) => /^Fade out/.test(h.what))
  expect(steps).toHaveLength(1)
  await panel.getByLabel('Fade in').fill('0.5')
  await panel.getByLabel('Clip volume').fill('-6')
  await expect.poll(async () => (await project(page)).tracks.at(-1).clips[0]).toMatchObject({ fadeIn: 0.5, gain: -6 })
  expect(problems).toEqual([])
})

test('loop recording keeps each pass as a take to pick from', async ({ page }) => {
  test.setTimeout(150_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660, level: 0.99 })
  await shortSongs(page, [['Verse', 1], ['Chorus', 1]])
  await makeSong(page)
  await go(page, '/record')
  await page.getByRole('button', { name: 'Turn on inputs' }).click()
  await page.getByRole('switch', { name: 'Loop the section and keep every pass' }).click()
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  // 1 bar count-in, then three or more passes of a 1-bar section
  await page.waitForTimeout(13_000)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByText(/takes to choose from/)).toBeVisible()
  const rec = async () => (await project(page)).tracks.find((t) => /Input 1/.test(t.name))
  await expect.poll(async () => (await rec())?.clips?.length).toBe(1)
  const clip = (await rec()).clips[0]
  expect(clip.takes.length).toBeGreaterThanOrEqual(2)
  // Every full pass is exactly one section long (1 bar here), so they swap cleanly
  const spb = 60 / (await project(page)).tempo
  const lengths = await page.evaluate((ids) => ids.map((id) => window.__voxmidi.engine.takes.get(id).duration), clip.takes)
  for (const d of lengths.slice(0, -1)) expect(Math.abs(d - 4 * spb)).toBeLessThan(0.01)
  // The last full pass plays; a short one cut off by Stop only waits as a take
  const fullIds = clip.takes.filter((_, i) => lengths[i] >= 4 * spb * 0.98)
  expect(clip.takeId).toBe(fullIds.at(-1))

  await go(page, '/song')
  await page.locator('[data-clip]').last().dispatchEvent('pointerdown', { button: 0, clientX: 0, clientY: 0, pointerId: 1 })
  const takes = page.getByRole('group', { name: 'Takes' })
  await takes.getByRole('button', { name: '1', exact: true }).click()
  await expect.poll(async () => (await rec()).clips[0].takeId).toBe(clip.takes[0])
  expect(problems).toEqual([])
})

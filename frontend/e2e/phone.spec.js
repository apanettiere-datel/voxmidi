// Phone-first editors: the drum grid shows half a bar at finger size, a tap
// toggles a step, and the studio tool panels open as sheets with a close button.
import { test, expect } from '@playwright/test'
import { makeSong, project, go, isTouch } from './helpers'

const kicks = async (page) => (await project(page)).tracks.find((t) => t.id === 'drums').notes.filter((n) => n.p === 36 && n.t < 4)

test('drum editor on a phone: half a bar at a time, tap to toggle', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'phone layout only')
  await makeSong(page)
  await go(page, '/song/drums')
  await expect(page.getByTitle('Kick step 1', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Kick step 9', { exact: true })).toHaveCount(0)
  const box = await page.getByTitle('Kick step 2', { exact: true }).boundingBox()
  expect(box.width).toBeGreaterThanOrEqual(28)
  expect(box.height).toBeGreaterThanOrEqual(40)

  const before = (await kicks(page)).length
  const had = (await kicks(page)).some((n) => Math.abs(n.t - 0.25) < 0.12)
  await page.getByTitle('Kick step 2', { exact: true }).tap()
  await expect.poll(async () => (await kicks(page)).length).toBe(had ? before - 1 : before + 1)

  await page.getByRole('button', { name: 'Beats 3-4' }).tap()
  await expect(page.getByTitle('Kick step 9', { exact: true })).toBeVisible()
  await expect(page.getByTitle('Kick step 1', { exact: true })).toHaveCount(0)
})

test('band and song tools open as sheets on a phone', async ({ page }, testInfo) => {
  test.skip(!isTouch(testInfo), 'phone layout only')
  await makeSong(page)
  await page.getByRole('button', { name: '+ Band' }).tap()
  const band = page.getByRole('dialog', { name: 'Band' })
  await expect(band).toBeVisible()
  await expect(band.getByRole('button', { name: /Add Guitar/ })).toBeVisible()
  // Opening the song tool swaps the sheet rather than stacking two
  await band.getByRole('button', { name: 'Close' }).tap()
  await expect(band).toHaveCount(0)
  await page.getByRole('button', { name: 'Make a song' }).tap()
  const song = page.getByRole('dialog', { name: 'Write and sing' })
  await expect(song).toBeVisible()
  const sheet = await song.boundingBox()
  const vw = page.viewportSize().width
  expect(Math.round(sheet.width)).toBeGreaterThanOrEqual(vw - 1)
  // Tapping the dimmed area above the sheet closes it too
  await page.touchscreen.tap(vw / 2, 12)
  await expect(song).toHaveCount(0)
})

test('band panel stays docked under the timeline on a laptop', async ({ page }, testInfo) => {
  test.skip(isTouch(testInfo), 'laptop layout only')
  await makeSong(page)
  await page.getByRole('button', { name: '+ Band' }).click()
  await expect(page.getByRole('button', { name: /Add Guitar/ })).toBeVisible()
  await expect(page.getByRole('dialog', { name: 'Band' })).toHaveCount(0)
})

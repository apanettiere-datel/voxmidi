import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'

// Variations: three new takes of a part over one section, to hear and pick from
test('listen to variations of a part and keep one', async ({ page }) => {
  const problems = watch(page)
  await shortSongs(page)
  await makeSong(page)
  await go(page, '/song/roll')
  const trackId = await page.locator('select').first().inputValue()
  const section = async () => {
    const p = await project(page)
    const end = p.sections[0].bars * 4
    return JSON.stringify(p.tracks.find((t) => t.id === trackId).notes.filter((n) => n.t < end))
  }
  const before = await section()

  await page.getByRole('button', { name: 'Variations' }).click()
  const panel = page.getByRole('region', { name: 'Variations' })
  await expect(panel.getByRole('button', { name: 'Use Take 3' })).toBeVisible({ timeout: 20_000 })
  await panel.getByRole('button', { name: 'Listen to Take 1' }).click()
  await expect(panel.getByRole('button', { name: 'Stop Take 1' })).toBeVisible()
  await panel.getByRole('button', { name: 'Listen to What you have' }).click()
  await expect(panel.getByRole('button', { name: 'Stop What you have' })).toBeVisible()
  expect(await section()).toBe(before) // listening changes nothing

  await panel.getByRole('button', { name: 'Use Take 2' }).click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByText(/Take 2 is now/)).toBeVisible()
  await expect.poll(section).not.toBe(before)

  await page.keyboard.press('Control+z')
  await expect.poll(section).toBe(before)
  expect(problems).toEqual([])
})

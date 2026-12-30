import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'

// Change a bar's chord from the piano roll's chord lane, with what fits next first
test('change a chord with suggestions, parts follow, one undo takes it back', async ({ page }) => {
  const problems = watch(page)
  await shortSongs(page)
  await makeSong(page)
  await go(page, '/song/roll')
  const snapshot = async () => {
    const p = await project(page)
    const cyc = p.sections[0].chords
    const pitched = p.tracks.filter((t) => t.kind === 'midi' && t.role !== 'drums' && t.id !== 'drums')
    return { bar2: cyc[1 % cyc.length], notes: JSON.stringify(pitched.map((t) => t.notes.filter((n) => n.t >= 4 && n.t < 8))) }
  }
  const before = await snapshot()

  await page.getByRole('button', { name: /^Chord of bar 2:/ }).click()
  const picker = page.getByRole('region', { name: 'Chord for this bar' })
  await expect(picker.getByText(/Fits after/)).toBeVisible()
  const choice = picker.getByRole('button', { name: /^Use / }).filter({ hasNotText: before.bar2 }).first()
  const chord = (await choice.textContent()).trim()
  await choice.click()
  await expect(page.getByText(new RegExp(`Bar 2 is now ${chord}, parts rewritten`))).toBeVisible()
  await expect(picker).toHaveCount(0)
  await expect.poll(async () => (await snapshot()).bar2).toBe(chord)
  await expect(page.getByRole('button', { name: `Chord of bar 2: ${chord}` })).toBeVisible()

  await page.keyboard.press('Control+z')
  await expect.poll(snapshot).toEqual(before)
  expect(problems).toEqual([])
})

import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'

// Play keys and Record notes in the piano roll, from the computer keyboard
test('play notes from the keyboard and record them into a track', async ({ page, isMobile }) => {
  test.skip(isMobile, 'needs a hardware keyboard')
  const problems = watch(page)
  await shortSongs(page, [['Verse', 4], ['Chorus', 4]])
  await makeSong(page)
  await go(page, '/song/roll')
  const trackId = await page.locator('select').first().inputValue()
  const count = async () => (await project(page)).tracks.find((t) => t.id === trackId).notes.length
  const before = await count()

  await page.getByRole('button', { name: 'Play keys' }).click()
  await expect(page.getByTestId('keys-octave')).toHaveText(/Octave 4/)
  await page.keyboard.press('x')
  await expect(page.getByTestId('keys-octave')).toHaveText(/Octave 5/)
  await page.keyboard.press('z')

  await page.getByRole('button', { name: 'Record notes' }).click()
  await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
  for (const k of ['a', 'd', 'g', 'k']) {
    await page.keyboard.down(k)
    await page.waitForTimeout(180)
    await page.keyboard.up(k)
    await page.waitForTimeout(120)
  }
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByText(/Recorded 4 notes/)).toBeVisible()
  await expect.poll(count).toBe(before + 4)
  const pitches = (await project(page)).tracks.find((t) => t.id === trackId).notes.map((n) => n.p)
  for (const p of [60, 64, 67, 72]) expect(pitches).toContain(p)

  // Undo takes the whole recording back in one step
  await page.keyboard.press('Control+z')
  await expect.poll(count).toBe(before)
  expect(problems).toEqual([])
})

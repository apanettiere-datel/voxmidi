import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'

// Bring your own MIDI: a .mid from a DAW or BandLab opens as a song, or joins
// the one that's open.

test('open a MIDI file as a new song', async ({ page }) => {
  const problems = watch(page)
  await go(page, '/describe')
  await page.getByLabel('Open a MIDI file').setInputFiles('e2e/fixtures/two-tracks.mid')
  await expect(page).toHaveURL(/\/song$/)
  await expect(page.getByText('Groove').first()).toBeVisible()
  await expect(page.getByText('Bassline').first()).toBeVisible()
  await expect.poll(async () => (await project(page)).tracks.some((t) => t.name === 'Groove')).toBe(true)
  const stored = await project(page)
  expect(stored.tempo).toBe(90)
  expect(stored.tracks.find((t) => t.name === 'Groove').notes).toHaveLength(16)
  expect(problems).toEqual([])
})

test('import a MIDI file into the open song at the cursor', async ({ page }) => {
  const problems = watch(page)
  await shortSongs(page, [['Verse', 4], ['Chorus', 4]])
  await makeSong(page)
  await go(page, '/song')
  const before = await page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.project.v1')).tracks.length)
  await page.getByLabel('Import an audio or MIDI file').setInputFiles('e2e/fixtures/two-tracks.mid')
  await expect(page.getByText(/2 tracks added/)).toBeVisible()
  await expect.poll(async () => page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.project.v1')).tracks.length)).toBe(before + 2)
  const added = await page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.project.v1')).tracks.find((t) => t.name === 'Bassline'))
  expect(added.role).toBe('bass')
  expect(added.notes).toHaveLength(4)
  expect(problems).toEqual([])
})

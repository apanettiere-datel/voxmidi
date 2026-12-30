import { test, expect } from '@playwright/test'
import fs from 'fs'
import { watch, shortSongs, makeSong } from './helpers'

// The mix WAV inside the export zip (stored, not compressed): its 16-bit samples
function mixSamples(zipBytes) {
  const at = zipBytes.indexOf(Buffer.from('_mix.wav'))
  const riff = zipBytes.indexOf(Buffer.from('RIFF'), at)
  let o = riff + 12
  while (zipBytes.toString('latin1', o, o + 4) !== 'data') o += 8 + zipBytes.readUInt32LE(o + 4)
  const len = zipBytes.readUInt32LE(o + 4)
  const out = new Int16Array(len / 2)
  for (let i = 0; i < out.length; i++) out[i] = zipBytes.readInt16LE(o + 8 + i * 2)
  return out
}

async function exportMix(page, master) {
  await page.getByRole('button', { name: 'Export' }).click()
  const dialog = page.getByRole('dialog')
  const toggle = dialog.getByRole('button', { name: /Master the mix/ })
  await expect(toggle).toHaveAttribute('aria-pressed', 'true') // on by default
  if (!master) await toggle.click()
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'Export Files' }).click()])
  return download
}

test('one-click mastering evens the mix out and keeps peaks under -1 dB', async ({ page }) => {
  test.setTimeout(120_000)
  const problems = watch(page)
  await shortSongs(page)
  await makeSong(page)

  // The toast shows for a couple of seconds, so check it before reading the files
  const rawDownload = await exportMix(page, false)
  await expect(page.getByText(/^Exported \d+ files$/)).toBeVisible()
  const masteredDownload = await exportMix(page, true)
  const note = page.getByText(/mix mastered to -?\d+ LUFS/)
  await expect(note).toBeVisible()
  const lufs = Number((await note.textContent()).match(/(-?\d+) LUFS/)[1])
  expect(lufs).toBeGreaterThanOrEqual(-15)
  expect(lufs).toBeLessThanOrEqual(-13)
  const raw = mixSamples(fs.readFileSync(await rawDownload.path()))
  const mastered = mixSamples(fs.readFileSync(await masteredDownload.path()))

  const peak = (s) => s.reduce((m, v) => Math.max(m, Math.abs(v)), 0) / 32768
  const rms = (s) => Math.sqrt(s.reduce((a, v) => a + (v / 32768) ** 2, 0) / s.length)
  expect(mastered.length).toBe(raw.length)
  expect(peak(mastered)).toBeLessThanOrEqual(0.8913 + 1e-3) // -1 dBFS
  expect(rms(mastered)).not.toBeCloseTo(rms(raw), 3) // the level changed
  expect(problems).toEqual([])
})

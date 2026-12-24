import { test, expect } from '@playwright/test'
import { watch } from './helpers'

async function recordFor(page, ms) {
  await page.getByRole('button', { name: 'Start recording' }).first().click()
  await page.waitForTimeout(ms)
  await page.getByRole('button', { name: 'Stop recording' }).first().click()
  await expect(page.getByText('Re-record')).toBeVisible()
}

test('Song Generator makes an instrumental (stand-in)', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/generate')
  await page.locator('textarea').first().fill('A chill summer vibe with acoustic guitar and soft drums')
  await page.getByText('Instrumental only').click()
  await page.getByRole('button', { name: /^Generate/ }).last().click()
  await expect(page.getByRole('button', { name: /Remix/ })).toBeVisible({ timeout: 60_000 })
  expect(problems).toEqual([])
})

test('Jam generates parts around a recorded riff (stand-in)', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/jam')
  await recordFor(page, 3000)
  await page.getByRole('button', { name: /Generate parts/ }).click()
  await expect(page.getByText(/your riff/i).first()).toBeVisible({ timeout: 60_000 })
  expect(problems).toEqual([])
})

test('Beatbox drums turns a recording into a grid', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/drums')
  await recordFor(page, 3000)
  await page.getByRole('button', { name: /Analyze beatbox/ }).click()
  await expect(page.getByText(/BPM · 1\/16 steps/)).toBeVisible({ timeout: 30_000 })
  expect(problems).toEqual([])
})

test('MIDI Workshop: AI generate downloads MIDI, reference finds notes', async ({ page }) => {
  const problems = watch(page)
  await page.goto('/midi')
  await page.locator('textarea').first().fill('Dark trap beat 140bpm with haunting melody')
  await page.getByRole('button', { name: /^Generate/ }).last().click()
  const dl = page.getByRole('link', { name: 'Download MIDI' }).first()
  await expect(dl).toBeVisible({ timeout: 30_000 })
  const [download] = await Promise.all([page.waitForEvent('download'), dl.click()])
  expect(download.suggestedFilename()).toMatch(/\.mid$/)

  await page.goto('/midi')
  await page.getByRole('button', { name: /Reference/ }).first().click()
  await page.locator('input[type=file]').first().setInputFiles('e2e/fixtures/riff.wav')
  await page.getByRole('button', { name: /Convert|Transcribe|Extract/ }).first().click()
  await expect(page.getByText(/[1-9]\d* track\(s\)/)).toBeVisible({ timeout: 90_000 })
  expect(problems).toEqual([])
})

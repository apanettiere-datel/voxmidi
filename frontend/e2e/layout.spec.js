import { test, expect } from '@playwright/test'
import { shortSongs, makeSong, go } from './helpers'

const ROUTES = ['/describe', '/record', '/tap', '/song', '/song/drums', '/song/roll', '/riff', '/generate', '/jam', '/drums', '/midi', '/library', '/settings']

test('no screen scrolls sideways and the studio controls stay on screen', async ({ page }) => {
  test.setTimeout(180_000)
  await shortSongs(page)
  await makeSong(page)
  const bad = []
  for (const r of ROUTES) {
    await go(page, r)
    await page.waitForTimeout(300)
    const issues = await page.evaluate(() => {
      const out = []
      const vw = document.documentElement.clientWidth
      if (document.documentElement.scrollWidth > vw + 2) out.push(`scrolls sideways (${document.documentElement.scrollWidth}px in ${vw}px)`)
      for (const t of ['Play (space)', 'Stop', 'Record', 'Loop the selected section', 'Metronome', 'Undo', 'Redo']) {
        const e = document.querySelector(`[title="${t}"]`)
        if (e) { const b = e.getBoundingClientRect(); if (b.right > vw || b.left < 0) out.push(`${t} off-screen`) }
      }
      for (const name of ['Ask', 'Export']) {
        const e = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === name)
        if (e) { const b = e.getBoundingClientRect(); if (b.right > vw || b.left < 0) out.push(`${name} off-screen`) }
      }
      return out
    })
    issues.forEach((i) => bad.push(`${r}: ${i}`))
  }
  expect(bad).toEqual([])
  // The song menu (save and open songs) is there at every width
  await go(page, '/song')
  await expect(page.getByRole('button', { name: /Chill lo-fi/ }).first()).toBeVisible()
})

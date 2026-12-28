import { test, expect } from '@playwright/test'

// The front end can load from Cloudflare Pages while the home PC is off. The
// app then shows a notice that doesn't cover the controls.

test('no offline notice while the studio computer answers', async ({ page }) => {
  await page.goto('/describe')
  await expect(page.getByRole('heading').first()).toBeVisible()
  await page.waitForTimeout(1500)
  await expect(page.getByTestId('offline-banner')).toHaveCount(0)
})

test('offline notice when Cloudflare says the PC is unreachable, and it comes back', async ({ page }) => {
  let down = true
  await page.route('**/api/health', (route) =>
    down
      ? route.fulfill({ status: 530, contentType: 'text/html', body: '<html>Error 1033</html>' })
      : route.continue(),
  )
  await page.goto('/describe')
  const banner = page.getByTestId('offline-banner')
  await expect(banner).toBeVisible()
  await expect(banner).toContainText('offline')

  // The page underneath still works: the main input takes typing
  const box = page.getByRole('textbox').first()
  await box.click()
  await box.fill('lofi beat')
  await expect(box).toHaveValue('lofi beat')

  // The PC comes back: the notice goes once the app looks again
  down = false
  await page.evaluate(() => window.dispatchEvent(new Event('voxmidi:recheck-server')))
  await expect(banner).toHaveCount(0)
})

test('the offline notice can be hidden', async ({ page }) => {
  await page.route('**/api/health', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: '{"offline":true}' }))
  await page.goto('/library')
  const banner = page.getByTestId('offline-banner')
  await expect(banner).toBeVisible()
  await banner.getByRole('button', { name: 'Hide' }).click()
  await expect(banner).toHaveCount(0)
})

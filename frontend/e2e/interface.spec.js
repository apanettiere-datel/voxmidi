import { test, expect } from '@playwright/test'
import { watch, shortSongs, makeSong, go, project } from './helpers'
import { fakeInterface, clipInfo, clickTimes } from './fakeInterface'

// Recording through a pretend Scarlett 2i2: a different tone on each input,
// or a cable from the output back into input 1, so the tests can check what
// lands on which track and when.

const near = (got, want, pct = 0.05) => Math.abs(got - want) <= want * pct
const tracksLike = async (page, re) => (await project(page)).tracks.filter((t) => re.test(t.name))

async function record(page, seconds) {
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await expect(page.getByRole('button', { name: 'Stop recording' })).toBeVisible()
  await page.waitForTimeout(seconds * 1000)
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Recorded onto/ })).toBeVisible()
}

async function muteAll(page) {
  await go(page, '/song')
  const mutes = page.getByTitle('Mute', { exact: true })
  const n = await mutes.count()
  for (let i = 0; i < n; i++) await mutes.nth(i).click()
  await expect.poll(async () => (await project(page)).tracks.every((t) => t.mute)).toBe(true)
}

async function openRecord(page) {
  await go(page, '/record')
  await page.getByRole('button', { name: 'Turn on inputs' }).click()
  await expect(page.getByTestId('input-1')).toBeVisible()
}

test.beforeEach(async ({ page }) => { await shortSongs(page) })

test('both inputs record onto their own tracks: input 1 on one, input 2 on the other', async ({ page }) => {
  test.setTimeout(120_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660 })
  await makeSong(page)
  await openRecord(page)
  await expect(page.getByTestId('input-2')).toBeVisible()
  await page.getByRole('button', { name: 'Arm Input 2' }).click()
  await expect(page.getByRole('button', { name: 'Arm Input 2' })).toHaveAttribute('aria-pressed', 'true')
  await record(page, 4)
  await expect.poll(async () => (await tracksLike(page, /\(Input [12]\)/)).length).toBe(2)
  const [one] = await tracksLike(page, /\(Input 1\)/)
  const [two] = await tracksLike(page, /\(Input 2\)/)
  const a = await clipInfo(page, one.clips[0].takeId)
  const b = await clipInfo(page, two.clips[0].takeId)
  expect(a.channels).toBe(1)
  expect(b.channels).toBe(1)
  expect(near(a.hz[0], 220)).toBe(true)
  expect(near(b.hz[0], 660)).toBe(true)
  // Both start on the same beat, so they play back together
  expect(one.clips[0].startBeat).toBe(two.clips[0].startBeat)
  expect(Math.abs(a.duration - b.duration)).toBeLessThan(0.01)
  expect(problems).toEqual([])
})

test('one input on its own records one mono track, and inputs 1 and 2 can be one stereo track', async ({ page }) => {
  test.setTimeout(120_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660 })
  await makeSong(page)
  await openRecord(page)
  const before = (await project(page)).tracks.length
  await record(page, 5)
  await expect.poll(async () => (await project(page)).tracks.length).toBe(before + 1)
  const [mono] = await tracksLike(page, /\(Input 1\)/)
  const m = await clipInfo(page, mono.clips[0].takeId)
  expect(m.channels).toBe(1)
  expect(near(m.hz[0], 220)).toBe(true)

  await page.getByLabel('Record inputs 1 and 2 together as one stereo track').check()
  await record(page, 5)
  await expect.poll(async () => (await project(page)).tracks.length).toBe(before + 2)
  const st = (await project(page)).tracks.at(-1)
  const s = await clipInfo(page, st.clips[0].takeId)
  expect(s.channels).toBe(2)
  expect(near(s.hz[0], 220)).toBe(true)
  expect(near(s.hz[1], 660)).toBe(true)
  expect(problems).toEqual([])
})

// Measures the delay through a loopback cable, then records the click. With the
// delay corrected, each click lands on its beat in the recording.
test('count-in, click and delay correction line up on the beat', async ({ page }) => {
  test.setTimeout(150_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 'loopback' })
  await makeSong(page)
  // Mute the song so the only thing input 1 hears is the click
  await muteAll(page)

  await go(page, '/settings/audio')
  await page.getByRole('button', { name: 'Measure it' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Delay measured: \d+ ms/ })).toBeVisible({ timeout: 30_000 })
  const measured = await page.evaluate(() => JSON.parse(localStorage.getItem('voxmidi.studio.latency')))
  expect(measured).toBeGreaterThanOrEqual(0)
  expect(measured).toBeLessThan(200)

  await openRecord(page)
  await record(page, 6)
  await expect.poll(async () => (await tracksLike(page, /\(Input 1\)/)).length).toBe(1)
  const [rec] = await tracksLike(page, /\(Input 1\)/)
  const spb = 60 / (await project(page)).tempo
  const times = await clickTimes(page, rec.clips[0].takeId)
  expect(times.length).toBeGreaterThanOrEqual(3)
  // First click right at the start of the take, the rest one beat apart
  expect(Math.abs(times[0])).toBeLessThan(0.006)
  for (let i = 1; i < times.length; i++) expect(Math.abs(times[i] - times[0] - i * spb)).toBeLessThan(0.006)
  expect(problems).toEqual([])
})

test('without the delay set, the take is late by the loop delay, so the correction is what lines it up', async ({ page }) => {
  test.setTimeout(150_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 'loopback' })
  await makeSong(page)
  await muteAll(page)
  await page.evaluate(() => localStorage.setItem('voxmidi.studio.latency', '0'))
  await openRecord(page)
  await page.getByRole('button', { name: /Skip|Not now|Later/ }).first().click({ timeout: 2000 }).catch(() => {})
  await record(page, 4)
  await expect.poll(async () => (await tracksLike(page, /\(Input 1\)/)).length).toBe(1)
  const [rec] = await tracksLike(page, /\(Input 1\)/)
  const times = await clickTimes(page, rec.clips[0].takeId)
  // A real cable or speaker adds delay; this pretend one adds only the
  // browser's own processing, which still shows as a small late start
  expect(times[0]).toBeGreaterThan(0.01)
  expect(times[0]).toBeLessThan(0.2)
  expect(problems).toEqual([])
})

test('monitoring plays the input through the app only when it is on, and the tuner reads the note', async ({ page }) => {
  const problems = watch(page)
  await fakeInterface(page, { left: 110, right: 0 })
  await openRecord(page)
  await expect(page.getByTestId('tuner')).toContainText('A2')
  const loud = () => page.evaluate(async () => {
    const { engine } = window.__voxmidi
    const ctx = engine.context()
    const a = ctx.createAnalyser()
    a.fftSize = 2048
    engine.master.connect(a)
    await new Promise((r) => setTimeout(r, 300))
    const d = new Float32Array(2048)
    a.getFloatTimeDomainData(d)
    engine.master.disconnect(a)
    return Math.max(...d.map(Math.abs))
  })
  expect(await loud()).toBeLessThan(0.001)
  await page.getByRole('switch', { name: 'Monitoring' }).click()
  await expect(page.getByText(/Use headphones/)).toBeVisible()
  await expect.poll(loud).toBeGreaterThan(0.01)
  await page.getByRole('switch', { name: 'Monitoring' }).click()
  await expect.poll(loud).toBeLessThan(0.001)
  expect(problems).toEqual([])
})

test('unplugging the interface mid-take stops recording and keeps what was recorded', async ({ page }) => {
  test.setTimeout(120_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660 })
  await makeSong(page)
  await openRecord(page)
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await page.waitForTimeout(5000)
  await page.evaluate(() => window.__fakeIface.unplug())
  await expect(page.getByText(/Your input stopped, so recording stopped/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Stop recording' })).toHaveCount(0)
  await expect.poll(async () => (await tracksLike(page, /\(Input 1\)/)).length).toBe(1)
  // Plug back in and carry on
  await page.getByRole('button', { name: 'Turn on inputs' }).click()
  await expect(page.getByTestId('input-1')).toBeVisible()
  expect(problems).toEqual([])
})

test('refused microphone access says how to allow it', async ({ page }) => {
  const problems = watch(page)
  await fakeInterface(page, { deny: true })
  await go(page, '/record')
  await page.getByRole('button', { name: 'Turn on inputs' }).click()
  await expect(page.getByText(/Microphone access is blocked for this site/)).toBeVisible()
  await go(page, '/settings/audio')
  await page.getByRole('button', { name: /Check my inputs|Allow microphone access/ }).click()
  await expect(page.getByRole('alert')).toContainText('Microphone access is blocked')
  expect(problems).toEqual([])
})

test('a recorded clip can be moved, trimmed and split, and Add a band hears it', async ({ page }) => {
  test.setTimeout(150_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660 })
  await makeSong(page)
  await openRecord(page)
  await record(page, 8)
  const rec = async () => (await tracksLike(page, /\(Input 1\)/))[0]
  await expect.poll(async () => (await rec())?.clips?.length).toBe(1)
  const start = (await rec()).clips[0]

  // Band: the mix it hears includes the recording
  const band = page.waitForRequest((r) => r.url().includes('/api/studio/parts/band') && r.method() === 'POST')
  await page.getByRole('button', { name: 'Add a band around my recording' }).click()
  await expect(page).toHaveURL(/\/song\?band=1$/)
  await page.getByRole('button', { name: 'Add Guitar' }).click()
  expect((await band).postDataBuffer().length).toBeGreaterThan(10_000)
  await expect.poll(async () => (await project(page)).tracks.find((t) => t.id === 'band_guitar')?.clips?.length || 0, { timeout: 60_000 }).toBe(1)
  // On phones the Band tool is a sheet over the timeline: close it
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: 'Band' })).toHaveCount(0)

  const clip = page.locator('[data-clip]').filter({ hasText: /Input 1/ }).first()
  await clip.scrollIntoViewIfNeeded()
  let box = await clip.boundingBox()
  // Move it later by dragging
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2, { steps: 6 })
  await page.mouse.up()
  await expect.poll(async () => (await rec()).clips[0].startBeat).toBeGreaterThan(start.startBeat)
  // Trim the end, by its handle (on a phone it can sit past the screen edge)
  const edge = clip.getByTitle('Drag to trim the end')
  await edge.scrollIntoViewIfNeeded()
  const eb = await edge.boundingBox()
  await page.mouse.move(eb.x + eb.width / 2, eb.y + eb.height / 2)
  await page.mouse.down()
  await page.mouse.move(eb.x - 60, eb.y + eb.height / 2, { steps: 6 })
  await page.mouse.up()
  await clip.scrollIntoViewIfNeeded()
  await expect.poll(async () => (await rec()).clips[0].duration).toBeLessThan(start.duration)
  // Split in the middle: put the cursor there, select the clip, press Split
  box = await clip.boundingBox()
  const ruler = page.getByTitle('Click to move the cursor, drag to select')
  const rb = await ruler.boundingBox()
  await page.mouse.click(box.x + box.width / 2, rb.y + rb.height / 2)
  await page.mouse.click(box.x + box.width / 2 + 5, box.y + box.height / 2)
  await page.getByTitle('Split at the cursor (S)').click()
  await expect.poll(async () => (await rec()).clips.length).toBe(2)
  const [l, r] = (await rec()).clips.sort((x, y) => x.startBeat - y.startBeat)
  expect(r.offset).toBeGreaterThan(0)
  expect(l.takeId).toBe(r.takeId)
  expect(problems).toEqual([])
})

test('loop recording stays on the beat pass after pass', async ({ page }) => {
  test.setTimeout(150_000)
  const problems = watch(page)
  await fakeInterface(page, { left: 'loopback' })
  await shortSongs(page, [['Verse', 1], ['Chorus', 1]])
  await makeSong(page)
  await muteAll(page)
  await go(page, '/settings/audio')
  await page.getByRole('button', { name: 'Measure it' }).click()
  await expect(page.getByRole('status').filter({ hasText: /Delay measured/ })).toBeVisible({ timeout: 30_000 })
  await openRecord(page)
  await page.getByRole('switch', { name: 'Loop the section and keep every pass' }).click()
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await page.waitForTimeout(16_000) // count-in, then 4 or more passes of one bar
  await page.getByRole('button', { name: 'Stop recording' }).click()
  await expect.poll(async () => (await tracksLike(page, /\(Input 1\)/)).length).toBe(1)
  const [rec] = await tracksLike(page, /\(Input 1\)/)
  const ids = rec.clips[0].takes
  expect(ids.length).toBeGreaterThanOrEqual(4)
  // The first click of every pass sits right at the start of that pass
  for (const id of ids.slice(0, -1)) {
    const times = await clickTimes(page, id)
    expect(Math.abs(times[0])).toBeLessThan(0.006)
  }
  expect(problems).toEqual([])
})

test('leaving the page mid-take stops the recorder and lets go of the input', async ({ page }) => {
  const problems = watch(page)
  await fakeInterface(page, { left: 220, right: 660 })
  await makeSong(page)
  await openRecord(page)
  await page.getByRole('button', { name: 'Record', exact: true }).last().click()
  await page.waitForTimeout(4000)
  // Go to the song inside the app, as a menu tap would
  await page.evaluate(() => { history.pushState({}, '', '/song'); dispatchEvent(new PopStateEvent('popstate')) })
  await expect(page).toHaveURL(/\/song$/)
  await expect.poll(() => page.evaluate(() => window.__fakeIface.stream.getAudioTracks()[0].readyState)).toBe('ended')
  expect(problems).toEqual([])
})

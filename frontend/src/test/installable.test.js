import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'

const root = path.resolve(__dirname, '../..')
const read = (f) => fs.readFileSync(path.join(root, f))

// What a phone needs to offer "Add to Home Screen" / "Install app"
describe('VoxMIDI can be installed on a phone', () => {
  const manifest = JSON.parse(read('public/manifest.webmanifest'))
  const html = read('index.html').toString()

  it('links the manifest and the iPhone icon from the page', () => {
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />')
    expect(html).toContain('rel="apple-touch-icon"')
    expect(html).toContain('name="theme-color"')
  })

  it('has a full manifest that opens the app on its own screen', () => {
    expect(manifest.name).toBe('VoxMIDI')
    expect(manifest.display).toBe('standalone')
    expect(manifest.start_url).toBe('/describe')
    const sizes = manifest.icons.map((i) => i.sizes)
    expect(sizes).toContain('192x192')
    expect(sizes).toContain('512x512')
    expect(manifest.icons.some((i) => i.purpose === 'maskable')).toBe(true)
  })

  it('ships every icon it names, as real PNGs of the right size', () => {
    for (const icon of [...manifest.icons, { src: '/apple-touch-icon.png', sizes: '180x180' }]) {
      const buf = read(path.join('public', icon.src))
      expect(buf.subarray(1, 4).toString()).toBe('PNG')
      const [w, h] = [buf.readUInt32BE(16), buf.readUInt32BE(20)]
      expect(`${w}x${h}`).toBe(icon.sizes)
    }
  })
})

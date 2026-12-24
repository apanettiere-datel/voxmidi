import { describe, it, expect } from 'vitest'
import { projectName } from './project'
import { zip } from './files'

describe('song names', () => {
  it('never end on a dangling word and leave out tempo and key', () => {
    expect(projectName('chill lo-fi beat with soft keys, 85 bpm')).toBe('Chill lo-fi beat')
    expect(projectName('trap beat in F# minor, 140 bpm, half-time')).toBe('Trap beat')
    expect(projectName('late night drive, sad piano')).toBe('Late night drive')
    expect(projectName('')).toBe('Untitled song')
    expect(projectName('90 bpm')).toBe('Untitled song')
  })
})

describe('zip export', () => {
  it('stamps files with the export date instead of 1979', async () => {
    const blob = zip([{ name: 'a.txt', bytes: new TextEncoder().encode('hi') }], new Date(2026, 11, 24, 10, 30, 0))
    const buf = await new Promise((resolve) => { const fr = new FileReader(); fr.onload = () => resolve(fr.result); fr.readAsArrayBuffer(blob) })
    const v = new DataView(buf)
    const date = v.getUint16(12, true)
    expect((date >> 9) + 1980).toBe(2026)
    expect((date >> 5) & 15).toBe(12)
    expect(date & 31).toBe(24)
  })
})

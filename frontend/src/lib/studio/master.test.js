import { describe, it, expect } from 'vitest'
import { loudness, peakDb, limit, masterChannels, masterBuffer } from './master'

const SR = 48000
const sine = (freq, amp, seconds = 3, sr = SR) => Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => amp * Math.sin((2 * Math.PI * freq * i) / sr))

describe('loudness (BS.1770)', () => {
  it('reads the standard test tone: 997 Hz at full scale on one channel is -3.01 LUFS', () => {
    const s = sine(997, 1)
    expect(loudness([s], SR)).toBeCloseTo(-3.01, 1)
    expect(loudness([s, s], SR)).toBeCloseTo(0, 1) // both channels: twice the power
  })
  it('works at 44.1 kHz and drops 20 dB for a tone 20 dB quieter', () => {
    const a = sine(997, 1, 3, 44100)
    const b = sine(997, 0.1, 3, 44100)
    expect(loudness([a, a], 44100) - loudness([b, b], 44100)).toBeCloseTo(20, 1)
  })
  it('calls silence -Infinity', () => {
    const z = new Float32Array(SR * 2)
    expect(loudness([z, z], SR)).toBe(-Infinity)
  })
})

describe('mastering', () => {
  it('brings a quiet mix up to -14 LUFS with peaks under -1 dB', () => {
    const s = sine(220, 0.05)
    const r = masterChannels([s, s], SR)
    expect(r.before).toBeLessThan(-25)
    expect(r.after).toBeGreaterThan(-14.6)
    expect(r.after).toBeLessThan(-13.4)
    expect(peakDb(r.channels)).toBeLessThanOrEqual(-1 + 1e-6)
  })

  it('turns a too-loud mix down', () => {
    const s = sine(220, 0.99)
    const r = masterChannels([s, s], SR)
    expect(r.gainDb).toBeLessThan(0)
    expect(r.after).toBeCloseTo(-14, 0)
  })

  it('catches sudden hits without clipping and leaves the rest alone', () => {
    const s = sine(110, 0.3, 2)
    for (let i = SR; i < SR + 200; i++) s[i] = 1.6 // a spike above full scale
    const [out] = limit([s], SR, -1)
    expect(peakDb([out])).toBeLessThanOrEqual(-1 + 1e-6)
    expect(out[Math.round(SR * 0.5)]).toBeCloseTo(s[Math.round(SR * 0.5)], 5) // far from the hit: untouched
  })

  it('leaves silence as it is', () => {
    const z = new Float32Array(SR)
    expect(masterChannels([z], SR).gainDb).toBe(0)
  })

  it('takes and gives back an AudioBuffer-like object for the WAV writer', () => {
    const s = sine(440, 0.05, 1)
    const buf = { numberOfChannels: 1, length: s.length, sampleRate: SR, getChannelData: () => s }
    const m = masterBuffer(buf)
    expect(m.length).toBe(s.length)
    expect(m.getChannelData(0)).toHaveLength(s.length)
    expect(m.loudness).toBeGreaterThan(-15)
  })
})

describe('mastering a peaky mix', () => {
  it('adds back what the limiter took, landing close to the target', () => {
    // Quiet bed with loud clicks every half second, like a sparse drum part
    const s = sine(330, 0.02, 4)
    for (let k = 0; k < 8; k++) for (let i = 0; i < 400; i++) s[k * SR / 2 + i] = 0.9 * Math.exp(-i / 80) * (i % 2 ? 1 : -1)
    const r = masterChannels([s, s], SR)
    expect(r.after).toBeGreaterThan(-15)
    expect(peakDb(r.channels)).toBeLessThanOrEqual(-1 + 1e-6)
  })
})

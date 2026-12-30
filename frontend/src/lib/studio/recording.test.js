import { describe, it, expect } from 'vitest'
import { inputChoices, channelsFor, inputConstraints, contextOptions, browserAudioSupport, splitPasses, levelOf, loadAudioSettings, saveAudioSettings, DEFAULT_AUDIO } from './audioSettings'
import { detectPitch, noteOf } from './tuner'
import { clipEnvelope } from './engine'

const sine = (hz, seconds, sr = 48000, amp = 0.5) => Float32Array.from({ length: Math.round(seconds * sr) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / sr))

describe('a two-input interface like the Scarlett 2i2', () => {
  it('offers input 1, input 2 and both as stereo when the browser gives two channels', () => {
    expect(inputChoices(2).map((c) => c.id)).toEqual(['1', '2', '1+2'])
    expect(inputChoices(1).map((c) => c.id)).toEqual(['1'])
  })

  it('puts input 1 (left) and input 2 (right) on their own tracks', () => {
    const left = new Float32Array([1, 1]), right = new Float32Array([2, 2])
    const [one, two, both] = inputChoices(2)
    expect(channelsFor(one, [left, right])).toEqual([left])
    expect(channelsFor(two, [left, right])).toEqual([right])
    expect(channelsFor(both, [left, right])).toEqual([left, right])
    expect(channelsFor(two, [left])).toEqual([left]) // a one-channel recording still works
  })

  it('asks the browser for both channels and no processing', () => {
    const c = inputConstraints({ ...DEFAULT_AUDIO, inputId: 'abc', sampleRate: 48000 })
    expect(c).toMatchObject({ deviceId: { exact: 'abc' }, echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: { ideal: 2 }, sampleRate: { ideal: 48000 } })
    expect(contextOptions({ latency: 'interactive', sampleRate: 'auto' })).toEqual({ latencyHint: 'interactive' })
    expect(contextOptions({ latency: 'balanced', sampleRate: 44100 })).toEqual({ latencyHint: 'balanced', sampleRate: 44100 })
  })

  it('knows which browsers can record both inputs', () => {
    const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
    const edge = chrome + ' Edg/131.0'
    const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
    expect(browserAudioSupport(chrome, {}).stereoInput).toBe(true)
    expect(browserAudioSupport(edge, {}).name).toBe('Edge')
    expect(browserAudioSupport(safari, {}).stereoInput).toBe(false)
  })

  it('saves only known settings and falls back to the defaults', () => {
    const store = new Map()
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
    expect(loadAudioSettings(storage)).toEqual(DEFAULT_AUDIO)
    saveAudioSettings({ ...DEFAULT_AUDIO, monitor: true, junk: 1 }, storage)
    expect(loadAudioSettings(storage).monitor).toBe(true)
    expect(loadAudioSettings(storage).junk).toBeUndefined()
  })
})

describe('meters and loop takes', () => {
  it('reads the level and warns at clipping', () => {
    expect(levelOf(sine(100, 0.1, 48000, 0.5)).db).toBeCloseTo(-6, 0)
    expect(levelOf(new Float32Array([0, 0.99])).clipping).toBe(true)
    expect(levelOf(new Float32Array(10)).db).toBe(-Infinity)
  })

  it('splits a looped recording into one take per pass, dropping a tiny tail', () => {
    const passes = splitPasses(new Float32Array(48000 * 8.2), 48000, 4)
    expect(passes.map((p) => p.length)).toEqual([192000, 192000])
  })
})

describe('tuner', () => {
  it('finds guitar and bass strings and how far off they are', () => {
    for (const [hz, name, octave] of [[82.41, 'E', 2], [110, 'A', 2], [196, 'G', 3], [41.2, 'E', 1]]) {
      const f = detectPitch(sine(hz, 0.1), 48000)
      expect(Math.abs(f - hz) / hz).toBeLessThan(0.01)
      expect(noteOf(f)).toMatchObject({ name, octave })
    }
    expect(noteOf(446).cents).toBeGreaterThan(20) // a sharp A
  })
  it('stays quiet on silence', () => {
    expect(detectPitch(new Float32Array(4096), 48000)).toBeNull()
  })
})

describe('clip fades and volume', () => {
  it('fades in, holds, and fades out over the clip', () => {
    expect(clipEnvelope({ duration: 10, fadeIn: 1, fadeOut: 2, gain: 0 })).toEqual([[0, 0, 'set'], [1, 1, 'ramp'], [8, 1, 'set'], [10, 0, 'ramp']])
  })
  it('starts part way through a fade when playback starts mid-clip', () => {
    const env = clipEnvelope({ duration: 10, fadeIn: 2, gain: -6 }, 1)
    expect(env[0][1]).toBeCloseTo(0.5 * 0.501, 2)
    expect(env[1][0]).toBe(1)
    const late = clipEnvelope({ duration: 10, fadeOut: 4 }, 8)
    expect(late[0]).toEqual([0, 1, 'set'])
    expect(late[1]).toEqual([0, 0.5, 'set'])
    expect(late[2]).toEqual([2, 0, 'ramp'])
  })
})

import { splitClip } from './edit'
describe('splitting a faded clip', () => {
  it('keeps the fade in on the first half and the fade out on the second', () => {
    const [a, b] = splitClip({ id: 'x', takeId: 't', startBeat: 0, offset: 0, duration: 8, fadeIn: 1, fadeOut: 2, gain: -3 }, 8, 0.5)
    expect(a).toMatchObject({ duration: 4, fadeIn: 1, gain: -3 })
    expect(a.fadeOut).toBeUndefined()
    expect(b).toMatchObject({ duration: 4, offset: 4, fadeOut: 2, gain: -3 })
    expect(b.fadeIn).toBeUndefined()
  })
})

import { pickTake } from '@/components/voxmidi/studio/ClipPanel'
describe('picking another take', () => {
  const a = { id: 'a', duration: 2.8 }, b = { id: 'b', duration: 2.8 }, short = { id: 's', duration: 1 }
  it('swaps a whole take for the whole new one', () => {
    expect(pickTake({ takeId: 'a', offset: 0, duration: 2.8 }, a, short)).toEqual({ takeId: 's', offset: 0, duration: 1 })
  })
  it('keeps the window of a split half', () => {
    expect(pickTake({ takeId: 'a', offset: 1.4, duration: 1.4 }, a, b)).toEqual({ takeId: 'b', offset: 1.4, duration: 1.4 })
    const cut = pickTake({ takeId: 'a', offset: 1.4, duration: 1.4 }, a, short)
    expect(cut.takeId).toBe('s')
    expect(cut.offset + cut.duration).toBeLessThanOrEqual(1 + 1e-9) // stays inside the shorter take
  })
})

import { describe, it, expect } from 'vitest'
import { pitchForKey, midiMessage, NoteRecorder } from './liveInput'

describe('playing notes from a keyboard', () => {
  it('maps the computer keys to pitches, A on middle C', () => {
    expect(pitchForKey('a')).toBe(60)
    expect(pitchForKey('W')).toBe(61)
    expect(pitchForKey('k')).toBe(72)
    expect(pitchForKey('a', 3)).toBe(48)
    expect(pitchForKey('q')).toBeNull()
  })

  it('reads note on and off from MIDI messages', () => {
    expect(midiMessage([0x90, 64, 100])).toEqual({ type: 'on', p: 64, v: 100 })
    expect(midiMessage([0x93, 64, 0])).toEqual({ type: 'off', p: 64 }) // note on at velocity 0 is a release
    expect(midiMessage([0x80, 64, 40])).toEqual({ type: 'off', p: 64 })
    expect(midiMessage([0xb0, 64, 127])).toBeNull() // the sustain pedal is not a note
    expect(midiMessage([0x90])).toBeNull()
  })

  it('records notes in beats, snapping starts to sixteenths', () => {
    const r = new NoteRecorder()
    r.on(60, 90, 4.1)
    r.on(64, 200, 4.9)
    r.off(60, 5.1)
    const notes = r.finish(6)
    expect(notes).toEqual([
      { p: 60, t: 4, d: 1, v: 90 },
      { p: 64, t: 5, d: 1.1, v: 127 },
    ])
    expect(r.finish(7)).toEqual([]) // finishing hands the notes over once
  })

  it('keeps a short note when a loop wraps between press and release', () => {
    const r = new NoteRecorder({ grid: 0 })
    r.on(62, 80, 15.8)
    expect(r.off(62, 0.2)).toEqual({ p: 62, t: 15.8, d: 0.25, v: 80 })
  })
})

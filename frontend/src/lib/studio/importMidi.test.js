import { describe, it, expect } from 'vitest'
import { Midi } from '@tonejs/midi'
import { projectFromMidiBytes, projectFromTracks, guessChord } from './importMidi'

function midiBytes() {
  const m = new Midi()
  m.header.setTempo(100)
  const drums = m.addTrack(); drums.channel = 9; drums.name = 'Drums'
  const bass = m.addTrack(); bass.instrument.number = 33; bass.name = 'Bass'
  const keys = m.addTrack(); keys.instrument.number = 0; keys.name = 'Keys'
  const spb = 0.6
  const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]] // Am F C G
  for (let bar = 0; bar < 4; bar++) {
    for (let beat = 0; beat < 4; beat++) {
      const t = (bar * 4 + beat) * spb
      drums.addNote({ midi: beat % 2 ? 38 : 36, time: t, duration: 0.1, velocity: 0.8 })
    }
    bass.addNote({ midi: chords[bar][0] - 12, time: bar * 4 * spb, duration: 4 * spb * 0.9, velocity: 0.7 })
    for (const p of chords[bar]) keys.addNote({ midi: p, time: bar * 4 * spb, duration: 4 * spb * 0.9, velocity: 0.6 })
  }
  return m.toArray()
}

describe('importing MIDI into the studio', () => {
  it('maps tracks to roles, converts seconds to beats and reads a chord per bar', () => {
    const p = projectFromMidiBytes(midiBytes(), { name: 'Jam' })
    expect(p.name).toBe('Jam')
    expect(p.tempo).toBe(100)
    const byId = Object.fromEntries(p.tracks.map((t) => [t.id, t]))
    expect(byId.drums.notes).toHaveLength(16)
    expect(byId.bass.notes).toHaveLength(4)
    expect(byId.chords.notes).toHaveLength(12)
    expect(byId.drums.notes[1].t).toBeCloseTo(1, 3) // second hit is beat 1
    expect(p.sections.reduce((a, s) => a + s.bars, 0)).toBe(4)
    expect(p.sections.flatMap((s) => s.chords)).toEqual(['Am', 'F', 'C', 'G'])
    expect(p.tracks.some((t) => t.kind === 'audio')).toBe(true) // the studio's audio lanes are there too
  })

  it('splits long songs into sections of up to 8 bars and rejects empty files', () => {
    const notes = Array.from({ length: 20 }, (_, i) => ({ pitch: 60, start: i * 2, end: i * 2 + 1, velocity: 90 }))
    const p = projectFromTracks({ tracks: [{ name: 'Lead', program: 80, notes }], tempo: 120 })
    expect(p.sections.map((s) => s.bars)).toEqual([8, 8, 4]) // 20 bars
    expect(() => projectFromTracks({ tracks: [{ name: 'x', notes: [] }] })).toThrow(/no notes/)
  })

  it('guesses triads', () => {
    const w = new Array(12).fill(0); w[9] = 1; w[0] = 1; w[4] = 1
    expect(guessChord(w)).toBe('Am')
  })
})

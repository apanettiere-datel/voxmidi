import { describe, it, expect } from 'vitest'
import { Midi } from '@tonejs/midi'
import { projectFromMidiBytes, projectFromTracks, guessChord, addMidiToProject, isMidiFile } from './importMidi'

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

describe('adding a MIDI file to the open song', () => {
  const song = () => projectFromTracks({ tracks: [{ name: 'Keys', program: 0, notes: [{ pitch: 60, start: 0, end: 1, velocity: 90 }] }], tempo: 120, name: 'Mine' })

  it('adds each track at the cursor in beats, whatever tempo the file used', () => {
    const p = song()
    const before = p.tracks.length
    const { project, added, cut, fileTempo } = addMidiToProject(p, midiBytes(), 8, 64)
    expect(fileTempo).toBe(100)
    expect(added.map((t) => t.role)).toEqual(['drums', 'bass', 'chords'])
    expect(project.tracks).toHaveLength(before + 3)
    expect(new Set(project.tracks.map((t) => t.id)).size).toBe(project.tracks.length) // ids stay unique
    const drums = added[0]
    expect(drums.notes[0].t).toBeCloseTo(8, 3) // first hit at the cursor
    expect(drums.notes[1].t).toBeCloseTo(9, 3) // one beat later, not one second
    expect(drums.name).toBe('Drums')
    expect(cut).toBe(false)
    expect(p.tracks).toHaveLength(before) // the original project is left as it was
  })

  it('leaves out notes past the song end and says so', () => {
    const { added, cut } = addMidiToProject(song(), midiBytes(), 60, 64)
    expect(cut).toBe(true)
    for (const t of added) for (const n of t.notes) expect(n.t + n.d).toBeLessThanOrEqual(64 + 1e-9)
  })

  it('refuses a file with no notes', () => {
    expect(() => addMidiToProject(song(), new Midi().toArray(), 0, 64)).toThrow(/no notes/)
  })

  it('knows a MIDI file by name or type', () => {
    expect(isMidiFile({ name: 'beat.MID' })).toBe(true)
    expect(isMidiFile({ name: 'x', type: 'audio/midi' })).toBe(true)
    expect(isMidiFile({ name: 'take.wav', type: 'audio/wav' })).toBe(false)
  })
})

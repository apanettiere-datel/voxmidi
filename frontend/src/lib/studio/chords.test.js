import { describe, it, expect } from 'vitest'
import { suggestNextChords, chordDegree } from './theory'
import { setBarChord } from './project'

describe('next-chord suggestions', () => {
  it('finds half-diminished chords on their degree', () => {
    expect(chordDegree('C major', 'Bm7b5')).toBe(chordDegree('C major', 'Bdim'))
    expect(chordDegree('C major', 'Bm7b5')).toBeGreaterThanOrEqual(0)
    expect(chordDegree('C major', 'Bm')).toBe(-1)
  })

  it('suggests the usual moves in a major key', () => {
    expect(suggestNextChords('C major', 'C')).toEqual(['F', 'G', 'Am', 'Dm'])
    expect(suggestNextChords('C major', 'G')).toEqual(['C', 'Am', 'F'])
    expect(suggestNextChords('C major', 'Dm')[0]).toBe('G') // ii goes to V
  })

  it('suggests the usual moves in a minor key, spelled for the key', () => {
    expect(suggestNextChords('A minor', 'Am')).toEqual(['F', 'Dm', 'G', 'Em'])
    expect(suggestNextChords('F minor', 'Fm')[0]).toBe('Db')
  })

  it('starts from the home chord when the last chord is outside the key', () => {
    expect(suggestNextChords('C major', 'F#')).toEqual(['C', 'F', 'G', 'Am'])
    expect(suggestNextChords('C major', null)).toEqual(['C', 'F', 'G', 'Am'])
  })

  it('knows a chord by its degree, sevenths included', () => {
    expect(chordDegree('C major', 'G7')).toBe(4)
    expect(chordDegree('C major', 'Am7')).toBe(5)
    expect(chordDegree('C major', 'Bdim')).toBe(6)
    expect(chordDegree('C major', 'Cm')).toBe(-1)
  })

  it('sets one bar of a section whose chords repeat', () => {
    const p = { sections: [{ id: 'a', bars: 4, chords: ['Am', 'F'] }, { id: 'b', bars: 2, chords: ['C'] }] }
    const next = setBarChord(p, 0, 2, 'G')
    expect(next.sections[0].chords).toEqual(['Am', 'F', 'G', 'F'])
    expect(next.sections[1]).toBe(p.sections[1])
    expect(p.sections[0].chords).toEqual(['Am', 'F'])
  })
})

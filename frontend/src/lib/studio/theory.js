// Music theory helpers shared by the studio screens. Mirrors the spelling
// rules in backend/app/pipelines/composer.py so names round-trip exactly.

export const SHARP_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
export const FLAT_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1, 6])
const FLAT_MINOR = new Set([2, 7, 0, 5, 10, 3])
const MAJOR = [0, 2, 4, 5, 7, 9, 11]
const MINOR = [0, 2, 3, 5, 7, 8, 10]

const PC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 }
const INTERVALS = { '': [0, 4, 7], m: [0, 3, 7], dim: [0, 3, 6], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], m7: [0, 3, 7, 10], m7b5: [0, 3, 6, 10] }

export function parseKey(name) {
  const m = /^([A-G][#b]?) (major|minor)$/.exec(name || '')
  if (!m || PC[m[1]] === undefined) return null
  const root = PC[m[1]]
  const mode = m[2]
  const flats = (mode === 'minor' ? FLAT_MINOR : FLAT_MAJOR).has(root)
  return { root, mode, flats, name }
}

export function keyName(root, mode) {
  const flats = (mode === 'minor' ? FLAT_MINOR : FLAT_MAJOR).has(root)
  return `${(flats ? FLAT_NAMES : SHARP_NAMES)[root]} ${mode}`
}

// All 24 keys, minor first since most prompts land there
export const ALL_KEYS = [
  ...Array.from({ length: 12 }, (_, r) => keyName(r, 'minor')),
  ...Array.from({ length: 12 }, (_, r) => keyName(r, 'major')),
]

export function shortKey(name) {
  const k = parseKey(name)
  if (!k) return name || ''
  return name.split(' ')[0] + (k.mode === 'minor' ? 'm' : '')
}

export function scalePcs(keyStr) {
  const k = parseKey(keyStr)
  if (!k) return MINOR.map((s) => (9 + s) % 12)
  return (k.mode === 'minor' ? MINOR : MAJOR).map((s) => (k.root + s) % 12)
}

export function parseChord(name) {
  const m = /^([A-G][#b]?)(maj7|m7b5|m7|dim|m|7)?$/.exec((name || '').trim())
  if (!m || PC[m[1]] === undefined) return null
  const q = m[2] || ''
  return { root: PC[m[1]], quality: q, intervals: INTERVALS[q] }
}

export function chordPcs(name) {
  const c = parseChord(name)
  return c ? c.intervals.map((i) => (c.root + i) % 12) : []
}

// Diatonic triads (and sevenths) of a key, spelled for that key
export function diatonicChords(keyStr, sevenths = false) {
  const k = parseKey(keyStr) || parseKey('A minor')
  const sc = (k.mode === 'minor' ? MINOR : MAJOR).map((s) => (k.root + s) % 12)
  const names = k.flats ? FLAT_NAMES : SHARP_NAMES
  return sc.map((root, d) => {
    const tone = (j) => (sc[(d + j) % 7] - root + 12) % 12
    const third = tone(2), fifth = tone(4), seventh = tone(6)
    let q
    if (third === 4) q = sevenths ? (seventh === 11 ? 'maj7' : '7') : ''
    else if (fifth === 6) q = sevenths ? 'm7b5' : 'dim'
    else q = sevenths ? 'm7' : 'm'
    return names[root] + q
  })
}

export function noteName(p, flats = false) {
  return (flats ? FLAT_NAMES : SHARP_NAMES)[p % 12] + (Math.floor(p / 12) - 1)
}

export function isBlackKey(p) {
  return [1, 3, 6, 8, 10].includes(p % 12)
}

// ─── What chord could come next ──────────────────────────────────────────────
// Common moves between the chords of a key, by scale degree (0 is the home
// chord), most likely first. From the usual pop, rock and film progressions.
const NEXT_MAJOR = { 0: [3, 4, 5, 1], 1: [4, 6, 3], 2: [5, 3, 1], 3: [4, 0, 1, 5], 4: [0, 5, 3], 5: [3, 1, 4, 2], 6: [0, 2, 5] }
const NEXT_MINOR = { 0: [5, 3, 6, 4], 1: [4, 6, 0], 2: [5, 3, 6], 3: [4, 0, 6, 2], 4: [0, 5, 3], 5: [6, 2, 3, 0], 6: [2, 0, 5] }

// The scale degree of a chord in a key, or -1 if it isn't one of the key's chords
export function chordDegree(keyStr, chord) {
  const c = parseChord(chord)
  if (!c) return -1
  const dimish = c.quality === 'dim' || c.quality === 'm7b5'
  const minorish = !dimish && c.quality.startsWith('m') && c.quality !== 'maj7'
  const list = diatonicChords(keyStr).map(parseChord)
  const exact = list.findIndex((d) => d.root === c.root && (d.quality === 'm') === minorish && (d.quality === 'dim') === dimish)
  return exact
}

// Chords of the key that fit well after `prev`, most likely first
export function suggestNextChords(keyStr, prev, count = 4) {
  const k = parseKey(keyStr) || parseKey('A minor')
  const chords = diatonicChords(k.name)
  const table = k.mode === 'minor' ? NEXT_MINOR : NEXT_MAJOR
  const d = chordDegree(k.name, prev)
  const order = d >= 0 ? table[d] : (k.mode === 'minor' ? [0, 5, 3, 6] : [0, 3, 4, 5])
  return order.map((i) => chords[i]).filter((c) => c !== prev).slice(0, count)
}

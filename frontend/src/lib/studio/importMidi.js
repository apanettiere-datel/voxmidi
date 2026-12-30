// Turn any MIDI file (Song Generator, Jam, Beatbox, MIDI Workshop, Library) into
// a studio project, so results from the older tools open in the studio.
import { Midi } from '@tonejs/midi'
import { fromServer, BEATS_PER_BAR, projectName, makeTrack } from './project'

const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B']

// The triad that best covers a bar's pitch classes, weighted by duration
export function guessChord(weights) {
  let best = null
  for (let root = 0; root < 12; root++) {
    for (const [suffix, third] of [['', 4], ['m', 3]]) {
      const score = weights[root] * 1.2 + weights[(root + third) % 12] + weights[(root + 7) % 12] * 0.8
      if (!best || score > best.score) best = { score, name: NAMES[root] + suffix }
    }
  }
  return best && best.score > 0 ? best.name : null
}

function roleFor(track, used) {
  if (track.percussion) return 'drums'
  const program = track.program ?? 0
  if (program >= 32 && program <= 39 && !used.has('bass')) return 'bass'
  if (!used.has('chords') && track.polyphonic) return 'chords'
  if (!used.has('melody')) return 'melody'
  if (!used.has('chords')) return 'chords'
  return 'melody'
}

const SOUND = { drums: 'Tight kit', bass: 'Warm bass', chords: 'Felt piano', melody: 'Soft pad' }

// tracks: [{ name, program, percussion, notes: [{ pitch, start, end, velocity (0-127) }] }] in seconds
export function projectFromTracks({ tracks, tempo = 120, key = null, name = 'Imported song', prompt = '' }) {
  const spb = 60 / tempo
  const used = new Set()
  const out = []
  let endBeat = 0
  for (const t of tracks) {
    if (!t.notes?.length) continue
    const notes = t.notes.map((n) => ({
      p: n.pitch,
      t: Math.max(0, n.start / spb),
      d: Math.max(0.05, (n.end - n.start) / spb),
      v: Math.max(1, Math.min(127, Math.round(n.velocity))),
    }))
    // Polyphonic: some notes start together
    const starts = new Set()
    let together = 0
    for (const n of notes) { const k = Math.round(n.t * 8); if (starts.has(k)) together++; starts.add(k) }
    const role = roleFor({ ...t, polyphonic: together > notes.length * 0.2 }, used)
    const id = used.has(role) ? `${role}-${out.length}` : role
    used.add(role)
    endBeat = Math.max(endBeat, ...notes.map((n) => n.t + n.d))
    out.push({ id, role, name: t.name || role[0].toUpperCase() + role.slice(1), kind: 'midi', sound: SOUND[role], notes })
  }
  if (!out.length) throw new Error('This MIDI file has no notes.')
  const bars = Math.max(1, Math.min(256, Math.ceil(endBeat / BEATS_PER_BAR)))
  // A chord per bar, read from the pitched notes
  const chords = Array.from({ length: bars }, (_, bar) => {
    const w = new Array(12).fill(0)
    for (const tr of out) {
      if (tr.role === 'drums') continue
      for (const n of tr.notes) {
        const a = Math.max(n.t, bar * 4), b = Math.min(n.t + n.d, bar * 4 + 4)
        if (b > a) w[n.p % 12] += b - a
      }
    }
    return guessChord(w)
  })
  let last = chords.find(Boolean) || (key ? key.replace(/ minor$/, 'm').replace(/ major$/, '') : 'C')
  const filled = chords.map((c) => (last = c || last))
  // Sections of up to 8 bars so the song plan is easy to work with
  const sections = []
  for (let b = 0, i = 0; b < bars; b += 8, i++) {
    const n = Math.min(8, bars - b)
    sections.push({ id: `s${i + 1}`, kind: i === 0 ? 'Intro' : i % 2 ? 'Verse' : 'Chorus', bars: n, chords: filled.slice(b, b + n) })
  }
  const p = fromServer({
    id: Math.random().toString(36).slice(2, 10),
    prompt,
    tempo: Math.round(tempo),
    key: key || `${filled[0].replace(/m$/, '')} ${filled[0].endsWith('m') ? 'minor' : 'major'}`,
    time_signature: '4/4',
    genre: null,
    feel: null,
    seed: Math.floor(Math.random() * 2 ** 31),
    sections,
    tracks: out,
  })
  return { ...p, name: name || projectName(prompt), history: [{ at: new Date().toISOString(), what: `Imported ${name}`, prompt }] }
}

export function projectFromMidiBytes(bytes, meta = {}) {
  const midi = new Midi(bytes)
  const tempo = meta.tempo || midi.header.tempos[0]?.bpm || 120
  const tracks = midi.tracks.map((t) => ({
    name: t.name,
    program: t.instrument.number,
    percussion: t.instrument.percussion || t.channel === 9,
    notes: t.notes.map((n) => ({ pitch: n.midi, start: n.time, end: n.time + n.duration, velocity: n.velocity * 127 })),
  }))
  return projectFromTracks({ ...meta, tracks, tempo })
}

export async function projectFromMidiUrl(url, fetchFn, meta = {}) {
  const res = await fetchFn(url)
  if (!res.ok) throw new Error(`Couldn't load the MIDI (${res.status})`)
  return projectFromMidiBytes(new Uint8Array(await res.arrayBuffer()), meta)
}

// ─── Adding a MIDI file to the song that's open ──────────────────────────────

export const isMidiFile = (f) => /\.midi?$/i.test(f?.name || '') || /midi/.test(f?.type || '')

// A file's tracks with times in beats, read from its ticks, so the parts land on
// the song's grid whatever tempo the file was saved at.
export function midiTracksInBeats(bytes) {
  const midi = new Midi(bytes)
  const ppq = midi.header.ppq || 480
  return {
    tempo: midi.header.tempos[0]?.bpm || null,
    tracks: midi.tracks
      .filter((t) => t.notes.length)
      .map((t) => ({
        name: (t.name || '').trim(),
        program: t.instrument.number,
        percussion: t.instrument.percussion || t.channel === 9,
        notes: t.notes.map((n) => ({
          p: n.midi,
          t: n.ticks / ppq,
          d: Math.max(0.05, n.durationTicks / ppq),
          v: Math.max(1, Math.min(127, Math.round(n.velocity * 127))),
        })),
      })),
  }
}

function roleOfImported(t) {
  if (t.percussion) return 'drums'
  if (t.program >= 32 && t.program <= 39) return 'bass'
  const starts = new Map()
  for (const n of t.notes) { const k = Math.round(n.t * 8); starts.set(k, (starts.get(k) || 0) + 1) }
  const together = [...starts.values()].filter((c) => c > 1).reduce((a, c) => a + c, 0)
  return together > t.notes.length * 0.3 ? 'chords' : 'melody'
}

// Each track of the file becomes a new MIDI track, starting at atBeat. Notes past
// the song's end are dropped. Returns the new project and what happened.
export function addMidiToProject(project, bytes, atBeat, maxBeat) {
  const { tempo, tracks } = midiTracksInBeats(bytes)
  if (!tracks.length) throw new Error('This MIDI file has no notes.')
  let next = project
  const added = []
  let cut = false
  tracks.forEach((src, i) => {
    const role = roleOfImported(src)
    const base = makeTrack(next, role)
    const notes = src.notes
      .map((n) => ({ ...n, t: n.t + atBeat }))
      .filter((n) => n.t < maxBeat)
      .map((n) => ({ ...n, d: Math.min(n.d, maxBeat - n.t) }))
    if (notes.length < src.notes.length) cut = true
    if (!notes.length) return
    const track = { ...base, id: `${base.id}-${i}`, name: src.name.slice(0, 40) || base.name, notes }
    next = { ...next, tracks: [...next.tracks, track] }
    added.push(track)
  })
  if (!added.length) throw new Error('All of its notes fall after the end of the song.')
  return { project: next, added, cut, fileTempo: tempo }
}

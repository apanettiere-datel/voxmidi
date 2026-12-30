// Playing notes live: the computer keyboard as a piano (A to ; are the white
// keys, W E T Y U O P the black ones, Z and X change the octave) and a USB or
// Bluetooth MIDI keyboard through Web MIDI. NoteRecorder turns what's played
// into studio notes ({ p, t, d, v }, times in beats).

export const KEY_ROW = ['a', 'w', 's', 'e', 'd', 'f', 't', 'g', 'y', 'h', 'u', 'j', 'k', 'o', 'l', 'p', ';']
export const MIN_OCTAVE = 1
export const MAX_OCTAVE = 7

// Octave 4 puts A on middle C (MIDI 60)
export function pitchForKey(key, octave = 4) {
  const i = KEY_ROW.indexOf(String(key).toLowerCase())
  if (i < 0) return null
  const p = 12 * (octave + 1) + i
  return p >= 0 && p <= 127 ? p : null
}

// A Web MIDI message as a note event, or null for anything else
export function midiMessage(data) {
  if (!data || data.length < 3) return null
  const kind = data[0] & 0xf0
  const p = data[1]
  const v = data[2]
  if (kind === 0x90 && v > 0) return { type: 'on', p, v }
  if (kind === 0x80 || (kind === 0x90 && v === 0)) return { type: 'off', p }
  return null
}

const r3 = (x) => Math.round(x * 1000) / 1000

export class NoteRecorder {
  // grid: snap note starts to this many beats (0.25 = sixteenths), 0 for none
  constructor({ grid = 0.25, minLength = 0.0625 } = {}) {
    this.grid = grid
    this.minLength = minLength
    this.open = new Map()
    this.notes = []
  }

  on(p, v, beat) {
    if (this.open.has(p)) this.off(p, beat)
    this.open.set(p, { p, v: Math.max(1, Math.min(127, Math.round(v))), t: beat })
  }

  off(p, beat) {
    const n = this.open.get(p)
    if (!n) return null
    this.open.delete(p)
    const start = this.grid ? Math.round(n.t / this.grid) * this.grid : n.t
    // A loop wrap puts the release before the press: keep a short note
    const held = beat >= n.t ? beat - n.t : this.grid || 0.25
    const note = { p: n.p, t: r3(Math.max(0, start)), d: r3(Math.max(this.minLength, held)), v: n.v }
    this.notes.push(note)
    return note
  }

  // Closes any held notes and hands back everything recorded
  finish(beat) {
    for (const p of [...this.open.keys()]) this.off(p, beat)
    const out = this.notes
    this.notes = []
    return out
  }
}

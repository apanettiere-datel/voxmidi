import { useEffect, useRef, useState } from 'react'
import clsx from 'clsx'
import { outlineBtn } from './ui'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine } from '@/lib/studio/engine'
import { pitchForKey, midiMessage, NoteRecorder, MIN_OCTAVE, MAX_OCTAVE } from '@/lib/studio/liveInput'

// Play the selected track's sound from the computer keyboard or a MIDI
// keyboard, and record what you play into the track while the song plays.
export default function KeysControl({ track, onRecorded }) {
  const { project, playing, play, toast } = useStudio()
  const [on, setOn] = useState(false)
  const [rec, setRec] = useState(false)
  const [octave, setOctave] = useState(4)
  const [midiName, setMidiName] = useState(null)
  const recorder = useRef(null)
  const beat = useRef({ b: null, at: 0 })
  const live = useRef({})
  live.current = { track, octave, rec, playing, tempo: project.tempo, onRecorded }

  // Where the playhead is right now, in beats
  useEffect(() => engine.subscribe((b) => { beat.current = { b, at: performance.now() } }), [])
  const now = () => {
    const { b, at } = beat.current
    return b == null ? null : b + (performance.now() - at) / 1000 / (60 / live.current.tempo)
  }

  function noteOn(p, v) {
    engine.audition(live.current.track, { p, v, d: 0.6 })
    const b = now()
    if (live.current.rec && recorder.current && b != null) recorder.current.on(p, v, b)
  }
  function noteOff(p) {
    const b = now()
    if (recorder.current && b != null) recorder.current.off(p, b)
  }

  // Computer keyboard
  useEffect(() => {
    if (!on) return
    const held = new Map() // key -> the pitch it started, so an octave change mid-note can't leave it hanging
    const typing = (e) => ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || e.metaKey || e.ctrlKey || e.altKey
    function down(e) {
      if (typing(e)) return
      const k = e.key.toLowerCase()
      if (k === 'z' || k === 'x') {
        e.preventDefault()
        if (!e.repeat) setOctave((o) => Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, o + (k === 'x' ? 1 : -1))))
        return
      }
      const p = pitchForKey(k, live.current.octave)
      if (p == null) return
      e.preventDefault()
      if (e.repeat || held.has(k)) return
      held.set(k, p)
      noteOn(p, 96)
    }
    function up(e) {
      const k = e.key.toLowerCase()
      if (!held.has(k)) return
      const p = held.get(k)
      held.delete(k)
      noteOff(p)
    }
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up) }
  }, [on])

  // MIDI keyboard, where the browser has Web MIDI (Chrome, Edge, Firefox; not Safari)
  useEffect(() => {
    if (!on || !navigator.requestMIDIAccess) return
    let access = null
    let gone = false
    const onMessage = (m) => {
      const ev = midiMessage(m.data)
      if (ev?.type === 'on') noteOn(ev.p, ev.v)
      else if (ev?.type === 'off') noteOff(ev.p)
    }
    const hook = () => {
      const inputs = [...access.inputs.values()]
      inputs.forEach((i) => { i.onmidimessage = onMessage })
      setMidiName(inputs[0]?.name || null)
    }
    navigator.requestMIDIAccess().then((a) => {
      if (gone) return
      access = a
      hook()
      a.onstatechange = hook
    }).catch(() => setMidiName(null))
    return () => {
      gone = true
      if (access) { access.onstatechange = null; [...access.inputs.values()].forEach((i) => { i.onmidimessage = null }) }
      setMidiName(null)
    }
  }, [on])

  function startRecording() {
    recorder.current = new NoteRecorder()
    setRec(true)
    if (!on) setOn(true)
    if (!engine.playing) play()
  }
  function stopRecording() {
    setRec(false)
    const notes = recorder.current?.finish(now() ?? 0) || []
    recorder.current = null
    if (notes.length) live.current.onRecorded(notes)
    toast(notes.length ? `Recorded ${notes.length} note${notes.length === 1 ? '' : 's'} into ${live.current.track.name}` : 'Nothing was played, so nothing was recorded')
  }

  // Stopping the song ends a recording
  useEffect(() => {
    if (rec && !playing) stopRecording()
  }, [playing]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-pressed={on}
        onClick={() => { if (on && rec) stopRecording(); setOn((v) => !v) }}
        className={clsx(outlineBtn, 'whitespace-nowrap', on && 'ring-1 ring-accent text-accent')}
        title="Play this track's sound from your keyboard: A to ; are the white keys, W E T Y U O P the black ones, Z and X change the octave. A MIDI keyboard works too."
      >
        Play keys
      </button>
      {on && <span className="font-mono tabular-nums text-xs text-faint whitespace-nowrap" data-testid="keys-octave">Octave {octave}{midiName ? ` · ${midiName}` : ''}</span>}
      <button
        type="button"
        aria-pressed={rec}
        onClick={rec ? stopRecording : startRecording}
        className={clsx(outlineBtn, 'whitespace-nowrap', rec && 'bg-red-600 text-white border-red-600 hover:bg-red-700')}
        title="Record what you play into this track while the song plays"
      >
        {rec ? 'Stop recording' : 'Record notes'}
      </button>
    </div>
  )
}

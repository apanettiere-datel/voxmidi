import { useState } from 'react'
import clsx from 'clsx'
import { XMarkIcon } from '@heroicons/react/20/solid'
import { outlineBtn } from './ui'
import { useStudio } from '@/lib/studio/StudioContext'
import { diatonicChords, suggestNextChords, shortKey } from '@/lib/studio/theory'
import { setBarChord, sectionRanges, spliceNotes, updateTrack, isDrums, BEATS_PER_BAR } from '@/lib/studio/project'

// Change one bar's chord, with the chords that usually come next shown first.
// The pitched parts in that bar can be rewritten to fit, for free.
export default function ChordPicker({ secIndex, bar, onClose }) {
  const { project, setProject, regenerate, toast } = useStudio()
  const [refit, setRefit] = useState(true)
  const [busy, setBusy] = useState(false)
  const sec = project.sections[secIndex]
  const cyc = sec.chords.length ? sec.chords : ['C']
  const current = cyc[bar % cyc.length]
  const prevSec = project.sections[secIndex - 1]
  const prev = bar > 0 ? cyc[(bar - 1) % cyc.length] : prevSec ? prevSec.chords[(prevSec.bars - 1) % prevSec.chords.length] : null
  const fits = suggestNextChords(project.key, prev)
  const others = diatonicChords(project.key).filter((c) => !fits.includes(c))

  async function pick(chord) {
    if (chord === current) { onClose(); return }
    setBusy(true)
    setProject((p) => setBarChord(p, secIndex, bar, chord), { what: `Changed bar ${bar + 1} of the ${sec.kind} to ${chord}` })
    if (refit) {
      const s = sectionRanges(project.sections)[secIndex].start + bar * BEATS_PER_BAR
      const e = s + BEATS_PER_BAR
      const ids = project.tracks.filter((t) => t.kind === 'midi' && !isDrums(t)).map((t) => t.id)
      try {
        const parts = await Promise.all(ids.map((id) => regenerate(id, { start: s, end: e, seed: project.seed })))
        // Same undo step as the chord change
        setProject((p) => ids.reduce((acc, id, i) => updateTrack(acc, id, (t) => ({ notes: spliceNotes(t.notes, s, e, parts[i]) })), p), { undoable: false })
        toast(`Bar ${bar + 1} is now ${chord}, parts rewritten to fit`)
      } catch (err) {
        toast(`Bar ${bar + 1} is now ${chord}, but rewriting its parts failed: ${err.message}`)
      }
    } else {
      toast(`Bar ${bar + 1} is now ${chord}`)
    }
    setBusy(false)
    onClose()
  }

  const chip = (c, strong) => (
    <button key={c} type="button" disabled={busy} onClick={() => pick(c)}
      className={clsx(outlineBtn, 'font-mono min-w-[44px] justify-center', c === current && 'ring-1 ring-accent text-accent', strong && 'border-accent/60')}
      aria-label={`Use ${c}`}>{c}</button>
  )

  return (
    <div className="flex-none border-b border-line bg-panel px-4 py-3 space-y-2" role="region" aria-label="Chord for this bar">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-primary">{sec.kind}, bar {bar + 1}: <span className="font-mono">{current}</span></h2>
        <div className="flex-1" />
        <button type="button" onClick={onClose} className={outlineBtn} aria-label="Close chords"><XMarkIcon className="size-3.5" /></button>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-faint w-full sm:w-auto sm:mr-1">{prev ? `Fits after ${prev}` : 'Good to start on'}</span>
        {fits.map((c) => chip(c, true))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-faint w-full sm:w-auto sm:mr-1">Other chords in {shortKey(project.key)}</span>
        {others.map((c) => chip(c, false))}
      </div>
      <label className="flex items-center gap-2 text-xs text-body">
        <input type="checkbox" checked={refit} onChange={(e) => setRefit(e.target.checked)} />
        Rewrite this bar's bass, keys and lead to fit (free)
      </label>
    </div>
  )
}

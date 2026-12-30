import { useEffect, useState } from 'react'
import clsx from 'clsx'
import { PlayIcon, StopIcon, CheckIcon, XMarkIcon } from '@heroicons/react/20/solid'
import { outlineBtn } from './ui'
import { useStudio } from '@/lib/studio/StudioContext'
import { spliceNotes, updateTrack } from '@/lib/studio/project'

export const TAKES = 3

// Writes a few new versions of one track over one section, to listen to side by
// side with what's there and keep the one you like. Rewriting parts is free.
export default function VariationsPanel({ trackId, trackName, sectionName, start, end, onClose }) {
  const { project, setProject, regenerate, preview, stop, playing, toast } = useStudio()
  const [takes, setTakes] = useState(null)
  const [error, setError] = useState(null)
  const [listening, setListening] = useState(null) // 'current' or a take index

  async function write() {
    setTakes(null)
    setError(null)
    try {
      const seeds = Array.from({ length: TAKES }, () => Math.floor(Math.random() * 2 ** 31))
      setTakes(await Promise.all(seeds.map((seed) => regenerate(trackId, { start, end, seed }))))
    } catch (e) {
      setError(e.message)
    }
  }

  useEffect(() => { write() }, [trackId, start, end]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!playing) setListening(null) }, [playing])
  useEffect(() => () => stop(), [stop])

  const withTake = (p, notes) => updateTrack(p, trackId, (t) => ({ notes: spliceNotes(t.notes, start, end, notes) }))

  function listen(which) {
    if (listening === which) { stop(); return }
    preview(which === 'current' ? project : withTake(project, takes[which]), start, end)
    setListening(which)
  }

  function use(i) {
    stop()
    setProject((p) => withTake(p, takes[i]), { what: `Picked take ${i + 1} for ${trackName} in the ${sectionName}` })
    toast(`Take ${i + 1} is now ${trackName} in the ${sectionName}`)
    onClose()
  }

  const row = (key, label, sub, onUse) => (
    <div key={key} className="flex items-center gap-2 rounded-lg border border-line bg-raised px-2.5 py-1.5">
      <button type="button" onClick={() => listen(key)} className={clsx(outlineBtn, 'gap-1')} aria-label={`${listening === key ? 'Stop' : 'Listen to'} ${label}`}>
        {listening === key ? <StopIcon className="size-3.5" /> : <PlayIcon className="size-3.5" />}
      </button>
      <div className="min-w-0">
        <div className="text-sm font-semibold text-primary">{label}</div>
        <div className="text-xs text-faint">{sub}</div>
      </div>
      {onUse && (
        <button type="button" onClick={onUse} className={clsx(outlineBtn, 'ml-auto gap-1')} aria-label={`Use ${label}`}>
          <CheckIcon className="size-3.5" />Use
        </button>
      )}
    </div>
  )

  const count = (notes) => `${notes.length} note${notes.length === 1 ? '' : 's'}`
  const current = project.tracks.find((t) => t.id === trackId)?.notes.filter((n) => n.t >= start && n.t < end) || []

  return (
    <div className="flex-none border-b border-line bg-panel px-4 py-3" role="region" aria-label="Variations">
      <div className="flex items-center gap-2 mb-2">
        <h2 className="text-sm font-semibold text-primary">Variations of {trackName} in the {sectionName}</h2>
        <span className="text-xs text-faint">Free · listen, then keep the one you like</span>
        <div className="flex-1" />
        <button type="button" onClick={write} disabled={!takes && !error} className={outlineBtn}>Write 3 more</button>
        <button type="button" onClick={() => { stop(); onClose() }} className={outlineBtn} aria-label="Close variations"><XMarkIcon className="size-3.5" /></button>
      </div>
      {error && <p className="text-sm text-red-400">{error}</p>}
      {!takes && !error && <p className="text-sm text-faint" role="status">Writing {TAKES} takes...</p>}
      {takes && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {row('current', 'What you have', count(current), null)}
          {takes.map((notes, i) => row(i, `Take ${i + 1}`, count(notes), () => use(i)))}
        </div>
      )}
    </div>
  )
}

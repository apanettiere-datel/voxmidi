import clsx from 'clsx'
import { useStudio } from '@/lib/studio/StudioContext'
import { updateTrack } from '@/lib/studio/project'

// Edits for the selected recording: fade in, fade out, volume, and which take
// plays when it was recorded in loop mode
export default function ClipPanel({ trackId, clip, takeById }) {
  const { setProject } = useStudio()
  const set = (patch, what) => setProject((p) => updateTrack(p, trackId, (t) => ({ clips: t.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) })), { what })
  const maxFade = Math.max(0.1, Math.min(8, clip.duration / 2))
  const takeIds = clip.takes || []
  const name = takeById[clip.takeId]?.name || 'Recording'
  const slider = (label, key, min, max, step, fmt) => (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      {label}
      <input type="range" min={min} max={max} step={step} value={clip[key] || 0} aria-label={label}
        onChange={(e) => set({ [key]: e.target.valueAsNumber }, `${label} on ${name}`)} className="w-24" />
      <span className="font-mono tabular-nums text-faint w-12">{fmt(clip[key] || 0)}</span>
    </label>
  )
  return (
    <div className="flex-none flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-2 border-b border-line bg-panel" role="region" aria-label="Selected recording">
      <span className="text-xs font-semibold text-primary truncate max-w-[160px]">{name}</span>
      {slider('Fade in', 'fadeIn', 0, maxFade, 0.05, (v) => `${v.toFixed(2)}s`)}
      {slider('Fade out', 'fadeOut', 0, maxFade, 0.05, (v) => `${v.toFixed(2)}s`)}
      {slider('Clip volume', 'gain', -24, 12, 0.5, (v) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`)}
      {takeIds.length > 1 && (
        <div className="flex items-center gap-1" role="group" aria-label="Takes">
          <span className="text-xs text-muted mr-1">Take</span>
          {takeIds.map((id, i) => {
            const t = takeById[id]
            return (
              <button key={id} type="button" disabled={!t} aria-pressed={clip.takeId === id}
                onClick={() => set({ takeId: id, duration: t.duration, offset: 0 }, `Picked take ${i + 1} on ${name}`)}
                className={clsx('rounded-md px-2 py-0.5 text-xs font-mono border', clip.takeId === id ? 'border-accent text-accent-text bg-accent-surface' : 'border-line-strong text-body hover:bg-raised')}>
                {i + 1}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

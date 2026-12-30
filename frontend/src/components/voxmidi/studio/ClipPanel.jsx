import { useRef } from 'react'
import clsx from 'clsx'
import { useStudio } from '@/lib/studio/StudioContext'
import { updateTrack } from '@/lib/studio/project'

// Edits for the selected recording: fade in, fade out, volume, and which take
// plays when it was recorded in loop mode
export default function ClipPanel({ trackId, clip, takeById }) {
  const { setProject } = useStudio()
  // One drag of a slider is one undo step, not one per pixel
  const fresh = useRef(true)
  const set = (patch, what, undoable = true) => setProject((p) => updateTrack(p, trackId, (t) => ({ clips: t.clips.map((c) => (c.id === clip.id ? { ...c, ...patch } : c)) })), { undoable, what: undoable ? what : undefined })
  const settle = () => { fresh.current = true }
  const maxFade = Math.max(0.1, Math.min(8, clip.duration / 2))
  const takeIds = clip.takes || []
  const name = takeById[clip.takeId]?.name || 'Recording'
  const slider = (label, key, min, max, step, fmt) => (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      {label}
      <input type="range" min={min} max={max} step={step} value={clip[key] || 0} aria-label={label}
        onChange={(e) => { set({ [key]: e.target.valueAsNumber }, `${label} on ${name}`, fresh.current); fresh.current = false }}
        onPointerUp={settle} onKeyUp={settle} onBlur={settle} className="w-24" />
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
                onClick={() => set(pickTake(clip, takeById[clip.takeId], t), `Picked take ${i + 1} on ${name}`)}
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

// Swap the take under a clip. A whole take is swapped for the whole new one;
// a clip that was split or trimmed keeps its window into the take, so the
// halves of a split stay where they are.
export function pickTake(clip, current, next) {
  const whole = clip.offset <= 1e-3 && current && clip.duration >= current.duration - 1e-3
  if (whole) return { takeId: next.id, offset: 0, duration: next.duration }
  const offset = Math.min(clip.offset, Math.max(0, next.duration - 0.05))
  return { takeId: next.id, offset, duration: Math.max(0.05, Math.min(clip.duration, next.duration - offset)) }
}

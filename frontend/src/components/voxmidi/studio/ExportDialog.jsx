import { useEffect, useMemo, useState } from 'react'
import clsx from 'clsx'
import { CheckIcon, InformationCircleIcon } from '@heroicons/react/20/solid'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine, renderMix } from '@/lib/studio/engine'
import { trackMidi, wavBytes, wavSize, zip, download, formatBytes } from '@/lib/studio/files'
import { masterBuffer, STREAMING_TARGET, PEAK_CEILING } from '@/lib/studio/master'
import { slug, totalBars, colorOf, BEATS_PER_BAR } from '@/lib/studio/project'

function Box({ on }) {
  return (
    <span className={clsx('grid place-items-center size-4 shrink-0 rounded text-white', on ? 'bg-accent-strong' : 'border border-zinc-600')}>
      {on && <CheckIcon className="size-3" />}
    </span>
  )
}

export default function ExportDialog({ onClose }) {
  const { project, toast } = useStudio()
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const name = slug(project.name)
  const songSeconds = (totalBars(project.sections) * BEATS_PER_BAR * 60) / project.tempo + 2

  // Every row's size is exact: MIDI is built now, WAV size follows from length
  const rows = useMemo(() => {
    const out = []
    // File names from track names, kept unique ("Keys 2", "keys-2")
    const used = new Set()
    const fileBase = (t) => {
      let base = slug(t.name)
      for (let n = 2; used.has(base); n++) base = `${slug(t.name)}-${n}`
      used.add(base)
      return `${name}_${base}`
    }
    for (const t of project.tracks) {
      if (t.kind === 'midi' && t.notes.length) {
        const bytes = trackMidi(project, t)
        out.push({ id: t.id, file: `${fileBase(t)}.mid`, meta: `MIDI · ${t.notes.length} notes · velocity kept`, size: bytes.length, bytes, color: colorOf(t) })
      } else if (t.kind === 'audio' && t.clips?.length) {
        out.push({ id: t.id, file: `${fileBase(t)}.wav`, meta: `Audio stem · ${t.clips.length} take${t.clips.length > 1 ? 's' : ''} as placed · 16-bit`, size: wavSize(songSeconds), color: colorOf(t), audio: true })
      }
    }
    out.push({ id: 'mix', file: `${name}_mix.wav`, meta: 'Full mix · WAV · 16-bit', size: wavSize(songSeconds), color: 'var(--emerald-500)', audio: true, round: true })
    return out
  }, [project, name, songSeconds])

  const [sel, setSel] = useState(() => Object.fromEntries(rows.map((r) => [r.id, true])))
  const [history, setHistory] = useState(true)
  const [master, setMaster] = useState(true)
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)

  const chosen = rows.filter((r) => sel[r.id])
  const total = chosen.reduce((a, r) => a + r.size, 0)

  async function doExport() {
    setError(null)
    let mastered = null
    try {
      const files = []
      for (const r of chosen) {
        if (!r.audio) {
          files.push({ name: r.file, bytes: r.bytes })
          continue
        }
        setBusy(r.id === 'mix' ? 'Rendering the mix…' : `Rendering ${r.id}…`)
        const p = r.id === 'mix'
          ? project
          : { ...project, tracks: project.tracks.map((t) => ({ ...t, mute: false, solo: t.id === r.id })) }
        let buffer = await renderMix(p, engine.takes)
        if (r.id === 'mix' && master) {
          setBusy('Mastering the mix…')
          await new Promise((ok) => setTimeout(ok, 0)) // let the note show before the work
          buffer = masterBuffer(buffer)
          mastered = buffer.loudness
        }
        files.push({ name: r.file, bytes: wavBytes(buffer) })
      }
      if (history) {
        const { tracks, ...rest } = project
        const doc = {
          ...rest,
          tracks: tracks.map(({ notes, clips, ...t }) => ({ ...t, notes: notes.length, clips })),
          exported_at: new Date().toISOString(),
        }
        files.push({ name: `${name}_history.json`, bytes: new TextEncoder().encode(JSON.stringify(doc, null, 2)) })
      }
      setBusy('Packing…')
      download(zip(files), `${name}.zip`)
      toast(mastered != null && Number.isFinite(mastered) ? `Exported ${files.length} files, mix mastered to ${Math.round(mastered)} LUFS` : `Exported ${files.length} files`)
      onClose()
    } catch (e) {
      setError(`Export failed: ${e.message}`)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div onClick={onClose} className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-zinc-950/70 backdrop-blur-[2px]">
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="export-title" className="w-full max-w-[520px] max-h-[86vh] overflow-y-auto rounded-xl border border-line bg-panel shadow-xl p-4 sm:p-6">
        <h2 id="export-title" className="text-lg font-semibold text-primary">Export</h2>
        <p className="mt-1.5 mb-4 text-sm text-muted">
          Your MIDI keeps its velocity and timing exactly as it plays here. Swing, humanize, rolls and flams are baked in, nothing is snapped back to the grid.
        </p>

        <div className="flex flex-col gap-2">
          {rows.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSel((s) => ({ ...s, [r.id]: !s[r.id] }))}
              className="flex items-center gap-2.5 w-full rounded-lg border border-line bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2.5 text-left"
            >
              <Box on={sel[r.id]} />
              <span className={clsx('size-2 shrink-0', r.round ? 'rounded-full' : 'rounded-sm')} style={{ background: r.color }} />
              <div className="min-w-0">
                <div className="font-mono text-xs text-primary truncate">{r.file}</div>
                <div className="mt-0.5 text-xs text-faint">{r.meta}</div>
              </div>
              <span className="ml-auto font-mono tabular-nums text-xs text-faint whitespace-nowrap">{formatBytes(r.size)}</span>
            </button>
          ))}
        </div>

        <div className="h-px bg-raised my-4" />

        <button type="button" onClick={() => setMaster(!master)} aria-pressed={master} className="flex items-start gap-2.5 w-full rounded-lg border border-line bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2.5 text-left mb-2">
          <Box on={master} />
          <div>
            <div className="text-sm text-primary">Master the mix</div>
            <div className="mt-0.5 text-xs text-faint">Evens it out to streaming loudness ({STREAMING_TARGET} LUFS) with peaks kept under {PEAK_CEILING} dB, so it sounds as loud as other songs on Spotify and YouTube. Stems and MIDI stay untouched.</div>
          </div>
        </button>

        <button type="button" onClick={() => setHistory(!history)} className="flex items-start gap-2.5 w-full rounded-lg border border-line bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2.5 text-left">
          <Box on={history} />
          <div>
            <div className="text-sm text-primary">Include the project history</div>
            <div className="mt-0.5 text-xs text-faint">Your prompt, sections, edits and recordings list, as a readable JSON file.</div>
          </div>
        </button>

        <div className="flex items-start gap-2 mt-4 rounded-lg bg-zinc-50 dark:bg-zinc-950/60 px-3 py-2.5">
          <InformationCircleIcon className="size-4 shrink-0 mt-px text-faint" />
          <p className="text-xs leading-4 text-muted">
            Everything downloads as one <span className="font-mono">.zip</span>. Drag the <span className="font-mono">.mid</span> files straight onto a track in GarageBand, FL Studio, Ableton or Logic and they land with your velocities intact.
          </p>
        </div>

        {error && <p className="mt-3 text-sm text-[var(--danger-text)]">{error}</p>}

        <div className="flex flex-wrap items-center gap-2.5 mt-5">
          <span className="font-mono tabular-nums text-xs text-faint">
            {busy || `${chosen.length + (history ? 1 : 0)} files · ${formatBytes(total)}`}
          </span>
          <div className="flex-1" />
          <button type="button" onClick={onClose} className="rounded-lg border border-line-strong px-3 py-1.5 text-sm font-medium text-body hover:bg-sunken">Cancel</button>
          <button
            type="button"
            onClick={doExport}
            disabled={!!busy || (chosen.length === 0 && !history)}
            className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-1.5 text-sm font-semibold text-white"
          >
            Export Files
          </button>
        </div>
      </div>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import clsx from 'clsx'
import {
  PlusIcon, MinusIcon, ChevronLeftIcon, ChevronRightIcon, DocumentDuplicateIcon, TrashIcon, ScissorsIcon,
  ClipboardDocumentIcon, ClipboardIcon, ArrowPathIcon, ArrowUpTrayIcon, XMarkIcon, SparklesIcon,
  AdjustmentsHorizontalIcon,
} from '@heroicons/react/20/solid'
import TrackInspector from '@/components/voxmidi/studio/TrackInspector'
import EditorFrame from '@/components/voxmidi/studio/EditorFrame'
import BandPanel from '@/components/voxmidi/studio/BandPanel'
import ToolSheet from '@/components/voxmidi/studio/ToolSheet'
import useNarrow from '@/lib/useNarrow'
import SongBuilderPanel from '@/components/voxmidi/studio/SongBuilderPanel'
import StemSplitButton from '@/components/voxmidi/studio/StemSplitButton'
import ClipPanel from '@/components/voxmidi/studio/ClipPanel'
import { Wave } from '@/components/voxmidi/studio/ui'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine } from '@/lib/studio/engine'
import { diatonicChords } from '@/lib/studio/theory'
import {
  SECTION_COLORS, BEATS_PER_BAR, NEW_TRACKS,
  totalBars, songEndBeats, sectionRanges, reorderSections, duplicateSection, removeSection, appendSection, updateTrack,
  colorOf, soundsOf, isDrums, isAiTrack, makeTrack, trackById,
} from '@/lib/studio/project'
import { addMidiToProject, isMidiFile } from '@/lib/studio/importMidi'
import { clearRange, copyRange, pasteInto, splitAt, trimClip, clipEnd, snapTo, newId } from '@/lib/studio/edit'

const RH = 72        // track row height (fits name, sound and mute/solo/volume rows)
const HEAD_W = 248   // track-head column
const HEAD_W_NARROW = 150 // on phones, so the timeline keeps most of the width

const SECTIONS_H = 52
const BARS_H = 18
const SNAPS = [['Bar', 4], ['Beat', 1], ['1/16', 0.25], ['Off', 0]]
const tool = 'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-body hover:bg-sunken hover:text-primary disabled:opacity-35 disabled:hover:bg-transparent transition'

// ── MIDI preview (not interactive: the lane handles clicks) ────────────────────

function MidiClip({ track, notes, start, end, label, style }) {
  const lo = Math.min(...notes.map((n) => n.p)) - 1
  const hi = Math.max(...notes.map((n) => n.p)) + 1
  const rows = Math.max(6, hi - lo + 1)
  const stride = notes.length > 90 ? Math.ceil(notes.length / 90) : 1
  const color = colorOf(track)
  return (
    <div className="absolute top-1 overflow-hidden rounded-[5px] pointer-events-none" style={{ ...style, height: RH - 9, background: `color-mix(in srgb, ${color} 16%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 45%, transparent)` }}>
      <div className="h-[13px] px-1.5 text-[9px] font-medium leading-[13px] whitespace-nowrap overflow-hidden" style={{ color: `color-mix(in srgb, ${color} 70%, white)` }}>{label}</div>
      <svg viewBox={`0 0 ${end - start} ${rows}`} preserveAspectRatio="none" className="block w-full h-[calc(100%-13px)]">
        {notes.filter((_, k) => k % stride === 0).map((n, k) => (
          <rect key={k} x={n.t - start} y={hi - n.p} width={Math.max(0.12, n.d)} height="1" rx=".4" fill={color} opacity={0.45 + (n.v / 127) * 0.55} />
        ))}
      </svg>
    </div>
  )
}

// ── Track head ─────────────────────────────────────────────────────────────────

function TrackHead({ track, selected, onSelect, onRegen, onDelete, onInspect, busy, compact }) {
  const { setProject } = useStudio()
  const [renaming, setRenaming] = useState(false)
  const set = (patch) => setProject((p) => updateTrack(p, track.id, patch), { undoable: false })
  const color = colorOf(track)

  function volDrag(e) {
    e.preventDefault()
    e.stopPropagation()
    const rect = e.currentTarget.getBoundingClientRect()
    const at = (x) => Math.round(Math.max(0, Math.min(100, ((x - rect.left) / rect.width) * 100)))
    set({ vol: at(e.clientX) })
    const move = (ev) => set({ vol: at(ev.clientX) })
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div onClick={onSelect} className={clsx('group relative flex flex-col justify-center gap-1 border-b border-line/60 cursor-pointer', compact ? 'pl-2.5 pr-1.5' : 'pl-3.5 pr-3', selected && 'bg-sunken')} style={{ height: RH }}>
      <span className="absolute left-0 top-0 bottom-0 w-[3px]" style={{ background: color, opacity: selected ? 1 : 0.55 }} />
      <div className="flex items-center gap-2 min-w-0">
        {renaming ? (
          <input
            autoFocus
            defaultValue={track.name}
            maxLength={40}
            onClick={(e) => e.stopPropagation()}
            onBlur={(e) => { const v = e.target.value.trim(); if (v) setProject((p) => updateTrack(p, track.id, { name: v }), { what: `Renamed a track to ${v}` }); setRenaming(false) }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') setRenaming(false) }}
            className="min-w-0 flex-1 rounded border border-accent bg-canvas px-1 text-sm text-primary"
          />
        ) : (
          <span onDoubleClick={(e) => { e.stopPropagation(); setRenaming(true) }} title="Double-click to rename" className="text-sm font-medium text-primary truncate">{track.name}</span>
        )}
        {compact ? null : isAiTrack(track)
          ? <span className="shrink-0 inline-flex items-center gap-0.5 rounded-md bg-indigo-500/15 px-1.5 text-xs font-medium text-indigo-400"><SparklesIcon className="size-3" />AI</span>
          : track.kind === 'audio' ? <span className="shrink-0 rounded-md bg-emerald-500/15 px-1.5 text-xs font-medium text-emerald-400">audio</span>
          : <span className="shrink-0 rounded-md bg-white/5 px-1.5 text-xs font-medium text-faint">MIDI</span>}
        <button type="button" onClick={(e) => { e.stopPropagation(); onDelete() }} title="Delete this track"
          className="ml-auto size-5 shrink-0 grid place-items-center rounded text-faint/60 hover:text-[var(--danger-text)] hover:bg-[var(--danger-surface)] transition">
          <TrashIcon className="size-3.5" />
        </button>
        <button type="button" onClick={(e) => { e.stopPropagation(); onInspect() }} title="Sound and effects"
          className="size-5 shrink-0 grid place-items-center rounded text-muted hover:text-accent-text transition">
          <AdjustmentsHorizontalIcon className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onRegen() }}
          disabled={busy}
          title={track.kind === 'audio' ? 'Audio tracks come from recording or importing' : 'Regenerate this part, always free'}
          className={clsx('size-5 shrink-0 rounded text-[13px] leading-none text-muted hover:text-accent-text disabled:opacity-40', busy && 'animate-spin')}
        >
          ↻
        </button>
      </div>
      <select
        value={track.sound}
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => set({ sound: e.target.value })}
        className="h-6 rounded-md border border-transparent bg-raised px-1.5 text-xs text-body hover:border-line-strong"
      >
        {soundsOf(track).map((s) => <option key={s} value={s}>{s}</option>)}
      </select>
      <div className="flex items-center gap-1.5">
        <button type="button" title="Mute" onClick={(e) => { e.stopPropagation(); set({ mute: !track.mute }) }}
          className={clsx('w-[22px] h-[18px] rounded-[5px] font-mono text-[10px] transition', track.mute ? 'bg-record text-white' : 'bg-raised text-faint hover:text-body')}>M</button>
        <button type="button" title="Solo" onClick={(e) => { e.stopPropagation(); set({ solo: !track.solo }) }}
          className={clsx('w-[22px] h-[18px] rounded-[5px] font-mono text-[10px] transition', track.solo ? 'bg-solo text-amber-950' : 'bg-raised text-faint hover:text-body')}>S</button>
        <div onPointerDown={volDrag} title="Volume" className="flex-1 h-1.5 rounded-full bg-raised cursor-ew-resize overflow-hidden touch-none">
          <div className="h-full rounded-full" style={{ width: `${track.vol}%`, background: color }} />
        </div>
        {!compact && <span className="font-mono tabular-nums text-[10px] text-faint min-w-[26px] text-right">{track.vol}</span>}
      </div>
    </div>
  )
}

// ── Page ───────────────────────────────────────────────────────────────────────

function SongTimeline() {
  const navigate = useNavigate()
  const narrow = useNarrow()
  const headW = narrow ? HEAD_W_NARROW : HEAD_W
  const {
    project, setProject, selTrack, setSelTrack, selSection, setSelSection, loopOn, playing, play, stop,
    rewrite, takes, addTake, toast, cursor, setCursor, clipboard, setClipboard,
  } = useStudio()
  const head = useRef(null)
  const lanesRef = useRef(null)
  const scroller = useRef(null)
  const fileInput = useRef(null)
  const [busy, setBusy] = useState({})
  const [selClip, setSelClip] = useState(null)
  const [sel, setSel] = useState(null)          // { start, end, tracks: [ids] }
  const [BW, setBW] = useState(27)              // px per bar
  const [userZoomed, setUserZoomed] = useState(false) // once the user zooms, stop auto-fitting
  const [snap, setSnap] = useState(1)
  const zoom = (updater) => { setUserZoomed(true); setBW(updater) }
  const [addOpen, setAddOpen] = useState(false)
  const [params] = useSearchParams()
  // /song?band=1 opens the Band panel, to build parts around a recording
  const [bandOpen, setBandOpen] = useState(() => params.get('band') === '1')
  const [songOpen, setSongOpen] = useState(false)
  const [inspect, setInspect] = useState(null)
  const [dropAt, setDropAt] = useState(null)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)

  // Extend the grid past the sections when an audio clip (e.g. a full AI song)
  // runs longer, so the whole clip is visible and the playhead can cross it.
  const bars = Math.max(totalBars(project.sections), Math.ceil(songEndBeats(project) / BEATS_PER_BAR))
  const maxBeat = bars * BEATS_PER_BAR
  const laneW = bars * BW
  const spb = 60 / project.tempo
  const ranges = useMemo(() => sectionRanges(project.sections), [project.sections])
  const takeById = useMemo(() => Object.fromEntries(takes.map((t) => [t.id, t])), [takes])
  const ppb = BW / BEATS_PER_BAR // px per beat

  useEffect(() => engine.subscribe((b) => {
    if (!head.current) return
    head.current.style.opacity = b == null ? '0' : '1'
    if (b != null) head.current.style.transform = `translateX(${b * ppb}px)`
  }), [ppb])

  // ── Geometry ────────────────────────────────────────────────────────────────

  function beatAt(clientX, grid = snap) {
    const r = lanesRef.current.getBoundingClientRect()
    return Math.max(0, Math.min(maxBeat, snapTo((clientX - r.left) / ppb, grid)))
  }
  function rowAt(clientY) {
    const r = lanesRef.current.getBoundingClientRect()
    return Math.max(0, Math.min(project.tracks.length - 1, Math.floor((clientY - r.top) / RH)))
  }
  const selTracks = () => (sel ? project.tracks.filter((t) => sel.tracks.includes(t.id)) : [])

  // ── Lane pointer: click sets the cursor, drag selects a range ──────────────

  function laneDown(e) {
    if (e.button !== 0 || e.target.closest('[data-clip]')) return
    e.preventDefault()
    setSelClip(null)
    const b0 = beatAt(e.clientX)
    const r0 = rowAt(e.clientY)
    setSelTrack(project.tracks[r0].id)
    let dragging = false
    const x0 = e.clientX
    const move = (ev) => {
      if (!dragging && Math.abs(ev.clientX - x0) < 4) return
      dragging = true
      const b1 = beatAt(ev.clientX)
      const r1 = rowAt(ev.clientY)
      const [lo, hi] = [Math.min(r0, r1), Math.max(r0, r1)]
      setSel({ start: Math.min(b0, b1), end: Math.max(b0, b1), tracks: project.tracks.slice(lo, hi + 1).map((t) => t.id) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!dragging) {
        setSel(null)
        setCursor(b0)
        if (playing) { stop(); play(b0) }
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // Bar strip: click sets the cursor, drag selects the range on every track
  function barsDown(e) {
    if (e.button !== 0) return
    e.preventDefault()
    const b0 = beatAt(e.clientX, snap || 1)
    let dragging = false
    const x0 = e.clientX
    const move = (ev) => {
      if (!dragging && Math.abs(ev.clientX - x0) < 4) return
      dragging = true
      const b1 = beatAt(ev.clientX, snap || 1)
      setSel({ start: Math.min(b0, b1), end: Math.max(b0, b1), tracks: project.tracks.map((t) => t.id) })
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (!dragging) {
        setSel(null)
        setCursor(b0)
        if (playing) { stop(); play(b0) }
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // Double-click a MIDI lane to open that part in its editor
  function laneDouble(e) {
    if (e.target.closest('[data-clip]')) return
    const t = project.tracks[rowAt(e.clientY)]
    if (t.kind !== 'midi') return
    const beat = beatAt(e.clientX, 0)
    const si = Math.max(0, ranges.findIndex((r) => beat >= r.start && beat < r.end))
    setSelTrack(t.id)
    setSelSection(si)
    navigate(isDrums(t) ? `/song/drums?bar=${Math.floor(beat / BEATS_PER_BAR)}${t.id !== 'drums' ? `&track=${t.id}` : ''}` : '/song/roll')
  }

  // ── Audio clips: drag the body to move, the edges to trim ─────────────────

  function clipDown(e, track, clip, mode) {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    setSelClip(clip.id)
    setSelTrack(track.id)
    setSel(null)
    const x0 = e.clientX
    const takeDur = takeById[clip.takeId]?.duration ?? clip.offset + clip.duration
    let first = true
    const move = (ev) => {
      const dBeats = (ev.clientX - x0) / ppb
      let next
      if (mode === 'move') {
        const s = Math.max(0, Math.min(maxBeat - 0.25, snapTo(clip.startBeat + dBeats, snap)))
        if (s === clip.startBeat && first) return
        next = { ...clip, startBeat: s }
      } else {
        const edgeBeat = mode === 'start' ? clip.startBeat + dBeats : clipEnd(clip, spb) + dBeats
        next = trimClip(clip, mode, snapTo(edgeBeat, snap), spb, takeDur)
      }
      setProject((p) => updateTrack(p, track.id, (tr) => ({ clips: tr.clips.map((c) => (c.id === clip.id ? next : c)) })),
        { undoable: first, what: first ? `${mode === 'move' ? 'Moved' : 'Trimmed'} a ${track.name.toLowerCase()} clip` : undefined })
      first = false
    }
    const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  // ── Edit commands ───────────────────────────────────────────────────────────

  function selectedClip() {
    for (const t of project.tracks) {
      const c = (t.clips || []).find((x) => x.id === selClip)
      if (c) return { track: t, clip: c }
    }
    return null
  }

  // What a command acts on: the range selection, else the selected clip
  function target() {
    if (sel && sel.end > sel.start) return { start: sel.start, end: sel.end, tracks: selTracks() }
    const sc = selectedClip()
    if (sc) return { start: sc.clip.startBeat, end: clipEnd(sc.clip, spb), tracks: [sc.track], clip: sc }
    return null
  }

  function copy(silent) {
    const tg = target()
    if (!tg) { toast('Select a range or a clip first'); return null }
    const data = { length: tg.end - tg.start, items: tg.tracks.map((t) => ({ trackId: t.id, ...copyRange(t, tg.start, tg.end, spb) })) }
    setClipboard(data)
    if (!silent) toast(`Copied ${fmtBeats(data.length)}`)
    return tg
  }

  function del(what = 'Deleted') {
    const tg = target()
    if (!tg) { toast('Select a range or a clip first'); return }
    if (tg.clip) {
      setProject((p) => updateTrack(p, tg.clip.track.id, (tr) => ({ clips: tr.clips.filter((c) => c.id !== tg.clip.clip.id) })), { what: `${what} a ${tg.clip.track.name.toLowerCase()} clip` })
      setSelClip(null)
    } else {
      const ids = new Set(tg.tracks.map((t) => t.id))
      setProject((p) => ({ ...p, tracks: p.tracks.map((t) => (ids.has(t.id) ? clearRange(t, tg.start, tg.end, spb) : t)) }), { what: `${what} ${fmtBeats(tg.end - tg.start)} on ${tg.tracks.length} track${tg.tracks.length > 1 ? 's' : ''}` })
    }
  }

  function cut() {
    if (copy(true)) { del('Cut'); toast('Cut. Paste puts it at the cursor') }
  }

  function paste(at = cursor, data = clipboard) {
    if (!data) { toast('Nothing copied yet'); return }
    // One copied track pastes onto the selected track if it's the same kind
    const selT = trackById(project, selTrack)
    const map = (it) => (data.items.length === 1 && selT && selT.kind === it.kind ? selT.id : it.trackId)
    const plan = data.items.map((it) => ({ it, to: map(it) })).filter(({ to }) => trackById(project, to))
    if (!plan.length) { toast('Those tracks are gone. Select a track of the same kind'); return }
    if (at >= maxBeat) { toast('The cursor is at the end of the song'); return }
    setProject((p) => ({
      ...p,
      tracks: p.tracks.map((t) => {
        const hit = plan.find((x) => x.to === t.id)
        return hit ? pasteInto(t, hit.it, at, data.length, spb, maxBeat) : t
      }),
    }), { what: `Pasted ${fmtBeats(data.length)} at bar ${Math.floor(at / 4) + 1}` })
    setSel({ start: at, end: Math.min(maxBeat, at + data.length), tracks: plan.map((x) => x.to) })
    setSelClip(null)
    setCursor(Math.min(maxBeat, at + data.length))
  }

  function duplicate() {
    const tg = target()
    if (!tg) { toast('Select a range or a clip first'); return }
    const data = { length: tg.end - tg.start, items: tg.tracks.map((t) => ({ trackId: t.id, ...copyRange(t, tg.start, tg.end, spb) })) }
    if (tg.clip) {
      const { track, clip } = tg.clip
      const copyC = { ...clip, id: newId(), startBeat: clipEnd(clip, spb) }
      if (copyC.startBeat >= maxBeat) { toast('No room after this clip'); return }
      setProject((p) => updateTrack(p, track.id, (tr) => ({ clips: [...tr.clips, copyC] })), { what: `Duplicated a ${track.name.toLowerCase()} clip` })
      setSelClip(copyC.id)
      return
    }
    setSelTrack(tg.tracks[0].id)
    paste(tg.end, { ...data, items: data.items })
  }

  function split() {
    const sc = selectedClip()
    const tracks = sc ? [sc.track] : sel ? selTracks() : project.tracks.filter((t) => t.id === selTrack)
    if (!tracks.length) return
    const ids = new Set(tracks.map((t) => t.id))
    setProject((p) => ({ ...p, tracks: p.tracks.map((t) => (ids.has(t.id) ? splitAt(t, cursor, spb) : t)) }), { what: `Split at bar ${Math.floor(cursor / 4) + 1}` })
    toast(`Split at ${fmtPos(cursor)}`)
  }

  async function regenSelection() {
    const tg = target()
    const midi = tg?.tracks.filter((t) => t.kind === 'midi') || []
    if (!midi.length) { toast('Select a range on a drum, bass, keys or lead track'); return }
    setBusy((b) => Object.fromEntries([...Object.entries(b), ...midi.map((t) => [t.id, true])]))
    try {
      await Promise.all(midi.map((t) => rewrite(t.id, { start: tg.start, end: tg.end, what: `Rewrote ${t.name} in ${fmtBeats(tg.end - tg.start)}` })))
      toast(`Rewrote ${midi.length} part${midi.length > 1 ? 's' : ''} in the selection, free`)
    } catch (e) {
      toast(e.message)
    } finally {
      setBusy((b) => Object.fromEntries(Object.entries(b).filter(([k]) => !midi.some((t) => t.id === k))))
    }
  }

  // ── Tracks ──────────────────────────────────────────────────────────────────

  function addTrack(role) {
    const t = makeTrack(project, role)
    setProject((p) => ({ ...p, tracks: [...p.tracks, t] }), { what: `Added a track: ${t.name}` })
    setSelTrack(t.id)
    setAddOpen(false)
    toast(`${t.name} added${t.kind === 'midi' ? '. Use ↻ to write a part, or open it to draw one' : '. Import or record audio onto it'}`)
  }

  function deleteTrack(t) {
    setProject((p) => ({ ...p, tracks: p.tracks.filter((x) => x.id !== t.id) }), { what: `Deleted the ${t.name} track` })
    setSel((s) => (s ? { ...s, tracks: s.tracks.filter((id) => id !== t.id) } : s))
    toast(`${t.name} deleted. Undo brings it back`)
  }

  async function regenTrack(track) {
    if (track.id === 'drumsai') { navigate('/song/drums'); return }
    if (track.kind === 'audio') { toast('Audio tracks come from recording or importing'); return }
    setBusy((b) => ({ ...b, [track.id]: true }))
    try {
      await rewrite(track.id, { what: `Regenerated ${track.name}` })
      toast(`Rewrote ${track.name.toLowerCase()}, free`)
    } catch (e) {
      toast(e.message)
    } finally {
      setBusy((b) => ({ ...b, [track.id]: false }))
    }
  }

  // ── Import audio (button or drag and drop) ─────────────────────────────────

  async function importMidi(file, at) {
    try {
      const { project: next, added, cut, fileTempo } = addMidiToProject(project, new Uint8Array(await file.arrayBuffer()), at, maxBeat)
      setProject(() => next, { what: `Imported ${file.name}` })
      setSelTrack(added[0].id)
      const parts = [`${added.length === 1 ? added[0].name : `${added.length} tracks`} added at ${fmtPos(at)}`]
      if (fileTempo && Math.abs(fileTempo - project.tempo) >= 1) parts.push(`playing at this song's ${project.tempo} BPM`)
      if (cut) parts.push('notes past the song end were left out')
      toast(parts.join(', '))
    } catch (e) {
      toast(/^(This MIDI|All of)/.test(e?.message || '') ? e.message : `Couldn't read ${file.name} as MIDI`)
    }
  }

  async function importFiles(files, at = cursor, onTrackId = null) {
    const midiFile = [...files].find(isMidiFile)
    if (midiFile) { await importMidi(midiFile, Math.max(0, Math.min(at, maxBeat - 0.25))); return }
    const file = [...files].find((f) => f.type.startsWith('audio/') || /\.(wav|mp3|m4a|aac|ogg|flac|webm)$/i.test(f.name))
    if (!file) { toast('That file is not audio or MIDI'); return }
    if (file.size > 100 * 1024 * 1024) { toast('Keep imports under 100 MB'); return }
    let buffer
    try {
      buffer = await engine.context().decodeAudioData(await file.arrayBuffer())
    } catch {
      toast(`Couldn't read ${file.name}. Try WAV or MP3`)
      return
    }
    const name = file.name.replace(/\.[^.]+$/, '').slice(0, 40)
    const take = await addTake(buffer, { name })
    const clip = { id: newId(), takeId: take.id, startBeat: Math.min(at, maxBeat - 0.25), offset: 0, duration: Math.min(buffer.duration, (maxBeat - at) * spb) }
    let dest = onTrackId ? trackById(project, onTrackId) : trackById(project, selTrack)
    setProject((p) => {
      let next = p
      if (!dest || dest.kind !== 'audio') {
        dest = { ...makeTrack(p, 'audio'), name: name || 'Audio' }
        next = { ...next, tracks: [...next.tracks, dest] }
      }
      return updateTrack(next, dest.id, (t) => ({ clips: [...(t.clips || []), clip] }))
    }, { what: `Imported ${file.name}` })
    setSelClip(clip.id)
    toast(buffer.duration > clip.duration + 0.05 ? `${name} placed, cut at the song end` : `${name} placed at ${fmtPos(at)}`)
  }

  function onDrop(e) {
    e.preventDefault()
    setDropAt(null)
    if (!e.dataTransfer.files?.length) return
    const t = project.tracks[rowAt(e.clientY)]
    importFiles(e.dataTransfer.files, beatAt(e.clientX), t?.kind === 'audio' ? t.id : null)
  }

  // ── Sections (from the design) ─────────────────────────────────────────────

  function moveSection(i, dir) {
    const j = i + dir
    if (j < 0 || j >= project.sections.length) return
    const order = project.sections.slice()
    order.splice(j, 0, order.splice(i, 1)[0])
    setProject((p) => reorderSections(p, order), { what: `Moved ${project.sections[i].kind}` })
    setSelSection(j)
  }
  function dupSection(i) {
    setProject((p) => duplicateSection(p, i), { what: `Duplicated ${project.sections[i].kind}` })
    setSelSection(i + 1)
    toast(`${project.sections[i].kind} duplicated`)
  }
  function removeSec(i) {
    if (project.sections.length <= 1) return
    setProject((p) => removeSection(p, i), { what: `Removed ${project.sections[i].kind}` })
    setSelSection(Math.max(0, i - 1))
  }
  async function addBridge() {
    const d = diatonicChords(project.key)
    const section = { id: `b${Date.now().toString(36)}`, kind: 'Bridge', bars: 8, chords: [d[3], d[5], d[1], d[4]] }
    const start = maxBeat
    const end = start + 8 * BEATS_PER_BAR
    setProject((p) => appendSection(p, section), { what: 'Added a bridge' })
    setSelSection(project.sections.length)
    try {
      await Promise.all(project.tracks.filter((t) => t.kind === 'midi').map((t) => rewrite(t.id, { start, end, seed: project.seed })))
      toast('Bridge added')
    } catch (e) {
      toast(`Bridge added, but writing its parts failed: ${e.message}`)
    }
  }

  // ── Keyboard ────────────────────────────────────────────────────────────────

  useEffect(() => {
    function onKey(e) {
      const tag = e.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return
      const mod = e.metaKey || e.ctrlKey
      const k = e.key.toLowerCase()
      if (mod && k === 'c') { e.preventDefault(); copy() }
      else if (mod && k === 'x') { e.preventDefault(); cut() }
      else if (mod && k === 'v') { e.preventDefault(); paste() }
      else if (mod && k === 'd') { e.preventDefault(); duplicate() }
      else if (mod && k === 'a') { e.preventDefault(); setSel({ start: 0, end: maxBeat, tracks: project.tracks.map((t) => t.id) }) }
      else if (!mod && (e.key === 'Delete' || e.key === 'Backspace')) { e.preventDefault(); del() }
      else if (!mod && k === 's') { e.preventDefault(); split() }
      else if (!mod && (k === '=' || k === '+')) zoom((w) => Math.min(120, Math.round(w * 1.25)))
      else if (!mod && k === '-') zoom((w) => Math.max(10, Math.round(w / 1.25)))
      else if (e.key === 'Escape') { setSel(null); setSelClip(null) }
      else if (e.key === 'Home') setCursor(0)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  // Ctrl/Cmd + wheel zooms
  useEffect(() => {
    const el = scroller.current
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      zoom((w) => Math.max(10, Math.min(120, Math.round(w * (e.deltaY < 0 ? 1.15 : 1 / 1.15)))))
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Auto-fit: fill the lane area's width until the user zooms manually. Keeps a
  // short song from being scrunched into a sliver on a wide screen.
  useEffect(() => {
    if (userZoomed) return
    const el = scroller.current
    if (!el) return
    const fit = () => {
      const avail = el.clientWidth - headW - 6 // minus the track-head column
      if (avail > 80) setBW(Math.max(20, Math.min(110, Math.floor(avail / Math.max(1, bars)))))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    return () => ro.disconnect()
  }, [userZoomed, bars, headW])

  const loop = loopOn ? ranges[selSection] : null
  const tg = target()
  const selRows = sel ? project.tracks.map((t, i) => (sel.tracks.includes(t.id) ? i : -1)).filter((i) => i >= 0) : []

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {/* Edit toolbar */}
      <div className="flex-none flex flex-wrap items-center gap-x-1 gap-y-1 px-3 py-1.5 border-b border-line bg-panel">
        <button type="button" className={tool} onClick={split} title="Split at the cursor (S)"><ScissorsIcon className="size-3.5" /><span className="max-sm:sr-only">Split</span></button>
        <button type="button" className={tool} onClick={cut} disabled={!tg} title="Cut (Ctrl+X)"><ScissorsIcon className="size-3.5 rotate-90" /><span className="max-sm:sr-only">Cut</span></button>
        <button type="button" className={tool} onClick={() => copy()} disabled={!tg} title="Copy (Ctrl+C)"><ClipboardDocumentIcon className="size-3.5" /><span className="max-sm:sr-only">Copy</span></button>
        <button type="button" className={tool} onClick={() => paste()} disabled={!clipboard} title="Paste at the cursor (Ctrl+V)"><ClipboardIcon className="size-3.5" /><span className="max-sm:sr-only">Paste</span></button>
        <button type="button" className={tool} onClick={duplicate} disabled={!tg} title="Duplicate right after (Ctrl+D)"><DocumentDuplicateIcon className="size-3.5" /><span className="max-sm:sr-only">Duplicate</span></button>
        <button type="button" className={tool} onClick={() => del()} disabled={!tg} title="Delete (Del)"><TrashIcon className="size-3.5" /><span className="max-sm:sr-only">Delete</span></button>
        <span className="mx-1 h-4 w-px bg-line" />
        <button type="button" className={tool} onClick={() => fileInput.current.click()} title="Import an audio or MIDI file at the cursor, or drop one on a lane"><ArrowUpTrayIcon className="size-3.5" />Import</button>
        <input ref={fileInput} type="file" accept="audio/*,.mid,.midi,audio/midi" aria-label="Import an audio or MIDI file" className="hidden" onChange={(e) => { e.target.files.length && importFiles(e.target.files); e.target.value = '' }} />
        <div className="relative">
          <button type="button" className={tool} onClick={() => setAddOpen((v) => !v)} aria-expanded={addOpen}><PlusIcon className="size-3.5" />Add track</button>
          {addOpen && (
            <div className="absolute left-0 top-full mt-1 z-30 w-40 rounded-lg border border-line-strong bg-raised shadow-lg p-1">
              {NEW_TRACKS.map((n) => (
                <button key={n.role} type="button" onClick={() => addTrack(n.role)} className="w-full text-left rounded-md px-2 py-1.5 text-sm text-body hover:bg-sunken hover:text-primary">
                  {n.label}{n.kind === 'audio' ? ' (audio)' : ''}
                </button>
              ))}
            </div>
          )}
        </div>
        <span className="mx-1 h-4 w-px bg-line" />
        <button type="button" className={clsx(tool, 'text-accent-text')} onClick={regenSelection} disabled={!tg || !tg.tracks.some((t) => t.kind === 'midi')} title="Have the AI rewrite the selected range on MIDI tracks, free">
          <ArrowPathIcon className="size-3.5" />Regenerate selection
        </button>
        <StemSplitButton sc={tg?.clip || null} className={tool} />
        <button type="button" className={clsx(tool, 'text-accent-text', bandOpen && 'bg-accent-surface')} onClick={() => { setBandOpen((v) => !v); if (narrow) setSongOpen(false) }} title="Generate an instrument stem that fits your mix, free">
          <SparklesIcon className="size-3.5" />+ Band
        </button>
        <button type="button" className={clsx(tool, 'text-accent-text', songOpen && 'bg-accent-surface')} onClick={() => { setSongOpen((v) => !v); if (narrow) setBandOpen(false) }} title="Have Claude write a whole song, then sing it on the local GPU, free">
          <SparklesIcon className="size-3.5" />Make a song
        </button>
        <div className="flex-1" />
        <span className="font-mono tabular-nums text-xs text-faint mr-2 whitespace-nowrap max-sm:hidden">
          {sel && sel.end > sel.start ? `${fmtPos(sel.start)} to ${fmtPos(sel.end)} · ${sel.tracks.length} track${sel.tracks.length > 1 ? 's' : ''}` : `Cursor ${fmtPos(cursor)}`}
        </span>
        {sel && <button type="button" className={tool} onClick={() => setSel(null)} title="Clear selection (Esc)"><XMarkIcon className="size-3.5" /></button>}
        <label className="flex items-center gap-1 text-xs text-muted">
          Snap
          <select value={snap} onChange={(e) => setSnap(Number(e.target.value))} className="rounded-md border border-transparent bg-raised px-1 py-0.5 font-mono text-xs text-body hover:border-line-strong">
            {SNAPS.map(([l, v]) => <option key={l} value={v}>{l}</option>)}
          </select>
        </label>
        <button type="button" className={tool} onClick={() => zoom((w) => Math.max(10, Math.round(w / 1.25)))} title="Zoom out (-)"><MinusIcon className="size-3.5" /></button>
        <button type="button" className={tool} onClick={() => zoom((w) => Math.min(120, Math.round(w * 1.25)))} title="Zoom in (+)"><PlusIcon className="size-3.5" /></button>
        {userZoomed && <button type="button" className={tool} onClick={() => setUserZoomed(false)} title="Fit the timeline to the window">Fit</button>}
      </div>
      {(() => {
        const sc = !(sel && sel.end > sel.start) && selectedClip()
        return sc && sc.track.kind === 'audio' ? <ClipPanel trackId={sc.track.id} clip={sc.clip} takeById={takeById} /> : null
      })()}

      <div ref={scroller} className="flex-1 min-h-0 overflow-auto bg-app">
        <div className="flex min-w-min">

          {/* Track heads */}
          <div className="flex-none sticky left-0 z-10 bg-sidebar border-r border-line" style={{ width: headW }}>
            <div className="sticky top-0 z-10 flex items-center gap-1.5 px-3 border-b border-line bg-panel" style={{ height: SECTIONS_H + BARS_H }}>
              <span className="text-xs text-faint">Song plan</span>
              <button type="button" onClick={addBridge} title="Add an 8-bar bridge at the end" className="ml-auto rounded-md px-1.5 py-0.5 text-muted hover:text-primary hover:bg-sunken">
                <PlusIcon className="size-3.5" />
              </button>
            </div>
            {project.tracks.map((t) => (
              <TrackHead key={t.id} track={t} selected={t.id === selTrack} busy={busy[t.id]} onSelect={() => setSelTrack(t.id)} onRegen={() => regenTrack(t)} onDelete={() => deleteTrack(t)} onInspect={() => setInspect((v) => (v === t.id ? null : t.id))} compact={narrow} />
            ))}
          </div>

          {/* Ruler + lanes */}
          <div className="flex-none relative">
            <div className="sticky top-0 z-[7] border-b border-line bg-panel" style={{ width: laneW }}>
              <div className="flex items-stretch gap-0.5 py-1.5" style={{ height: SECTIONS_H }}>
                {project.sections.map((s, i) => {
                  const on = i === selSection
                  const c = SECTION_COLORS[s.kind]
                  return (
                    <div
                      key={s.id}
                      onClick={() => { setSelSection(i); setSel({ start: ranges[i].start, end: ranges[i].end, tracks: project.tracks.map((t) => t.id) }) }}
                      onDoubleClick={() => dupSection(i)}
                      title="Click to select this section on every track. Double-click to duplicate it"
                      className="flex-none min-w-0 px-1.5 py-1 rounded-[5px] cursor-pointer overflow-hidden border transition"
                      style={{
                        width: s.bars * BW - 2,
                        background: `color-mix(in srgb, ${c} ${on ? 26 : 13}%, transparent)`,
                        borderColor: on ? `color-mix(in srgb, ${c} 65%, transparent)` : 'transparent',
                      }}
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold whitespace-nowrap" style={{ color: `color-mix(in srgb, ${c} 60%, white)` }}>{s.kind}</span>
                        <span className="font-mono tabular-nums text-[10px] text-faint">{s.bars}</span>
                        {on && s.bars * BW > 110 && (
                          <span className="ml-auto flex gap-0.5">
                            {[
                              [ChevronLeftIcon, 'Move earlier', () => moveSection(i, -1)],
                              [DocumentDuplicateIcon, 'Duplicate', () => dupSection(i)],
                              [ChevronRightIcon, 'Move later', () => moveSection(i, 1)],
                              [TrashIcon, 'Remove', () => removeSec(i)],
                            ].map(([Icon, title, fn]) => (
                              <button key={title} type="button" title={title} onClick={(e) => { e.stopPropagation(); fn() }} className="grid place-items-center size-4 rounded-[3px] bg-white/10 text-body hover:bg-white/20 hover:text-primary">
                                <Icon className="size-3" />
                              </button>
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="flex gap-[3px] mt-1 overflow-hidden">
                        {s.chords.slice(0, 4).map((ch, k) => (
                          <span key={k} className="font-mono text-[9px] px-1 py-px rounded-[3px] bg-white/[0.07] text-muted whitespace-nowrap">{ch}</span>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
              {/* Bar numbers: click for the cursor, drag to select every track */}
              <div onPointerDown={barsDown} className="relative cursor-text select-none border-t border-line" style={{ height: BARS_H }} title="Click to move the cursor, drag to select">
                {Array.from({ length: bars }, (_, b) => ((BW >= 18 || b % 4 === 0) && (
                  <span key={b} className="absolute top-0.5 font-mono tabular-nums text-[9px] text-faint" style={{ left: b * BW + 2 }}>{b + 1}</span>
                )))}
                {sel && sel.end > sel.start && <div className="absolute bottom-0 h-1 bg-accent/70" style={{ left: sel.start * ppb, width: (sel.end - sel.start) * ppb }} />}
                <div className="absolute top-0 bottom-0 w-0 border-l-[5px] border-r-[5px] border-t-[7px] border-transparent border-t-indigo-400 -translate-x-[5px]" style={{ left: cursor * ppb }} />
              </div>
            </div>

            <div
              ref={lanesRef}
              onPointerDown={laneDown}
              onDoubleClick={laneDouble}
              onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropAt({ beat: beatAt(e.clientX), row: rowAt(e.clientY) }) } }}
              onDragLeave={() => setDropAt(null)}
              onDrop={onDrop}
              className="relative select-none"
              style={{ width: laneW, minHeight: project.tracks.length * RH }}
            >
              {Array.from({ length: bars + 1 }, (_, b) => (
                <div key={b} className="absolute top-0 bottom-0 w-px pointer-events-none" style={{ left: b * BW, background: b % 4 === 0 ? 'var(--grid-line-measure)' : 'var(--grid-line)' }} />
              ))}
              {loop && <div className="absolute top-0 h-0.5 bg-accent z-[5]" style={{ left: loop.start * ppb, width: (loop.end - loop.start) * ppb }} />}

              {project.tracks.map((t) => {
                const color = colorOf(t)
                const clips = []
                if (t.kind === 'midi') {
                  ranges.forEach((r, si) => {
                    const ns = t.notes.filter((n) => n.t >= r.start && n.t < r.end)
                    if (!ns.length) return
                    clips.push(
                      <MidiClip key={r.id} track={t} notes={ns} start={r.start} end={r.end} label={`${t.name} · ${project.sections[si].kind}`}
                        style={{ left: r.start * ppb, width: (r.end - r.start) * ppb - 2 }} />
                    )
                  })
                } else {
                  for (const c of t.clips || []) {
                    const take = takeById[c.takeId]
                    const on = selClip === c.id
                    const peaks = take && take.peaks.slice(
                      Math.floor((c.offset / take.duration) * take.peaks.length),
                      Math.ceil(((c.offset + c.duration) / take.duration) * take.peaks.length),
                    )
                    const w = Math.max(8, (c.duration / spb) * ppb - 1)
                    clips.push(
                      <div key={c.id} data-clip onPointerDown={(e) => clipDown(e, t, c, 'move')} title="Drag to move, drag an edge to trim. S splits at the cursor, Del removes it"
                        className={clsx('absolute top-1 overflow-hidden rounded-[5px] cursor-grab touch-none', on && 'ring-1 ring-white z-[3]')}
                        style={{ left: c.startBeat * ppb, width: w, height: RH - 9, background: `color-mix(in srgb, ${color} 16%, transparent)`, border: `1px solid color-mix(in srgb, ${color} 45%, transparent)` }}>
                        <div className="h-[13px] px-1.5 text-[9px] font-medium leading-[13px] whitespace-nowrap overflow-hidden" style={{ color: `color-mix(in srgb, ${color} 70%, white)` }}>{t.name} · {take?.name || 'take'}</div>
                        {peaks?.length > 1 && <Wave peaks={peaks} stroke={color} height={RH - 24} />}
                        <div onPointerDown={(e) => clipDown(e, t, c, 'start')} className="absolute left-0 top-0 h-full w-1.5 cursor-ew-resize hover:bg-white/30" title="Drag to trim the start" />
                        <div onPointerDown={(e) => clipDown(e, t, c, 'end')} className="absolute right-0 top-0 h-full w-1.5 cursor-ew-resize hover:bg-white/30" title="Drag to trim the end" />
                      </div>
                    )
                  }
                }
                return (
                  <div key={t.id} className={clsx('relative border-b border-line/60', t.id === selTrack && 'bg-white/[0.02]')} style={{ height: RH }}>
                    {clips}
                    {!clips.length && (
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs text-faint pointer-events-none">
                        {t.kind === 'audio' ? 'Record, import, or drop audio here' : 'Press ↻ to write a part, or double-click to draw one'}
                      </span>
                    )}
                  </div>
                )
              })}

              {/* Range selection */}
              {sel && sel.end > sel.start && selRows.map((i) => (
                <div key={i} className="absolute pointer-events-none bg-accent/15 border-x border-accent/70 z-[4]" style={{ left: sel.start * ppb, width: (sel.end - sel.start) * ppb, top: i * RH, height: RH }} />
              ))}
              {dropAt && <div className="absolute pointer-events-none border-2 border-dashed border-emerald-400 rounded z-[8]" style={{ left: dropAt.beat * ppb, top: dropAt.row * RH, width: 4 * ppb, height: RH }} />}
              {/* Edit cursor and playhead */}
              <div className="absolute top-0 h-full w-px pointer-events-none z-[5] bg-indigo-400/70" style={{ left: cursor * ppb }} />
              <div ref={head} className="absolute left-0 top-0 w-px h-full pointer-events-none z-[6] opacity-0" style={{ background: 'var(--playhead)' }} />
            </div>
          </div>
        </div>
        <div className="px-4 py-2.5 flex items-center gap-3 text-xs text-faint">
          <span>Click to place the cursor, drag to select, double-click a part to edit its notes.</span>
          <button type="button" onClick={() => setShortcutsOpen(true)} className="rounded-md border border-line px-2 py-0.5 text-muted hover:text-primary hover:border-line-strong transition">
            Keyboard shortcuts
          </button>
        </div>
      </div>
      {/* Bottom panels are height-capped and scroll internally, so they never
          push the transport off-screen or cut their own controls off. */}
      {inspect && (
        <div className="flex-none max-h-[48vh] overflow-y-auto border-t border-line-strong">
          <TrackInspector trackId={inspect} onClose={() => setInspect(null)} />
        </div>
      )}
      {bandOpen && <ToolSheet title="Band" onClose={() => setBandOpen(false)}><BandPanel /></ToolSheet>}
      {songOpen && <ToolSheet title="Write and sing" onClose={() => setSongOpen(false)}><SongBuilderPanel /></ToolSheet>}
      {shortcutsOpen && <ShortcutsDialog onClose={() => setShortcutsOpen(false)} />}
    </div>
  )
}

const SHORTCUTS = [
  ['Space', 'Play / pause'],
  ['S', 'Split at the cursor'],
  ['Ctrl C / X / V', 'Copy, cut, paste'],
  ['Ctrl D', 'Duplicate right after'],
  ['Ctrl A', 'Select everything'],
  ['Del', 'Delete the selection or clip'],
  ['+ / -', 'Zoom in and out'],
  ['Ctrl scroll', 'Zoom at the pointer'],
  ['Esc', 'Clear the selection'],
  ['Home', 'Cursor to the start'],
]

function ShortcutsDialog({ onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center p-3 bg-black/60" onClick={onClose}>
      <div className="w-full max-w-[340px] rounded-xl border border-line bg-panel p-5 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-base font-semibold text-primary">Keyboard shortcuts</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-muted hover:text-primary"><XMarkIcon className="size-4" /></button>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
          {SHORTCUTS.map(([keys, what]) => (
            <div key={keys} className="contents">
              <dt className="font-mono text-xs text-body bg-raised rounded px-1.5 py-0.5 justify-self-start">{keys}</dt>
              <dd className="text-xs text-muted self-center">{what}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-faint">Drag a clip to move it, drag its edges to trim. Drop audio files on any lane.</p>
      </div>
    </div>
  )
}

function fmtPos(beat) {
  const bar = Math.floor(beat / 4) + 1
  const b = Math.floor(beat % 4) + 1
  const sixteenth = Math.round((beat % 1) * 4) + 1
  return `${bar}.${b}.${sixteenth}`
}

function fmtBeats(beats) {
  const bars = beats / 4
  return Number.isInteger(bars) ? `${bars} bar${bars === 1 ? '' : 's'}` : `${Math.round(beats * 4) / 4} beats`
}

export default function SongPage() {
  return (
    <EditorFrame>
      <SongTimeline />
    </EditorFrame>
  )
}

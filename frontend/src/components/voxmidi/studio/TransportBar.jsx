import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import {
  PlayIcon, PauseIcon, StopIcon, MicrophoneIcon, ArrowPathIcon, SignalIcon,
  ArrowDownTrayIcon, ArrowUturnLeftIcon, ArrowUturnRightIcon, SparklesIcon, MusicalNoteIcon,
} from '@heroicons/react/20/solid'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine } from '@/lib/studio/engine'
import { formatBeat } from '@/lib/studio/project'
import { shortKey } from '@/lib/studio/theory'
import ProjectMenu from './ProjectMenu'

const ghost = 'flex items-center justify-center w-[34px] h-[34px] rounded-full transition active:scale-95'

// The studio owns the whole window, so this header is also its navigation:
// home on the left, then the three editor tabs.
const EDITORS = [
  ['/song', 'Song'],
  ['/song/drums', 'Drums'],
  ['/song/roll', 'Notes'],
]

export default function TransportBar({ onExport, onToggleAsk, askOpen }) {
  const navigate = useNavigate()
  const location = useLocation()
  const {
    project, playing, togglePlay, stop, loopOn, setLoopOn, metro, setMetro,
    selSection, undo, redo, canUndo, canRedo, toastMsg, cursor, cursorRef,
  } = useStudio()
  const readout = useRef(null)

  useEffect(() => engine.subscribe((b) => {
    if (readout.current) readout.current.textContent = formatBeat(b ?? cursorRef.current)
  }), [])

  // Stopped: the readout shows the edit cursor
  useEffect(() => {
    if (!engine.playing && readout.current) readout.current.textContent = formatBeat(cursor)
  }, [cursor])

  const stats = [
    ['Tempo', `${project.tempo} BPM`],
    ['Key', shortKey(project.key)],
    ['Time', project.time_signature || '4/4'],
    ['Loop', loopOn ? project.sections[selSection]?.kind ?? 'Off' : 'Off'],
  ]

  return (
    // Wraps onto a second row on narrow screens instead of scrolling sideways,
    // so Export, Ask, Undo and the project menu are always reachable.
    <div className="flex-none flex flex-wrap items-center gap-x-3 gap-y-2 xl:gap-x-4 px-3 sm:px-4 py-2 sm:py-2.5 border-b border-line bg-panel">
      <div className="flex items-center gap-2.5">
        <Link to="/describe" title="Leave the studio" className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-strong shrink-0 hover:opacity-85 transition">
          <MusicalNoteIcon className="h-5 w-5 text-white" />
        </Link>
        <div className="flex rounded-full bg-raised p-0.5">
          {EDITORS.map(([href, label]) => (
            <Link key={href} to={href}
              className={clsx('rounded-full px-3 py-1 text-xs font-medium transition',
                location.pathname === href ? 'bg-accent-strong text-white' : 'text-muted hover:text-primary')}>
              {label}
            </Link>
          ))}
        </div>
        <ProjectMenu />
      </div>

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={togglePlay}
          title="Play (space)"
          className={clsx(ghost, 'w-[38px] h-[38px] text-white shadow-sm', playing ? 'bg-accent-hover' : 'bg-accent-strong hover:bg-accent')}
        >
          {playing ? <PauseIcon className="size-[18px]" /> : <PlayIcon className="size-[18px]" />}
        </button>
        <button type="button" onClick={stop} title="Stop" className={clsx(ghost, 'text-muted hover:text-primary hover:bg-sunken')}>
          <StopIcon className="size-[18px]" />
        </button>
        <button type="button" onClick={() => { stop(); navigate('/record') }} title="Record" className={clsx(ghost, 'text-[var(--danger-text)] hover:bg-[var(--danger-surface)]')}>
          <MicrophoneIcon className="size-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => setLoopOn(!loopOn)}
          title="Loop the selected section"
          aria-pressed={loopOn}
          className={clsx(ghost, loopOn ? 'text-accent-text bg-accent-surface' : 'text-muted hover:bg-sunken')}
        >
          <ArrowPathIcon className="size-[18px]" />
        </button>
        <button
          type="button"
          onClick={() => setMetro(!metro)}
          title="Metronome"
          aria-pressed={metro}
          className={clsx(ghost, metro ? 'text-accent-text bg-accent-surface' : 'text-muted hover:bg-sunken')}
        >
          <SignalIcon className="size-[18px]" />
        </button>
      </div>

      <div className="flex items-baseline gap-2.5 px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg bg-canvas border border-line shadow-[inset_0_1px_4px_rgb(0_0_0/0.45)]">
        <span ref={readout} className="font-mono tabular-nums text-base sm:text-lg font-medium text-primary tracking-wide min-w-[68px] sm:min-w-[76px]">001.1.00</span>
        <span className="font-mono text-xs text-faint max-2xl:hidden">bar.beat</span>
      </div>

      <div className="flex items-center gap-3.5 max-xl:hidden">
        {stats.map(([k, v]) => (
          <div key={k} className={clsx('flex flex-col', k === 'Time' && 'max-2xl:hidden')}>
            <span className="text-xs text-faint">{k}</span>
            <span className="font-mono tabular-nums text-sm font-medium text-body whitespace-nowrap">{v}</span>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-1">
        <button type="button" onClick={undo} disabled={!canUndo} title="Undo" className={clsx(ghost, 'text-muted hover:bg-sunken disabled:opacity-30')}>
          <ArrowUturnLeftIcon className="size-4" />
        </button>
        <button type="button" onClick={redo} disabled={!canRedo} title="Redo" className={clsx(ghost, 'text-muted hover:bg-sunken disabled:opacity-30')}>
          <ArrowUturnRightIcon className="size-4" />
        </button>
      </div>

      <div className="flex-1" />
      <span
        className={clsx('rounded-md bg-accent-surface px-2 py-0.5 text-xs font-medium text-accent-text whitespace-nowrap transition-opacity pointer-events-none',
          'max-md:fixed max-md:bottom-4 max-md:left-1/2 max-md:-translate-x-1/2 max-md:z-50 max-md:px-3 max-md:py-1.5 max-md:shadow-lg max-md:whitespace-normal max-md:max-w-[90vw] max-md:text-center',
          toastMsg ? 'opacity-100' : 'opacity-0')}
        aria-live="polite"
      >
        {toastMsg || ' '}
      </span>
      {onToggleAsk && (
        <button
          type="button"
          onClick={onToggleAsk}
          aria-pressed={askOpen}
          className={clsx('inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition', askOpen ? 'bg-accent-surface text-accent-text' : 'text-muted hover:bg-sunken')}
        >
          <SparklesIcon className="size-4" />
          <span className="max-sm:sr-only">Ask</span>
        </button>
      )}
      <button
        type="button"
        onClick={onExport}
        className="inline-flex items-center gap-1.5 rounded-lg bg-success hover:bg-emerald-500 px-3 py-1.5 text-sm font-semibold text-white shadow-sm transition"
      >
        <ArrowDownTrayIcon className="size-4" />
        <span className="max-sm:sr-only">Export</span>
      </button>
    </div>
  )
}

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import clsx from 'clsx'
import { SparklesIcon, MicrophoneIcon, Squares2X2Icon, MusicalNoteIcon, ChevronRightIcon, ChevronDownIcon } from '@heroicons/react/20/solid'
import { Button } from '@/components/catalyst/button'
import { useStudio } from '@/lib/studio/StudioContext'
import { ALL_KEYS } from '@/lib/studio/theory'
import { SECTION_COLORS, TRACK_COLORS } from '@/lib/studio/project'
import { projectFromMidiBytes } from '@/lib/studio/importMidi'
import { StepLabel, Pill, Callout, ToolCard, panel } from '@/components/voxmidi/studio/ui'

const GENRES = ['Lo-fi', 'Trap', 'Indie rock', 'Synthwave', 'R&B', 'Drill', 'House', 'Folk', 'Ambient', 'Jazz']
const FEELS = ['Half-time', 'Driving', 'Laid back', 'Sparse', 'Anthemic', 'Hypnotic']
const GEN_TRACKS = ['drums', 'bass', 'chords', 'melody']
const GEN_NAMES = { drums: 'Drums', bass: '808 / Bass', chords: 'Chords', melody: 'Melody' }

// ── Generating view ────────────────────────────────────────────────────────────

function Generating({ result, error, onRetry, onOpen, onBack }) {
  const done = !!result
  const skeleton = 'animate-pulse text-zinc-300 dark:text-zinc-600'
  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-5">
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-primary">{done ? 'Your song is ready' : 'Writing your song'}</h1>
        <p className="text-sm text-muted mt-1">
          You're getting a song you can edit, not an audio file. Every part below lands as MIDI you can open and change.
        </p>
      </div>
      <div className="w-full bg-raised rounded-full h-2">
        <div className="bg-accent-strong h-2 rounded-full transition-all duration-700" style={{ width: done ? '100%' : error ? '0%' : '45%' }} />
      </div>

      <div className={clsx(panel, 'p-5 space-y-4')}>
        <div className="flex items-center gap-5">
          {[['Tempo', done && `${result.tempo} BPM`], ['Key', done && result.key], ['Time', done && result.time_signature]].map(([k, v]) => (
            <div key={k} className="flex flex-col gap-0.5">
              <span className="text-xs text-faint">{k}</span>
              <span className={clsx('font-mono tabular-nums text-lg', v ? 'text-primary' : skeleton)}>{v || '...'}</span>
            </div>
          ))}
        </div>

        <div className="flex gap-1">
          {(done ? result.sections : Array.from({ length: 6 }, (_, i) => ({ id: i, bars: 1 }))).map((s) => (
            <div
              key={s.id}
              className={clsx('min-w-0 flex flex-col gap-0.5 rounded-md px-2 py-2', !done && 'animate-pulse bg-raised')}
              style={{ flex: s.bars, background: done ? `color-mix(in srgb, ${SECTION_COLORS[s.kind]} 60%, transparent)` : undefined }}
            >
              <span className="text-xs font-semibold text-primary truncate">{done ? s.kind : ' '}</span>
              <span className="font-mono tabular-nums text-xs text-zinc-500 dark:text-zinc-300">{done ? s.bars : ' '}</span>
            </div>
          ))}
        </div>

        <div className="space-y-1.5">
          {GEN_TRACKS.map((id) => {
            const tr = result?.tracks.find((t) => t.id === id)
            return (
              <div key={id} className={clsx('flex items-center gap-2.5 rounded-lg bg-zinc-50 dark:bg-zinc-950/60 px-2.5 py-2', !done && 'animate-pulse')}>
                <span className="size-2 shrink-0 rounded-sm" style={{ background: done ? TRACK_COLORS[id] : 'var(--zinc-700)' }} />
                <span className="text-sm text-body min-w-[88px]">{GEN_NAMES[id]}</span>
                <span className="flex-1 h-1.5 rounded-full" style={{ background: done ? `color-mix(in srgb, ${TRACK_COLORS[id]} 60%, transparent)` : 'var(--zinc-800)' }} />
                <span className="font-mono tabular-nums text-xs text-faint">{tr ? `${tr.notes.length} notes` : 'writing...'}</span>
              </div>
            )
          })}
        </div>
      </div>

      {error && (
        <Callout
          title="Couldn't write the song"
          actions={<>
            <Button color="indigo" onClick={onRetry}>Try again</Button>
            <Button outline onClick={onBack}>Change the description</Button>
          </>}
        >
          {error} Nothing was counted against your songs.
        </Callout>
      )}

      {done && (
        <div className="flex items-center gap-3">
          <Button color="indigo" onClick={onOpen}>Open the song</Button>
          <span className="font-mono tabular-nums text-xs text-faint">
            {result.sections.reduce((a, s) => a + s.bars, 0)} bars · {result.genre}{result.feel ? ` · ${result.feel}` : ''}
          </span>
        </div>
      )}
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

export default function DescribePage() {
  const navigate = useNavigate()
  const { project, usage, compose, openProject, refreshUsage, toast } = useStudio()

  const [prompt, setPrompt] = useState('')
  const [genre, setGenre] = useState(null)
  const [feel, setFeel] = useState(null)
  const [fineOpen, setFineOpen] = useState(false)
  const [tempo, setTempo] = useState(null)   // null = read it from the description
  const [key, setKey] = useState(null)

  const [phase, setPhase] = useState('form') // 'form' | 'generating'
  const [result, setResult] = useState(null)
  const [error, setError] = useState(null)
  const [limitHit, setLimitHit] = useState(false)

  const blocked = limitHit || (usage && usage.used >= usage.limit)

  useEffect(() => {
    if (!result) return
    const t = setTimeout(() => {
      openProject(result)
      toast('Song ready')
      navigate('/song')
    }, 900)
    return () => clearTimeout(t)
  }, [result])

  async function handleGenerate() {
    setError(null)
    setResult(null)
    setPhase('generating')
    const started = Date.now()
    try {
      const body = { prompt: prompt.trim() }
      if (genre) body.genre = genre
      if (feel) body.feel = feel
      if (tempo) body.tempo = tempo
      if (key) body.key = key
      const data = await compose(body)
      // Keep the writing state on screen long enough to read
      await new Promise((r) => setTimeout(r, Math.max(0, 700 - (Date.now() - started))))
      setResult(data)
    } catch (err) {
      if (err.status === 429) {
        setLimitHit(true)
        refreshUsage()
        setPhase('form')
      } else {
        setError(err.message)
      }
    }
  }

  if (phase === 'generating') {
    return (
      <Generating
        result={result}
        error={error}
        onRetry={handleGenerate}
        onOpen={() => { openProject(result); navigate('/song') }}
        onBack={() => { setPhase('form'); setError(null) }}
      />
    )
  }

  const fineSummary = [tempo ? `${tempo} BPM` : 'Auto tempo', key || 'auto key', '4/4'].join(' · ')

  return (
    <div className="max-w-2xl mx-auto px-4 py-8 space-y-7">

      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-primary">Describe a beat</h1>
        <p className="text-sm text-muted mt-1">
          You get a whole song back: drums, bass, chords and melody laid out in sections. Every part is MIDI you can edit or ask to change.
        </p>
      </div>

      {/* Step 1: Description */}
      <section className="space-y-3">
        <StepLabel title="Your description" />
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={500}
          rows={3}
          placeholder="e.g., late night drive, sad piano, hard drums, around 90 BPM"
          className="w-full rounded-xl border border-line-strong bg-panel px-4 py-3 text-base text-primary placeholder-zinc-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 resize-none shadow-sm"
        />
        <p className="text-xs text-faint">
          Tempo, key, genre and feel are read from what you write. Anything you pick below wins.
        </p>
      </section>

      {/* Step 2: Genre */}
      <section className="space-y-2.5">
        <StepLabel title="Genre" hint="Optional. Otherwise it's read from your description" />
        <div className="flex flex-wrap gap-1.5">
          {GENRES.map((g) => <Pill key={g} on={genre === g} onClick={() => setGenre(genre === g ? null : g)}>{g}</Pill>)}
        </div>
      </section>

      {/* Step 3: Feel */}
      <section className="space-y-2.5">
        <StepLabel title="Feel" hint="Optional" />
        <div className="flex flex-wrap gap-1.5">
          {FEELS.map((f) => <Pill key={f} on={feel === f} onClick={() => setFeel(feel === f ? null : f)}>{f}</Pill>)}
        </div>
      </section>

      {/* Fine-tune */}
      <div className={clsx(panel, 'overflow-hidden')}>
        <button
          type="button"
          onClick={() => setFineOpen(!fineOpen)}
          className="w-full flex items-center gap-2 px-4 py-3.5 text-left text-sm text-body hover:bg-sunken transition"
        >
          {fineOpen ? <ChevronDownIcon className="size-4" /> : <ChevronRightIcon className="size-4" />}
          <span className="font-medium">Fine-tune tempo &amp; key</span>
          <span className="ml-auto font-mono tabular-nums text-xs text-faint">{fineSummary}</span>
        </button>
        {fineOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 px-4 pb-4">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Tempo</label>
              <div className="flex items-center gap-2.5">
                <input
                  type="range"
                  min={60}
                  max={180}
                  value={tempo ?? 100}
                  onChange={(e) => setTempo(e.target.valueAsNumber)}
                  className="flex-1 accent-indigo-500"
                />
                <span className="font-mono tabular-nums text-sm text-primary min-w-[58px] text-right">{tempo ? `${tempo} BPM` : 'Auto'}</span>
              </div>
              {tempo && <button type="button" onClick={() => setTempo(null)} className="self-start text-xs text-faint hover:text-body">Back to auto</button>}
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Key</label>
              <select
                value={key ?? ''}
                onChange={(e) => setKey(e.target.value || null)}
                className="rounded-lg border border-line-strong bg-raised px-2 py-1.5 font-mono text-sm text-primary focus:outline-none focus:ring-2 focus:ring-indigo-500"
              >
                <option value="">Auto</option>
                {ALL_KEYS.map((k) => <option key={k} value={k}>{k}</option>)}
              </select>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Time signature</label>
              <span className="rounded-lg border border-line px-2 py-1.5 font-mono text-sm text-muted">4/4</span>
            </div>
          </div>
        )}
      </div>

      {/* Limit reached */}
      {blocked && usage && (
        <Callout
          tone="warning"
          title={`That's your ${usage.limit} songs for the month`}
          actions={project && <Button outline onClick={() => navigate('/song')}>Back to your song</Button>}
        >
          Everything you've already made is still here, still editable, and still exports. Regenerating parts inside a song stays free.
        </Callout>
      )}

      {/* Generate */}
      <div className="flex items-center gap-3 flex-wrap">
        <Button color="indigo" disabled={blocked} onClick={handleGenerate}>
          <SparklesIcon data-slot="icon" />
          Generate Beat
        </Button>
        <span className="text-xs text-faint">Takes a second or two · counts as one song · regenerating parts afterwards is free</span>
      </div>

      <div className="h-px bg-raised" />

      {/* Other starting points */}
      <section>
        <h2 className="text-sm font-semibold text-primary">Or start from something you play</h2>
        <p className="mt-1 mb-3.5 text-xs text-faint">Your recording stays audio. VoxMIDI writes the parts around it.</p>
        <div className="flex flex-wrap gap-2.5">
          <ToolCard icon={SparklesIcon} title="Describe a beat" sub="Text to a full arrangement" active />
          <ToolCard icon={MicrophoneIcon} title="Record a riff" sub="Guitar or keys through your mic" onClick={() => navigate('/record')} />
          <ToolCard icon={Squares2X2Icon} title="Tap a groove" sub="Tap pads or beatbox it" onClick={() => navigate('/tap')} />
          <OpenMidiCard />
        </div>
      </section>
    </div>
  )
}

// Open a .mid from a DAW, BandLab or anywhere else as a new song in the studio
function OpenMidiCard() {
  const navigate = useNavigate()
  const { project, importProject, toast } = useStudio()
  const input = useRef(null)

  async function open(file) {
    if (!file) return
    if (project && !project.dbId && !window.confirm('Replace the song that is open in the studio? Save it from the song menu first if you want to keep it.')) return
    try {
      const p = projectFromMidiBytes(new Uint8Array(await file.arrayBuffer()), { name: file.name.replace(/\.midi?$/i, '').slice(0, 40) || 'Imported song' })
      importProject(p)
      toast?.(`Opened ${p.name} in the studio`)
      navigate('/song')
    } catch (e) {
      toast?.(e?.message === 'This MIDI file has no notes.' ? e.message : `Couldn't read ${file.name} as MIDI`)
    }
  }

  return (
    <>
      <ToolCard icon={MusicalNoteIcon} title="Open a MIDI file" sub="From a DAW, BandLab or anywhere" onClick={() => input.current.click()} />
      <input ref={input} type="file" accept=".mid,.midi,audio/midi" aria-label="Open a MIDI file" className="hidden" onChange={(e) => { open(e.target.files[0]); e.target.value = '' }} />
    </>
  )
}

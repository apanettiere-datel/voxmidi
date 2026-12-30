import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import clsx from 'clsx'
import PageToast from '@/components/voxmidi/studio/PageToast'
import { MicrophoneIcon, StopIcon, ExclamationTriangleIcon } from '@heroicons/react/20/solid'
import { Button } from '@/components/catalyst/button'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine } from '@/lib/studio/engine'
import { listInputs, measureLatency, toBuffer } from '@/lib/studio/capture'
import { rig } from '@/lib/studio/inputRig'
import { inputChoices, channelsFor, splitPasses, browserAudioSupport, inputErrorMessage } from '@/lib/studio/audioSettings'
import { noteOf } from '@/lib/studio/tuner'
import { sectionRanges, updateTrack, makeTrack, trackById, BEATS_PER_BAR, FX_PRESETS } from '@/lib/studio/project'
import { INSTRUMENTS } from './RiffPage'
import { Callout, Pill, Toggle, Wave, panel, outlineBtn } from '@/components/voxmidi/studio/ui'

const COUNT_INS = [1, 2, 4]
const NAME_FOR = { harmonic: 'Guitar', bass: 'Bass', vocals: 'Vocal', drums: 'Drums' }

// ── Latency dialog ─────────────────────────────────────────────────────────────

function LatencyDialog({ latency, onMeasure, onClose }) {
  const [state, setState] = useState('idle') // idle | running | failed
  async function run() {
    setState('running')
    const ms = await onMeasure()
    setState(ms == null ? 'failed' : 'idle')
  }
  return (
    <div onClick={onClose} className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6 bg-zinc-950/70 backdrop-blur-[2px]">
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" className="w-full max-w-[440px] rounded-xl border border-line bg-panel shadow-xl p-4 sm:p-6">
        <h2 className="text-lg font-semibold text-primary">Let's measure your delay</h2>
        <p className="mt-2 text-sm text-muted">
          Hold your mic near your speakers and turn them up. We'll play five clicks, time how long each takes to come back, then line your takes up by that much.
        </p>
        <div className="my-5 rounded-lg bg-canvas border border-line p-5 text-center">
          <div className={clsx('font-mono tabular-nums text-[2rem] font-semibold', state === 'running' && 'animate-pulse', latency == null ? 'text-zinc-600' : 'text-emerald-400')}>
            {state === 'running' ? '...' : latency == null ? '- ms' : `${latency} ms`}
          </div>
          <div className="mt-1.5 text-xs text-faint">
            {state === 'running' ? 'Listening for the clicks...'
              : state === 'failed' ? "Didn't hear the clicks. Turn the speakers up or move the mic closer, then try again."
              : latency == null ? 'Round-trip delay' : "We'll shift every take back by this much"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button plain onClick={onClose}>{latency == null ? 'Skip for now' : 'Done'}</Button>
          <div className="flex-1" />
          <Button color="indigo" onClick={run} disabled={state === 'running'}>{latency == null ? 'Measure' : 'Measure again'}</Button>
        </div>
      </div>
    </div>
  )
}

// ── Main page ──────────────────────────────────────────────────────────────────

// One input of the interface: its meter, clip warning, arm switch, where its
// recording goes, and the amp sound you hear while monitoring.
function InputRow({ choice, route, setRoute, audioTracks, meterRef, recording }) {
  return (
    <div className={clsx('rounded-lg border px-3 py-2.5 flex flex-col gap-2', route.armed ? 'border-red-800/70 bg-red-500/5' : 'border-line bg-zinc-50 dark:bg-zinc-950/60')} data-testid={`input-${choice.id}`}>
      <div className="flex items-center gap-2 flex-wrap">
        <button type="button" aria-pressed={route.armed} disabled={recording} onClick={() => setRoute({ armed: !route.armed })}
          className={clsx('size-6 rounded-full border-2 flex items-center justify-center', route.armed ? 'border-red-500 bg-red-500' : 'border-zinc-500')}
          aria-label={`Arm ${choice.label}`} title={route.armed ? 'Armed: this input records' : 'Not armed'}>
          <span className={clsx('size-2 rounded-full', route.armed ? 'bg-white' : 'bg-zinc-500')} />
        </button>
        <span className="text-sm font-semibold text-primary">{choice.label}</span>
        <select value={route.kind} disabled={recording} onChange={(e) => setRoute({ kind: e.target.value })} aria-label={`What's on ${choice.label}`}
          className="rounded-md border border-line-strong bg-raised px-1.5 py-1 text-xs text-primary">
          {INSTRUMENTS.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}
        </select>
        <select value={route.dest} disabled={recording} onChange={(e) => setRoute({ dest: e.target.value })} aria-label={`Track for ${choice.label}`}
          className="rounded-md border border-line-strong bg-raised px-1.5 py-1 text-xs text-primary">
          <option value="__new">New track</option>
          {audioTracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        {route.dest === '__new' ? (
          <select value={route.fx} disabled={recording} onChange={(e) => setRoute({ fx: e.target.value })} aria-label={`Sound for ${choice.label}`}
            className="rounded-md border border-line-strong bg-raised px-1.5 py-1 text-xs text-primary" title="Amp and effects, heard while monitoring and kept on the track">
            {FX_PRESETS.map((f) => <option key={f.name} value={f.name}>{f.name}</option>)}
          </select>
        ) : <span className="text-xs text-faint">with that track's sound</span>}
      </div>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 h-2 rounded-full bg-raised overflow-hidden">
          <div ref={(el) => (meterRef.current[choice.id] = { ...(meterRef.current[choice.id] || {}), bar: el })} className="h-full w-0 bg-emerald-500 transition-[width] duration-75" />
          <div className="absolute top-0 bottom-0 left-[82%] w-px bg-amber-500" />
        </div>
        <span ref={(el) => (meterRef.current[choice.id] = { ...(meterRef.current[choice.id] || {}), text: el })} className="w-16 text-right font-mono tabular-nums text-xs text-faint">−∞ dB</span>
      </div>
      <p ref={(el) => (meterRef.current[choice.id] = { ...(meterRef.current[choice.id] || {}), warn: el })} hidden className="text-xs text-[var(--danger-text)]" role="alert">
        Too loud: turn the {choice.label.toLowerCase()} gain knob down until its ring stays green or amber.
      </p>
    </div>
  )
}

function Tuner({ inputs }) {
  const [input, setInput] = useState(0)
  const [read, setRead] = useState(null)
  useEffect(() => {
    const id = setInterval(() => {
      const f = rig.pitch(input)
      setRead(f ? { f, ...noteOf(f) } : null)
    }, 120)
    return () => clearInterval(id)
  }, [input])
  const cents = read?.cents ?? 0
  return (
    <div className="flex items-center gap-3 flex-wrap" data-testid="tuner">
      <span className="text-xs text-muted">Tuner</span>
      {inputs > 1 && (
        <select value={input} onChange={(e) => setInput(Number(e.target.value))} aria-label="Tuner input" className="rounded-md border border-line-strong bg-raised px-1.5 py-1 text-xs text-primary">
          {Array.from({ length: inputs }, (_, i) => <option key={i} value={i}>Input {i + 1}</option>)}
        </select>
      )}
      <span className="font-mono text-xl font-semibold text-primary w-14">{read ? `${read.name}${read.octave}` : '–'}</span>
      <div className="relative w-40 h-2 rounded-full bg-raised">
        <div className="absolute top-[-3px] bottom-[-3px] left-1/2 w-px bg-zinc-400" />
        {read && <div className={clsx('absolute top-[-3px] size-3.5 -ml-[7px] rounded-full', Math.abs(cents) <= 5 ? 'bg-emerald-500' : 'bg-amber-500')} style={{ left: `${50 + Math.max(-50, Math.min(50, cents))}%` }} />}
      </div>
      <span className="font-mono tabular-nums text-xs text-faint w-24">{read ? `${cents > 0 ? '+' : ''}${cents} cents` : 'play one string'}</span>
    </div>
  )
}

export default function RecordPage() {
  const navigate = useNavigate()
  const { project, setProject, selSection, setSelSection, takes, addTake, latency, setLatency, audio, setAudio, toast } = useStudio()
  const support = useMemo(() => browserAudioSupport(), [])

  const [devices, setDevices] = useState([])
  const [deviceId, setDeviceId] = useState(audio.inputId || '')
  const [channels, setChannels] = useState(0) // 0 until the input is open
  const [micError, setMicError] = useState('')
  const [countIn, setCountIn] = useState(1)
  const [tempo, setTempo] = useState(project?.tempo ?? 100)
  const [recording, setRecording] = useState(false)
  const [takeSel, setTakeSel] = useState(null)
  const [dest, setDest] = useState('guitar')
  const [instrument, setInstrument] = useState('harmonic')
  const [showLatency, setShowLatency] = useState(false)
  const [clickOn, setClickOn] = useState(true)
  const [loopTakes, setLoopTakes] = useState(false)
  const [stereoPair, setStereoPair] = useState(false)
  const [routes, setRoutes] = useState(() => ({
    '1': { armed: true, kind: 'harmonic', dest: '__new', fx: 'Clean' },
    '2': { armed: false, kind: 'vocals', dest: '__new', fx: 'Roomy' },
    '1+2': { armed: true, kind: 'harmonic', dest: '__new', fx: 'Clean' },
  }))

  const rec = useRef(null)
  const meters = useRef({})
  const timer = useRef(null)
  const raf = useRef(0)

  const bpm = project?.tempo ?? tempo
  const range = project ? sectionRanges(project.sections)[selSection] : null
  const startBeat = range?.start ?? 0
  const audioTracks = project ? project.tracks.filter((t) => t.kind === 'audio' && t.id !== 'drumsai') : []
  const pair = stereoPair && channels >= 2
  const choices = inputChoices(channels || 1).filter((c) => (pair ? c.id === '1+2' : c.id !== '1+2'))
  const armed = choices.filter((c) => routes[c.id].armed)
  const setRoute = (id) => (patch) => setRoutes((r) => ({ ...r, [id]: { ...r[id], ...patch } }))

  useEffect(() => {
    if (takeSel == null && takes.length) setTakeSel(takes[takes.length - 1].id)
  }, [takes, takeSel])

  // Interface unplugged: keep what was recorded so far, then say so
  useEffect(() => {
    rig.onEnded = async () => {
      if (rec.current) await stopRecording()
      rig.stop()
      setChannels(0)
      setMicError('Your input stopped, so recording stopped. Anything recorded before that was kept. Plug the interface back in and press Turn on inputs.')
    }
    return () => { rig.onEnded = null }
  })

  // Release the input when leaving the page. A take still running is dropped,
  // and its recorder stopped so it doesn't keep running in the background.
  useEffect(() => () => {
    cancelAnimationFrame(raf.current)
    const r = rec.current
    rec.current = null
    if (r) { clearInterval(r.clickTimer); r.cap.stop() }
    rig.stop()
    engine.stop()
  }, [])

  function meter() {
    const levels = rig.levels()
    for (const c of inputChoices(rig.channels || 1)) {
      const m = meters.current[c.id]
      if (!m?.bar) continue
      const ls = c.channels.map((ch) => levels[Math.min(ch, levels.length - 1)]).filter(Boolean)
      if (!ls.length) continue
      const peak = Math.max(...ls.map((l) => l.peak))
      const clipping = ls.some((l) => l.clipping)
      m.bar.style.width = `${Math.min(100, peak * 120)}%`
      m.bar.style.background = clipping || peak > 0.9 ? 'var(--red-500)' : peak > 0.7 ? 'var(--amber-500)' : 'var(--emerald-500)'
      if (m.text) m.text.textContent = peak < 0.001 ? '−∞ dB' : `${(20 * Math.log10(peak)).toFixed(1)} dB`
      if (m.warn) m.warn.hidden = !clipping
    }
    raf.current = requestAnimationFrame(meter)
  }

  async function ensureInput(id = deviceId) {
    if (rig.open) return true
    try {
      const { channels: n, deviceId: got, superseded } = await rig.start(audio, id)
      if (superseded) return rig.open // a newer choice of input took over
      setChannels(n)
      const inputs = await listInputs()
      setDevices(inputs)
      if (!id && got) setDeviceId(got)
      setMicError('')
      cancelAnimationFrame(raf.current)
      meter()
      return true
    } catch (e) {
      setMicError(inputErrorMessage(e))
      return false
    }
  }

  async function changeDevice(id) {
    if (rec.current) return
    setDeviceId(id)
    setAudio({ inputId: id })
    rig.stop()
    await ensureInput(id)
  }

  // A stand-in track for each armed input, so monitoring sounds like the take
  // will play back: the chosen sound on a new track, or the existing track's
  // own. Its own id, so playing the song never rebuilds the monitor's chain.
  function monitorTrack(c) {
    const r = routes[c.id]
    const existing = project && r.dest !== '__new' ? trackById(project, r.dest) : null
    if (existing) return { ...existing, id: `__monitor-${c.id}` }
    return { id: `__monitor-${c.id}`, kind: 'audio', sound: 'Dry', vol: 80, fx: FX_PRESETS.find((f) => f.name === r.fx)?.fx }
  }

  // Monitoring follows the armed inputs and their sounds
  const monitorKey = JSON.stringify([audio.monitor, audio.monitorLevel, channels, armed.map((c) => [c.id, routes[c.id]]), project?.tracks.map((t) => [t.id, t.fx, t.sound])])
  useEffect(() => {
    if (!rig.open) return
    rig.setMonitor(audio.monitor ? armed.map((c) => ({ channels: c.channels, track: monitorTrack(c) })) : [], audio.monitorLevel)
  }, [monitorKey]) // eslint-disable-line react-hooks/exhaustive-deps

  async function startRecording() {
    if (!(await ensureInput())) return
    if (!armed.length) { toast('Arm at least one input first'); return }
    const ctx = engine.context()
    const spb = 60 / bpm
    const t0 = ctx.currentTime + 0.15
    const downbeat = t0 + countIn * BEATS_PER_BAR * spb
    for (let i = 0; i < countIn * BEATS_PER_BAR; i++) engine.click(t0 + i * spb, i % 4 === 0)
    const cap = await rig.capture()
    let clickTimer = null
    const loop = project && loopTakes ? [range.start, range.end] : null
    if (project) {
      engine.play(project, { from: startBeat, at: downbeat - 0.06, metronome: clickOn, loop })
    } else {
      // No song yet: keep the click going after the count-in
      let next = downbeat
      let beat = 0
      clickTimer = setInterval(() => {
        while (next < ctx.currentTime + 0.3) { engine.click(next, beat % 4 === 0); next += spb; beat++ }
      }, 50)
    }
    rec.current = { cap, downbeat, clickTimer, loop, routes: armed.map((c) => ({ choice: c, ...routes[c.id] })) }
    setRecording(true)
    const tick = () => {
      if (!rec.current) return
      const sec = ctx.currentTime - downbeat
      if (timer.current) timer.current.textContent = sec < 0 ? `count-in ${Math.ceil(-sec / spb)}` : `${sec.toFixed(1)}s`
      requestAnimationFrame(tick)
    }
    tick()
  }

  async function stopRecording() {
    const r = rec.current
    rec.current = null
    setRecording(false)
    clearInterval(r.clickTimer)
    engine.stop()
    const ctx = engine.context()
    const { channels: recorded, startTime, sampleRate } = await r.cap.stop()
    // Sound that reached the input at downbeat + latency was played on the downbeat
    const from = Math.max(0, Math.round((r.downbeat + (latency || 0) / 1000 - startTime) * sampleRate))
    const spb = 60 / bpm
    const placed = [] // { route, metas }
    let n = takes.length
    for (const route of r.routes) {
      const chans = channelsFor(route.choice, recorded).map((c) => c.subarray(from))
      // Loop recording: one take per pass through the section
      const passes = r.loop
        ? splitPasses(chans[0], sampleRate, (r.loop[1] - r.loop[0]) * spb).map((_, i, all) => chans.map((c) => c.subarray(i * all[0].length, i * all[0].length + all[i].length)))
        : chans[0].length >= sampleRate * 0.5 ? [chans] : []
      const metas = []
      for (const pass of passes) {
        n += 1
        const name = `${NAME_FOR[route.kind] || 'Take'} ${n}`
        metas.push(await addTake(toBuffer(ctx, pass, sampleRate), { startBeat: project ? startBeat : 0, tempo: bpm, latency: latency || 0, instrument: route.kind, input: route.choice.id, name }))
      }
      if (metas.length) placed.push({ route, metas })
    }
    if (!placed.length) {
      toast('That take was under half a second. Nothing saved.')
      return
    }
    setTakeSel(placed[0].metas[placed[0].metas.length - 1].id)
    if (!project) {
      toast(placed.length > 1 ? `${placed.length} takes captured` : 'Take captured')
      return
    }
    // Straight onto the tracks, GarageBand style: the last pass plays, the
    // others wait as takes on the same clip
    const names = []
    setProject((p) => {
      let next = p
      for (const { route, metas } of placed) {
        // The last full pass plays; a short one cut off by Stop waits as a take
        const passLen = r.loop ? (r.loop[1] - r.loop[0]) * spb : 0
        const full = metas.filter((m) => m.duration >= passLen * 0.98)
        const last = (full.length ? full : metas)[(full.length ? full : metas).length - 1]
        const clip = { id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, takeId: last.id, startBeat, offset: 0, duration: last.duration, ...(metas.length > 1 ? { takes: metas.map((m) => m.id) } : {}) }
        const fx = FX_PRESETS.find((f) => f.name === route.fx)?.fx
        let id = route.dest !== '__new' && trackById(next, route.dest) ? route.dest : null
        if (!id) {
          const t = { ...makeTrack(next, 'audio'), id: `audio-${Date.now().toString(36)}-${route.choice.id.replace('+', '')}`, name: `${NAME_FOR[route.kind] || 'Audio'} (${route.choice.label})`, fx }
          next = { ...next, tracks: [...next.tracks, t] }
          id = t.id
        }
        names.push(trackById(next, id).name)
        next = updateTrack(next, id, (t) => ({ clips: [...(t.clips || []), clip] }))
      }
      return next
    }, { what: `Recorded ${placed.length > 1 ? `${placed.length} inputs` : 'a take'}` })
    const passes = placed[0].metas.length
    toast(`Recorded onto ${names.join(' and ')}${passes > 1 ? `, ${passes} takes to choose from` : ''}`)
  }

  async function runLatency() {
    if (!(await ensureInput())) return null
    const ms = await measureLatency(engine.context(), rig.source, engine.master)
    if (ms != null) setLatency(ms)
    return ms
  }

  function useTake() {
    const take = takes.find((t) => t.id === takeSel)
    if (!take) { toast('Record a take first'); return }
    if (!project) {
      navigate(`/riff?take=${take.id}&kind=${take.instrument || instrument}`)
      return
    }
    const clip = { id: `c${Date.now().toString(36)}`, takeId: take.id, startBeat: take.startBeat ?? startBeat, offset: 0, duration: take.duration }
    // A destination that was deleted since falls back to a new track
    const target = dest !== '__new' && !trackById(project, dest) ? '__new' : dest
    let destName = trackById(project, target)?.name
    setProject((p) => {
      let next = p
      let id = target
      if (target === '__new') {
        const t = { ...makeTrack(p, 'audio'), name: take.name }
        next = { ...next, tracks: [...next.tracks, t] }
        id = t.id
        destName = t.name
      }
      return updateTrack(next, id, (t) => ({ clips: [...(t.clips || []), clip] }))
    }, { what: `Placed ${take.name} on ${destName || 'a new track'}` })
    toast(`${take.name} placed on ${destName || 'a new track'}`)
    navigate('/song')
  }

  const sectionName = project?.sections[selSection]?.kind

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">
      <PageToast />

      {/* Page header */}
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-primary">Record</h1>
        <p className="text-sm text-muted mt-1">
          Plug in a mic, guitar or bass, or an audio interface like a Scarlett 2i2, arm the inputs you want and play along with the click.
        </p>
        {project && (
          <p className="text-xs text-faint mt-1">
            The song plays while you record, and each armed input lands on its own track. Wear headphones so the song doesn't bleed into your take.
          </p>
        )}
      </div>

      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-xs text-muted">What are you recording?</span>
        {INSTRUMENTS.map((i) => <Pill key={i.id} on={instrument === i.id} onClick={() => { setInstrument(i.id); setRoute('1')({ kind: i.id }); setRoute('1+2')({ kind: i.id }); if (project) setDest(i.id === 'vocals' ? 'vocals' : i.id === 'harmonic' ? 'guitar' : '__new') }}>{i.label}</Pill>)}
      </div>

      {micError && (
        <Callout title={micError}>
          {project ? 'Your song is untouched. You can keep editing the AI parts while you sort it out.' : 'Nothing was recorded.'}
        </Callout>
      )}

      <div className="grid grid-cols-1 md:grid-cols-[1fr_240px] gap-4">
        <section className={clsx(panel, 'p-5 flex flex-col gap-4')}>
          <div className="flex flex-col gap-1.5">
            <div className="flex items-baseline justify-between">
              <label className="text-xs text-muted" htmlFor="rec-device">Input device</label>
              <Link to="/settings/audio" className="text-xs text-faint hover:text-accent-text">Audio settings</Link>
            </div>
            <select
              id="rec-device"
              value={deviceId}
              onChange={(e) => changeDevice(e.target.value)}
              onFocus={() => ensureInput()}
              disabled={recording}
              className="rounded-lg border border-line-strong bg-raised px-2 py-1.5 text-sm text-primary"
            >
              {devices.length ? devices.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)
                : <option value="">Default input. Allow microphone access to list devices</option>}
            </select>
            {!rig.open && (
              <button type="button" onClick={() => ensureInput()} className={clsx(outlineBtn, 'self-start')}>Turn on inputs</button>
            )}
            {channels === 1 && !support.stereoInput && (
              <p className="text-xs text-faint">{support.name} gives web pages one input channel, so only input 1 of a 2-input interface records here. Chrome or Edge record both.</p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {choices.map((c) => (
              <InputRow key={c.id} choice={c} route={routes[c.id]} setRoute={setRoute(c.id)} audioTracks={audioTracks} meterRef={meters} recording={recording} />
            ))}
            {channels >= 2 && (
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={stereoPair} disabled={recording} onChange={(e) => setStereoPair(e.target.checked)} />
                Record inputs 1 and 2 together as one stereo track (keys or a stereo pedal)
              </label>
            )}
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <Toggle on={audio.monitor} onChange={(v) => setAudio({ monitor: v })} label="Monitoring" />
              <span className="text-xs text-body">Hear the armed inputs through VoxMIDI{audio.monitor ? ', with their sound' : ''}</span>
              {audio.monitor && (
                <input type="range" min={0} max={100} value={audio.monitorLevel} onChange={(e) => setAudio({ monitorLevel: e.target.valueAsNumber })} aria-label="Monitoring level" className="w-24" />
              )}
            </div>
            {audio.monitor && (
              <p className="text-xs text-[var(--warning-text)] flex gap-1.5"><ExclamationTriangleIcon className="size-4 shrink-0" />Use headphones, or the speakers will feed back into the mic.</p>
            )}
            <p className="text-xs text-faint">
              For zero delay, press DIRECT on your Scarlett and leave this off: you hear yourself straight from the interface. Monitoring here adds a small delay but lets you hear the amp sound.
            </p>
          </div>

          {rig.open && <Tuner inputs={channels} />}

          <div className="flex flex-wrap gap-5">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Count-in</label>
              <div className="flex gap-1">
                {COUNT_INS.map((c) => (
                  <Pill key={c} on={countIn === c} onClick={() => setCountIn(c)} className="font-mono text-xs">{c} bar{c > 1 ? 's' : ''}</Pill>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Latency</label>
              <button type="button" onClick={() => setShowLatency(true)} className={clsx(outlineBtn, 'font-mono')}>
                {latency == null ? 'Not measured' : `${latency} ms`}
              </button>
            </div>
            {project && (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted">Start from</label>
                <select value={selSection} disabled={recording} onChange={(e) => setSelSection(Number(e.target.value))}
                  className="rounded-lg border border-line-strong bg-raised px-2 py-1 text-sm text-primary">
                  {project.sections.map((s, i) => <option key={s.id} value={i}>{s.kind} · bar {sectionRanges(project.sections)[i].start / BEATS_PER_BAR + 1}</option>)}
                </select>
              </div>
            )}
            {project && (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted">Click</label>
                <div className="flex items-center gap-2 py-1">
                  <Toggle on={clickOn} onChange={setClickOn} label="Click while recording" />
                  <span className="text-xs text-faint">{clickOn ? 'On' : 'Song only'}</span>
                </div>
              </div>
            )}
            {project && (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs text-muted">Loop takes</label>
                <div className="flex items-center gap-2 py-1">
                  <Toggle on={loopTakes} onChange={setLoopTakes} label="Loop the section and keep every pass" />
                  <span className="text-xs text-faint">{loopTakes ? `Loops the ${sectionName}, one take per pass` : 'Off'}</span>
                </div>
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <label className="text-xs text-muted">Tempo</label>
              {project ? (
                <span className="py-1.5 font-mono tabular-nums text-sm text-body">{bpm} BPM</span>
              ) : (
                <div className="flex items-center gap-1.5">
                  <input type="number" min={40} max={240} value={tempo} onChange={(e) => { const v = e.target.valueAsNumber; if (v >= 40 && v <= 240) setTempo(v) }}
                    className="w-16 rounded-lg border border-line-strong bg-raised px-2 py-1 text-center font-mono tabular-nums text-sm text-primary" />
                  <span className="text-xs text-zinc-500">BPM</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={recording ? stopRecording : startRecording}
              aria-label={recording ? 'Stop recording' : 'Record'}
              className={clsx('flex items-center justify-center size-14 rounded-full text-white shadow-sm transition active:scale-95', recording ? 'bg-record animate-pulse' : 'bg-record hover:bg-red-500')}
            >
              {recording ? <StopIcon className="size-6" /> : <MicrophoneIcon className="size-6" />}
            </button>
            <div className="flex flex-col gap-0.5">
              <span className="text-sm font-medium text-primary">{recording ? 'Recording' : `Record ${armed.length > 1 ? `${armed.length} inputs` : armed[0]?.label || 'an input'}`}</span>
              <span ref={timer} className="font-mono tabular-nums text-xs text-faint">
                {recording ? '' : `${countIn} bar count-in at ${bpm} BPM${project ? ` · plays from the ${sectionName}` : ''}`}
              </span>
            </div>
          </div>
        </section>

        <section className={clsx(panel, 'p-4 flex flex-col gap-2.5')}>
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-primary">Takes</span>
            <span className="font-mono tabular-nums text-xs text-faint">{takes.length} saved</span>
          </div>
          <div className="flex flex-col gap-2 max-h-80 overflow-y-auto">
            {takes.map((t) => {
              const on = t.id === takeSel
              return (
                <button key={t.id} type="button" onClick={() => setTakeSel(t.id)}
                  className={clsx('w-full text-left rounded-lg border px-2.5 py-2', on ? 'border-emerald-800 bg-emerald-500/10' : 'border-line bg-zinc-50 dark:bg-zinc-950/60')}>
                  <div className="flex items-center gap-2">
                    <span className={clsx('size-2 rounded-full', on ? 'bg-emerald-500' : 'bg-zinc-600')} />
                    <span className="text-xs text-primary">{t.name}</span>
                    <span className="ml-auto font-mono tabular-nums text-[10px] text-faint">{t.duration.toFixed(1)}s</span>
                  </div>
                  <Wave peaks={t.peaks} stroke={on ? 'var(--emerald-400)' : 'var(--zinc-600)'} className="mt-1.5" />
                </button>
              )
            })}
          </div>
          {takes.length === 0 && (
            <div className="rounded-lg border-2 border-dashed border-line-strong p-3 text-xs text-faint">
              No takes yet. Hit record and play four bars.
            </div>
          )}
          {project && takes.length > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted mt-auto">
              Put it on
              <select value={dest} onChange={(e) => setDest(e.target.value)} className="rounded-md border border-line-strong bg-raised px-1.5 py-1 text-xs text-primary">
                {audioTracks.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                <option value="__new">New audio track</option>
              </select>
            </label>
          )}
          <Button color="emerald" className={clsx(!project || takes.length === 0 ? 'mt-auto' : '')} disabled={!takeSel || recording} onClick={useTake}>
            {project ? 'Use this take' : 'Build a song from this take'}
          </Button>
          {project && takes.length > 0 && !recording && (
            <Button outline onClick={() => navigate('/song?band=1')} title="The Band tool listens to the whole song, your recordings included, and writes a part that fits">
              Add a band around my recording
            </Button>
          )}
          {project && takeSel && !recording && (
            <button type="button" onClick={() => navigate(`/riff?take=${takeSel}`)} className="text-xs text-faint hover:text-accent-text transition">
              Or build a new song from this take
            </button>
          )}
        </section>
      </div>

      {showLatency && <LatencyDialog latency={latency} onMeasure={runLatency} onClose={() => setShowLatency(false)} />}
    </div>
  )
}

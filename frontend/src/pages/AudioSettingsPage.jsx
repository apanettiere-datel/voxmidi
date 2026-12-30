import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import PageToast from '@/components/voxmidi/studio/PageToast'
import { useStudio } from '@/lib/studio/StudioContext'
import { engine } from '@/lib/studio/engine'
import { listInputs, listOutputs, measureLatency } from '@/lib/studio/capture'
import { rig } from '@/lib/studio/inputRig'
import { SAMPLE_RATES, BUFFERS, browserAudioSupport, inputErrorMessage } from '@/lib/studio/audioSettings'
import { Toggle, panel, outlineBtn } from '@/components/voxmidi/studio/ui'

const field = 'rounded-lg border border-line-strong bg-raised px-2 py-1.5 text-sm text-primary'

function Row({ label, hint, children, htmlFor }) {
  return (
    <div className="grid gap-1.5 sm:grid-cols-[200px_1fr] sm:items-start py-3 border-b border-line last:border-0">
      <div>
        <label htmlFor={htmlFor} className="text-sm font-medium text-primary">{label}</label>
        {hint && <p className="text-xs text-faint mt-0.5">{hint}</p>}
      </div>
      <div className="flex flex-col gap-1.5">{children}</div>
    </div>
  )
}

// Devices, sample rate, buffer, monitoring and delay for recording with an
// audio interface such as a Focusrite Scarlett 2i2
export default function AudioSettingsPage() {
  const { audio, setAudio, latency, setLatency, toast } = useStudio()
  const support = useMemo(() => browserAudioSupport(), [])
  const [inputs, setInputs] = useState([])
  const [outputs, setOutputs] = useState([])
  const [channels, setChannels] = useState(null)
  const [measuring, setMeasuring] = useState(false)
  const [reported, setReported] = useState(null)
  const [error, setError] = useState('')

  async function refresh() {
    try {
      setInputs(await listInputs())
      setOutputs(await listOutputs())
    } catch { /* no device list in this browser */ }
  }

  useEffect(() => {
    refresh()
    setReported(engine.outputLatencyMs())
    return () => rig.stop()
  }, [])

  // Device names only show once the page may use the microphone
  async function allow() {
    try {
      const { channels: n, superseded } = await rig.start(audio)
      if (superseded) return
      setChannels(n)
      setError('')
      await refresh()
      setReported(engine.outputLatencyMs())
    } catch (e) {
      setError(inputErrorMessage(e))
    }
  }

  async function measure() {
    setMeasuring(true)
    try {
      if (!rig.open) await allow()
      const ms = rig.open ? await measureLatency(engine.context(), rig.source, engine.master) : null
      if (ms != null) { setLatency(ms); toast(`Delay measured: ${ms} ms. Takes now line up by that much.`) }
      else toast("Didn't hear the clicks. Turn the speakers up or hold the mic near them, then try again.")
    } catch (e) {
      setError(inputErrorMessage(e))
    } finally {
      setMeasuring(false)
    }
  }

  const named = inputs.some((d) => d.label && !/^Input \d+$/.test(d.label))

  return (
    <div className="max-w-3xl mx-auto px-4 py-8 space-y-5">
      <PageToast />
      <div>
        <h1 className="text-2xl font-bold font-display tracking-tight text-primary">Audio and recording</h1>
        <p className="text-sm text-muted mt-1">
          Set up a mic or an audio interface like a Focusrite Scarlett 2i2. These settings stay on this computer. <Link to="/record" className="text-accent-text hover:underline">Go to recording</Link>
        </p>
      </div>

      <div className={clsx(panel, 'p-3 text-xs', support.stereoInput ? 'text-faint' : 'text-[var(--warning-text)]')} data-testid="browser-support">
        {support.stereoInput
          ? `${support.name} can record both inputs of a 2-input interface on separate tracks.`
          : `${support.name} gives web pages one input channel, so only input 1 of a 2-input interface records. Use Chrome or Edge to record both inputs at once.`}
        {!support.outputChoice && ' This browser always plays through your system output, so pick the Scarlett as the output in your computer\'s sound settings.'}
      </div>

      <section className={clsx(panel, 'px-5 py-2')}>
        <Row label="Input device" htmlFor="audio-input" hint="Your Scarlett shows up as one device with two inputs.">
          <select id="audio-input" value={audio.inputId} onChange={(e) => { setAudio({ inputId: e.target.value }); rig.stop(); setChannels(null) }} className={field}>
            <option value="">Computer default</option>
            {inputs.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
          <button type="button" onClick={allow} className={clsx(outlineBtn, 'self-start')}>{named ? 'Check my inputs' : 'Allow microphone access to see device names'}</button>
          {error && <p role="alert" className="text-xs text-[var(--warning-text)]">{error}</p>}
          {channels != null && <p className="text-xs text-faint" data-testid="input-channels">{channels >= 2 ? 'Two inputs found: input 1 and input 2 can record on separate tracks.' : 'One input channel found.'}</p>}
        </Row>
        <Row label="Output device" htmlFor="audio-output" hint="Where the song and monitoring play, such as the Scarlett's headphone jack.">
          {support.outputChoice ? (
            <select id="audio-output" value={audio.outputId} onChange={(e) => setAudio({ outputId: e.target.value })} className={field}>
              <option value="">Computer default</option>
              {outputs.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          ) : <p className="text-sm text-muted">Set in your computer's sound settings for this browser.</p>}
        </Row>
        <Row label="Record both inputs" hint="Ask for input 1 and input 2 separately.">
          <div className="flex items-center gap-2"><Toggle on={audio.stereo} onChange={(v) => setAudio({ stereo: v })} label="Record both inputs" /><span className="text-xs text-faint">{audio.stereo ? 'On' : 'Off: one channel only'}</span></div>
        </Row>
        <Row label="Sample rate" htmlFor="audio-rate" hint="Match what the Scarlett is set to in Focusrite Control (48 kHz is a good choice).">
          <select id="audio-rate" value={String(audio.sampleRate)} onChange={(e) => { setAudio({ sampleRate: e.target.value === 'auto' ? 'auto' : Number(e.target.value) }); setChannels(null) }} className={field}>
            {SAMPLE_RATES.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
          </select>
        </Row>
        <Row label="Buffer" htmlFor="audio-buffer" hint="Smaller means less delay when you hear yourself. Go bigger if you hear crackles.">
          <select id="audio-buffer" value={audio.latency} onChange={(e) => { setAudio({ latency: e.target.value }); setChannels(null) }} className={field}>
            {BUFFERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          {reported != null && <p className="text-xs text-faint">Playback delay reported by the browser: {reported} ms</p>}
        </Row>
        <Row label="Monitoring" hint="Hear armed inputs through VoxMIDI, with the track's amp sound.">
          <div className="flex items-center gap-2">
            <Toggle on={audio.monitor} onChange={(v) => setAudio({ monitor: v })} label="Monitoring" />
            <input type="range" min={0} max={100} value={audio.monitorLevel} onChange={(e) => setAudio({ monitorLevel: e.target.valueAsNumber })} aria-label="Monitoring level" className="w-32" />
          </div>
          <p className="text-xs text-faint">Use headphones. For zero delay, press DIRECT on the Scarlett and leave this off.</p>
        </Row>
        <Row label="Recording delay" hint="Takes are moved back by this much so they line up with the song.">
          <div className="flex items-center gap-2 flex-wrap">
            <input type="number" min={0} max={1000} value={latency ?? ''} placeholder="Not set" aria-label="Recording delay in milliseconds"
              onChange={(e) => setLatency(Number.isFinite(e.target.valueAsNumber) ? Math.max(0, Math.min(1000, Math.round(e.target.valueAsNumber))) : null)}
              className={clsx(field, 'w-24 font-mono')} />
            <span className="text-xs text-faint">ms</span>
            <button type="button" onClick={measure} disabled={measuring} className={outlineBtn}>{measuring ? 'Listening…' : 'Measure it'}</button>
          </div>
          <p className="text-xs text-faint">To measure, turn DIRECT off and hold a mic near your speakers, or run a cable from an output back into input 1.</p>
        </Row>
      </section>

      <section className={clsx(panel, 'p-5 space-y-2')}>
        <h2 className="text-sm font-semibold text-primary">Scarlett 2i2: what the buttons do</h2>
        <ul className="text-sm text-body space-y-1.5 list-disc pl-5">
          <li><b>INST</b>: press it for a guitar or bass plugged into input 1 or 2. The light turns green. Leave it off for a mic or a keyboard.</li>
          <li><b>Gain knobs</b>: play your loudest part. The ring should stay green or amber; red means clipping, so turn it down.</li>
          <li><b>48V</b>: only for condenser mics. Leave it off for guitar, bass and most dynamic mics.</li>
          <li><b>AIR</b>: brightens vocals and acoustic guitar. Optional.</li>
          <li><b>DIRECT</b>: you hear yourself straight from the Scarlett with no delay. Mono puts both inputs in the middle; stereo puts input 1 left and input 2 right.</li>
        </ul>
        <p className="text-xs text-faint">From Focusrite's 2i2 4th Gen guide. The 3rd Gen has the same INST, AIR and 48V buttons and a Direct Monitor switch.</p>
      </section>
    </div>
  )
}

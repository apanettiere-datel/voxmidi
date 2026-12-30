// The live input side of recording: opens the interface, splits a 2i2's two
// inputs, meters each one, plays them back to you while you play (monitoring,
// through the track's amp and effects), and records every channel at once.
import { engine } from './engine'
import { openMic, closeMic, channelCountOf, startCapture } from './capture'
import { levelOf } from './audioSettings'
import { detectPitch } from './tuner'

export class InputRig {
  constructor() {
    this.stream = null
    this.channels = 0
    this.monitors = []
    this.gen = 0
    this.starting = null
    // A new audio context (sample rate or buffer changed) can't use this one's nodes
    engine.closeListeners.add(() => this.stop())
  }

  get open() { return !!this.stream }

  // Two quick calls (a double click, or focus then change) share one opening,
  // and a newer device choice wins over an older one still opening
  start(settings, deviceId = settings.inputId) {
    const id = deviceId || ''
    if (this.starting && this.startingId === id) return this.starting
    this.startingId = id
    const p = this.open_(settings, deviceId).finally(() => { if (this.starting === p) this.starting = null })
    this.starting = p
    return p
  }

  async open_(settings, deviceId) {
    this.stop()
    const gen = ++this.gen
    const ctx = engine.context()
    const stream = await openMic(deviceId, { stereo: settings.stereo !== false, sampleRate: settings.sampleRate !== 'auto' ? Number(settings.sampleRate) : undefined })
    if (gen !== this.gen) { closeMic(stream); return { superseded: true, channels: this.channels, deviceId: '' } }
    this.stream = stream
    try {
      return this.wire(ctx, stream, deviceId)
    } catch (e) {
      this.stop() // don't leave the input open when it can't be used
      throw e
    }
  }

  wire(ctx, stream, deviceId) {
    // An interface unplugged (or taken by another app) ends its track
    for (const t of stream.getAudioTracks()) t.addEventListener('ended', () => { if (this.stream === stream) this.onEnded?.() })
    this.channels = Math.min(2, channelCountOf(stream))
    this.source = ctx.createMediaStreamSource(stream)
    this.splitter = ctx.createChannelSplitter(Math.max(2, this.channels))
    this.source.connect(this.splitter)
    this.analysers = Array.from({ length: this.channels }, (_, c) => {
      const a = ctx.createAnalyser()
      a.fftSize = 4096
      this.splitter.connect(a, c)
      return a
    })
    this.buf = new Float32Array(4096)
    this.held = this.analysers.map(() => ({ peak: 0, clipUntil: 0 }))
    return { channels: this.channels, deviceId: stream.getAudioTracks()[0]?.getSettings?.().deviceId || deviceId || '' }
  }

  stop() {
    this.gen++
    this.setMonitor([])
    try { this.source?.disconnect() } catch { /* already gone */ }
    closeMic(this.stream)
    this.stream = null
    this.channels = 0
  }

  // Per input: { db, peak, clipping } with a short hold on clip warnings
  levels() {
    if (!this.analysers) return []
    const now = performance.now()
    return this.analysers.map((a, i) => {
      a.getFloatTimeDomainData(this.buf)
      const l = levelOf(this.buf)
      const h = this.held[i]
      if (l.clipping) h.clipUntil = now + 2000
      return { ...l, clipping: now < h.clipUntil }
    })
  }

  // Pitch of one input, for the tuner
  pitch(input = 0) {
    const a = this.analysers?.[input]
    if (!a) return null
    a.getFloatTimeDomainData(this.buf)
    return detectPitch(this.buf, engine.context().sampleRate)
  }

  // routes: [{ channels: [0] | [1] | [0, 1], track }]. Each route plays its
  // input through that track's sound, effects and volume, so a guitar on a
  // track with the Crunchy preset sounds crunchy while you play.
  setMonitor(routes, level = 80) {
    for (const m of this.monitors) { try { m.disconnect() } catch { /* gone */ } }
    this.monitors = []
    if (!this.stream || !routes.length) return
    const ctx = engine.context()
    for (const r of routes) {
      const g = ctx.createGain()
      g.gain.value = level / 100
      if (r.channels.length === 2) {
        const merger = ctx.createChannelMerger(2)
        this.splitter.connect(merger, r.channels[0], 0)
        this.splitter.connect(merger, Math.min(r.channels[1], this.channels - 1), 1)
        merger.connect(g)
        this.monitors.push(merger)
      } else {
        this.splitter.connect(g, Math.min(r.channels[0], this.channels - 1))
      }
      const into = r.track ? engine.voices.output(r.track).head : engine.master
      g.connect(into)
      this.monitors.push(g)
    }
  }

  capture() {
    return startCapture(engine.context(), this.source, Math.max(1, this.channels))
  }
}

export const rig = new InputRig()

// The browser tests reach the engine and input through this, in dev only
if (import.meta.env?.DEV && typeof window !== 'undefined') window.__voxmidi = { engine, rig }

import { micOn, micOff } from '@/lib/audioSession'
// Microphone capture with sample timing on the AudioContext clock, so a take
// can be lined up with the song and the latency measurement uses exactly the
// same path it later corrects.

const WORKLET = `
class VoxCapture extends AudioWorkletProcessor {
  constructor() {
    super(); this.buf = []; this.len = 0; this.start = null; this.n = 0; this.empty = 0; this.done = false
    // 'flush' sends whatever is still buffered, then a done marker, so the
    // last moments of a take aren't lost when recording stops
    this.port.onmessage = (e) => { if (e.data === 'flush') { this.send(); this.port.postMessage({ done: true }); this.done = true } }
  }
  send() {
    if (!this.len) return
    const n = this.buf[0].length
    const out = Array.from({ length: n }, () => new Float32Array(this.len))
    let o = 0
    for (const b of this.buf) { for (let c = 0; c < n; c++) out[c].set(b[c] || b[0], o); o += b[0].length }
    this.port.postMessage({ start: this.start, data: out }, out.map((x) => x.buffer))
    this.buf = []; this.len = 0; this.start = null
  }
  process(inputs) {
    if (this.done) return false
    let chans = inputs[0]
    // Chrome sometimes hands over a block with no input just after the node is
    // connected. Once recording has begun, keep time with silence instead of
    // skipping it, so every later sample stays on its beat. After about a
    // second with no input at all the source is gone: stop filling.
    if (!chans || !chans.length) {
      this.empty++
      if (this.n && this.empty < 375) chans = Array.from({ length: this.n }, () => new Float32Array(128))
    } else this.empty = 0
    if (chans && chans.length) {
      if (!this.n) this.n = chans.length
      if (this.start === null) this.start = currentTime
      this.buf.push(chans.map((c) => c.slice(0))); this.len += chans[0].length
      if (this.len >= 4096) this.send()
    }
    return true
  }
}
registerProcessor('vox-capture', VoxCapture)
`

const loaded = new WeakSet()

async function ensureWorklet(ctx) {
  if (loaded.has(ctx)) return
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }))
  await ctx.audioWorklet.addModule(url)
  URL.revokeObjectURL(url)
  loaded.add(ctx)
}

// Opens an input (a mic, or an audio interface like a Scarlett 2i2) with no
// browser processing, asking for both channels of a two-input device. Call
// closeMic(stream) when done so iPhone goes back to normal playback.
export async function openMic(deviceId, { stereo = true, sampleRate } = {}) {
  micOn()
  const base = {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: { ...base, channelCount: stereo ? { ideal: 2 } : { ideal: 1 }, ...(sampleRate ? { sampleRate: { ideal: sampleRate } } : {}) },
    })
  } catch (e) {
    // Some browsers reject the extra hints: try once more with the plain request
    if (e?.name === 'OverconstrainedError' || e?.name === 'TypeError') {
      try { return await navigator.mediaDevices.getUserMedia({ audio: base }) } catch (e2) { micOff(); throw e2 }
    }
    micOff()
    throw e
  }
}

// How many channels the open input really gives (2 for a 2i2 in Chrome or Edge)
export function channelCountOf(stream) {
  const s = stream?.getAudioTracks()[0]?.getSettings?.() || {}
  return s.channelCount || 1
}

export function closeMic(stream) {
  if (!stream) return
  stream.getTracks().forEach((t) => t.stop())
  micOff()
}

export async function listInputs() {
  const devs = await navigator.mediaDevices.enumerateDevices()
  return devs.filter((d) => d.kind === 'audioinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Input ${i + 1}` }))
}

export async function listOutputs() {
  const devs = await navigator.mediaDevices.enumerateDevices()
  return devs.filter((d) => d.kind === 'audiooutput').map((d, i) => ({ id: d.deviceId, label: d.label || `Output ${i + 1}` }))
}

// Records a source node, every channel it has (up to `channels`). stop()
// returns { channels, samples, startTime, sampleRate }: samples is the first
// channel, and startTime is the context time of sample 0.
export async function startCapture(ctx, source, channels = 1) {
  await ensureWorklet(ctx)
  const node = new AudioWorkletNode(ctx, 'vox-capture', {
    numberOfInputs: 1, numberOfOutputs: 1,
    channelCount: Math.max(1, channels), channelCountMode: 'explicit', channelInterpretation: 'discrete',
  })
  const sink = ctx.createGain()
  sink.gain.value = 0
  source.connect(node)
  node.connect(sink)
  sink.connect(ctx.destination)
  const chunks = []
  let finished = null
  const done = new Promise((resolve) => { finished = resolve })
  node.port.onmessage = (e) => { if (e.data?.done) finished(); else chunks.push(e.data) }
  let stopped = null
  return {
    // Async: waits for the recorder to hand over its last partial block.
    // Safe to call more than once, and after the input went away.
    stop() {
      stopped ||= (async () => {
        node.port.postMessage('flush')
        await Promise.race([done, new Promise((r) => setTimeout(r, 400))])
        for (const [a, b] of [[source, node], [node, null], [sink, null]]) { try { b ? a.disconnect(b) : a.disconnect() } catch { /* already apart */ } }
        node.port.onmessage = null
        return build()
      })()
      return stopped
    },
  }
  function build() {
    if (!chunks.length) return { channels: [new Float32Array(0)], samples: new Float32Array(0), startTime: ctx.currentTime, sampleRate: ctx.sampleRate }
    const startTime = chunks[0].start
    const n = chunks[0].data.length
    const at = (c) => Math.max(0, Math.round((c.start - startTime) * ctx.sampleRate))
    // Long enough for the last chunk where its timestamp puts it, so a gap
    // earlier on can't push the end of the take off the buffer
    const total = chunks.reduce((m, c) => Math.max(m, at(c) + c.data[0].length), 0)
    const out = Array.from({ length: n }, () => new Float32Array(total))
    // Place each chunk by its own timestamp so a dropped block can't shift later audio
    for (const c of chunks) for (let k = 0; k < n; k++) out[k].set(c.data[k] || c.data[0], at(c))
    return { channels: out, samples: out[0], startTime, sampleRate: ctx.sampleRate }
  }
}

// Play loud clicks through the speakers, listen for them on the mic, and
// return the median round trip in milliseconds (null if they weren't heard).
// `out` is where the test clicks play: pass the engine's master bus, so the
// measurement includes everything the song goes through on its way out.
export async function measureLatency(ctx, source, out = ctx.destination) {
  const cap = await startCapture(ctx, source)
  const t0 = ctx.currentTime + 0.3
  const clicks = [0, 0.4, 0.8, 1.2, 1.6].map((d) => t0 + d)
  for (const t of clicks) {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'square'; o.frequency.value = 1500
    g.gain.setValueAtTime(0.6, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.03)
    o.connect(g); g.connect(out); o.start(t); o.stop(t + 0.05)
  }
  await new Promise((r) => setTimeout(r, (t0 - ctx.currentTime + 2.1) * 1000))
  const { samples, startTime, sampleRate } = await cap.stop()
  const idx = (t) => Math.round((t - startTime) * sampleRate)

  // Noise floor from the quiet stretch before the first click
  const pre = samples.subarray(Math.max(0, idx(t0 - 0.25)), Math.max(0, idx(t0 - 0.02)))
  let floor = 0
  for (const s of pre) floor = Math.max(floor, Math.abs(s))
  const threshold = Math.max(0.02, floor * 4)

  const found = []
  for (const t of clicks) {
    const a = Math.max(0, idx(t - 0.005)), b = Math.min(samples.length, idx(t + 0.3))
    for (let i = a; i < b; i++) {
      if (Math.abs(samples[i]) > threshold) { found.push((i / sampleRate + startTime - t) * 1000); break }
    }
  }
  if (found.length < 3) return null
  found.sort((x, y) => x - y)
  return Math.round(found[Math.floor(found.length / 2)])
}

// One channel (Float32Array) or several (array of them) as an AudioBuffer
export function toBuffer(ctx, samples, sampleRate) {
  const chans = Array.isArray(samples) ? samples : [samples]
  const buf = ctx.createBuffer(chans.length, Math.max(1, chans[0].length), sampleRate)
  chans.forEach((c, i) => buf.copyToChannel(c, i))
  return buf
}

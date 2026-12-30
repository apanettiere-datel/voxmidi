// One-click mastering for the mix export: measures loudness the way streaming
// services do (ITU-R BS.1770 integrated loudness, in LUFS), turns the mix to a
// target loudness, and keeps peaks under a ceiling with a look-ahead limiter.
// Runs on plain Float32Arrays so it works on a rendered AudioBuffer or in tests.

export const STREAMING_TARGET = -14 // LUFS, what Spotify and YouTube play back at
export const PEAK_CEILING = -1 // dBFS
const MAX_BOOST_DB = 24

const dbToGain = (db) => Math.pow(10, db / 20)

// The K-weighting filter of BS.1770 at any sample rate (the same design as
// libebur128, which matches the standard's 48 kHz coefficients exactly)
function kWeighting(sr) {
  // Stage 1: high shelf, +4 dB above about 1.5 kHz (the head's effect)
  let f0 = 1681.974450955533, G = 3.999843853973347, Q = 0.7071752369554196
  let K = Math.tan((Math.PI * f0) / sr)
  const Vh = Math.pow(10, G / 20)
  const Vb = Math.pow(Vh, 0.4996667741545416)
  let a0 = 1 + K / Q + K * K
  const shelf = [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]
  // Stage 2: high pass at about 38 Hz
  f0 = 38.13547087602444; Q = 0.5003270373238773
  K = Math.tan((Math.PI * f0) / sr)
  a0 = 1 + K / Q + K * K
  const hp = [1, -2, 1, (2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0]
  return [shelf, hp]
}
function filter(x, [b0, b1, b2, a1, a2]) {
  const y = new Float32Array(x.length)
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v
    y[i] = v
  }
  return y
}

// Integrated loudness in LUFS of one or two channels (-Infinity for silence)
export function loudness(channels, sr) {
  const [shelf, hp] = kWeighting(sr)
  const weighted = channels.map((c) => filter(filter(c, shelf), hp))
  const block = Math.round(0.4 * sr)
  const step = Math.round(0.1 * sr) // 75% overlap
  const len = channels[0].length
  const z = []
  for (let s = 0; s + block <= len; s += step) {
    let sum = 0
    for (const w of weighted) {
      let ms = 0
      for (let i = s; i < s + block; i++) ms += w[i] * w[i]
      sum += ms / block
    }
    z.push(sum)
  }
  if (!z.length) return -Infinity
  const lk = (v) => -0.691 + 10 * Math.log10(v)
  const abs = z.filter((v) => v > 0 && lk(v) > -70)
  if (!abs.length) return -Infinity
  const relGate = lk(abs.reduce((a, v) => a + v, 0) / abs.length) - 10
  const rel = abs.filter((v) => lk(v) > relGate)
  return lk(rel.reduce((a, v) => a + v, 0) / rel.length)
}

export function peakDb(channels) {
  let peak = 0
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]))
  return peak ? 20 * Math.log10(peak) : -Infinity
}

// Look-ahead peak limiter: the gain starts coming down before a peak arrives,
// then recovers smoothly, so loud hits don't clip or click.
export function limit(channels, sr, ceilingDb = PEAK_CEILING, lookaheadMs = 5, releaseMs = 80) {
  const ceiling = dbToGain(ceilingDb)
  const n = channels[0].length
  const L = Math.max(1, Math.round((lookaheadMs / 1000) * sr))
  const need = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let p = 0
    for (const c of channels) p = Math.max(p, Math.abs(c[i]))
    need[i] = p > ceiling ? ceiling / p : 1
  }
  // Smallest gain needed anywhere in the next L samples (sliding minimum)
  const target = new Float32Array(n)
  const dq = new Int32Array(n)
  let head = 0, tail = 0
  for (let i = n - 1; i >= 0; i--) {
    while (tail > head && need[dq[tail - 1]] >= need[i]) tail--
    dq[tail++] = i
    while (dq[head] > i + L) head++
    target[i] = need[dq[head]]
  }
  const attack = 1 - Math.exp(-4 / L)
  const release = 1 - Math.exp(-1 / ((releaseMs / 1000) * sr))
  const out = channels.map((c) => new Float32Array(c.length))
  let g = 1
  for (let i = 0; i < n; i++) {
    g += (target[i] - g) * (target[i] < g ? attack : release)
    const gi = Math.min(g, target[i] < need[i] ? target[i] : need[i] < g ? need[i] : g)
    for (let c = 0; c < channels.length; c++) {
      const v = channels[c][i] * gi
      out[c][i] = v > ceiling ? ceiling : v < -ceiling ? -ceiling : v // last-resort safety
    }
  }
  return out
}

// The whole chain: measure, bring to the target loudness, limit the peaks
export function masterChannels(channels, sr, { target = STREAMING_TARGET, ceiling = PEAK_CEILING } = {}) {
  const before = loudness(channels, sr)
  if (!Number.isFinite(before)) return { channels, before, after: before, gainDb: 0 }
  let gainDb = Math.min(MAX_BOOST_DB, target - before)
  let out = null
  let after = null
  // Limiting loud hits takes some loudness away, so up to three more passes add it back
  for (let pass = 0; pass < 4; pass++) {
    const g = dbToGain(gainDb)
    out = limit(channels.map((c) => c.map((v) => v * g)), sr, ceiling)
    after = loudness(out, sr)
    const short = target - after
    if (short < 0.5) break
    gainDb = Math.min(MAX_BOOST_DB, gainDb + short)
  }
  return { channels: out, before, after, gainDb }
}

// Same for an AudioBuffer from renderMix; returns something wavBytes can write
export function masterBuffer(buffer, opts) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
  const r = masterChannels(channels, buffer.sampleRate, opts)
  return {
    numberOfChannels: r.channels.length,
    length: buffer.length,
    sampleRate: buffer.sampleRate,
    getChannelData: (c) => r.channels[c],
    loudness: r.after,
    before: r.before,
  }
}

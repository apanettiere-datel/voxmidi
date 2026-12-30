// A guitar and bass tuner: finds the pitch of a block of input with the YIN
// method, then the nearest note and how many cents off it is.

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']

// Returns the frequency in Hz, or null when there's no clear pitch
export function detectPitch(buf, sampleRate, { minHz = 30, maxHz = 1500, threshold = 0.15 } = {}) {
  let rms = 0
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i]
  if (Math.sqrt(rms / buf.length) < 0.01) return null // too quiet
  const maxTau = Math.min(Math.floor(sampleRate / minHz), Math.floor(buf.length / 2))
  const minTau = Math.max(2, Math.floor(sampleRate / maxHz))
  const W = buf.length - maxTau
  const d = new Float32Array(maxTau + 1)
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0
    for (let i = 0; i < W; i++) { const x = buf[i] - buf[i + tau]; sum += x * x }
    d[tau] = sum
  }
  // Cumulative mean normalised difference
  let running = 0
  const cmnd = new Float32Array(maxTau + 1)
  cmnd[0] = 1
  for (let tau = 1; tau <= maxTau; tau++) {
    running += d[tau]
    cmnd[tau] = running ? (d[tau] * tau) / running : 1
  }
  let tau = -1
  for (let t = minTau; t <= maxTau; t++) {
    if (cmnd[t] < threshold) {
      while (t + 1 <= maxTau && cmnd[t + 1] < cmnd[t]) t++
      tau = t
      break
    }
  }
  if (tau < 0) return null
  // Parabolic interpolation for a finer estimate
  const a = cmnd[tau - 1] ?? cmnd[tau], b = cmnd[tau], c = cmnd[tau + 1] ?? cmnd[tau]
  const shift = (a - c) / (2 * (a - 2 * b + c) || 1)
  return sampleRate / (tau + (Number.isFinite(shift) ? shift : 0))
}

export function noteOf(freq, a4 = 440) {
  const midi = 69 + 12 * Math.log2(freq / a4)
  const n = Math.round(midi)
  return { name: NAMES[((n % 12) + 12) % 12], octave: Math.floor(n / 12) - 1, midi: n, cents: Math.round((midi - n) * 100) }
}

export const STANDARD_TUNINGS = {
  guitar: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  bass: ['E1', 'A1', 'D2', 'G2'],
}

// Audio interface settings (Scarlett 2i2 and the like): which device to record
// from and play to, sample rate, buffer, monitoring, and which input goes to
// which track. Kept in localStorage, so they're the same on every visit.

export const AUDIO_KEY = 'voxmidi.audio.v1'

export const DEFAULT_AUDIO = {
  inputId: '',          // '' = the browser's default input
  outputId: '',         // '' = the default output
  sampleRate: 'auto',   // 'auto' | 44100 | 48000
  latency: 'interactive', // buffer: 'interactive' (smallest), 'balanced', 'playback' (safest)
  monitor: false,       // hear the inputs through the app while recording
  monitorLevel: 80,     // 0..100
  stereo: true,         // ask for both inputs of a 2-input device
}

export const SAMPLE_RATES = [['auto', 'Device default'], [44100, '44.1 kHz'], [48000, '48 kHz']]
export const BUFFERS = [
  ['interactive', 'Smallest (lowest delay)'],
  ['balanced', 'Medium'],
  ['playback', 'Largest (fewest crackles)'],
]

export function loadAudioSettings(storage = globalThis.localStorage) {
  try {
    return { ...DEFAULT_AUDIO, ...JSON.parse(storage?.getItem(AUDIO_KEY) || '{}') }
  } catch {
    return { ...DEFAULT_AUDIO }
  }
}

export function saveAudioSettings(s, storage = globalThis.localStorage) {
  const clean = Object.fromEntries(Object.keys(DEFAULT_AUDIO).map((k) => [k, s[k] ?? DEFAULT_AUDIO[k]]))
  storage?.setItem(AUDIO_KEY, JSON.stringify(clean))
  return clean
}

// What to pass to AudioContext for these settings
export function contextOptions(s) {
  const o = { latencyHint: s.latency || 'interactive' }
  if (s.sampleRate && s.sampleRate !== 'auto') o.sampleRate = Number(s.sampleRate)
  return o
}

// getUserMedia constraints: no browser processing (it would squash an
// instrument), and both channels of a 2-input interface where the browser can
export function inputConstraints(s, deviceId = s.inputId) {
  return {
    deviceId: deviceId ? { exact: deviceId } : undefined,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    channelCount: s.stereo ? { ideal: 2 } : { ideal: 1 },
    ...(s.sampleRate && s.sampleRate !== 'auto' ? { sampleRate: { ideal: Number(s.sampleRate) } } : {}),
  }
}

// The inputs a device offers, by its channel count. A 2i2 arrives as one
// stereo device: input 1 is the left channel, input 2 the right.
export function inputChoices(channelCount = 1) {
  if (channelCount < 2) return [{ id: '1', label: 'Input 1', channels: [0] }]
  return [
    { id: '1', label: 'Input 1', channels: [0] },
    { id: '2', label: 'Input 2', channels: [1] },
    { id: '1+2', label: 'Inputs 1 and 2 as one stereo track', channels: [0, 1] },
  ]
}

// Takes the recorded channels and returns the audio for one input choice:
// one channel for a single input, two for the stereo choice.
export function channelsFor(choice, recorded) {
  return choice.channels.map((c) => recorded[Math.min(c, recorded.length - 1)])
}

// Chrome, Edge and Firefox can record both inputs; Safari records one channel
export function browserAudioSupport(ua = globalThis.navigator?.userAgent || '', w = globalThis) {
  const safari = /Safari\//.test(ua) && !/Chrome\/|Chromium\/|Edg\/|CriOS\/|FxiOS\//.test(ua)
  const ios = /iPhone|iPad|iPod/.test(ua)
  return {
    stereoInput: !safari && !ios,
    outputChoice: typeof w.AudioContext !== 'undefined' && 'setSinkId' in (w.AudioContext.prototype || {}),
    midi: typeof w.navigator?.requestMIDIAccess === 'function',
    name: ios ? 'Safari on iPhone or iPad' : safari ? 'Safari' : /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : 'Chrome',
  }
}

// Level of a block of samples in dBFS, and whether it's clipping
export function levelOf(samples) {
  let peak = 0
  for (let i = 0; i < samples.length; i++) { const a = Math.abs(samples[i]); if (a > peak) peak = a }
  return { peak, db: peak > 0 ? 20 * Math.log10(peak) : -Infinity, clipping: peak >= 0.98 }
}

// Loop recording: the take is split into one pass per loop round
export function splitPasses(samples, sampleRate, passSeconds, minSeconds = 0.5) {
  const len = Math.round(passSeconds * sampleRate)
  const out = []
  for (let s = 0; s < samples.length; s += len) {
    const part = samples.subarray(s, Math.min(samples.length, s + len))
    if (part.length >= minSeconds * sampleRate) out.push(part)
  }
  return out
}

// Plain words for why an input wouldn't open
export function inputErrorMessage(e) {
  const name = e?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return "Microphone access is blocked for this site. Allow it in the browser's site settings (the icon left of the address), then press Turn on inputs."
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return "No input found. Plug in your interface, or pick another input in Audio settings, then press Turn on inputs."
  if (name === 'NotSupportedError') return "This browser can't use the input at the sample rate set in Audio settings. Set Sample rate to match the device, or set the same rate in Focusrite Control, then press Turn on inputs."
  if (name === 'NotReadableError' || name === 'AbortError') return "The input is busy or stopped responding. Close other apps using it (like a DAW or a call), replug the interface, then press Turn on inputs."
  return "Can't reach your input. Check the browser's microphone permission, and that the interface is plugged in, then try again."
}

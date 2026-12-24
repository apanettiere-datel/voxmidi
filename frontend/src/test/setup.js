// Browser APIs that jsdom lacks, stubbed so every screen can mount in tests.
import { vi, afterEach, afterAll } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(() => cleanup())
// Let animation frames scheduled by the last test run before jsdom is torn down.
afterAll(() => new Promise((r) => setTimeout(r, 300)))

// A Web Audio graph that accepts any call and returns more of itself.
function audioNode() {
  const param = () => ({ value: 0, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() })
  return new Proxy({}, {
    get(target, key) {
      if (key in target) return target[key]
      if (key === 'then') return undefined
      if (['gain', 'frequency', 'detune', 'Q', 'pan', 'playbackRate', 'threshold', 'knee', 'ratio', 'attack', 'release', 'delayTime', 'offset'].includes(key)) return (target[key] = param())
      if (key === 'connect') return () => audioNode()
      return (target[key] = vi.fn(() => audioNode()))
    },
    set(target, key, value) { target[key] = value; return true },
  })
}
class FakeAudioContext {
  constructor() { this.currentTime = 0; this.sampleRate = 44100; this.state = 'running'; this.destination = audioNode(); this.baseLatency = 0; this.outputLatency = 0 }
  resume() { return Promise.resolve() }
  suspend() { return Promise.resolve() }
  close() { return Promise.resolve() }
  createBuffer(ch, len, sr) { const data = Array.from({ length: ch }, () => new Float32Array(len)); return { numberOfChannels: ch, length: len, sampleRate: sr, duration: len / sr, getChannelData: (i) => data[i], copyToChannel: vi.fn() } }
  decodeAudioData() { return Promise.resolve(this.createBuffer(1, 44100, 44100)) }
}
for (const m of ['createGain', 'createOscillator', 'createBufferSource', 'createBiquadFilter', 'createDynamicsCompressor', 'createStereoPanner', 'createAnalyser', 'createConvolver', 'createDelay', 'createWaveShaper', 'createMediaStreamSource', 'createMediaElementSource', 'createConstantSource', 'createChannelMerger', 'createChannelSplitter', 'createScriptProcessor']) {
  FakeAudioContext.prototype[m] = function () { return audioNode() }
}
globalThis.AudioContext = FakeAudioContext
globalThis.webkitAudioContext = FakeAudioContext
globalThis.OfflineAudioContext = class extends FakeAudioContext { startRendering() { return Promise.resolve(this.createBuffer(2, 44100, 44100)) } }

// Tone.js touches real Web Audio on import; replace it with a do-nothing stand-in.
vi.mock('tone', () => {
  const make = () => new Proxy(function () {}, {
    get: (t, k) => (k === 'then' ? undefined : k === 'now' ? () => 0 : make()),
    apply: () => make(),
    construct: () => make(),
  })
  const Tone = make()
  return { default: Tone, ...new Proxy({}, { get: () => make() }), start: () => Promise.resolve(), now: () => 0, getContext: () => make(), getTransport: () => make(), Transport: make(), PolySynth: make(), Synth: make(), MembraneSynth: make(), NoiseSynth: make(), MonoSynth: make(), Filter: make(), Part: make(), Sampler: make(), Destination: make(), context: make() }
})

class Observer { observe() {} unobserve() {} disconnect() {} takeRecords() { return [] } }
globalThis.ResizeObserver = Observer
globalThis.IntersectionObserver = Observer
window.matchMedia = window.matchMedia || ((q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false }))
window.scrollTo = () => {}
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView || function () {}
HTMLCanvasElement.prototype.getContext = function () { return audioNode() }
URL.createObjectURL = URL.createObjectURL || (() => 'blob:test')
URL.revokeObjectURL = URL.revokeObjectURL || (() => {})
HTMLMediaElement.prototype.play = function () { return Promise.resolve() }
HTMLMediaElement.prototype.pause = function () {}
HTMLMediaElement.prototype.load = function () {}
globalThis.MediaRecorder = class { constructor() { this.state = 'inactive' } start() { this.state = 'recording' } stop() { this.state = 'inactive' } addEventListener() {} static isTypeSupported() { return true } }
Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.reject(new Error('no mic in tests')), enumerateDevices: () => Promise.resolve([]) } })
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(performance.now()), 16)
globalThis.cancelAnimationFrame = (id) => clearTimeout(id)

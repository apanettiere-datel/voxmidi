// A pretend two-input audio interface (like a Scarlett 2i2) for the browser
// tests. It replaces the browser's microphone with a stereo input whose two
// channels carry known signals:
//   { left: 220, right: 660 }   steady tones (Hz) on input 1 and input 2
//   { left: 'loopback' }        input 1 hears everything the app plays, as if
//                               a cable ran from the headphone jack to input 1
//   { deny: true }              the user refused microphone access
// window.__fakeIface.unplug() ends the input, like pulling the USB cable.
export async function fakeInterface(page, opts = {}) {
  await page.addInitScript((o) => {
    const outs = new WeakMap() // context -> nodes connected to the speakers
    const taps = new WeakMap() // context -> loopback tap
    const connect = AudioNode.prototype.connect
    AudioNode.prototype.connect = function (target, ...rest) {
      const r = connect.call(this, target, ...rest)
      if (target instanceof AudioDestinationNode) {
        const ctx = this.context
        if (!outs.has(ctx)) outs.set(ctx, new Set())
        outs.get(ctx).add(this)
        const tap = taps.get(ctx)
        if (tap) connect.call(this, tap)
      }
      return r
    }
    const device = { deviceId: 'fake-2i2', groupId: 'fake', kind: 'audioinput', label: 'Scarlett 2i2 USB (fake)', toJSON() { return this } }
    const output = { deviceId: 'fake-2i2-out', groupId: 'fake', kind: 'audiooutput', label: 'Scarlett 2i2 USB (fake)', toJSON() { return this } }
    // Safari's engine in the test runner may have no media devices at all
    let md = navigator.mediaDevices
    if (!md) {
      md = new EventTarget()
      Object.defineProperty(navigator, 'mediaDevices', { value: md, configurable: true })
    }
    const define = (name, fn) => {
      try { Object.defineProperty(md, name, { value: fn, configurable: true, writable: true }) } catch { md[name] = fn }
    }
    define('enumerateDevices', async () => [device, output])
    define('getUserMedia', async (constraints) => {
      if (o.deny) throw new DOMException('Permission denied', 'NotAllowedError')
      if (!constraints?.audio) throw new DOMException('Only audio here', 'NotSupportedError')
      // The studio's own audio engine where the page has one (so loopback can
      // hear it), else a context of our own, as on the riff and drum pages
      const ctx = window.__voxmidi?.engine.context() || (window.__fakeCtx ||= new AudioContext())
      const dest = ctx.createMediaStreamDestination()
      dest.channelCount = 2
      dest.channelCountMode = 'explicit'
      dest.channelInterpretation = 'discrete'
      const merger = ctx.createChannelMerger(2)
      merger.connect(dest)
      const side = (what, ch) => {
        if (what === 'loopback') {
          const tap = ctx.createGain()
          taps.set(ctx, tap)
          for (const n of outs.get(ctx) || []) connect.call(n, tap)
          connect.call(tap, merger, 0, ch)
        } else if (typeof what === 'number') {
          const osc = ctx.createOscillator(), g = ctx.createGain()
          osc.frequency.value = what
          g.gain.value = o.level ?? 0.3
          osc.connect(g); g.connect(merger, 0, ch); osc.start()
        }
      }
      side(o.left, 0)
      side(o.right, 1)
      const stream = dest.stream
      const track = stream.getAudioTracks()[0]
      const settings = track.getSettings.bind(track)
      track.getSettings = () => ({ ...settings(), channelCount: 2, deviceId: device.deviceId, sampleRate: ctx.sampleRate })
      window.__fakeIface = {
        unplug() { track.stop(); track.dispatchEvent(new Event('ended')) },
        stream,
      }
      return stream
    })
  }, opts)
}

// Main frequency (Hz) of a recorded clip's channel, by counting zero crossings
export async function clipInfo(page, takeId) {
  return page.evaluate((id) => {
    const buf = window.__voxmidi.engine.takes.get(id)
    if (!buf) return null
    const hz = (c) => {
      const d = buf.getChannelData(c)
      let n = 0
      for (let i = 1; i < d.length; i++) if ((d[i - 1] < 0) !== (d[i] < 0)) n++
      return Math.round(n / 2 / buf.duration)
    }
    return { channels: buf.numberOfChannels, duration: buf.duration, hz: Array.from({ length: buf.numberOfChannels }, (_, c) => hz(c)) }
  }, takeId)
}

// Times (seconds from the start of the clip) where clicks begin
export async function clickTimes(page, takeId, threshold = 0.02) {
  return page.evaluate(([id, th]) => {
    const buf = window.__voxmidi.engine.takes.get(id)
    const d = buf.getChannelData(0)
    const out = []
    let quietUntil = 0
    for (let i = 0; i < d.length; i++) {
      if (i < quietUntil) continue
      if (Math.abs(d[i]) > th) { out.push(i / buf.sampleRate); quietUntil = i + Math.round(buf.sampleRate * 0.1) }
    }
    return out
  }, [takeId, threshold])
}

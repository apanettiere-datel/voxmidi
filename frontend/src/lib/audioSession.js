// iPhone Safari (17 and later) has navigator.audioSession. Without it, Web
// Audio is silenced by the ring/silent switch, and while the mic is open the
// sound goes to the quiet earpiece. 'playback' makes playback ignore the silent
// switch like a music app; 'play-and-record' is needed while a mic is open.
let mics = 0

export function setAudioSession(type) {
  try {
    const s = typeof navigator !== 'undefined' ? navigator.audioSession : null
    if (s && s.type !== type) s.type = type
  } catch {
    // older browsers: nothing to do
  }
}

export function micOn() {
  mics += 1
  setAudioSession('play-and-record')
}

export function micOff() {
  mics = Math.max(0, mics - 1)
  if (!mics) setAudioSession('playback')
}

// Called before playback: keeps a recording session if a mic is open
export function playbackOn() {
  if (!mics) setAudioSession('playback')
}

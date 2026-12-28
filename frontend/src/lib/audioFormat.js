// Recording formats differ by browser: Chrome and Firefox record WebM/Opus,
// iPhone and Mac Safari record MP4/AAC. Pick what this browser can record,
// and name uploads after what they really are, because the backend goes by
// the file extension.

const CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac', 'audio/ogg;codecs=opus']

export function pickRecorderType(MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null) {
  if (!MR?.isTypeSupported) return ''
  return CANDIDATES.find((t) => MR.isTypeSupported(t)) || ''
}

export function extFor(type = '') {
  const t = type.toLowerCase()
  if (t.includes('webm')) return 'webm'
  if (t.includes('mp4') || t.includes('m4a') || t.includes('aac')) return 'm4a'
  if (t.includes('ogg')) return 'ogg'
  if (t.includes('wav')) return 'wav'
  if (t.includes('mpeg') || t.includes('mp3')) return 'mp3'
  return 'webm'
}

// "riff" + an iPhone recording -> "riff.m4a". A File keeps its own name.
export function fileName(blob, base) {
  if (blob?.name) return blob.name
  return `${base}.${extFor(blob?.type)}`
}

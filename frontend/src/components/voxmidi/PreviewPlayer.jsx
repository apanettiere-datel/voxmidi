// Plays a server-rendered audio preview of a MIDI result. preload="none" means
// nothing is rendered or downloaded until someone presses play.
export default function PreviewPlayer({ src, label = 'Preview' }) {
  if (!src) return null
  return (
    <div className="flex items-center gap-2 min-w-0">
      <span className="text-xs text-faint shrink-0">{label}</span>
      <audio controls preload="none" src={src} className="h-8 w-full min-w-0 max-w-sm" aria-label={label} />
    </div>
  )
}

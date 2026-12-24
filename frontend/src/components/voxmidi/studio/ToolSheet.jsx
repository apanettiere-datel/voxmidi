import { useEffect } from 'react'
import { XMarkIcon } from '@heroicons/react/20/solid'
import useNarrow from '@/lib/useNarrow'

// A studio tool panel. On wide screens it sits under the timeline, capped in
// height. On phones it slides up over the timeline as a sheet with its own
// close button, so the panel gets the whole screen width and most of its
// height instead of squeezing the timeline to one row.
export default function ToolSheet({ title, onClose, children }) {
  const narrow = useNarrow()
  useEffect(() => {
    if (!narrow) return
    const key = (e) => { if (e.key === 'Escape') onClose?.() }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [narrow, onClose])

  if (!narrow) {
    return <div className="flex-none max-h-[48vh] overflow-y-auto border-t border-line-strong">{children}</div>
  }
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end">
      <button type="button" aria-label={`Close ${title}`} className="absolute inset-0 bg-black/50" onClick={onClose} />
      <section
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="relative flex flex-col max-h-[85dvh] rounded-t-2xl border-t border-line-strong bg-panel shadow-2xl animate-[sheet-up_.18s_ease-out]"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="flex-none flex items-center gap-2 px-4 pt-2.5 pb-2 border-b border-line">
          <span className="absolute left-1/2 top-1.5 -translate-x-1/2 h-1 w-10 rounded-full bg-zinc-600" aria-hidden="true" />
          <span className="mt-1.5 text-sm font-semibold text-primary">{title}</span>
          <div className="flex-1" />
          <button type="button" onClick={onClose} aria-label="Close" className="mt-1.5 inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-sunken hover:text-primary">
            <XMarkIcon className="size-5" />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain">{children}</div>
      </section>
    </div>
  )
}

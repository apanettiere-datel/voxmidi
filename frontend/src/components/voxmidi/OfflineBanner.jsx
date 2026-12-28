import { useEffect, useState } from 'react'
import { watchServer } from '../../lib/serverStatus'

// A slim notice at the top of the window while the studio computer is off.
// It never covers the controls: only its own button takes clicks.
export default function OfflineBanner() {
  const [up, setUp] = useState(true)
  const [hidden, setHidden] = useState(false)

  useEffect(() => watchServer((isUp) => {
    setUp(isUp)
    if (isUp) setHidden(false)
  }), [])

  if (up || hidden) return null
  return (
    <div className="pointer-events-none fixed inset-x-0 top-0 z-50 flex justify-center p-2">
      <div
        role="status"
        data-testid="offline-banner"
        className="pointer-events-auto flex max-w-xl items-center gap-3 rounded-lg bg-amber-100 px-3 py-2 text-sm text-amber-900 shadow ring-1 ring-amber-300 dark:bg-amber-900/90 dark:text-amber-50 dark:ring-amber-700"
      >
        <span>
          VoxMIDI's studio computer is offline right now. You can look around, but making, saving and the Library come back once it's on.
        </span>
        <button type="button" onClick={() => setHidden(true)} className="shrink-0 rounded px-2 py-1 font-medium hover:bg-amber-200 dark:hover:bg-amber-800">
          Hide
        </button>
      </div>
    </div>
  )
}

import clsx from 'clsx'
import { useStudio } from '@/lib/studio/StudioContext'

// Studio messages for pages that sit outside the editor frame, like Record and
// audio settings, which have no transport bar to show them in
export default function PageToast() {
  const { toastMsg } = useStudio()
  return (
    <div aria-live="polite" role="status"
      className={clsx('fixed bottom-4 left-1/2 -translate-x-1/2 z-50 max-w-[90vw] rounded-md bg-accent-surface px-3 py-1.5 text-sm font-medium text-accent-text shadow-lg text-center pointer-events-none transition-opacity',
        toastMsg ? 'opacity-100' : 'opacity-0')}>
      {toastMsg || ''}
    </div>
  )
}

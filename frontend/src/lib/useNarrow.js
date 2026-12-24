import { useEffect, useState } from 'react'

// True on phone-width screens (below Tailwind's sm breakpoint).
export default function useNarrow(query = '(max-width: 639px)') {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches)
  useEffect(() => {
    const m = window.matchMedia?.(query)
    if (!m) return
    const on = () => setNarrow(m.matches)
    m.addEventListener?.('change', on)
    return () => m.removeEventListener?.('change', on)
  }, [query])
  return narrow
}

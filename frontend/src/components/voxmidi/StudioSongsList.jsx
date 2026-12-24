import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useStudio } from '@/lib/studio/StudioContext'

// The songs saved from the studio, so the Library shows everything in one place.
export default function StudioSongsList() {
  const studio = useStudio()
  const { listSongs, loadSong, toast } = studio || {}
  const navigate = useNavigate()
  const [songs, setSongs] = useState(null)
  const [opening, setOpening] = useState(null)
  const [error, setError] = useState(null)

  useEffect(() => { listSongs?.().then((s) => setSongs(s || [])).catch(() => setSongs([])) }, [listSongs])

  async function open(id) {
    setOpening(id)
    setError(null)
    try {
      const d = await loadSong(id)
      toast?.(`Opened "${d.name || 'song'}"`)
      navigate('/song')
    } catch (e) {
      setError(`Couldn't open the song: ${e.message}`)
    } finally {
      setOpening(null)
    }
  }

  if (!songs?.length) return null
  return (
    <section className="space-y-2" aria-label="Studio songs">
      <h2 className="text-sm font-semibold text-primary">Studio songs <span className="font-normal text-faint">({songs.length})</span></h2>
      {error && <p className="text-xs text-[var(--danger-text)]">{error}</p>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {songs.map((s) => (
          <button key={s.id} type="button" onClick={() => open(s.id)} disabled={opening === s.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3 text-left hover:border-accent disabled:opacity-60 transition">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-primary">{s.name}</span>
              <span className="block text-xs text-faint">
                {s.tempo ? `${s.tempo} BPM · ` : ''}{s.updated_at ? new Date(s.updated_at).toLocaleDateString() : ''}
              </span>
            </span>
            <span className="shrink-0 text-xs font-medium text-accent-text">{opening === s.id ? 'Opening...' : 'Open'}</span>
          </button>
        ))}
      </div>
    </section>
  )
}

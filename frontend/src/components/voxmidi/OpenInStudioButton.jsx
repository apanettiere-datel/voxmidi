import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { QueueListIcon } from '@heroicons/react/20/solid'
import { useAuthFetch } from '@/lib/authFetch'
import { useStudio } from '@/lib/studio/StudioContext'
import { projectFromMidiUrl } from '@/lib/studio/importMidi'

// Opens a MIDI result from any tool as an editable song in the studio.
export default function OpenInStudioButton({ midiUrl, tempo, keyName, name, prompt, className, label = 'Open in the studio' }) {
  const authFetch = useAuthFetch()
  const navigate = useNavigate()
  const studio = useStudio() // null on pages outside the studio, like a shared link
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  if (!midiUrl || !studio) return null
  const { project, importProject, toast } = studio

  async function open() {
    if (project && !project.dbId && !window.confirm('Replace the song that is open in the studio? Save it from the song menu first if you want to keep it.')) return
    setBusy(true)
    setError(null)
    try {
      const p = await projectFromMidiUrl(midiUrl, authFetch, {
        tempo: tempo > 0 ? tempo : undefined,
        key: keyName && keyName !== 'Unknown' ? toKey(keyName) : null,
        name: name || 'Imported song',
        prompt: prompt || '',
      })
      importProject(p)
      toast?.(`Opened ${p.name} in the studio`)
      navigate('/song')
    } catch (e) {
      setError(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="inline-flex flex-col">
      <button type="button" onClick={open} disabled={busy}
        className={className || 'inline-flex items-center gap-1.5 rounded-lg border border-accent px-3 py-1.5 text-sm font-medium text-accent-text hover:bg-accent-surface disabled:opacity-50 transition'}>
        <QueueListIcon className="size-4 shrink-0" />
        {busy ? 'Opening...' : label}
      </button>
      {error && <span className="mt-1 text-xs text-[var(--danger-text)]">{error}</span>}
    </span>
  )
}

// "Am" -> "A minor", "C" -> "C major"; full names pass through
function toKey(k) {
  if (/major|minor/.test(k)) return k
  return k.endsWith('m') ? `${k.slice(0, -1)} minor` : `${k} major`
}

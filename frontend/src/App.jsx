import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { MusicalNoteIcon, MicrophoneIcon, FolderIcon, Cog6ToothIcon, WrenchScrewdriverIcon, BoltIcon, Squares2X2Icon, SparklesIcon, QueueListIcon, PaintBrushIcon } from '@heroicons/react/20/solid'
import { SidebarLayout } from '@/components/catalyst/sidebar-layout'
import { Sidebar, SidebarBody, SidebarFooter, SidebarHeader, SidebarHeading, SidebarItem, SidebarLabel, SidebarSection } from '@/components/catalyst/sidebar'
import { Navbar, NavbarSpacer } from '@/components/catalyst/navbar'
import { SignedIn, SignedOut, RedirectToSignIn, UserButton, useUser, useClerk } from '@clerk/clerk-react'
import { useCallback, lazy, Suspense } from 'react'
import { useNavigate } from 'react-router-dom'

const GeneratePage = lazy(() => import('@/pages/GeneratePage'))
const JamPage = lazy(() => import('@/pages/JamPage'))
const DrumGridPage = lazy(() => import('@/pages/DrumGridPage'))
const MidiWorkshopPage = lazy(() => import('@/pages/MidiWorkshopPage'))
const LibraryPage = lazy(() => import('@/pages/LibraryPage'))
const SettingsPage = lazy(() => import('@/pages/SettingsPage'))
const AudioSettingsPage = lazy(() => import('@/pages/AudioSettingsPage'))
const SignInPage = lazy(() => import('@/pages/SignInPage'))
const SignUpPage = lazy(() => import('@/pages/SignUpPage'))
const SharePage = lazy(() => import('@/pages/SharePage'))
import DescribePage from '@/pages/studio/DescribePage'
const SongPage = lazy(() => import('@/pages/studio/SongPage'))
const StudioDrumsPage = lazy(() => import('@/pages/studio/StudioDrumsPage'))
const PianoRollPage = lazy(() => import('@/pages/studio/PianoRollPage'))
const RecordPage = lazy(() => import('@/pages/studio/RecordPage'))
const RiffPage = lazy(() => import('@/pages/studio/RiffPage'))
const TapPage = lazy(() => import('@/pages/studio/TapPage'))
import PlanCard from '@/components/voxmidi/studio/PlanCard'
import { StudioProvider, useStudio } from '@/lib/studio/StudioContext'
import { totalBars } from '@/lib/studio/project'
import { JobsNotificationBar } from '@/lib/JobsContext'
import OfflineBanner from '@/components/voxmidi/OfflineBanner'

const CLERK_KEY = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY

const startNav = [
  { name: 'Describe a beat', href: '/describe', icon: SparklesIcon, hint: 'Start a new song from a few words' },
  { name: 'Record a riff', href: '/record', icon: MicrophoneIcon, hint: 'Start a new song from your playing' },
  { name: 'Tap a groove', href: '/tap', icon: Squares2X2Icon, hint: 'Start a new song from a tapped rhythm' },
]

const songNav = [
  { name: 'Song', href: '/song', icon: QueueListIcon, exact: true, hint: 'The timeline: arrange sections and tracks' },
  { name: 'Drum editor', href: '/song/drums', icon: Squares2X2Icon, hint: "Edit this song's drum pattern" },
  { name: 'Piano roll', href: '/song/roll', icon: MusicalNoteIcon, hint: "Edit any track's notes" },
  { name: 'From a riff', href: '/riff', icon: PaintBrushIcon, hint: 'Bring a recorded riff into this song' },
]

const navigation = [
  { name: 'Song Generator', href: '/generate', icon: MusicalNoteIcon, hint: 'A finished song from words and lyrics (MiniMax, counts one song)' },
  { name: 'Jam', href: '/jam', icon: BoltIcon, hint: 'Quick jam: AI parts layered around one recording' },
  { name: 'Beatbox drums', href: '/drums', icon: Squares2X2Icon, hint: 'Beatbox or tap into a drum pattern' },
  { name: 'MIDI Workshop', href: '/midi', icon: WrenchScrewdriverIcon, hint: 'Turn audio into MIDI and tinker with it' },
]

const appNav = [
  { name: 'Library', href: '/library', icon: FolderIcon, hint: "Everything you've made" },
  { name: 'Settings', href: '/settings', icon: Cog6ToothIcon },
]

// Only safe to call useUser()/useClerk() when ClerkProvider is in tree
function ClerkSidebarFooter() {
  const { user } = useUser()
  const { signOut } = useClerk()
  const navigate = useNavigate()

  const handleSignOut = useCallback(async () => {
    await signOut()
    navigate('/sign-in')
  }, [signOut, navigate])

  if (!user) return null

  const displayName = user.firstName || user.emailAddresses?.[0]?.emailAddress || 'Account'

  return (
    <SidebarFooter>
      <SidebarSection>
        <div className="flex items-center gap-2 px-2 py-2">
          <UserButton afterSignOutUrl="/sign-in" />
          <span className="text-sm text-zinc-700 dark:text-zinc-300 truncate flex-1 min-w-0">
            {displayName}
          </span>
        </div>
        <button
          onClick={handleSignOut}
          className="w-full mt-1 rounded-lg px-3 py-1.5 text-xs font-medium text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800 hover:text-red-600 dark:hover:text-red-400 transition text-left"
        >
          Sign out
        </button>
      </SidebarSection>
    </SidebarFooter>
  )
}

function NavItems({ items, pathname }) {
  return items.map((item) => {
    const isCurrent = item.exact ? pathname === item.href : pathname.startsWith(item.href)
    return (
      <SidebarItem key={item.name} href={item.href} current={isCurrent} title={item.hint}>
        <item.icon data-slot="icon" />
        <SidebarLabel>{item.name}</SidebarLabel>
        {item.tag && <span className="ml-auto font-mono tabular-nums text-xs text-zinc-400 dark:text-zinc-500">{item.tag}</span>}
      </SidebarItem>
    )
  })
}

function AppLayout({ children }) {
  const location = useLocation()
  const { project } = useStudio()
  const song = project && songNav.map((n) => (n.href === '/song' ? { ...n, tag: `${totalBars(project.sections)} bars` } : n))

  // The studio is its own workspace: the editor screens take the whole window,
  // GarageBand-style, with their own transport header instead of the app sidebar.
  if (location.pathname.startsWith('/song')) {
    return <main className="h-svh bg-canvas">{children}</main>
  }

  return (
    <SidebarLayout
      sidebar={
        <Sidebar>
          <SidebarHeader>
            <SidebarItem href="/">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-strong shrink-0">
                <MusicalNoteIcon className="h-5 w-5 text-white" />
              </div>
              <SidebarLabel className="font-display text-[15px] font-bold tracking-tight">VoxMIDI</SidebarLabel>
            </SidebarItem>
          </SidebarHeader>
          <SidebarBody>
            <SidebarSection>
              <SidebarHeading>Start something</SidebarHeading>
              <NavItems items={startNav} pathname={location.pathname} />
            </SidebarSection>
            {song && (
              <SidebarSection>
                <SidebarHeading className="truncate">{project.name}</SidebarHeading>
                <NavItems items={song} pathname={location.pathname} />
              </SidebarSection>
            )}
            <SidebarSection>
              <SidebarHeading>Tools</SidebarHeading>
              <NavItems items={navigation} pathname={location.pathname} />
            </SidebarSection>
            <SidebarSection>
              <NavItems items={appNav} pathname={location.pathname} />
            </SidebarSection>
          </SidebarBody>
          <PlanCard />
          {CLERK_KEY && <ClerkSidebarFooter />}
        </Sidebar>
      }
      navbar={<Navbar><NavbarSpacer /></Navbar>}
    >
      {children}
    </SidebarLayout>
  )
}

function AppRoutes() {
  return (
    <StudioProvider>
      <AppLayout>
        <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/" element={<Navigate to="/describe" replace />} />
          <Route path="/generate" element={<GeneratePage />} />
          <Route path="/jam" element={<JamPage />} />
          <Route path="/drums" element={<DrumGridPage />} />
          <Route path="/midi" element={<MidiWorkshopPage />} />
          <Route path="/library" element={<LibraryPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/audio" element={<AudioSettingsPage />} />
          <Route path="/describe" element={<DescribePage />} />
          <Route path="/song" element={<SongPage />} />
          <Route path="/song/drums" element={<StudioDrumsPage />} />
          <Route path="/song/roll" element={<PianoRollPage />} />
          <Route path="/record" element={<RecordPage />} />
          <Route path="/riff" element={<RiffPage />} />
          <Route path="/tap" element={<TapPage />} />
        </Routes>
        </Suspense>
      </AppLayout>
    </StudioProvider>
  )
}

// Shown for the moment a page's code is loading (pages load on first visit)
function PageLoading() {
  return <div className="p-8 text-sm text-faint" role="status">Loading...</div>
}

export default function App() {
  if (!CLERK_KEY) {
    return (
      <Suspense fallback={<PageLoading />}>
        <Routes>
          <Route path="/share/:jobId" element={<SharePage />} />
          <Route path="/*" element={<AppRoutes />} />
        </Routes>
        <JobsNotificationBar />
        <OfflineBanner />
      </Suspense>
    )
  }

  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
        <Route path="/sign-in/*" element={<SignInPage />} />
        <Route path="/sign-up/*" element={<SignUpPage />} />
        <Route path="/share/:jobId" element={<SharePage />} />
        <Route
          path="/*"
          element={
            <>
              <SignedIn>
                <AppRoutes />
              </SignedIn>
              <SignedOut>
                <RedirectToSignIn />
              </SignedOut>
            </>
          }
        />
      </Routes>
      <JobsNotificationBar />
      <OfflineBanner />
    </Suspense>
  )
}

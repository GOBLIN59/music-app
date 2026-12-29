import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowDownToLine,
  Cloud,
  Download,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Upload,
} from 'lucide-react'
import { exportBackup, readBackup, restoreBackup } from './backup'
import type { Library } from './library'
import { size } from './model'
import { storageStats } from './storage'
import { Modal, type GuideName } from './shared'

type Props = {
  library: Library
  close: () => void
  connect: () => void
  guide: (name: GuideName) => void
  downloads: () => void
  exit: () => void
  leave: () => void
}

function Storage({ library: lib, downloads }: { library: Library; downloads: () => void }) {
  const manager = lib.downloads
  // Changes when a download starts, finishes or is removed, not on every progress event.
  const revision = useSyncExternalStore(manager.subscribe, () =>
    [...manager.jobs.values()].map((job) => job.id + job.state).join(),
  )
  const version = useSyncExternalStore(lib.subscribe, lib.snapshot)
  const [stats, setStats] = useState<Awaited<ReturnType<typeof storageStats>>>()
  useEffect(() => {
    let current = true
    void storageStats(lib).then((next) => current && setStats(next))
    return () => {
      current = false
    }
  }, [lib, revision, version])
  if (!stats) return null
  const rows: [string, string][] = [
    [
      lib.local ? 'Imported music' : 'Downloaded music',
      stats.savedTracks +
        (stats.savedTracks === 1 ? ' song, ' : ' songs, ') +
        size(stats.savedBytes),
    ],
  ]
  if (stats.partialBytes || stats.remainingBytes)
    rows.push([
      'Unfinished downloads',
      size(stats.partialBytes) + ' saved, ' + size(stats.remainingBytes) + ' to go',
    ])
  if (stats.usage != null) rows.push(['Browser’s usage estimate', size(stats.usage)])
  if (stats.available != null) rows.push(['Space the browser allows', size(stats.available)])
  if (stats.persistent != null)
    rows.push(['Protected from cleanup', stats.persistent ? 'Yes' : 'Not guaranteed'])
  return (
    <section className="settings-group" aria-label="Storage">
      <h3>Storage</h3>
      <dl className="stats">
        {rows.map(([term, value]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {!lib.local && (
        <div className="menu">
          <button onClick={downloads}>
            <ArrowDownToLine />
            Manage downloads
          </button>
        </div>
      )}
    </section>
  )
}

const counts = (favorites: number, playlists: number) =>
  favorites +
  (favorites === 1 ? ' favorite and ' : ' favorites and ') +
  playlists +
  (playlists === 1 ? ' playlist' : ' playlists')

function message(error: unknown) {
  if (error instanceof SyntaxError) return 'That file isn’t an Auren backup.'
  return error instanceof Error ? error.message : 'Something went wrong. Try again.'
}

async function save(blob: Blob) {
  const name = 'auren-collection-' + new Date().toISOString().slice(0, 10) + '.json'
  const file = new File([blob], name, { type: blob.type })
  // The share sheet is the dependable way to save a file from an installed iPhone app.
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] })
      return 'Backup shared.'
    } catch (e) {
      if ((e as Error).name === 'AbortError') return ''
    }
  }
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
  return 'Backup saved to your downloads.'
}

function Backup({ library: lib }: { library: Library }) {
  const picker = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<{ file: File; favorites: number; playlists: number }>()
  const [replacing, setReplacing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ error?: boolean; text: string }>()
  async function run(work: () => Promise<string>) {
    setBusy(true)
    setResult(undefined)
    try {
      setResult({ text: await work() })
    } catch (e) {
      setResult({ error: true, text: message(e) })
    }
    setBusy(false)
  }
  const restore = (mode: 'merge' | 'replace') =>
    run(async () => {
      await restoreBackup(lib, preview!.file, mode)
      setPreview(undefined)
      setReplacing(false)
      return 'Favorites and playlists restored.'
    })
  const cancel = () => {
    setPreview(undefined)
    setReplacing(false)
  }
  return (
    <section className="settings-group" aria-label="Backup">
      <h3>Favorites and playlists</h3>
      <p className="detail">
        A backup is a private file that holds your favorites and playlists, not your music.
      </p>
      {preview ? (
        <div className="restore">
          <p>This backup has {counts(preview.favorites, preview.playlists)}.</p>
          {replacing ? (
            <>
              <p className="detail">
                Replacing removes the favorites and playlists you have now. This can’t be undone.
              </p>
              <button className="primary danger" disabled={busy} onClick={() => restore('replace')}>
                Replace now
              </button>
            </>
          ) : (
            <>
              <button className="primary" disabled={busy} onClick={() => restore('merge')}>
                Add to what’s here
              </button>
              <button className="secondary" disabled={busy} onClick={() => setReplacing(true)}>
                Replace instead
              </button>
            </>
          )}
          <button className="secondary" disabled={busy} onClick={cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <div className="menu">
          <button disabled={busy} onClick={() => run(async () => save(await exportBackup(lib)))}>
            <Download />
            Back up
          </button>
          <button disabled={busy} onClick={() => picker.current?.click()}>
            <Upload />
            Restore from a backup
          </button>
        </div>
      )}
      <input
        hidden
        type="file"
        ref={picker}
        aria-label="Backup file"
        accept=".json,application/json"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (!file) return
          void run(async () => {
            const data = await readBackup(lib, file)
            setPreview({
              file,
              favorites: data.favorites.length,
              playlists: data.playlists.length,
            })
            return ''
          })
        }}
      />
      {result?.text && (
        <p className={result.error ? 'auth-error' : 'detail'} role="status">
          {result.text}
        </p>
      )}
    </section>
  )
}

export function SettingsSheet({
  library: lib,
  close,
  connect,
  guide,
  downloads,
  exit,
  leave,
}: Props) {
  useSyncExternalStore(lib.subscribe, lib.snapshot)
  useSyncExternalStore(lib.drive.subscribe, lib.drive.snapshot)
  const { email, online, connected, checking } = lib.drive
  const { lastSync } = lib.prefs
  const state = !online
    ? 'Offline. Auren will check again when you reconnect.'
    : checking
      ? 'Checking Drive…'
      : lib.syncStatus ||
        (lastSync ? 'Last synced ' + new Date(lastSync).toLocaleString() : 'Waiting for first sync')
  return (
    <Modal title="Settings" close={close}>
      <section className="settings-group" aria-label="Library source">
        <h3 className="truncate">
          {lib.local ? 'On this device' : connected ? email : 'Drive disconnected'}
        </h3>
        <p className="detail">{lib.local ? 'Imported files stay in this browser.' : state}</p>
        {!lib.local && (
          <p className="detail">
            Auren checks for new music when you open or return to it, and every 15 minutes while it
            stays on screen.
          </p>
        )}
        <div className="menu">
          {!lib.local && connected && (
            <button disabled={!online || checking || !!lib.syncStatus} onClick={lib.drive.refresh}>
              <RefreshCw />
              Sync now
            </button>
          )}
          <button onClick={connect}>
            <Cloud />
            {lib.local ? 'Connect Google Drive' : 'Reconnect Google Drive'}
          </button>
        </div>
      </section>
      <Storage library={lib} downloads={downloads} />
      <Backup library={lib} />
      <div className="menu settings-group">
        <button onClick={() => guide('privacy')}>
          <ShieldCheck />
          Your privacy
        </button>
        <button onClick={() => guide('install')}>
          <Smartphone />
          Install app
        </button>
        {lib.local && (
          <button onClick={leave}>
            <LogOut />
            Back to welcome
          </button>
        )}
        <button onClick={exit}>
          <Trash2 />
          {lib.local ? 'Clear local library' : 'Sign out and clear this device'}
        </button>
      </div>
    </Modal>
  )
}

import { DriveSync } from './drive-sync'
import { DownloadManager, parts, type DownloadJob } from './downloads'
import { Observable } from './observable'
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { checksum, fromFile, scan, sameVersion, type Preferences, type Track } from './model'

export interface Schema extends DBSchema {
  tracks: { key: string; value: Track }
  audio: { key: string | [string, number]; value: ArrayBuffer }
  settings: { key: string | ['download', string]; value: Preferences | DownloadJob }
}
export async function database(scope: string) {
  return openDB<Schema>('auren-' + scope, 1, {
    upgrade(db) {
      db.createObjectStore('tracks', { keyPath: 'id' })
      db.createObjectStore('audio')
      db.createObjectStore('settings')
    },
  })
}

export class Library extends Observable {
  tracks = new Map<string, Track>()
  prefs: Preferences = { favorites: [], playlists: [] }
  saved = Promise.resolve(true)
  syncStatus = ''
  error = ''
  note = ''
  readonly drive = new DriveSync(this)
  downloads!: DownloadManager
  private controller = new AbortController()
  private tagController = new AbortController()
  // A tag read and a full download can finish while a scan is in flight.
  // Serialize only the short IndexedDB commits, never the network requests.
  private writing = Promise.resolve()
  commit(work: () => Promise<void>) {
    const done = this.writing.then(() => {
      this.signal.throwIfAborted()
      return work()
    })
    this.writing = done.catch(() => {})
    return done
  }
  private channel?: BroadcastChannel
  private timer?: number
  private db!: IDBPDatabase<Schema>
  constructor(readonly scope: string) {
    super()
  }
  get local() {
    return this.scope === 'local'
  }
  get signal() {
    return this.controller.signal
  }

  async load() {
    this.db = await database(this.scope)
    const [tracks, prefs] = await Promise.all([
      this.db.getAll('tracks'),
      this.db.get('settings', 'prefs'),
    ])
    this.tracks = new Map(tracks.map((t) => [t.id, t]))
    if (prefs && 'favorites' in prefs) this.prefs = prefs
    if (typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel('auren-prefs-' + this.scope)
      this.channel.onmessage = async () => {
        await this.saved
        if (this.signal.aborted) return
        const before = this.prefs
        const prefs = await this.db.get('settings', 'prefs')
        if (before === this.prefs && prefs && 'favorites' in prefs && !this.signal.aborted) {
          this.prefs = prefs
          this.changed()
        }
      }
    }
    this.downloads = new DownloadManager(this, this.db)
    if (!this.local) {
      await this.reconcileDownloads()
      await this.downloads.restore()
    }
    this.changed()
  }
  // A stale flag can survive missing storage. Never read every audio file on startup.
  private async reconcileDownloads() {
    const saved = [...this.tracks.values()].filter((t) => t.offline)
    if (!saved.length) return
    const keys = new Set(await this.db.getAllKeys('audio'))
    const missing = saved.filter((t) => !keys.has(t.id))
    if (!missing.length) return
    const tx = this.db.transaction(['tracks', 'audio'], 'readwrite')
    await Promise.all([
      tx.done,
      ...missing.map(async ({ id }) => {
        const tracks = tx.objectStore('tracks')
        const current = await tracks.get(id)
        if (!current?.offline || (await tx.objectStore('audio').count(id))) return
        const updated = { ...current, offline: false }
        await tracks.put(updated)
        this.tracks.set(id, updated)
      }),
    ])
  }
  async clear() {
    this.controller.abort()
    this.downloads?.stop()
    this.tagController.abort()
    await this.writing
    const tx = this.db.transaction(['tracks', 'audio', 'settings'], 'readwrite')
    await Promise.all([
      tx.done,
      ...Array.from(tx.objectStoreNames, (store) => tx.objectStore(store).clear()),
    ])
    this.tracks.clear()
  }
  close() {
    this.controller.abort()
    this.downloads?.stop()
    this.tagController.abort()
    clearTimeout(this.timer)
    this.channel?.close()
    this.db?.close()
  }
  notify = (message: string) => {
    this.note = message
    this.changed()
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => {
      this.note = ''
      this.changed()
    }, 3200)
  }
  // Apply the same edit optimistically and against the latest committed state across tabs.
  update(edit: (prefs: Preferences) => Partial<Preferences>) {
    if (this.signal.aborted) return
    const next = { ...this.prefs, ...edit(this.prefs) }
    this.prefs = next
    const write = async () => {
      const tx = this.db.transaction('settings', 'readwrite')
      const stored = await tx.store.get('prefs')
      const latest = stored && 'favorites' in stored ? stored : { favorites: [], playlists: [] }
      const result = { ...latest, ...edit(latest) }
      await Promise.all([tx.store.put(result, 'prefs'), tx.done])
      if (this.prefs === next) this.prefs = result
      if (!this.signal.aborted) this.channel?.postMessage('changed')
      this.changed()
      return true
    }
    this.saved = write().catch(async () => {
      if (this.signal.aborted) return false
      const stored = await this.db.get('settings', 'prefs').catch(() => undefined)
      if (this.prefs === next)
        this.prefs = stored && 'favorites' in stored ? stored : { favorites: [], playlists: [] }
      this.notify('Could not save changes. Check device storage.')
      return false
    })
  }
  favorite(id: string) {
    this.setFavorites([id], !this.prefs.favorites.includes(id))
  }
  setFavorites(ids: string[], add: boolean) {
    const selected = new Set(ids)
    const edit = ({ favorites }: Preferences) => {
      const existing = new Set(favorites)
      return {
        favorites: add
          ? [...[...selected].filter((id) => !existing.has(id)), ...favorites]
          : favorites.filter((id) => !selected.has(id)),
      }
    }
    const count = Math.abs(edit(this.prefs).favorites.length - this.prefs.favorites.length)
    if (count) this.update(edit)
    return count
  }
  removeFromPlaylist(playlistId: string, ids: string[]) {
    const selected = new Set(ids)
    this.update(({ playlists }) => ({
      playlists: playlists.map((pl) =>
        pl.id === playlistId ? { ...pl, songs: pl.songs.filter((id) => !selected.has(id)) } : pl,
      ),
    }))
  }
  createPlaylist(name: string, ids: string[] = []) {
    const playlist = { id: crypto.randomUUID(), name, songs: [...new Set(ids)] }
    this.update(({ playlists }) => ({ playlists: [playlist, ...playlists] }))
    return playlist
  }
  addToPlaylist(playlistId: string, ids: string[]) {
    const target = this.prefs.playlists.find((pl) => pl.id === playlistId)
    if (!target) return 0
    const additions = new Set(ids)
    for (const id of target.songs) additions.delete(id)
    if (!additions.size) return 0
    this.update(({ playlists }) => ({
      playlists: playlists.map((pl) => {
        if (pl.id !== playlistId) return pl
        const existing = new Set(pl.songs)
        return { ...pl, songs: [...pl.songs, ...[...additions].filter((id) => !existing.has(id))] }
      }),
    }))
    return additions.size
  }
  resolve(ids: string[]) {
    return ids.map((id) => this.tracks.get(id)).filter((t): t is Track => !!t)
  }
  async sync() {
    if (this.local || this.syncStatus || this.signal.aborted) return
    this.error = ''
    this.syncStatus = 'Looking for music…'
    this.tagController.abort()
    this.changed()
    try {
      const files = await scan(this.signal, (count) => {
        this.syncStatus = 'Found ' + count + ' songs…'
        this.changed()
      })
      // A rename can predate the first sync with checksums. Check the legacy bytes
      // only when size matches but the timestamp no longer identifies the file.
      const legacy = new Map<string, string>()
      for (const file of files) {
        const old = this.tracks.get(file.id)
        if (
          old?.offline &&
          !old.checksum &&
          file.checksum &&
          old.size === file.size &&
          old.modified !== file.modified
        ) {
          const bytes = await this.bytes(old.id)
          if (bytes) legacy.set(old.id, await checksum(bytes))
        }
      }
      await this.commit(async () => {
        // A different tab may have saved or removed audio during the scan.
        const tx = this.db.transaction(['tracks', 'audio', 'settings'], 'readwrite')
        const previous = new Map((await tx.objectStore('tracks').getAll()).map((t) => [t.id, t]))
        for (const [id, hash] of legacy) {
          const old = previous.get(id)
          if (old && !old.checksum && old.modified === this.tracks.get(id)?.modified)
            old.checksum = hash
        }
        const next = new Map(
          files.map(({ folder, ...f }) => [f.id, fromFile(f, folder, previous.get(f.id))]),
        )
        const writes: Promise<unknown>[] = []
        for (const [id, old] of previous) {
          const current = next.get(id)
          if (!current) writes.push(tx.objectStore('tracks').delete(id))
          if (old.offline && (!current || !sameVersion(old, current)))
            writes.push(tx.objectStore('audio').delete(id))
        }
        for (const t of next.values()) {
          const old = previous.get(t.id)
          if (
            !old ||
            !sameVersion(t, old) ||
            old.checksum !== t.checksum ||
            old.modified !== t.modified ||
            old.folder !== t.folder ||
            t.name !== old.name
          )
            writes.push(tx.objectStore('tracks').put(t))
        }
        const stale = this.downloads.stale(next)
        for (const id of stale) {
          writes.push(tx.objectStore('settings').delete(['download', id]))
          writes.push(tx.objectStore('audio').delete(parts(id)))
        }
        await Promise.all([...writes, tx.done])
        this.downloads.forget(stale)
        this.tracks = next
        this.update(() => ({ lastSync: Date.now() }))
      })
      this.signal.throwIfAborted()
      this.downloads.connected()
      this.tagController = new AbortController()
      void this.readTags(
        [...this.tracks.values()].filter((t) => !t.tagged && (t.tagFailures ?? 0) < 3),
        this.tagController.signal,
      ).catch(() => this.notify('Unable to load the metadata reader.'))
    } catch (e) {
      this.error =
        e instanceof TypeError || (e as Error).name === 'TimeoutError'
          ? 'Could not reach Drive. Your downloads are still available.'
          : (e as Error).message
    } finally {
      this.syncStatus = ''
      this.changed()
    }
  }
  private async readTags(tracks: Track[], signal: AbortSignal) {
    if (!tracks.length) return
    const { metadata } = await import('./metadata')
    for (const track of tracks) {
      if (signal.aborted || !navigator.onLine) return
      const tags = await metadata(track, signal).catch(() => null)
      if (signal.aborted || !navigator.onLine) return
      await this.commit(async () => {
        const tx = this.db.transaction('tracks', 'readwrite')
        const current = await tx.store.get(track.id)
        if (signal.aborted || !current || !sameVersion(current, track) || current.tagged) return
        const updated = tags
          ? { ...current, ...tags }
          : { ...current, tagFailures: (current.tagFailures || 0) + 1 }
        await Promise.all([tx.store.put(updated), tx.done])
        this.tracks.set(track.id, updated)
        if (tags) this.changed()
      })
    }
  }
  bytes(id: string) {
    return this.db.get('audio', id)
  }
  private async importFile(track: Track, bytes: ArrayBuffer) {
    return this.commit(async () => {
      if (bytes.byteLength !== track.size) throw new Error('Incomplete audio file.')
      const item = { ...track, offline: true }
      const tx = this.db.transaction(['tracks', 'audio'], 'readwrite')
      await Promise.all([
        tx.done,
        tx.objectStore('audio').put(bytes, item.id),
        tx.objectStore('tracks').put(item),
      ])
      this.tracks.set(item.id, item)
      this.changed()
    })
  }
  async removeDownloads(ids: string[]) {
    try {
      await this.commit(async () => {
        const tx = this.db.transaction(['tracks', 'audio'], 'readwrite')
        const tracks = tx.objectStore('tracks')
        const rows = await Promise.all([...new Set(ids)].map((id) => tracks.get(id)))
        const saved = rows.filter((t): t is Track => !!t?.offline)
        const writes: Promise<unknown>[] = []
        for (const t of saved) {
          writes.push(tx.objectStore('audio').delete(t.id))
          writes.push(this.local ? tracks.delete(t.id) : tracks.put({ ...t, offline: false }))
        }
        await Promise.all([tx.done, ...writes])
        for (const t of saved) {
          if (this.local) this.tracks.delete(t.id)
          else this.tracks.set(t.id, { ...t, offline: false })
        }
        this.downloads.forget(saved.map((t) => t.id))
        this.notify(
          this.local
            ? 'Removed from this device'
            : 'Removed ' + saved.length + (saved.length === 1 ? ' download' : ' downloads'),
        )
      })
    } catch {
      if (!this.signal.aborted) this.notify('Could not remove the saved copies. Try again.')
    }
  }
  async add(files: File[]) {
    if (!this.local || this.syncStatus) return
    const music = files.filter((f) => /\.(m4a|mp3)$/i.test(f.name) && f.size)
    if (!music.length) return this.notify('Choose MP3 or M4A files.')
    void navigator.storage?.persist?.().catch(() => false)
    try {
      this.syncStatus = 'Importing…'
      this.changed()
      const { metadata } = await import('./metadata')
      const failed: string[] = []
      let skipped = 0
      for (const file of music) {
        if (this.signal.aborted) return
        try {
          const bytes = await file.arrayBuffer()
          const hash = await checksum(bytes)
          const id = 'local-' + hash
          // Retain old IDs (including playlist references) for pre-checksum imports.
          let duplicate = false
          for (const existing of this.tracks.values()) {
            if (existing.size !== file.size) continue
            if (!existing.checksum) {
              const old = await this.bytes(existing.id)
              if (!old) continue
              existing.checksum = await checksum(old)
            }
            if (existing.checksum === hash) {
              duplicate = true
              break
            }
          }
          if (duplicate) {
            skipped++
            continue
          }
          const track = fromFile(
            {
              id,
              checksum: hash,
              name: file.name,
              size: file.size,
              modified: new Date(file.lastModified).toISOString(),
            },
            'On this device',
          )
          const tags = await metadata(track, this.signal, file).catch(() => ({}))
          await this.importFile({ ...track, ...tags }, bytes)
        } catch (error) {
          if ((error as Error).name === 'QuotaExceededError') throw error
          failed.push(file.name)
        }
      }
      if (failed.length) this.notify('Could not import ' + failed.join(', '))
      else if (skipped) this.notify('Already imported: ' + skipped)
    } catch {
      this.notify('Import interrupted. Check available storage.')
    } finally {
      this.syncStatus = ''
      this.changed()
    }
  }
}

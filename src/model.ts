import type { Listening } from './listening'
export type SourceFile = {
  id: string
  name: string
  size: number
  modified: string
  checksum?: string
}
export interface Track extends SourceFile {
  title: string
  artist: string
  album: string
  folder: string
  duration?: number
  artwork?: string
  color?: string
  tagged?: boolean
  tagFailures?: number
  offline?: boolean
}
export type Playlist = { id: string; name: string; songs: string[] }
export interface Preferences {
  listening?: Listening
  favorites: string[]
  playlists: Playlist[]
  lastSync?: number
}
interface Page {
  root: string
  cursor?: string
  folders: { id: string; name: string }[]
  tracks: SourceFile[]
}

export const mediaUrl = (t: SourceFile) => '/api/audio/' + encodeURIComponent(t.id)
export const mime = (t: SourceFile) => (/\.m4a$/i.test(t.name) ? 'audio/mp4' : 'audio/mpeg')
export const filename = (file: SourceFile) => file.name.replace(/\.(mp3|m4a)$/i, '')
export const sameVersion = (a: SourceFile, b: SourceFile) =>
  a.id === b.id &&
  a.size === b.size &&
  (a.checksum && b.checksum ? a.checksum === b.checksum : a.modified === b.modified)

export async function checksum(bytes: ArrayBuffer) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}
export const clock = (value = 0) =>
  Number.isFinite(value)
    ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0')
    : '0:00'

export function fromFile(f: SourceFile, folder: string, old?: Track): Track {
  const prev = old && sameVersion(f, old) ? old : null
  const title = prev && prev.title !== filename(prev) ? prev.title : filename(f)
  return { artist: 'Unknown artist', album: '', ...prev, ...f, title, folder }
}

export async function getJSON<T>(path: string, signal?: AbortSignal, post = false): Promise<T> {
  const response = await fetch('/api/' + path, {
    signal,
    cache: 'no-store',
    ...(post ? { method: 'POST', headers: { 'X-Auren': '1' } } : {}),
  })
  const body = await response.json()
  if (!response.ok) throw new Error(body.error || 'Unable to connect. Try again.')
  return body as T
}

export async function scan(signal: AbortSignal, progress: (n: number) => void) {
  const pending = [{ id: '', path: 'My Music' }]
  const seen = new Set<string>()
  const files = new Map<string, SourceFile & { folder: string }>()
  let root = ''
  for (let i = 0; i < pending.length; i++) {
    const { id, path } = pending[i]
    if (seen.has(id)) continue
    seen.add(id)
    let cursor = ''
    do {
      const params = new URLSearchParams({ folder: id, cursor })
      const page: Page = await getJSON(
        'library?' + params,
        typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, AbortSignal.timeout(30000)])
          : signal,
      )
      if (root && root !== page.root) throw new Error('My Music changed during sync. Please retry.')
      root = page.root
      seen.add(root)
      for (const folder of page.folders)
        pending.push({ id: folder.id, path: path + ' / ' + folder.name })
      for (const entry of page.tracks) files.set(entry.id, { ...entry, folder: path })
      progress(files.size)
      cursor = page.cursor || ''
    } while (cursor)
  }
  return [...files.values()]
}

export function search(tracks: Track[], query: string) {
  const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const terms = fold(query.trim()).split(/\s+/)
  return tracks.filter((t) => {
    const words = fold([t.title, t.artist, t.album, t.name, t.folder].join(' '))
    return terms.every((term) => words.includes(term))
  })
}

export function size(bytes: number) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1048576) return Math.ceil(bytes / 1024) + ' KB'
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB'
  return (bytes / 1073741824).toFixed(1) + ' GB'
}

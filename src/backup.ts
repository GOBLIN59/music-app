import type { Library } from './library'
import { checksum, type Playlist, type Preferences } from './model'

type Collection = Pick<Preferences, 'favorites' | 'playlists'>
const format = 'auren-collection'
const maxBytes = 10 * 1024 * 1024

// Bind a file to its library without putting an account identifier in the export.
function libraryKey(lib: Library) {
  return checksum(new TextEncoder().encode(lib.scope).buffer)
}

export async function exportBackup(lib: Library): Promise<Blob> {
  if (!(await lib.saved)) throw new Error('Save your changes before exporting.')
  const library = await libraryKey(lib)
  const { favorites, playlists } = lib.prefs
  const file = new Blob(
    [JSON.stringify({ format, version: 1, library, created: Date.now(), favorites, playlists })],
    { type: 'application/json' },
  )
  if (file.size > maxBytes) throw new Error('Collection exceeds the backup size limit.')
  return file
}

function ids(value: unknown): string[] {
  if (
    !Array.isArray(value) ||
    !value.every((id) => typeof id === 'string' && id.trim() && id.length <= 2048)
  )
    throw new Error('Invalid track list.')
  return [...new Set<string>(value)]
}

export async function readBackup(lib: Library, file: Blob): Promise<Collection> {
  if (file.size > maxBytes) throw new Error('Backup exceeds 10 MiB.')
  const data = JSON.parse(await file.text())
  if (data?.format !== format || data.version !== 1 || !Array.isArray(data.playlists))
    throw new Error('Unsupported Auren backup.')
  if (data.library !== (await libraryKey(lib)))
    throw new Error('Open the matching library before restoring.')
  const seen = new Set<string>()
  const playlists = data.playlists.map((row: Playlist) => {
    if (
      typeof row?.id !== 'string' ||
      !row.id.trim() ||
      row.id.length > 256 ||
      seen.has(row.id) ||
      typeof row.name !== 'string' ||
      !row.name.trim() ||
      row.name.length > 80
    )
      throw new Error('Invalid or repeated playlist.')
    seen.add(row.id)
    return { id: row.id, name: row.name, songs: ids(row.songs) }
  })
  return { favorites: ids(data.favorites), playlists }
}

function merge(current: Preferences, backup: Collection): Collection {
  const incoming = new Map(backup.playlists.map((p) => [p.id, p]))
  const playlists = current.playlists.map((p) => {
    const match = incoming.get(p.id)
    if (!match) return p
    incoming.delete(p.id)
    const existing = new Set(p.songs)
    return { ...p, songs: [...p.songs, ...match.songs.filter((id) => !existing.has(id))] }
  })
  const existing = new Set(current.favorites)
  return {
    favorites: [...current.favorites, ...backup.favorites.filter((id) => !existing.has(id))],
    playlists: [...playlists, ...incoming.values()],
  }
}

export async function restoreBackup(lib: Library, file: Blob, mode: 'merge' | 'replace' = 'merge') {
  const backup = await readBackup(lib, file)
  lib.signal.throwIfAborted()
  lib.update((prefs) => (mode === 'replace' ? backup : merge(prefs, backup)))
  if (!(await lib.saved)) throw new Error('Could not restore collection.')
}

import type { Track } from './model'

export type Album = { key: string; name: string; artist: string; tracks: Track[] }

const byName = (a: Track, b: Track) => a.name.localeCompare(b.name, undefined, { numeric: true })

// Albums keep the order in which they first appear, so recent input gives recent albums.
// The folder is part of the key so two "Greatest Hits" folders stay separate.
export function albums(tracks: Track[]): Album[] {
  const groups = new Map<string, Track[]>()
  for (const t of tracks) {
    if (!t.album) continue
    const key = JSON.stringify([t.folder, t.album.toLowerCase()])
    const group = groups.get(key)
    if (group) group.push(t)
    else groups.set(key, [t])
  }
  return [...groups].map(([key, group]) => ({
    key,
    name: group[0].album,
    artist: group.every((t) => t.artist === group[0].artist) ? group[0].artist : 'Various artists',
    tracks: group.sort(byName),
  }))
}

export function artists(tracks: Track[]) {
  const names = new Set(tracks.map((t) => t.artist).filter((name) => name !== 'Unknown artist'))
  return [...names].sort((a, b) => a.localeCompare(b))
}

// A pick that changes daily and stays put while the screen re-renders.
export function dailyMix(tracks: Track[], size: number, day: string) {
  const score = (id: string) => {
    let hash = 2166136261
    for (const c of day + id) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619)
    return hash >>> 0
  }
  return tracks
    .map((t) => [score(t.id), t] as const)
    .sort((a, b) => a[0] - b[0])
    .slice(0, size)
    .map(([, t]) => t)
}

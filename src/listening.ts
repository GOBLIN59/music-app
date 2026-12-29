import type { Library } from './library'
import type { Track } from './model'

export interface PlayEvent {
  id: string
  at: number
}
export interface Listening {
  recent: PlayEvent[]
  totals: { id: string; plays: number; lastPlayed: number }[]
}
export type SmartPlaylist = 'on-repeat' | 'rediscover' | 'unplayed'

export function recordPlay(previous: Listening | undefined, event: PlayEvent): Listening {
  const totals = previous?.totals ?? []
  const plays = (totals.find((row) => row.id === event.id)?.plays ?? 0) + 1
  return {
    recent: [event, ...(previous?.recent ?? [])].slice(0, 100),
    totals: [
      { id: event.id, plays, lastPlayed: event.at },
      ...totals.filter((row) => row.id !== event.id),
    ],
  }
}

export function recentlyPlayed(lib: Library) {
  return (lib.prefs.listening?.recent ?? []).flatMap(({ id, at }) => {
    const track = lib.tracks.get(id)
    return track ? [{ track, at }] : []
  })
}

export function mostPlayed(lib: Library) {
  return (lib.prefs.listening?.totals ?? [])
    .flatMap(({ id, plays, lastPlayed }) => {
      const track = lib.tracks.get(id)
      return track ? [{ track, plays, lastPlayed }] : []
    })
    .sort((a, b) => b.plays - a.plays || b.lastPlayed - a.lastPlayed)
}

export function smartPlaylist(lib: Library, kind: SmartPlaylist, now = Date.now()): Track[] {
  const week = 7 * 86400000
  if (kind === 'unplayed') {
    const heard = new Set(lib.prefs.listening?.totals.map((t) => t.id))
    return [...lib.tracks.values()]
      .filter((t) => !heard.has(t.id))
      .sort((a, b) => b.modified.localeCompare(a.modified))
  }
  if (kind === 'rediscover')
    return mostPlayed(lib)
      .filter((t) => t.lastPlayed <= now - 4 * week)
      .map((t) => t.track)
  const counts = new Map<Track, number>()
  for (const { track, at } of recentlyPlayed(lib)) {
    if (at >= now - week) counts.set(track, (counts.get(track) ?? 0) + 1)
  }
  return [...counts]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .map(([track]) => track)
}

import { History, ListMusic, Repeat2, Sparkles, TrendingUp } from 'lucide-react'
import type { Library } from './library'
import { mostPlayed, recentlyPlayed, smartPlaylist } from './listening'
import type { Track } from './model'

// The screens built on listening history. Order is the order they are offered in.
export const mixes = {
  recent: {
    title: 'Recently played',
    blurb: 'Your latest songs, newest first',
    empty: 'Songs you play will appear here.',
    Icon: History,
    // History keeps repeats. A list of songs shows each one once, at its latest play.
    tracks: (lib: Library) => [...new Set(recentlyPlayed(lib).map((row) => row.track))],
  },
  'on-repeat': {
    title: 'On repeat',
    blurb: 'Played more than once this week',
    empty: 'Play a song twice in a week and it will show up here.',
    Icon: Repeat2,
    tracks: (lib: Library) => smartPlaylist(lib, 'on-repeat'),
  },
  most: {
    title: 'Most played',
    blurb: 'Your favorites by play count',
    empty: 'Songs you play will be counted here.',
    Icon: TrendingUp,
    tracks: (lib: Library) => mostPlayed(lib).map((row) => row.track),
  },
  rediscover: {
    title: 'Rediscover',
    blurb: 'Not heard in four weeks or more',
    empty: 'Songs you haven’t played for four weeks will return here.',
    Icon: Sparkles,
    tracks: (lib: Library) => smartPlaylist(lib, 'rediscover'),
  },
  unplayed: {
    title: 'Not played yet',
    blurb: 'Waiting for a first listen',
    empty: 'You have played everything in your library.',
    Icon: ListMusic,
    tracks: (lib: Library) => smartPlaylist(lib, 'unplayed'),
  },
} satisfies Record<
  string,
  {
    title: string
    blurb: string
    empty: string
    Icon: typeof History
    tracks: (lib: Library) => Track[]
  }
>
export type Mix = keyof typeof mixes
export const mixKeys = Object.keys(mixes) as Mix[]

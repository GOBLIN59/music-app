import { expect, it } from 'vitest'
import { albums, artists, dailyMix } from '../../src/collections'
import { fromFile, type Track } from '../../src/model'

const track = (name: string, extra: Partial<Track> = {}): Track => ({
  ...fromFile({ id: name, name, size: 1, modified: '2026-01-01' }, 'My Music'),
  ...extra,
})

it('groups albums per folder, orders tracks by filename and names mixed artists', () => {
  const result = albums([
    track('10.mp3', { album: 'Hits', artist: 'A' }),
    track('2.mp3', { album: 'hits', artist: 'B' }),
    track('other.mp3', { album: 'Hits', folder: 'My Music / Other', artist: 'A' }),
    track('loose.mp3'),
  ])
  expect(result).toHaveLength(2)
  expect(result[0].tracks.map((t) => t.name)).toEqual(['2.mp3', '10.mp3'])
  expect(result[0].artist).toBe('Various artists')
  expect(result[1].artist).toBe('A')
})

it('lists each known artist once', () => {
  const tracks = [track('a', { artist: 'Zed' }), track('b', { artist: 'Ann' }), track('c')]
  expect(artists([...tracks, ...tracks])).toEqual(['Ann', 'Zed'])
})

it('keeps a daily mix stable for the day without repeats', () => {
  const tracks = Array.from({ length: 20 }, (_, i) => track(String(i)))
  const mix = dailyMix(tracks, 5, 'Mon').map((t) => t.id)
  expect(dailyMix(tracks, 5, 'Mon').map((t) => t.id)).toEqual(mix)
  expect(new Set(mix).size).toBe(5)
  expect(dailyMix(tracks, 5, 'Tue').map((t) => t.id)).not.toEqual(mix)
})

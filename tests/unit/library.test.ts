import 'fake-indexeddb/auto'
import { afterEach, it, expect, vi } from 'vitest'
import { fromFile, search, scan, clock } from '../../src/model'
import { Library, database } from '../../src/library'
import { shuffled, advance } from '../../src/player'
import { DriveReader } from '../../src/metadata'

const file = { name: 'Test File.mp3', id: 'a', size: 10, modified: '2025-05-01' }
const track = {
  ...fromFile(file, 'My Music'),
  tagged: true,
  album: 'The Album',
  artist: 'Someone',
  offline: true,
}
const folder = { id: 'b', name: 'Folder B' }
const page = { root: 'root', tracks: [], folders: [] }
afterEach(() => vi.unstubAllGlobals())

it('walks all pages including empty pages and avoids duplicate folders or tracks', async () => {
  const pages = [
    { ...page, cursor: 'two' },
    { ...page, tracks: [file], folders: [folder, folder] },
    { ...page, folders: [{ id: 'c', name: 'Folder C' }] },
    { ...page, tracks: [{ ...file, id: 'd' }], folders: [folder] },
  ]
  const api = vi.fn(async (_path: string) => Response.json(pages.shift()))
  vi.stubGlobal('fetch', api)
  const result = await scan(new AbortController().signal, () => {})
  expect(result.map((f) => f.folder)).toEqual(['My Music', 'My Music / Folder B / Folder C'])
  expect(api).toHaveBeenCalledTimes(4)
  expect(api.mock.calls[1][0]).toContain('cursor=two')
})
it('keeps the old snapshot on a failed sync and prunes missing audio on a complete one', async () => {
  const db = await database('drive-test')
  await db.put('tracks', track)
  await db.put('audio', new ArrayBuffer(file.size), file.id)
  const lib = new Library('drive-test')
  await lib.load()
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ ...page, folders: [folder] }))
      .mockResolvedValueOnce(Response.json({ error: 'quota' }, { status: 429 }))
      .mockResolvedValueOnce(Response.json(page)),
  )
  await lib.sync()
  expect(lib.error).toBe('quota')
  expect((await lib.bytes(file.id))?.byteLength).toBe(10)
  expect(lib.tracks.size).toBe(1)
  await lib.sync()
  expect(lib.error).toBe('')
  expect(await lib.bytes(file.id)).toBeUndefined()
  expect(lib.tracks.size).toBe(0)
  lib.close()
  db.close()
})
it('preserves tags on folder moves but invalidates replaced audio', () => {
  expect(fromFile(file, 'folder', track)).toMatchObject({
    album: 'The Album',
    offline: true,
    folder: 'folder',
  })
  expect(fromFile({ ...file, modified: '2026-01-01' }, 'folder', track).offline).toBeUndefined()
})
it('keeps local and Drive catalogs separate', async () => {
  const db = await database('local')
  await db.put('tracks', track)
  const separate = await database('separate')
  expect(await separate.get('tracks', file.id)).toBeUndefined()
  db.close()
  separate.close()
})
it('appends only new song IDs in one write and preserves existing playlist and preference data', async () => {
  const db = await database('playlist-batch')
  const target = { id: 'mix', name: 'Mix', songs: ['b', 'unavailable', 'a'] }
  const other = { id: 'other', name: 'Other', songs: ['c'] }
  const prefs = { playlists: [other, target], favorites: ['a'], lastSync: 123 }
  await db.put('settings', prefs, 'prefs')
  const lib = new Library('playlist-batch')
  await lib.load()
  const update = vi.spyOn(lib, 'update')
  expect(lib.addToPlaylist('mix', ['a', 'd', 'b', 'd', 'c'])).toBe(2)
  expect(lib.addToPlaylist('mix', ['d', 'c', 'a'])).toBe(0)
  expect(lib.addToPlaylist('mix', [])).toBe(0)
  expect(update).toHaveBeenCalledTimes(1)
  const created = lib.createPlaylist('New', ['c', 'a', 'c'])
  expect(created.songs).toEqual(['c', 'a'])
  expect(update).toHaveBeenCalledTimes(2)
  expect(await db.get('settings', 'prefs')).toEqual({
    ...prefs,
    playlists: [created, other, { ...target, songs: [...target.songs, 'd', 'c'] }],
  })
  lib.close()
  db.close()
})
it('searches title, file, folder, artist and album without requiring exact case', () => {
  expect(search([track], 'album someone TEST Music')).toHaveLength(1)
  expect(search([track], 'unavailable')).toHaveLength(0)
  expect(clock(69)).toBe('1:09')
})
it('stops, wraps or repeats without modifying the base queue', () => {
  const q = {
    order: ['1', '2'],
    base: ['1', '2'],
    index: 1,
    repeat: 'off' as const,
    shuffle: false,
    time: 0,
  }
  expect(advance(q, true)).toBe(-1)
  expect(advance({ ...q, repeat: 'all' }, true)).toBe(0)
  expect(advance({ ...q, repeat: 'one' }, true)).toBe(1)
  expect(advance({ ...q, repeat: 'one', index: 0 }, false)).toBe(1)
  expect(shuffled(q.base).sort()).toEqual(q.order)
  expect(q.base).toEqual(q.order)
})
it('reads just the tag windows and reuses nearby bytes', async () => {
  const api = vi.fn(
    async (_path: string, _init: { headers: { Range: string } }) =>
      new Response(new Uint8Array(96 * 1024), { status: 206 }),
  )
  vi.stubGlobal('fetch', api)
  const source = new DriveReader({ ...track, size: 1000000 }, new AbortController().signal)
  await source.peekBuffer(new Uint8Array(8))
  await source.peekBuffer(new Uint8Array(64), { position: 90 })
  await source.peekBuffer(new Uint8Array(4), { position: 999996 })
  expect(api).toHaveBeenCalledTimes(2)
  expect(api.mock.calls[1][1].headers.Range).toBe('bytes=901696-999999')
})
it('stores complete bytes and offline state through concurrent sync, removal and failed downloads', async () => {
  const db = await database('download-check')
  const initial = { ...track, offline: false }
  await db.put('tracks', initial)
  const lib = new Library('download-check')
  await lib.load()
  vi.stubGlobal('window', globalThis)
  let length = file.size
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('/library')
      ? Response.json({ ...page, tracks: [file] })
      : new Response(new Uint8Array(length)),
  )
  lib.downloads.connected()
  lib.downloads.enqueue([initial.id])
  await lib.sync()
  await vi.waitFor(() => expect(lib.tracks.get(file.id)?.offline).toBe(true))
  expect((await lib.bytes(file.id))?.byteLength).toBe(file.size)
  expect((await db.get('tracks', file.id))?.offline).toBe(true)
  await lib.removeDownloads([file.id])
  expect(await lib.bytes(file.id)).toBeUndefined()
  length = 3
  lib.downloads.enqueue([file.id])
  await vi.waitFor(() => expect(lib.downloads.jobs.get(file.id)?.error).toMatch(/incomplete/i))
  expect((await db.get('tracks', file.id))?.offline).toBe(false)
  await lib.clear()
  expect(await db.count('tracks')).toBe(0)
  expect(await db.count('settings')).toBe(0)
  lib.close()
  db.close()
})

it('merges independent edits to one playlist and favorites across two tabs', async () => {
  const first = new Library('two-tabs')
  const second = new Library('two-tabs')
  await first.load()
  const pl = first.createPlaylist('Road', ['a'])
  await first.saved
  await second.load()
  first.favorite('a')
  second.favorite('b')
  first.addToPlaylist(pl.id, ['b', 'c'])
  second.addToPlaylist(pl.id, ['c', 'd'])
  await Promise.all([first.saved, second.saved])
  await vi.waitFor(() => {
    for (const tab of [first, second]) {
      expect(tab.prefs.favorites).toEqual(['b', 'a'])
      expect(tab.prefs.playlists[0].songs).toEqual(['a', 'b', 'c', 'd'])
    }
  })
  first.close()
  second.close()
})
it('preserves offline bytes on Drive renames, invalidates replacements and folds search accents', () => {
  const before = { ...track, checksum: '123' }
  const renamed = fromFile(
    { ...file, checksum: '123', name: 'Café.mp3', modified: 'later' },
    'Music',
    before,
  )
  expect(renamed.offline).toBe(true)
  expect(search([renamed], 'cafe')).toHaveLength(1)
  expect(fromFile({ ...file, checksum: '456' }, 'Music', before).offline).toBeUndefined()
})
it('continues after a failed import and skips renamed copies without changing IDs', async () => {
  vi.stubGlobal('window', globalThis)
  const lib = new Library('local')
  await lib.load()
  const bad = new File(['no'], 'broken.mp3')
  vi.spyOn(bad, 'arrayBuffer').mockRejectedValue(new Error('unreadable'))
  await lib.add([new File(['one'], 'one.mp3'), bad, new File(['two'], 'two.mp3')])
  expect(lib.note).toContain('broken.mp3')
  const ids = [...lib.tracks.keys()]
  expect(ids.filter((id) => id.startsWith('local-'))).toHaveLength(2)
  await lib.add([new File(['one'], 'new name.mp3')])
  expect([...lib.tracks.keys()]).toEqual(ids)
  lib.close()
})

it('retains legacy downloaded audio renamed before the first checksum sync', async () => {
  const { checksum } = await import('../../src/model')
  const db = await database('legacy-checksum')
  const bytes = new ArrayBuffer(file.size)
  await db.put('tracks', track)
  await db.put('audio', bytes, file.id)
  const lib = new Library('legacy-checksum')
  await lib.load()
  const hash = await checksum(bytes)
  const renamed = { ...file, name: 'New.mp3', modified: 'later', checksum: hash }
  vi.stubGlobal('fetch', async () => Response.json({ ...page, tracks: [renamed] }))
  await lib.sync()
  expect(await db.get('tracks', file.id)).toMatchObject({
    offline: true,
    checksum: hash,
    name: 'New.mp3',
  })
  expect(await lib.bytes(file.id)).toEqual(bytes)
  await lib.saved
  lib.close()
  db.close()
})

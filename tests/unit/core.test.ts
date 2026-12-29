import 'fake-indexeddb/auto'
import { afterEach, beforeEach, it, expect, vi } from 'vitest'
import { Library, database } from '../../src/library'
import { fromFile } from '../../src/model'
import { exportBackup, readBackup, restoreBackup } from '../../src/backup'
import { recordPlay, recentlyPlayed, mostPlayed, smartPlaylist } from '../../src/listening'
import { storageStats } from '../../src/storage'

const track = (id: string) =>
  fromFile({ id, name: id + '.mp3', size: 10, modified: '2026-01-01' }, 'Music')
const libraries: Library[] = []
async function open(scope: string = crypto.randomUUID()) {
  const lib = new Library(scope)
  await lib.load()
  libraries.push(lib)
  return lib
}
beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('navigator', { onLine: true })
})
afterEach(() => {
  for (const lib of libraries.splice(0)) lib.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('retains play counts across restarts and derives three mixes without changing playlists', async () => {
  const lib = await open()
  const now = Date.now()
  const old = now - 30 * 86400000
  for (const [id, at] of [
    ['a', old],
    ['b', now - 1],
    ['missing', now],
    ['b', now],
  ] as const) {
    lib.update((p) => ({ listening: recordPlay(p.listening, { id, at }) }))
  }
  await lib.saved
  const next = await open(lib.scope)
  for (const id of ['a', 'b', 'c']) next.tracks.set(id, track(id))
  expect(recentlyPlayed(next).map((e) => e.track.id)).toEqual(['b', 'b', 'a'])
  expect(mostPlayed(next).map((e) => [e.track.id, e.plays])).toEqual([
    ['b', 2],
    ['a', 1],
  ])
  expect(smartPlaylist(next, 'on-repeat', now)).toEqual([track('b')])
  expect(smartPlaylist(next, 'rediscover', now)).toEqual([track('a')])
  expect(smartPlaylist(next, 'unplayed', now)).toEqual([track('c')])
  expect(next.prefs.playlists).toEqual([])
  let state = next.prefs.listening
  for (let i = 0; i < 110; i++) state = recordPlay(state, { id: 'a', at: now + i })
  expect(state?.recent).toHaveLength(100)
  expect(state?.totals[0].plays).toBe(111)
})
it('merges backups idempotently, preserves unknown IDs, and replaces only collections on request', async () => {
  const lib = await open()
  const mix = lib.createPlaylist('Mix', ['a', 'missing'])
  lib.favorite('b')
  lib.update(() => ({ listening: recordPlay(undefined, { id: 'a', at: 123 }), lastSync: 42 }))
  const file = await exportBackup(lib)
  const text = await file.text()
  expect(text).not.toContain(lib.scope)
  expect(text).not.toContain('listening')
  lib.removeFromPlaylist(mix.id, ['missing'])
  lib.addToPlaylist(mix.id, ['c'])
  lib.favorite('a')
  const second = lib.createPlaylist('Mix', ['z'])
  await restoreBackup(lib, file)
  await restoreBackup(lib, file)
  expect(lib.prefs.playlists).toEqual([second, { ...mix, songs: ['a', 'c', 'missing'] }])
  expect(lib.prefs.favorites).toEqual(['a', 'b'])
  await restoreBackup(lib, file, 'replace')
  const reopened = await open(lib.scope)
  expect(reopened.prefs).toEqual({
    favorites: ['b'],
    playlists: [mix],
    lastSync: 42,
    listening: lib.prefs.listening,
  })
})
it('rejects corrupt, foreign and oversized backups without a partial write', async () => {
  const lib = await open()
  lib.favorite('a')
  const file = await exportBackup(lib)
  const data = JSON.parse(await file.text())
  await expect(readBackup(await open(), file)).rejects.toThrow(/matching/)
  for (const bad of [
    { ...data, version: 23 },
    { ...data, favorites: [{}] },
    { ...data, playlists: [null] },
  ]) {
    await expect(restoreBackup(lib, new Blob([JSON.stringify(bad)]), 'replace')).rejects.toThrow()
  }
  await expect(restoreBackup(lib, new Blob(['{']))).rejects.toThrow()
  await expect(
    restoreBackup(lib, new Blob([new ArrayBuffer(10 * 1024 * 1024 + 1)])),
  ).rejects.toThrow(/MiB/)
  expect(lib.prefs.favorites).toEqual(['a'])
})
it('reports complete and partial storage, including unavailable browser estimates', async () => {
  const lib = await open()
  lib.tracks.set('a', { ...track('a'), offline: true })
  lib.downloads.jobs.set('b', { ...track('b'), state: 'paused', created: 1, saved: 4, received: 6 })
  expect(await storageStats(lib)).toMatchObject({
    savedBytes: 10,
    savedTracks: 1,
    partialBytes: 4,
    remainingBytes: 6,
    available: undefined,
  })
  vi.stubGlobal('navigator', {
    storage: { estimate: async () => ({ usage: 75, quota: 100 }), persisted: async () => true },
  })
  expect(await storageStats(lib)).toMatchObject({ available: 25, persistent: true })
})
it('repairs missing Drive copies without removing valid saved audio or playlist references', async () => {
  const scope = crypto.randomUUID()
  const db = await database(scope)
  for (const id of ['a', 'b']) await db.put('tracks', { ...track(id), offline: true })
  await db.put('audio', new ArrayBuffer(10), 'b')
  await db.put('settings', { favorites: ['a'], playlists: [] }, 'prefs')
  const lib = await open(scope)
  expect((await db.get('tracks', 'a'))?.offline).toBe(false)
  expect(lib.tracks.get('b')?.offline).toBe(true)
  expect(lib.prefs.favorites).toEqual(['a'])
  expect(lib.downloads.enqueue(['a', 'b'])).toBe(1)
  await lib.commit(async () => {})
  db.close()
})
it('schedules one foreground scan, rechecks account on reconnect and stops at close', async () => {
  const lib = await open()
  vi.useFakeTimers()
  const win = Object.assign(new EventTarget(), {
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  })
  const doc = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  vi.stubGlobal('window', win)
  vi.stubGlobal('document', doc)
  let id = lib.scope
  const api = vi.fn(async () => Response.json({ account: { id, email: 'test@example.org' } }))
  vi.stubGlobal('fetch', api)
  const sync = vi.spyOn(lib, 'sync').mockResolvedValue()
  lib.drive.start()
  lib.drive.start()
  await vi.advanceTimersByTimeAsync(1)
  expect(sync).toHaveBeenCalledTimes(1)
  lib.syncStatus = 'Looking for music…'
  doc.dispatchEvent(new Event('visibilitychange'))
  await vi.advanceTimersByTimeAsync(1)
  expect(api).toHaveBeenCalledTimes(1)
  lib.syncStatus = ''
  doc.visibilityState = 'hidden'
  await vi.advanceTimersByTimeAsync(900000)
  expect(api).toHaveBeenCalledTimes(1)
  doc.visibilityState = 'visible'
  await vi.advanceTimersByTimeAsync(900000)
  expect(sync).toHaveBeenCalledTimes(2)
  win.dispatchEvent(new Event('offline'))
  expect(lib.drive.online).toBe(false)
  id = 'another-user'
  win.dispatchEvent(new Event('online'))
  await vi.advanceTimersByTimeAsync(1)
  expect(lib.drive.connected).toBe(false)
  expect(sync).toHaveBeenCalledTimes(2)
  lib.close()
  await vi.advanceTimersByTimeAsync(900000)
  expect(api).toHaveBeenCalledTimes(3)
})

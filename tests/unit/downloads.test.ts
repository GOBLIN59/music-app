import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { Library, database } from '../../src/library'
import { parts } from '../../src/downloads'
import { fromFile } from '../../src/model'

const scope = () => 'downloads-' + crypto.randomUUID()
const source = (id: string) => ({ id, name: id + '.mp3', modified: '2026-01-01', size: 8 })
const audio = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])
const libraries: Library[] = []
async function open(id: string, seed: string[] = []) {
  const db = await database(id)
  for (const name of seed)
    await db.put('tracks', { ...fromFile(source(name), 'Music'), tagged: true })
  db.close()
  const lib = new Library(id)
  await lib.load()
  libraries.push(lib)
  return lib
}
const wait = (assertion: () => void) => vi.waitFor(assertion, { interval: 10, timeout: 2500 })
function stream(signal: AbortSignal) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(audio.slice(0, 3))
        signal.addEventListener('abort', () => controller.error(signal.reason), { once: true })
      },
    }),
    { headers: { ETag: 'version1' } },
  )
}
function libraryResponse(modified = source('a').modified) {
  return Response.json({
    root: 'root',
    folders: [],
    tracks: [{ ...source('a'), modified, folder: 'Music' }],
  })
}
beforeEach(() => {
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('navigator', { onLine: true })
})
afterEach(() => {
  for (const lib of libraries.splice(0)) lib.close()
  vi.unstubAllGlobals()
})

it('limits concurrent transfers, skips duplicates and releases slots after cancel and pause', async () => {
  const lib = await open(scope(), ['a', 'b', 'c', 'd'])
  const manager = lib.downloads
  const requests = vi.fn(async (_url: string, { signal }: RequestInit) => stream(signal!))
  vi.stubGlobal('fetch', requests)
  manager.connected()
  expect(manager.enqueue(['a', 'a', 'b', 'c', 'd'])).toBe(4)
  expect(manager.enqueue(['a', 'd'])).toBe(0)
  await wait(() => expect(manager.jobs.get('b')?.saved).toBe(3))
  expect(requests).toHaveBeenCalledTimes(2)
  await manager.pause('a')
  await wait(() => expect(manager.jobs.get('c')?.saved).toBe(3))
  await manager.cancel('b')
  await wait(() => expect(manager.jobs.get('d')?.saved).toBe(3))
  expect(manager.jobs.get('a')?.state).toBe('paused')
  expect(manager.jobs.has('b')).toBe(false)
  const db = await database(lib.scope)
  expect(await db.count('audio', parts('b'))).toBe(0)
  expect(await db.count('audio', parts('a'))).toBe(1)
  await manager.cancel()
  expect(await db.count('audio')).toBe(0)
  expect(await db.count('settings')).toBe(0)
  expect(lib.tracks.size).toBe(4)
  db.close()
})

it('restores interrupted downloads after sync and resumes at the verified byte offset', async () => {
  const id = scope()
  const lib = await open(id, ['a'])
  vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => stream(signal!))
  lib.downloads.connected()
  lib.downloads.enqueue(['a'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.saved).toBe(3))
  expect(await lib.bytes('a')).toBeUndefined()
  lib.close()
  const request = vi.fn(async (url: string, _init: RequestInit) =>
    url.includes('/library')
      ? libraryResponse()
      : new Response(audio.slice(3), {
          status: 206,
          headers: { 'Content-Range': 'bytes 3-7/8', ETag: 'version1' },
        }),
  )
  vi.stubGlobal('fetch', request)
  const restarted = await open(id)
  expect(restarted.downloads.jobs.get('a')?.received).toBe(3)
  expect(request).not.toHaveBeenCalled()
  await restarted.sync()
  await wait(() => expect(restarted.tracks.get('a')?.offline).toBe(true))
  expect(request.mock.calls[1][1].headers).toEqual({ Range: 'bytes=3-' })
  expect(new Uint8Array((await restarted.bytes('a'))!)).toEqual(audio)
  expect(restarted.downloads.enqueue(['a'])).toBe(0)
  expect(request).toHaveBeenCalledTimes(2)
  const db = await database(id)
  expect(await db.count('audio', parts('a'))).toBe(0)
  expect(await db.get('settings', ['download', 'a'])).toBeUndefined()
  db.close()
})

it('keeps explicit pauses through reload and safely restarts when Range is ignored', async () => {
  const id = scope()
  const lib = await open(id, ['a'])
  vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => stream(signal!))
  lib.downloads.connected()
  lib.downloads.enqueue(['a'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.saved).toBe(3))
  await lib.downloads.pause()
  lib.close()
  const request = vi.fn(async () => new Response(audio))
  vi.stubGlobal('fetch', request)
  const restarted = await open(id)
  restarted.downloads.connected()
  expect(restarted.downloads.jobs.get('a')?.state).toBe('paused')
  expect(request).not.toHaveBeenCalled()
  await restarted.downloads.resume()
  await wait(() => expect(restarted.tracks.get('a')?.offline).toBe(true))
  expect(new Uint8Array((await restarted.bytes('a'))!)).toEqual(audio)
})

it('rejects incorrect partial responses, then retries from zero without mixing versions', async () => {
  const lib = await open(scope(), ['a'])
  const manager = lib.downloads
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(audio.slice(0, 3)))
    .mockResolvedValueOnce(
      new Response(audio.slice(3), {
        status: 206,
        headers: { 'Content-Range': 'bytes 0-4/8' },
      }),
    )
    .mockResolvedValueOnce(new Response(audio))
  vi.stubGlobal('fetch', request)
  manager.connected()
  manager.enqueue(['a'])
  await wait(() => expect(manager.jobs.get('a')?.state).toBe('failed'))
  expect(manager.jobs.get('a')?.saved).toBe(3)
  await manager.retry()
  await wait(() => expect(manager.jobs.get('a')?.state).toBe('failed'))
  expect(manager.jobs.get('a')?.saved).toBe(0)
  expect(await lib.bytes('a')).toBeUndefined()
  await manager.retry('a')
  await wait(() => expect(manager.jobs.get('a')?.state).toBe('done'))
  expect(request.mock.calls[2][1].headers).toEqual({})
  expect(new Uint8Array((await lib.bytes('a'))!)).toEqual(audio)
})

it('checks storage before starting, retries after freeing space and only deletes device bytes', async () => {
  const lib = await open(scope(), ['a', 'b'])
  const pl = lib.createPlaylist('Mix', ['b', 'a'])
  lib.setFavorites(['a', 'b'], true)
  let quota = 100
  vi.stubGlobal('navigator', {
    onLine: true,
    storage: { estimate: async () => ({ quota, usage: 99 }) },
  })
  const request = vi.fn(async () => new Response(audio))
  vi.stubGlobal('fetch', request)
  const manager = lib.downloads
  manager.connected()
  manager.enqueue(['a', 'b'])
  await wait(() => expect(manager.jobs.get('b')?.error).toMatch(/storage/i))
  expect(request).not.toHaveBeenCalled()
  quota = 200
  await manager.retry()
  await wait(() => expect([...lib.tracks.values()].every((t) => t.offline)).toBe(true))
  await lib.removeDownloads(['b', 'a'])
  expect(request).toHaveBeenCalledTimes(2)
  expect(await lib.bytes('b')).toBeUndefined()
  expect(await lib.bytes('a')).toBeUndefined()
  expect(lib.tracks.size).toBe(2)
  expect(lib.prefs.playlists).toEqual([pl])
  expect(lib.prefs.favorites).toEqual(['a', 'b'])
})

it('discards stale partial audio when a successful scan replaces a file', async () => {
  const lib = await open(scope(), ['a'])
  vi.stubGlobal('fetch', async (url: string, { signal }: RequestInit) =>
    url.includes('/library') ? libraryResponse('2026-02-01') : stream(signal!),
  )
  lib.downloads.connected()
  lib.downloads.enqueue(['a'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.saved).toBe(3))
  vi.stubGlobal('navigator', { onLine: false })
  await lib.sync()
  const db = await database(lib.scope)
  expect(await db.count('audio')).toBe(0)
  expect(lib.downloads.jobs.size).toBe(0)
  expect(lib.tracks.get('a')?.offline).toBeFalsy()
  db.close()
})

it('persists a large waiting batch in order without starting transfers or crossing accounts', async () => {
  const id = scope()
  const tracks = Array.from({ length: 112 }, (_, i) => 'track-' + (112 - i))
  const lib = await open(id, tracks)
  const request = vi.fn()
  vi.stubGlobal('fetch', request)
  lib.downloads.enqueue(tracks.slice(0, 102))
  lib.downloads.enqueue(tracks.slice(102))
  await lib.downloads.pause()
  expect((await open(scope())).downloads.jobs.size).toBe(0)
  lib.close()
  const next = await open(id)
  expect([...next.downloads.jobs.keys()]).toEqual(tracks)
  expect(request).not.toHaveBeenCalled()
  await next.clear()
  const cleared = await open(id)
  expect(cleared.downloads.jobs.size).toBe(0)
  expect(cleared.tracks.size).toBe(0)
})

it('rejects same-length corruption, clears bad partials and retries with verified audio', async () => {
  const lib = await open(scope(), ['a'])
  const { checksum } = await import('../../src/model')
  const t = lib.tracks.get('a')!
  t.checksum = await checksum(audio.buffer)
  let body = new Uint8Array(8)
  vi.stubGlobal('fetch', async () => new Response(body))
  lib.downloads.connected()
  lib.downloads.enqueue(['a'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.error).toMatch(/Sync and retry/))
  expect(await lib.bytes('a')).toBeUndefined()
  body = audio
  await lib.downloads.retry('a')
  await wait(() => expect(lib.tracks.get('a')?.offline).toBe(true))
})

it('releases a stalled transfer and retains its last checkpoint for retry', async () => {
  const lib = await open(scope(), ['a'])
  const timer = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (fn: () => void, ms: number) => timer(fn, ms === 45000 ? 100 : ms))
  vi.stubGlobal('fetch', async (_url: string, { signal }: RequestInit) => stream(signal!))
  lib.downloads.connected()
  lib.downloads.enqueue(['a'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.error).toMatch(/stalled/))
  expect(lib.downloads.jobs.get('a')?.saved).toBe(3)
  expect(lib.downloads.runningNow('a')).toBe(false)
  expect(await lib.bytes('a')).toBeUndefined()
})

it('automatically retries a transient network error once and lets another job progress', async () => {
  const lib = await open(scope(), ['a', 'b'])
  const timer = globalThis.setTimeout
  vi.stubGlobal('setTimeout', (fn: () => void, ms: number) => timer(fn, ms === 3000 ? 40 : ms))
  const fetch = vi.fn(async (url: string) => {
    if (url.endsWith('/a')) throw new TypeError('offline')
    return new Response(audio)
  })
  vi.stubGlobal('fetch', fetch)
  lib.downloads.connected()
  lib.downloads.enqueue(['a', 'b'])
  await wait(() => expect(lib.downloads.jobs.get('a')?.state).toBe('failed'))
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(lib.tracks.get('b')?.offline).toBe(true)
})

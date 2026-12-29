import { afterEach, expect, it, vi } from 'vitest'
import { Player } from '../../src/player'
import { Library } from '../../src/library'
import { fromFile } from '../../src/model'

class AudioStub {
  src = ''
  currentTime = 0
  duration = 60
  readyState = 1
  paused = true
  ended = false
  play = vi.fn(async () => {
    this.paused = false
    this.ended = false
  })
  pause = vi.fn(() => {
    this.paused = true
  })
  load = vi.fn()
  removeAttribute = vi.fn()
}
const tracks = ['a', 'b', 'c'].map((id) => ({
  ...fromFile({ id, name: id + '.mp3', size: 4, modified: 'now' }, 'Music'),
  offline: id !== 'b',
}))
let player: Player
function setup(stored?: string) {
  const lib = new Library('test')
  lib.tracks = new Map(tracks.map((t) => [t.id, t]))
  lib.bytes = vi.fn(async () => new ArrayBuffer(4))
  lib.notify = vi.fn()
  vi.stubGlobal('Audio', AudioStub)
  vi.stubGlobal('document', new EventTarget())
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('localStorage', { getItem: () => stored, setItem: vi.fn() })
  player = new Player(lib)
  return { lib, audio: player.audio as unknown as AudioStub }
}
afterEach(() => {
  player.close()
  vi.unstubAllGlobals()
})

it('advances to the prepared file synchronously when hidden without clearing the element', async () => {
  const { audio, lib } = setup()
  player.play([tracks[0], tracks[2]])
  await vi.waitFor(() => expect(audio.play).toHaveBeenCalledOnce())
  const first = audio.src
  const reads = vi.mocked(lib.bytes).mock.calls.length
  Object.defineProperty(document, 'visibilityState', { value: 'hidden' })
  audio.ended = true
  player.audio.onended!(new Event('ended'))
  expect(audio.play).toHaveBeenCalledTimes(2)
  expect(audio.src).toMatch(/^blob:/)
  expect(audio.src).not.toEqual(first)
  expect(lib.bytes).toHaveBeenCalledTimes(reads)
  expect(audio.removeAttribute).not.toHaveBeenCalled()
  expect(audio.load).not.toHaveBeenCalled()
  expect(audio.pause).not.toHaveBeenCalled()
})
it('skips unsaved songs both ways and respects repeat offline', async () => {
  setup()
  vi.stubGlobal('navigator', { onLine: false })
  player.play(tracks)
  player.next()
  expect(player.current?.id).toBe('c')
  player.previous()
  expect(player.current?.id).toBe('a')
  player.repeat()
  player.next()
  player.next(true)
  expect(player.current?.id).toBe('a')
  player.repeat()
  player.next(true)
  expect(player.current?.id).toBe('a')
})
it('uses the saved copy of a paused stream and restores its position', async () => {
  const { lib, audio } = setup()
  player.play(tracks, 1)
  expect(audio.src).toBe('/api/audio/b')
  player.toggle()
  player.seek(17)
  lib.tracks.set('b', { ...tracks[1], offline: true })
  vi.stubGlobal('navigator', { onLine: false })
  player.toggle()
  await vi.waitFor(() => expect(audio.src).toMatch(/^blob:/))
  audio.currentTime = 0
  player.audio.onloadedmetadata!(new Event('loadedmetadata'))
  expect(audio.currentTime).toBe(17)
})
it('ignores a stale read after pause and reports missing audio without starting playback', async () => {
  const { lib, audio } = setup()
  player.play(tracks)
  player.toggle()
  await Promise.resolve()
  expect(audio.play).not.toHaveBeenCalled()
  lib.bytes = vi.fn(async () => undefined)
  player.play([tracks[2]])
  await vi.waitFor(() => expect(player.error).toMatch(/missing/))
  expect(audio.play).not.toHaveBeenCalled()
})
it('ignores malformed queues and keeps the chosen occurrence through shuffle and insertion', () => {
  setup('{"order":3}')
  expect(player.current).toBeUndefined()
  player.play([tracks[1], tracks[0], tracks[1]], 2)
  player.shuffle()
  player.enqueue('c', true)
  player.shuffle()
  expect(player.queue.index).toBe(2)
  expect(player.queue.order).toEqual(['b', 'a', 'b', 'c'])
})

it('keeps Play next after the current duplicate when shuffle is enabled later', () => {
  setup()
  player.play([tracks[1], tracks[0], tracks[1]], 2)
  player.enqueue('c', true)
  expect(player.queue.base).toEqual(player.queue.order)
  player.shuffle()
  expect(player.current?.id).toBe('b')
  player.shuffle()
  expect(player.queue.index).toBe(2)
  expect(player.queue.order).toEqual(['b', 'a', 'b', 'c'])
})

it('does not interrupt saved playback when an unavailable queue row is tapped offline', async () => {
  const { audio, lib } = setup()
  vi.stubGlobal('navigator', { onLine: false })
  player.play(tracks)
  await vi.waitFor(() => expect(audio.play).toHaveBeenCalledOnce())
  player.seek(12)
  player.select(1)
  expect(lib.notify).toHaveBeenCalledWith(expect.stringContaining('downloaded'))
  expect(player.current?.id).toBe('a')
  expect(player.queue.time).toBe(12)
  expect(audio.paused).toBe(false)
})

it('counts playing once per queue entry and never for repeated buffering or pause/resume', () => {
  const { lib } = setup()
  const update = vi.spyOn(lib, 'update').mockImplementation((edit) => {
    lib.prefs = { ...lib.prefs, ...edit(lib.prefs) }
  })
  const playing = () => player.audio.onplaying!(new Event('playing'))
  player.play([tracks[1], tracks[1]])
  expect(update).not.toHaveBeenCalled()
  playing()
  playing()
  player.toggle()
  player.toggle()
  playing()
  expect(update).toHaveBeenCalledOnce()
  player.next()
  playing()
  expect(lib.prefs.listening?.totals[0].plays).toBe(2)
})
it('cancels, replaces and expires sleep timers without advancing or losing position', () => {
  setup()
  vi.useFakeTimers()
  try {
    player.play([tracks[1]])
    player.seek(15)
    player.setSleepTimer(1)
    player.setSleepTimer(null)
    vi.advanceTimersByTime(60000)
    expect(player.audio.paused).toBe(false)
    player.setSleepTimer(1)
    player.setSleepTimer(2)
    vi.advanceTimersByTime(60000)
    expect(player.audio.paused).toBe(false)
    vi.advanceTimersByTime(60000)
    expect(player.audio.paused).toBe(true)
    expect(player.queue.time).toBe(15)
    expect(player.sleepUntil).toBeNull()
    expect(() => player.setSleepTimer(0)).toThrow()
  } finally {
    vi.useRealTimers()
  }
})
it('end-of-track sleep overrides repeat and prevents automatic next', () => {
  const { audio } = setup()
  player.play([tracks[1], tracks[1]])
  player.repeat()
  player.setSleepTimer('end-of-track')
  audio.ended = true
  player.audio.onended!(new Event('ended'))
  expect(audio.play).toHaveBeenCalledOnce()
  expect(player.queue.index).toBe(0)
  expect(player.sleepUntil).toBeNull()
  expect(audio.paused).toBe(true)
})

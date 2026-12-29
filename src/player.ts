import { recordPlay } from './listening'
import type { Library } from './library'
import { Observable } from './observable'
import { mediaUrl, mime, sameVersion, type Track } from './model'

type Repeat = 'off' | 'all' | 'one'
export type Queue = {
  order: string[]
  base: string[]
  index: number
  repeat: Repeat
  shuffle: boolean
  time: number
  positions?: number[]
}

export function shuffled<T>(list: T[]) {
  const result = list.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[result[j], result[i]] = [result[i], result[j]]
  }
  return result
}

export function advance(q: Queue, ended: boolean) {
  if (q.repeat === 'one' && ended) return q.index
  if (q.index + 1 < q.order.length) return q.index + 1
  return q.repeat === 'all' ? 0 : -1
}

function validQueue(q: Queue) {
  if (
    !q ||
    !Array.isArray(q.order) ||
    !Array.isArray(q.base) ||
    q.order.length !== q.base.length ||
    !Number.isInteger(q.index) ||
    q.index < 0 ||
    q.index >= Math.max(1, q.order.length) ||
    !['off', 'one', 'all'].includes(q.repeat) ||
    typeof q.shuffle !== 'boolean'
  )
    return false
  const remaining = new Map<string, number>()
  for (const id of q.base) remaining.set(id, (remaining.get(id) || 0) + 1)
  for (const id of q.order) {
    if (typeof id !== 'string' || !remaining.get(id)) return false
    remaining.set(id, remaining.get(id)! - 1)
  }
  if (
    !Array.isArray(q.positions) ||
    q.positions.length !== q.order.length ||
    new Set(q.positions).size !== q.order.length ||
    q.positions.some((n, i) => !Number.isInteger(n) || q.base[n] !== q.order[i])
  )
    delete q.positions
  return true
}

export class Player extends Observable {
  readonly audio = new Audio()
  queue: Queue = { order: [], base: [], index: 0, repeat: 'off', shuffle: false, time: 0 }
  playing = false
  waiting = false
  error = ''
  private url = ''
  private generation = 0
  private loaded?: Track
  private prepared?: { track: Track; url?: string }
  private closed = false
  private counted = false
  private alarm?: ReturnType<typeof setTimeout>
  sleepUntil: number | 'end-of-track' | null = null
  private reading = false
  private lastSave = 0
  private progressKey: string
  private queueKey: string
  private unsubscribe: () => void
  private lastTrack?: Track
  private seekingTo?: number
  get current() {
    return this.library.tracks.get(this.queue.order[this.queue.index])
  }
  get duration() {
    return Number.isFinite(this.audio.duration) ? this.audio.duration : this.current?.duration || 0
  }

  constructor(readonly library: Library) {
    super()
    this.progressKey = 'position-' + library.scope
    this.queueKey = 'queue-' + library.scope
    try {
      const raw = localStorage.getItem(this.queueKey)
      const stored = raw && JSON.parse(raw)
      if (validQueue(stored)) {
        this.queue = stored
        const time = Number(localStorage.getItem(this.progressKey))
        this.queue.time = Number.isFinite(time) && time > 0 ? time : 0
      }
    } catch {
      /* Safari may disable persistent storage. */
    }
    const a = this.audio
    a.preload = 'auto'
    a.onloadedmetadata = () => {
      if (this.seekingTo && this.seekingTo < this.duration) a.currentTime = this.seekingTo
      this.seekingTo = undefined
      this.changed()
    }
    a.ontimeupdate = () => {
      if (this.expireSleep()) return
      if (
        this.reading ||
        this.loaded?.id !== this.current?.id ||
        !this.loaded ||
        this.seekingTo !== undefined
      )
        return
      this.queue.time = a.currentTime
      if (Date.now() - this.lastSave > 3000) this.saveTime()
      this.changed()
    }
    a.onplaying = () => {
      if (this.closed || a.paused || this.reading || this.expireSleep()) return
      const track = this.current
      if (track && this.loaded?.id === track.id && !this.counted) {
        this.counted = true
        const event = { id: track.id, at: Date.now() }
        this.library.update((prefs) => ({ listening: recordPlay(prefs.listening, event) }))
      }
      this.prepare()
      this.playing = true
      this.waiting = false
      this.error = ''
      this.sessionState()
      this.changed()
    }
    a.onwaiting = () => {
      this.waiting = true
      this.changed()
    }
    a.onpause = () => {
      if (this.closed || this.reading || !a.paused || a.ended) return
      this.playing = false
      this.waiting = false
      this.saveTime()
      this.sessionState()
      this.changed()
    }
    a.onended = () => {
      if (this.closed || !a.ended) return
      this.counted = false
      if (this.sleepUntil === 'end-of-track' || this.sleepDue()) {
        this.stopForSleep()
        this.seek(0)
        return
      }
      this.next(true)
    }
    a.onerror = () => {
      if (this.closed || this.reading || !this.loaded || !a.error) return
      if (!this.url && this.current?.offline) return void this.start()
      this.fail('Can’t play this song. Check your connection, Drive access and audio format.')
    }
    this.unsubscribe = library.subscribe(this.reconcile)
    this.reconcile()
    this.bindSession()
    window.addEventListener('offline', this.network)
    window.addEventListener('online', this.network)
    window.addEventListener('pagehide', this.saveTime)
    document.addEventListener('visibilitychange', this.saveTime)
    document.addEventListener('visibilitychange', this.expireSleep)
  }

  setSleepTimer(minutes: number | 'end-of-track' | null) {
    if (this.closed) return
    if (
      typeof minutes === 'number' &&
      (!Number.isFinite(minutes) || minutes <= 0 || minutes > 1440)
    )
      throw new RangeError('Choose a duration up to 24 hours.')
    clearTimeout(this.alarm)
    if (typeof minutes === 'number') {
      this.sleepUntil = Date.now() + Math.ceil(minutes * 60000)
      this.alarm = setTimeout(this.expireSleep, Math.ceil(minutes * 60000))
    } else this.sleepUntil = minutes
    this.changed()
  }
  private sleepDue() {
    return typeof this.sleepUntil === 'number' && Date.now() >= this.sleepUntil
  }
  private expireSleep = () => {
    if (!this.sleepDue()) return false
    this.stopForSleep()
    return true
  }
  private stopForSleep() {
    clearTimeout(this.alarm)
    this.sleepUntil = null
    this.generation++
    this.reading = false
    this.audio.pause()
    this.waiting = this.playing = false
    this.saveTime()
    this.changed()
  }

  private reconcile = () => {
    const q = this.queue
    const exists = (id: string) => this.library.tracks.has(id)
    if (q.order.some((id) => !exists(id))) {
      const missing = !this.current
      const index = q.order.slice(0, q.index).filter(exists).length
      if (q.positions) {
        const kept = new Map<number, number>()
        q.base.forEach((id, i) => {
          if (exists(id)) kept.set(i, kept.size)
        })
        q.positions = q.positions.filter((i) => kept.has(i)).map((i) => kept.get(i)!)
      }
      q.order = q.order.filter(exists)
      q.base = q.base.filter(exists)
      q.index = Math.min(index, Math.max(0, q.order.length - 1))
      if (missing) {
        this.reset()
        q.time = 0
      }
      this.save()
    }
    this.network()
    if (this.current !== this.lastTrack) {
      this.lastTrack = this.current
      this.sessionState()
      this.changed()
    }
  }

  private network = () => {
    if (this.closed) return
    if (
      !this.reading &&
      !navigator.onLine &&
      this.current?.offline &&
      !this.url &&
      this.loaded &&
      (this.playing || this.waiting)
    )
      void this.start()
    this.prepare()
  }

  private playable(step: 1 | -1, ended = false) {
    const q = this.queue
    let i = step === 1 ? advance(q, ended) : q.index - 1
    for (let n = 0; n < q.order.length && i >= 0; n++) {
      const t = this.library.tracks.get(q.order[i])
      if (t && (navigator.onLine || t.offline)) return i
      i += step
      if (i >= q.order.length) i = q.repeat === 'all' ? 0 : -1
    }
    return -1
  }

  private discard() {
    if (this.prepared?.url) URL.revokeObjectURL(this.prepared.url)
    this.prepared = undefined
  }
  // Keep only the next playable file ready. Stale reads never create a URL.
  private prepare() {
    if (this.reading || this.closed) return
    const index = this.loaded ? this.playable(1, true) : this.queue.index
    const t = this.library.tracks.get(this.queue.order[index])
    if (t?.offline && this.prepared && sameVersion(t, this.prepared.track)) return
    this.discard()
    if (!t?.offline || (this.url && this.loaded && sameVersion(t, this.loaded))) return
    const slot: NonNullable<Player['prepared']> = { track: t }
    this.prepared = slot
    void this.library
      .bytes(t.id)
      .then((bytes) => {
        if (this.prepared === slot && bytes)
          slot.url = URL.createObjectURL(new Blob([bytes], { type: mime(t) }))
      })
      .catch(() => {
        /* Retry on demand. */
      })
  }

  private saveTime = () => {
    if (this.closed) return
    this.lastSave = Date.now()
    try {
      localStorage.setItem(this.progressKey, String(this.queue.time))
    } catch {
      /* Best effort. */
    }
    this.sessionState()
  }
  private save() {
    try {
      localStorage.setItem(this.queueKey, JSON.stringify(this.queue))
    } catch {
      this.library.notify('Queue could not be saved.')
    }
    this.saveTime()
    this.prepare()
    this.changed()
  }
  private reset() {
    this.generation++
    this.reading = false
    this.counted = false
    this.loaded = undefined
    this.discard()
    this.audio.pause()
    this.audio.removeAttribute('src')
    this.audio.load()
    if (this.url) URL.revokeObjectURL(this.url)
    this.url = ''
    this.playing = false
    this.waiting = false
    this.error = ''
    this.seekingTo = undefined
  }
  private fail(message: string) {
    this.error = message
    this.playing = false
    this.waiting = false
    this.changed()
    this.library.notify(message)
  }

  private async start(restart = false) {
    const t = this.current
    if (!t || this.closed) return
    this.reading = false
    const generation = ++this.generation
    const a = this.audio
    if (!t.offline && !navigator.onLine) {
      a.pause()
      this.fail('This song isn’t downloaded. Choose a song from Downloads.')
      return
    }
    this.waiting = true
    this.error = ''
    try {
      if (!this.loaded || !sameVersion(this.loaded, t) || !!this.url !== !!t.offline || a.error) {
        let url = ''
        if (t.offline) {
          if (this.prepared?.url && sameVersion(this.prepared.track, t)) {
            url = this.prepared.url
            this.prepared = undefined
          } else {
            this.reading = true
            if (restart && !a.paused) a.pause()
            this.changed()
            const bytes = await this.library.bytes(t.id)
            if (generation !== this.generation) return
            this.reading = false
            if (!bytes) {
              this.fail('Saved audio missing. Remove the download and save it again.')
              return
            }
            url = URL.createObjectURL(new Blob([bytes], { type: mime(t) }))
          }
        }
        const previous = this.url
        this.url = url
        this.seekingTo = this.queue.time
        this.loaded = t
        a.src = url || mediaUrl(t)
        if (previous) URL.revokeObjectURL(previous)
      } else if (restart) {
        this.seekingTo = undefined
        a.currentTime = 0
      }
      // No teardown, storage write or promise boundary between source swap and play.
      const playing = a.play()
      this.prepare()
      this.changed()
      await playing
    } catch (e) {
      if (generation !== this.generation) return
      this.reading = false
      this.fail(
        (e as Error).name === 'NotAllowedError'
          ? 'Tap play to resume audio.'
          : 'Can’t play this song. Check the file or reconnect Drive.',
      )
    }
  }
  toggle = () => {
    if (this.waiting || this.playing) {
      this.generation++
      this.reading = false
      this.audio.pause()
      this.waiting = false
      this.playing = false
      this.changed()
    } else void this.start()
  }
  play = (tracks: Track[], index = 0, mix = this.queue.shuffle) => {
    if (!tracks.length) return
    if (!navigator.onLine && !tracks[index]?.offline) {
      const available = tracks.findIndex((t) => t.offline)
      if (available < 0) return this.library.notify('No downloaded songs in this list.')
      index = available
    }
    const base = tracks.map((t) => t.id)
    const positions = mix
      ? [index, ...shuffled(base.map((_, i) => i).filter((i) => i !== index))]
      : undefined
    const order = positions ? positions.map((i) => base[i]) : base.slice()
    this.queue = { ...this.queue, base, order, positions, shuffle: mix }
    this.select(mix ? 0 : index)
  }
  select = (index: number) => {
    const track = this.library.tracks.get(this.queue.order[index])
    if (!track) return
    if (!navigator.onLine && !track.offline) return this.library.notify('This song isn’t downloaded.')
    this.counted = false
    this.queue.index = index
    this.queue.time = 0
    void this.start(true)
    this.save()
  }
  next = (ended = false) => {
    const index = this.playable(1, ended)
    if (index >= 0) this.select(index)
    else if (ended) {
      this.audio.pause()
      this.seek(0)
      this.playing = false
      this.changed()
    } else this.library.notify('End of queue')
  }
  previous = () => {
    if (this.queue.time > 3 || this.queue.index === 0) this.seek(0)
    else {
      const i = this.playable(-1)
      if (i >= 0) this.select(i)
      else this.seek(0)
    }
  }
  seek = (value: number) => {
    const time = Math.max(0, Math.min(value, this.duration || value))
    this.queue.time = time
    if (!this.reading && this.loaded?.id === this.current?.id && this.audio.readyState >= 1)
      this.audio.currentTime = time
    else this.seekingTo = time
    this.saveTime()
    this.changed()
  }
  shuffle = () => {
    const q = this.queue
    if (!q.order.length) return
    if (!q.shuffle) {
      // Older queues can have a stale base after Play next on a repeated song.
      q.base = q.order.slice()
      q.positions = [q.index, ...shuffled(q.base.map((_, i) => i).filter((i) => i !== q.index))]
      q.order = q.positions.map((i) => q.base[i])
      q.index = 0
    } else {
      q.index = q.positions?.[q.index] ?? q.base.indexOf(q.order[q.index])
      q.order = q.base.slice()
      q.positions = undefined
    }
    q.shuffle = !q.shuffle
    this.save()
  }
  repeat = () => {
    const q = this.queue
    q.repeat = q.repeat === 'off' ? 'all' : q.repeat === 'all' ? 'one' : 'off'
    this.save()
    this.library.notify({ off: 'Repeat off', all: 'Repeat all', one: 'Repeat one' }[q.repeat])
  }
  enqueue = (songs: string | string[], first = false) => {
    const ids = typeof songs === 'string' ? [songs] : songs
    if (!ids.length) return
    const q = this.queue
    const at = first ? q.index + 1 : q.order.length
    const original =
      first && q.shuffle ? (q.positions?.[q.index] ?? q.base.indexOf(q.order[q.index])) + 1 : at
    if (q.positions) {
      const shifted = q.positions.map((n) => (n >= original ? n + ids.length : n))
      q.positions = [
        ...shifted.slice(0, at),
        ...ids.map((_, i) => original + i),
        ...shifted.slice(at),
      ]
    }
    q.order = [...q.order.slice(0, at), ...ids, ...q.order.slice(at)]
    q.base = [...q.base.slice(0, original), ...ids, ...q.base.slice(original)]
    this.save()
    this.library.notify(first ? 'Playing next' : 'Added to queue')
  }
  edit = (index: number, delta: 0 | 1 | -1) => {
    const q = this.queue
    if (index <= q.index || index + delta <= q.index || index + delta >= q.order.length) return
    const [id] = q.order.splice(index, 1)
    if (delta) q.order.splice(index + delta, 0, id)
    if (q.positions) {
      const [pos] = q.positions.splice(index, 1)
      if (delta) q.positions.splice(index + delta, 0, pos)
      else {
        q.base.splice(pos, 1)
        q.positions = q.positions.map((n) => (n > pos ? n - 1 : n))
      }
    } else if (!delta) q.base.splice(q.base.lastIndexOf(id), 1)
    if (!q.shuffle) q.base = q.order.slice()
    this.save()
  }

  private sessionState() {
    if (!('mediaSession' in navigator)) return
    const session = navigator.mediaSession
    const t = this.current
    try {
      if (!t) {
        session.metadata = null
        session.playbackState = 'none'
        return
      }
      if (
        session.metadata?.title !== t.title ||
        session.metadata.artist !== t.artist ||
        session.metadata.artwork?.[0]?.src !== t.artwork
      ) {
        session.metadata = new MediaMetadata({
          title: t.title,
          artist: t.artist,
          album: t.album,
          artwork: t.artwork ? [{ src: t.artwork, type: 'image/jpeg' }] : [],
        })
      }
      session.playbackState = this.playing ? 'playing' : 'paused'
      if (this.duration > 0)
        session.setPositionState({
          duration: this.duration,
          position: Math.min(this.duration, this.queue.time),
          playbackRate: 1,
        })
    } catch {
      /* Media Session support varies across iOS releases. */
    }
  }
  private bindSession(remove = false) {
    if (!('mediaSession' in navigator)) return
    const handlers: Partial<Record<MediaSessionAction, MediaSessionActionHandler>> = {
      play: () => {
        void this.start()
      },
      pause: () => {
        if (this.playing || this.waiting) this.toggle()
      },
      nexttrack: () => this.next(),
      previoustrack: this.previous,
      seekto: (e) => this.seek(e.seekTime ?? 0),
      seekforward: (e) => this.seek(this.queue.time + (e.seekOffset ?? 10)),
      seekbackward: (e) => this.seek(this.queue.time - (e.seekOffset ?? 10)),
    }
    for (const [action, handler] of Object.entries(handlers)) {
      try {
        navigator.mediaSession.setActionHandler(
          action as MediaSessionAction,
          remove ? null : handler,
        )
      } catch {
        /* Unsupported action. */
      }
    }
  }
  close(clear = false) {
    this.closed = true
    clearTimeout(this.alarm)
    this.sleepUntil = null
    document.removeEventListener('visibilitychange', this.expireSleep)
    window.removeEventListener('offline', this.network)
    window.removeEventListener('online', this.network)
    this.unsubscribe()
    this.reset()
    window.removeEventListener('pagehide', this.saveTime)
    document.removeEventListener('visibilitychange', this.saveTime)
    this.bindSession(true)
    if ('mediaSession' in navigator) navigator.mediaSession.metadata = null
    if (clear) {
      localStorage.removeItem(this.progressKey)
      localStorage.removeItem(this.queueKey)
    }
  }
}

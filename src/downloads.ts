import type { IDBPDatabase } from 'idb'
import type { Library, Schema } from './library'
import { checksum, mediaUrl, sameVersion, type SourceFile, type Track } from './model'
import { Observable } from './observable'

// Array keys cannot collide with v1's string keys for preferences and playable audio.
export const parts = (id: string) => IDBKeyRange.bound([id], [id, []])
const key = (id: string): ['download', string] => ['download', id]
const concurrent = 2
const checkpointSize = 512 * 1024
const storageError = 'Not enough device storage. Free up space and retry.'

export interface DownloadJob extends SourceFile {
  state: 'queued' | 'paused' | 'failed' | 'done'
  saved: number
  received: number
  created: number
  etag?: string
  error?: string
}

export class DownloadManager extends Observable {
  readonly jobs = new Map<string, DownloadJob>()
  private running = new Map<string, AbortController>()
  private reserved = new Set<DownloadJob>()
  private retries = new Map<string, ReturnType<typeof setTimeout>>()
  private attempted = new WeakSet<DownloadJob>()
  private ready = false
  private sequence = 0
  available?: number

  constructor(
    private lib: Library,
    private db: IDBPDatabase<Schema>,
  ) {
    super()
  }

  async restore() {
    const records = await this.db.getAll(
      'settings',
      IDBKeyRange.bound(['download'], ['download', []]),
    )
    const jobs = records.filter((r): r is DownloadJob => 'state' in r)
    for (const job of jobs.sort((a, b) => a.created - b.created)) {
      this.sequence = job.created
      job.received = job.saved
      this.jobs.set(job.id, job)
    }
    // Wait for a successful account sync before resuming any saved byte ranges.
    const stale = this.stale(this.lib.tracks)
    if (stale.length) await this.cancelIds(stale)
  }

  stale(tracks: Map<string, Track>) {
    const ids: string[] = []
    for (const job of this.jobs.values()) {
      const t = tracks.get(job.id)
      if (!t || !sameVersion(t, job) || !!t.offline !== (job.state === 'done')) ids.push(job.id)
    }
    return ids
  }

  connected() {
    this.ready = true
    this.pump()
  }
  disconnected() {
    this.ready = false
    for (const controller of this.running.values()) controller.abort()
    this.changed()
  }
  stop() {
    this.disconnected()
    for (const timer of this.retries.values()) clearTimeout(timer)
    this.retries.clear()
    this.jobs.clear()
  }
  runningNow(id: string) {
    return this.running.has(id) && !this.running.get(id)?.signal.aborted
  }
  get waiting() {
    return !this.ready
  }
  private current(job: DownloadJob) {
    return !this.lib.signal.aborted && this.jobs.get(job.id) === job
  }

  enqueue(ids: string[]) {
    if (this.lib.local || this.lib.signal.aborted) return 0
    const added: DownloadJob[] = []
    if ([...this.jobs.values()].every((job) => job.state === 'done')) this.clearFinished()
    for (const id of ids) {
      const track = this.lib.tracks.get(id)
      if (!track || track.offline || this.jobs.has(id)) continue
      const { name, size, modified } = track
      const job: DownloadJob = {
        id,
        name,
        size,
        modified,
        checksum: track.checksum,
        state: 'queued',
        saved: 0,
        received: 0,
        created: ++this.sequence,
      }
      this.jobs.set(id, job)
      added.push(job)
    }
    if (added.length) {
      void navigator.storage?.persist?.().catch(() => false)
      void this.save(added)
    }
    return added.length
  }

  private async save(jobs: DownloadJob[]) {
    this.changed()
    try {
      await this.lib.commit(async () => {
        const tx = this.db.transaction('settings', 'readwrite')
        const pending = jobs.filter((job) => this.current(job) && job.state !== 'done')
        await Promise.all([tx.done, ...pending.map((job) => tx.store.put(job, key(job.id)))])
      })
    } catch {
      for (const job of jobs) {
        if (!this.current(job)) continue
        job.state = 'failed'
        job.error = 'Could not save the download. Check device storage.'
        this.running.get(job.id)?.abort()
      }
    }
    this.pump()
  }

  private matching(id?: string) {
    return [...this.jobs.values()].filter((job) => !id || job.id === id)
  }
  pause(id?: string) {
    const jobs = this.matching(id).filter((job) => job.state === 'queued')
    for (const job of jobs) {
      this.clearRetry(job.id)
      job.state = 'paused'
      this.running.get(job.id)?.abort()
    }
    return this.save(jobs)
  }
  resume(id?: string) {
    return this.restart('paused', id)
  }
  retry(id?: string) {
    return this.restart('failed', id)
  }
  private restart(state: 'paused' | 'failed', id?: string) {
    const jobs = this.matching(id).filter((job) => job.state === state)
    for (const job of jobs) {
      this.attempted.delete(job)
      job.state = 'queued'
      job.error = undefined
    }
    return this.save(jobs)
  }
  forget(ids: string[]) {
    for (const id of ids) {
      this.clearRetry(id)
      this.jobs.delete(id)
      this.running.get(id)?.abort()
    }
    if (ids.length) this.changed()
  }
  clearFinished() {
    this.forget(
      this.matching()
        .filter((job) => job.state === 'done')
        .map((job) => job.id),
    )
  }
  cancel(id?: string) {
    return this.cancelIds(
      this.matching(id)
        .filter((job) => job.state !== 'done')
        .map((job) => job.id),
    )
  }
  private async cancelIds(ids: string[]) {
    this.forget(ids)
    try {
      await this.lib.commit(async () => {
        const tx = this.db.transaction(['settings', 'audio'], 'readwrite')
        const writes: Promise<unknown>[] = []
        for (const id of ids) {
          writes.push(tx.objectStore('settings').delete(key(id)))
          writes.push(tx.objectStore('audio').delete(parts(id)))
        }
        await Promise.all([tx.done, ...writes])
      })
    } catch {
      if (!this.lib.signal.aborted) this.lib.notify('Could not clear partial downloads.')
    }
    this.pump()
  }

  private clearRetry(id: string) {
    clearTimeout(this.retries.get(id))
    this.retries.delete(id)
  }

  private pump() {
    if (this.ready && !this.lib.signal.aborted && navigator.onLine !== false) {
      for (const job of this.jobs.values()) {
        if (this.running.size >= concurrent) break
        if (job.state !== 'queued' || this.running.has(job.id) || this.retries.has(job.id)) continue
        const controller = new AbortController()
        this.running.set(job.id, controller)
        void this.run(job, controller)
      }
    }
    this.changed()
  }

  private async run(job: DownloadJob, controller: AbortController) {
    const { signal } = controller
    try {
      const track = this.lib.tracks.get(job.id)
      if (!track || track.offline || !sameVersion(track, job)) {
        await this.cancel(job.id)
        return
      }
      const estimate = await navigator.storage?.estimate?.().catch(() => undefined)
      signal.throwIfAborted()
      if (estimate?.quota != null && estimate.usage != null) {
        this.available = Math.max(0, estimate.quota - estimate.usage)
        let needed = job.size - job.saved
        for (const other of this.reserved) needed += other.size - other.saved
        if (needed > this.available) throw new Error(storageError)
      }
      this.reserved.add(job)
      // Reset the idle deadline on each chunk. A slow but progressing file is fine.
      const request = new AbortController()
      const cancel = () => request.abort()
      signal.addEventListener('abort', cancel, { once: true })
      let timer: ReturnType<typeof setTimeout> | undefined
      const progress = () => {
        clearTimeout(timer)
        timer = setTimeout(
          () =>
            request.abort(new DOMException('Download stalled. Retry to resume.', 'TimeoutError')),
          45000,
        )
      }
      progress()
      try {
        await this.transfer(job, request.signal, progress)
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', cancel)
      }
    } catch (e) {
      if (!signal.aborted && this.current(job)) {
        controller.abort()
        if (navigator.onLine === false) this.ready = false
        else if (e instanceof TypeError && !this.attempted.has(job)) {
          // A momentary connection drop may never generate a browser offline event.
          this.attempted.add(job)
          this.retries.set(
            job.id,
            setTimeout(() => {
              this.retries.delete(job.id)
              this.pump()
            }, 3000),
          )
        } else {
          job.state = 'failed'
          job.error =
            (e as Error).name === 'TimeoutError'
              ? 'Download stalled. Retry to resume.'
              : (e as Error).name === 'QuotaExceededError' || e instanceof RangeError
                ? storageError
                : e instanceof TypeError || e instanceof DOMException
                  ? 'Connection interrupted. Retry when online.'
                  : (e as Error).message
          await this.save([job])
        }
      }
    } finally {
      job.received = job.saved
      this.reserved.delete(job)
      this.running.delete(job.id)
      this.pump()
    }
  }

  private async transfer(job: DownloadJob, signal: AbortSignal, progress: () => void) {
    const offset = job.saved
    const response = await fetch(mediaUrl(job), {
      signal,
      cache: 'no-store',
      headers: offset ? { Range: 'bytes=' + offset + '-' } : {},
    })
    signal.throwIfAborted()
    const etag = response.headers.get('etag') || undefined
    if (response.status === 206) {
      const expected = 'bytes ' + offset + '-' + (job.size - 1) + '/' + job.size
      if (
        response.headers.get('content-range') !== expected ||
        (offset && job.etag && job.etag !== etag)
      ) {
        await this.resetPartial(job)
        throw new Error('File changed. Sync and retry.')
      }
    } else if (response.status === 200) {
      // A server may ignore Range. Never concatenate a full response with a partial copy.
      if (offset) await this.resetPartial(job)
    } else {
      if (response.status === 416) await this.resetPartial(job)
      throw new Error(
        response.status === 401
          ? 'Reconnect Google Drive and retry.'
          : 'Download failed. Try again.',
      )
    }
    if (!response.body) throw new Error('Incomplete audio file. Retry or sync if the file changed.')
    job.etag = etag
    const bytes = new Uint8Array(job.size)
    if (job.saved) {
      // Read one saved chunk at a time so resume needs only one full-size buffer.
      let start = 0
      const tx = this.db.transaction('audio')
      let cursor = await tx.store.openCursor(parts(job.id))
      while (cursor) {
        const chunk = cursor.value
        if (cursor.key[1] !== start || start + chunk.byteLength > job.saved) break
        bytes.set(new Uint8Array(chunk), start)
        start += chunk.byteLength
        cursor = await cursor.continue()
      }
      await tx.done
      signal.throwIfAborted()
      if (start !== job.saved || cursor) {
        await this.resetPartial(job)
        throw new Error('Partial download missing. Retry to start again.')
      }
    }
    const reader = response.body.getReader()
    let lastUpdate = 0
    try {
      while (true) {
        const { value, done } = await reader.read()
        signal.throwIfAborted()
        if (done) break
        progress()
        if (job.received + value.length > job.size) {
          await this.resetPartial(job)
          throw new Error('File size changed. Sync and retry.')
        }
        bytes.set(value, job.received)
        job.received += value.length
        if (Date.now() - lastUpdate >= 120) {
          lastUpdate = Date.now()
          this.changed()
        }
        if (job.received < job.size && (!job.saved || job.received - job.saved >= checkpointSize))
          await this.checkpoint(job, bytes)
      }
      if (job.received !== job.size)
        throw new Error('Incomplete audio file. Retry or sync if the file changed.')
    } finally {
      reader.releaseLock()
      if (this.current(job) && job.received > job.saved && job.received < job.size)
        await this.checkpoint(job, bytes)
    }
    signal.throwIfAborted()
    const expected = job.checksum || this.lib.tracks.get(job.id)?.checksum
    if (expected && (await checksum(bytes.buffer)) !== expected) {
      await this.resetPartial(job)
      throw new Error('File changed or damaged. Sync and retry.')
    }
    await this.complete(job, bytes.buffer, signal)
  }

  private resetPartial(job: DownloadJob) {
    return this.lib.commit(async () => {
      if (!this.current(job)) return
      const tx = this.db.transaction(['audio', 'settings'], 'readwrite')
      await Promise.all([
        tx.done,
        tx.objectStore('audio').delete(parts(job.id)),
        tx.objectStore('settings').put({ ...job, saved: 0, received: 0 }, key(job.id)),
      ])
      job.saved = job.received = 0
    })
  }

  private checkpoint(job: DownloadJob, bytes: Uint8Array) {
    return this.lib.commit(async () => {
      if (!this.current(job)) return
      const saved = job.received
      const tx = this.db.transaction(['audio', 'settings'], 'readwrite')
      await Promise.all([
        tx.done,
        tx.objectStore('audio').put(bytes.slice(job.saved, saved).buffer, [job.id, job.saved]),
        tx.objectStore('settings').put({ ...job, saved }, key(job.id)),
      ])
      job.saved = saved
    })
  }

  private complete(job: DownloadJob, bytes: ArrayBuffer, signal: AbortSignal) {
    return this.lib.commit(async () => {
      signal.throwIfAborted()
      if (!this.current(job)) return
      const tx = this.db.transaction(['audio', 'settings', 'tracks'], 'readwrite')
      const current = await tx.objectStore('tracks').get(job.id)
      signal.throwIfAborted()
      if (!current || !sameVersion(job, current)) throw new Error('File changed. Sync and retry.')
      const track = { ...current, offline: true }
      const abort = () => tx.abort()
      signal.addEventListener('abort', abort, { once: true })
      try {
        await Promise.all([
          tx.done,
          tx.objectStore('audio').delete(parts(job.id)),
          tx.objectStore('audio').put(bytes, job.id),
          tx.objectStore('settings').delete(key(job.id)),
          tx.objectStore('tracks').put(track),
        ])
      } finally {
        signal.removeEventListener('abort', abort)
      }
      job.state = 'done'
      job.saved = job.size
      this.lib.tracks.set(job.id, track)
      this.lib.changed()
    })
  }
}

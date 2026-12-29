import { useState, useSyncExternalStore } from 'react'
import { Check, ChevronRight, CloudDownload, Pause, Play, RotateCw, X } from 'lucide-react'
import type { Library } from './library'
import type { DownloadJob, DownloadManager } from './downloads'
import { size } from './model'
import { Cover } from './Playback'
import { Modal } from './shared'

function percent(received: number, total: number) {
  return (total ? Math.floor((100 * received) / total) : 0) + '%'
}

function status(manager: DownloadManager, job: DownloadJob) {
  if (job.state === 'done') return 'Downloaded'
  if (job.state === 'paused') return 'Paused'
  if (job.state === 'failed') return 'Failed'
  if (!navigator.onLine) return 'Waiting for connection'
  if (manager.waiting) return 'Waiting for sync'
  return manager.runningNow(job.id) ? 'Downloading' : 'Queued'
}

export function DownloadStatus({ manager, id }: { manager: DownloadManager; id: string }) {
  const text = useSyncExternalStore(manager.subscribe, () => {
    const job = manager.jobs.get(id)
    if (!job || job.state === 'done') return ''
    return status(manager, job) + ' · ' + percent(job.received, job.size)
  })
  return text ? <span className="download-status">{text}</span> : null
}

function totals(jobs: DownloadJob[]) {
  let received = 0
  let total = 0
  let done = 0
  for (const job of jobs) {
    received += job.received
    total += job.size
    if (job.state === 'done') done++
  }
  return { done, received, total }
}

export function DownloadSummary({ manager, open }: { manager: DownloadManager; open: () => void }) {
  useSyncExternalStore(manager.subscribe, manager.snapshot)
  const jobs = [...manager.jobs.values()]
  if (!jobs.length) return null
  const { done, received, total } = totals(jobs)
  const failed = jobs.filter((job) => job.state === 'failed').length
  const pending = jobs.some((job) => job.state === 'queued')
  const title =
    done === jobs.length
      ? 'Downloads complete'
      : pending
        ? !navigator.onLine
          ? 'Waiting for connection'
          : manager.waiting
            ? 'Waiting for sync'
            : 'Downloading'
        : jobs.some((job) => job.state === 'paused')
          ? 'Downloads paused'
          : 'Download failed'
  return (
    <button className="download-summary" aria-label="Manage downloads" onClick={open}>
      <CloudDownload size={23} />
      <div className="grow min-w-0">
        <strong>{title}</strong>
        <span>
          {done} of {jobs.length} saved{failed ? ' · ' + failed + ' failed' : ''}
        </span>
        <progress max={total} value={received} aria-label="Overall download progress" />
      </div>
      {percent(received, total)}
      <ChevronRight size={18} />
    </button>
  )
}

export function DownloadPanel({ library, close }: { library: Library; close: () => void }) {
  const [limit, setLimit] = useState(50)
  const manager = library.downloads
  useSyncExternalStore(manager.subscribe, manager.snapshot)
  const jobs = [...manager.jobs.values()]
  const { done, received, total } = totals(jobs)
  const visible = jobs.filter((job) => job.state !== 'done')
  if (visible.length < limit)
    visible.push(...jobs.filter((job) => job.state === 'done').slice(0, limit - visible.length))
  const some = (state: DownloadJob['state']) => jobs.some((job) => job.state === state)
  return (
    <Modal title="Download manager" close={close} extra="download-panel">
      {jobs.length ? (
        <>
          <div className="download-total">
            <div className="flex items-center justify-between">
              <h3>
                {done} of {jobs.length} saved
              </h3>
              <strong>{percent(received, total)}</strong>
            </div>
            <progress max={total} value={received} aria-label="Download progress" />
            <p>
              {size(received)} of {size(total)}
              {manager.available != null && ' · ' + size(manager.available) + ' available'}
            </p>
          </div>
          <div className="download-controls">
            {some('queued') && <button onClick={() => void manager.pause()}>Pause all</button>}
            {some('paused') && <button onClick={() => void manager.resume()}>Resume all</button>}
            {some('failed') && <button onClick={() => void manager.retry()}>Retry failed</button>}
            {done < jobs.length && (
              <button onClick={() => void manager.cancel()}>Cancel all</button>
            )}
            {!!done && <button onClick={() => manager.clearFinished()}>Clear finished</button>}
          </div>
          <ul>
            {visible.slice(0, limit).map((job) => {
              const track = library.tracks.get(job.id)
              const title = track?.title || job.name
              return (
                <li key={job.id} className="download-item">
                  <Cover track={track} />
                  <div className="grow min-w-0">
                    <strong className="truncate block">{title}</strong>
                    <p>
                      {status(manager, job)} · {percent(job.received, job.size)}
                    </p>
                    {job.state !== 'done' && (
                      <progress
                        max={job.size}
                        value={job.received}
                        aria-label={'Progress for ' + title}
                      />
                    )}
                    {job.error && <p className="destructive">{job.error}</p>}
                  </div>
                  {job.state === 'done' ? (
                    <Check className="active mx-2" size={21} />
                  ) : (
                    <div className="flex">
                      {job.state === 'failed' ? (
                        <button
                          className="control active"
                          aria-label={'Retry ' + title}
                          onClick={() => void manager.retry(job.id)}
                        >
                          <RotateCw size={19} />
                        </button>
                      ) : job.state === 'paused' ? (
                        <button
                          className="control active"
                          aria-label={'Resume ' + title}
                          onClick={() => void manager.resume(job.id)}
                        >
                          <Play size={19} />
                        </button>
                      ) : (
                        <button
                          className="control active"
                          aria-label={'Pause ' + title}
                          onClick={() => void manager.pause(job.id)}
                        >
                          <Pause size={19} />
                        </button>
                      )}
                      <button
                        className="control"
                        aria-label={'Cancel ' + title}
                        onClick={() => void manager.cancel(job.id)}
                      >
                        <X size={19} />
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {jobs.length > limit && (
            <button className="secondary mt-4 w-full" onClick={() => setLimit(limit + 50)}>
              Show more downloads
            </button>
          )}
        </>
      ) : (
        <p className="detail">No downloads in progress.</p>
      )}
    </Modal>
  )
}

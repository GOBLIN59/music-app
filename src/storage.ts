import type { Library } from './library'

export async function storageStats(lib: Library) {
  const storage = navigator.storage
  const [estimate, persistent] = await Promise.all([
    storage?.estimate?.().catch(() => undefined),
    storage?.persisted?.().catch(() => undefined),
  ])
  const { usage, quota } = estimate ?? {}
  let savedTracks = 0,
    savedBytes = 0,
    partialBytes = 0,
    remainingBytes = 0
  for (const t of lib.tracks.values())
    if (t.offline) {
      savedTracks++
      savedBytes += t.size
    }
  for (const job of lib.downloads.jobs.values())
    if (job.state !== 'done') {
      partialBytes += job.saved
      remainingBytes += job.size - job.saved
    }
  return {
    savedTracks,
    savedBytes,
    partialBytes,
    remainingBytes,
    persistent,
    usage,
    quota,
    available: quota != null && usage != null ? Math.max(0, quota - usage) : undefined,
  }
}

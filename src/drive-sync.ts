import type { Library } from './library'
import { getJSON } from './model'
import { Observable } from './observable'

const interval = 15 * 60_000

// One scheduler per open library. Never run a background service or reload the page.
export class DriveSync extends Observable {
  online = navigator.onLine
  connected = false
  email = ''
  checking = false
  private active = false
  private retry?: number
  private timer?: number
  private request?: AbortController

  constructor(private lib: Library) {
    super()
  }

  start(verifiedEmail?: string) {
    if (this.active || this.lib.local || this.lib.signal.aborted) return
    this.active = true
    window.addEventListener('online', this.refresh)
    window.addEventListener('offline', this.offline)
    document.addEventListener('visibilitychange', this.resume)
    this.lib.signal.addEventListener('abort', this.stop, { once: true })
    this.timer = window.setInterval(this.resume, interval)
    if (verifiedEmail && this.online) {
      this.connected = true
      this.email = verifiedEmail
      this.changed()
      void this.lib.sync()
    } else this.refresh()
  }

  private resume = () => {
    if (
      document.visibilityState === 'visible' &&
      !this.lib.syncStatus &&
      (this.lib.downloads.waiting || Date.now() - (this.lib.prefs.lastSync ?? 0) > 300000)
    )
      this.refresh()
  }
  private offline = () => {
    window.clearTimeout(this.retry)
    this.request?.abort()
    this.request = undefined
    this.online = false
    this.connected = false
    this.checking = false
    this.lib.downloads.disconnected()
    this.changed()
  }
  refresh = () => {
    void this.check(true)
  }
  private async check(canRetry: boolean) {
    if (!this.active || this.checking || !navigator.onLine) return
    window.clearTimeout(this.retry)
    this.online = true
    this.checking = true
    const request = new AbortController()
    this.request = request
    this.changed()
    const deadline = window.setTimeout(() => request.abort(), 10000)
    const status = await getJSON<{ account?: { id: string; email: string } }>(
      'status',
      request.signal,
    ).catch(() => null)
    window.clearTimeout(deadline)
    if (this.request !== request) return
    this.request = undefined
    this.checking = false
    if (status?.account?.id === this.lib.scope) {
      this.connected = true
      this.email = status.account.email
      void this.lib.sync()
    } else {
      this.lib.downloads.disconnected()
      this.connected = false
      this.email = ''
      if (!status) {
        this.lib.notify('Cannot reach Drive. Saved music is still available.')
        if (document.visibilityState === 'visible' && canRetry)
          this.retry = window.setTimeout(() => void this.check(false), 5000)
      }
    }
    this.changed()
  }
  private stop = () => {
    this.active = false
    this.checking = false
    this.request?.abort()
    this.request = undefined
    window.clearInterval(this.timer)
    window.clearTimeout(this.retry)
    window.removeEventListener('online', this.refresh)
    window.removeEventListener('offline', this.offline)
    document.removeEventListener('visibilitychange', this.resume)
  }
}

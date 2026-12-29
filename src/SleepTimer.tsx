import { useEffect, useState, useSyncExternalStore } from 'react'
import { Check } from 'lucide-react'
import type { Player } from './player'
import { Modal } from './shared'

const choices = [5, 15, 30, 45, 60]

// The player only announces set and expiry, so the countdown ticks here.
export function useSleepLabel(player: Player) {
  const until = useSyncExternalStore(player.subscribe, () => player.sleepUntil)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (typeof until !== 'number') return
    const tick = () => setNow(Date.now())
    tick()
    const timer = window.setInterval(tick, 5000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [until])
  if (until === null) return ''
  if (until === 'end-of-track') return 'End of track'
  return Math.max(1, Math.ceil((until - Math.max(now, Date.now())) / 60000)) + ' min left'
}

export function SleepSheet({ player: p, close }: { player: Player; close: () => void }) {
  const label = useSleepLabel(p)
  const set = (value: number | 'end-of-track' | null) => {
    p.setSleepTimer(value)
    close()
  }
  return (
    <Modal title="Sleep timer" close={close}>
      <p className="detail mb-3">
        {label ? 'Music will pause: ' + label.toLowerCase() : 'Pause the music automatically.'}
      </p>
      <div className="menu">
        {choices.map((minutes) => (
          <button key={minutes} onClick={() => set(minutes)}>
            {minutes === 60 ? '1 hour' : minutes + ' minutes'}
          </button>
        ))}
        <button aria-pressed={p.sleepUntil === 'end-of-track'} onClick={() => set('end-of-track')}>
          End of this track
          {p.sleepUntil === 'end-of-track' && <Check />}
        </button>
        {!!label && (
          <button className="destructive" onClick={() => set(null)}>
            Turn off timer
          </button>
        )}
      </div>
    </Modal>
  )
}

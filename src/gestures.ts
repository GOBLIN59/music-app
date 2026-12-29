import { useRef, type MouseEvent, type PointerEvent } from 'react'

type Handlers = { left?: () => void; right?: () => void; up?: () => void; down?: () => void }
type Start = { id: number; x: number; y: number; at: number; axis?: 'x' | 'y' }

// Touch-only swipes. Mouse and keyboard users have buttons for every action.
export function useSwipe() {
  const start = useRef<Start | undefined>(undefined)
  const swiped = useRef(false)
  return (handlers: Handlers, distance = 64) => {
    const reset = (element: HTMLElement) => {
      start.current = undefined
      element.style.removeProperty('--swipe-x')
      delete element.dataset.swipe
    }
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        swiped.current = false
        if (e.pointerType !== 'touch' || !e.isPrimary) return
        start.current = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp }
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const from = start.current
        if (!from || from.id !== e.pointerId) return
        const x = e.clientX - from.x
        const y = e.clientY - from.y
        if (!from.axis) {
          if (Math.hypot(x, y) < 12) return
          // A finger that rested first is a long press, not a swipe.
          if (e.timeStamp - from.at > 400) return reset(e.currentTarget)
          from.axis = Math.abs(x) > Math.abs(y) * 1.4 ? 'x' : 'y'
        }
        if (from.axis === 'x' && (x > 0 ? handlers.right : handlers.left)) {
          e.currentTarget.style.setProperty('--swipe-x', Math.max(-96, Math.min(96, x)) + 'px')
          e.currentTarget.dataset.swipe = Math.abs(x) >= distance ? 'ready' : 'moving'
        }
      },
      onPointerUp(e: PointerEvent<HTMLElement>) {
        const from = start.current
        reset(e.currentTarget)
        if (!from?.axis || from.id !== e.pointerId) return
        swiped.current = true
        const x = e.clientX - from.x
        const y = e.clientY - from.y
        const delta = from.axis === 'x' ? x : y
        if (Math.abs(delta) < distance) return
        if (from.axis === 'x') (x > 0 ? handlers.right : handlers.left)?.()
        else (y > 0 ? handlers.down : handlers.up)?.()
      },
      onPointerCancel: (e: PointerEvent<HTMLElement>) => reset(e.currentTarget),
      onClickCapture(e: MouseEvent) {
        if (swiped.current && e.detail) {
          e.preventDefault()
          e.stopPropagation()
        }
        swiped.current = false
      },
    }
  }
}

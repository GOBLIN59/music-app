export class Observable {
  private listeners = new Set<() => void>()
  private version = 0
  snapshot = () => this.version
  subscribe = (callback: () => void) => {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }
  changed = () => {
    this.version++
    this.listeners.forEach((fn) => fn())
  }
}

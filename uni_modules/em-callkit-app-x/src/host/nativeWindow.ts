import type { CallMessages } from '../ui/messages'

export interface NativePort {
  sendMiniWindow(raw: string): void
  setMiniWindowListener(callback: ((payload: string) => void) | null): void
}

let counter = 0

// A fresh surface scopes every command to exactly one call and one minimization.
// No RTC credentials, member profiles or Vue components cross this boundary.
export function createNativeWindow(port: NativePort, generation: number, handlers: {
  suspended: () => void
  detached: () => void
  prepared: () => void
  fallback: () => void
  restore: () => void
  released: () => void
  rollback: () => void
  prompted: () => void
  settings: () => void
  move: (point: { x: number; y: number }) => void
  log: (error: unknown) => void
}) {
  const surface = 'native-' + Date.now() + '-' + ++counter + '-' + generation
  let phase: 'preparing' | 'ready' | 'releasing' | 'released' | 'closed' = 'preparing'
  let seq = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = ''
  let prompt: CallMessages | undefined

  function send(op: string, data = {}) {
    try {
      port.sendMiniWindow(JSON.stringify({ ...data, op, surface, seq: ++seq }))
      return true
    } catch (error) {
      handlers.log(error)
      return false
    }
  }
  function close() {
    if (phase === 'closed') return
    phase = 'closed'
    clearTimeout(timer)
    try { port.setMiniWindowListener(null) } catch (error) { handlers.log(error) }
    send('close')
  }
  function fallback() {
    if (phase === 'closed') return
    close()
    handlers.fallback()
  }
  function rollback() {
    if (phase !== 'releasing' && phase !== 'released') return
    clearTimeout(timer)
    phase = 'ready'
    last = ''
    handlers.rollback()
  }
  function requestPermission(messages: CallMessages) {
    const api = uni as any
    if (!api.showModal) return fallback()
    // A late modal completion must never open settings for a subsequent call.
    try {
      handlers.prompted()
      api.showModal({
        title: messages.minimize, content: messages.overlayPermission,
        success(result: { confirm: boolean }) {
          if (phase !== 'preparing') return
          if (!result.confirm) return fallback()
          handlers.settings()
          if (phase === 'preparing' && send('settings')) timer = setTimeout(fallback, 2500)
          else fallback()
        },
        fail: fallback
      })
    } catch (error) { handlers.log(error); fallback() }
  }
  function receive(payload: string) {
    let event
    try { event = JSON.parse(payload) } catch { return }
    if (!event || phase === 'closed' || event.surface !== surface) return
    // Scene loss destroys the entire surface, including in-flight commands.
    if (event.type === 'suspended' || event.type === 'detached') {
      close()
      if (event.type === 'suspended') handlers.suspended()
      else handlers.detached()
      return
    }
    if (event.type === 'failed') return fallback()
    if (event.seq !== seq) return
    if (event.type === 'move') {
      if (phase !== 'ready') return
      if (Number.isFinite(event.x) && Number.isFinite(event.y)) handlers.move({ x: event.x, y: event.y })
      return
    }
    if (event.type === 'restore') {
      if (phase === 'ready') handlers.restore()
      return
    }
    if (phase === 'preparing') {
      clearTimeout(timer)
      if (event.type === 'permission' && prompt) {
        const messages = prompt
        prompt = undefined
        requestPermission(messages)
      } else if (event.type === 'ready') {
        phase = 'ready'
        handlers.prepared()
      } else fallback()
    } else if (phase === 'releasing') {
      if (event.type !== 'released') return rollback()
      clearTimeout(timer)
      phase = 'released'
      handlers.released()
    } else if (event.type === 'video-error') {
      handlers.log(new Error('原生小窗视频绑定失败，显示通话图标'))
    }
  }
  return {
    prepare(data: object, permission?: CallMessages) {
      prompt = permission
      try { port.setMiniWindowListener(receive) }
      catch (error) { handlers.log(error); fallback(); return }
      timer = setTimeout(fallback, 1800)
      if (!send('prepare', data)) fallback()
    },
    update(data: object) {
      if (phase !== 'ready') return
      const key = JSON.stringify(data)
      if (key === last) return
      last = key
      if (!send('update', data)) fallback()
    },
    release() {
      if (phase !== 'ready') return
      phase = 'releasing'
      timer = setTimeout(rollback, 800)
      if (!send('release')) rollback()
    },
    rollback, close
  }
}

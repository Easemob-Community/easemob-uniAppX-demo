export const STAGE_PADDING = 12
export const CARD_GAP = 8
const stageTop = 4
const stageBottom = 12
export const stageStyle = {
  paddingTop: stageTop + 'px', paddingBottom: stageBottom + 'px',
  paddingLeft: STAGE_PADDING + 'px', paddingRight: STAGE_PADDING + 'px'
}

// Reserve space for the name and mute badge before sizing the avatar.
function tileMetrics(width: number, height: number) {
  const compact = height < 120 || width < 112
  const tiny = height < 88 || width < 64
  let avatar = width < 136 ? { size: 44, fontSize: 16 } : { size: 54, fontSize: 18 }
  if (compact) avatar = { size: 28, fontSize: 12 }
  if (tiny) {
    // Leave 16px for the nickname and 13px for the status, plus spacing.
    const available = Math.min(height - 34, width >= 56 ? width - 38 : width - 4)
    avatar = { size: Math.max(0, Math.min(22, available)), fontSize: 10 }
  }
  return {
    compact, avatar,
    cameraHint: height < 56 || width < 50 ? '' : compact ? '摄像头已关' : '摄像头已关闭',
    muteStyle: compact ? { width: '16px', height: '16px', top: '2px', right: '2px' } : {},
    labelStyle: compact ? {
      left: '3px', bottom: '2px', padding: '1px 3px', fontSize: '10px',
      lineHeight: '12px', maxWidth: Math.max(1, width - 6) + 'px'
    } : {},
    hintStyle: compact ? { marginTop: '1px', fontSize: '10px', lineHeight: '12px' } : {}
  }
}

// The viewport already excludes the header, status, controls and safe areas.
export function groupGridLayout(viewportWidth: number, viewportHeight: number,
  count: number, columns: number, ratio: number, gap: number) {
  const width = Math.floor(viewportWidth) - STAGE_PADDING * 2
  const height = Math.floor(viewportHeight) - stageTop - stageBottom
  if (![width, height, ratio, gap].every(Number.isFinite) || height <= 0 || ratio <= 0 || gap < 0 ||
      !Number.isInteger(count) || count < 1 || !Number.isInteger(columns) || columns < 1) return null

  const rows = Math.ceil(count / columns)
  const base = Math.floor((width - (columns - 1) * gap) / columns)
  if (base < 1) return null
  const fit = Math.floor((height - (rows - 1) * gap) * ratio / rows)
  // Scroll instead of shrinking below the minimum or stretching landscape tiles.
  const cardWidth = Math.min(base, Math.max(64, Math.ceil(64 * ratio), fit))
  const cardHeight = Math.floor(cardWidth / ratio)
  const content = rows * cardHeight + (rows - 1) * gap
  if (cardHeight < 1 || !Number.isFinite(content)) return null
  const top = Math.max(0, Math.floor((height - content) / 2))
  const positions = Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / columns)
    const n = Math.min(columns, count - row * columns)
    const left = Math.floor((width - n * cardWidth - (n - 1) * gap) / 2)
    return {
      left: left + (index % columns) * (cardWidth + gap) + 'px',
      top: top + row * (cardHeight + gap) + 'px'
    }
  })
  return {
    cardWidth, cardHeight, positions,
    metrics: tileMetrics(cardWidth, cardHeight),
    gridStyle: { width: width + 'px', height: Math.max(height, content) + 'px' }
  }
}

type Done = (width: number, height: number) => void
type Next = (fn: () => void) => void

// Each attempt owns its timeout. A late callback must not clear a newer timer.
export function createGridMeasure(next: Next, read: (done: Done) => void, apply: Done,
  target: 'grid' | 'controls' = 'grid') {
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let warned = false
  function clearPending() {
    if (timer === undefined) return
    clearTimeout(timer)
    timer = undefined
  }
  function cancel() {
    generation++
    clearPending()
  }
  function schedule() {
    cancel()
    const id = generation
    function measure(attempt: number) {
      if (id !== generation) return
      let settled = false
      function finish(width: number, height: number) {
        if (id !== generation || settled) return
        settled = true
        clearPending()
        const valid = target === 'grid'
          ? width > STAGE_PADDING * 2 && height > stageTop + stageBottom
          : width > 0 && height > 0
        if (valid && Number.isFinite(width) && Number.isFinite(height)) {
          warned = false
          apply(Math.floor(width), Math.floor(height))
        } else if (attempt < 3) {
          timer = setTimeout(() => measure(attempt + 1), 80 * (attempt + 1))
        } else {
          if (!warned) console.warn('[CallKit] Unable to measure group ' + target + ', using fallback layout')
          warned = true
          apply(0, 0)
        }
      }
      timer = setTimeout(() => {
        timer = undefined
        finish(0, 0)
      }, 250)
      try {
        read(finish)
      } catch {
        finish(0, 0)
      }
    }
    next(() => measure(0))
  }
  return { schedule, cancel }
}

// Observe the viewport, not its content. On renderers without a native observer,
// recheck at low frequency so slot-only changes and late native mounts recover.
export function createGroupMeasurements(
  next: Next,
  read: (target: 'grid' | 'controls', done: Done) => void,
  applyGrid: Done,
  applyControls?: (height: number) => void
) {
  let recovery: ReturnType<typeof setTimeout> | undefined
  function clearRecovery() {
    if (recovery === undefined) return
    clearTimeout(recovery)
    recovery = undefined
  }
  function recoverIfNeeded(height: number) {
    clearRecovery()
    // An observer may never fire again if the native query failed after resize.
    if (disconnect && !height) {
      recovery = setTimeout(() => {
        recovery = undefined
        refresh()
      }, 2000)
    }
  }
  const grid = createGridMeasure(next, done => read('grid', done), (width, height) => {
    recoverIfNeeded(height)
    applyGrid(width, height)
  })
  const controls = createGridMeasure(next, done => read('controls', done), (_, height) => {
    recoverIfNeeded(height)
    applyControls?.(height)
  }, 'controls')
  let interval: ReturnType<typeof setInterval> | undefined
  let disconnect: (() => void) | undefined
  let active = false
  let expanded = false
  function refresh() {
    if (!active) return
    clearRecovery()
    if (expanded) controls.schedule()
    else grid.schedule()
  }
  function stop() {
    active = false
    grid.cancel()
    controls.cancel()
    if (interval !== undefined) clearInterval(interval)
    interval = undefined
    clearRecovery()
    disconnect?.()
    disconnect = undefined
  }
  function update(video: boolean, enlarged: boolean, observe?: (notify: () => void) => (() => void) | undefined) {
    if (!video) return stop()
    if (!active) {
      active = true
      disconnect = observe?.(refresh)
      if (!disconnect) interval = setInterval(refresh, 2000)
    }
    // Renderers using viewport dimensions for both modes keep measuring the grid.
    expanded = enlarged && !!applyControls
    if (expanded) grid.cancel()
    else controls.cancel()
    refresh()
  }
  return { update, stop }
}

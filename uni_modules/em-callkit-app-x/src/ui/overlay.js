// Shared by the fixed uvue component and the card-sized subNVue.
export function overlayState() {
  return { card: null, style: {}, duration: '', failed: false, avatarFailed: false }
}

export function overlayController(state, canvas, tick, nativeWindow) {
  const surface = Date.now() + '-' + Math.random()
  let active = false
  let timer, drag, box, bound, retry
  let revision = 0
  let suppressUntil = 0
  let keyboard = 0

  function action(type, extra = {}) {
    const card = state.card
    if (!card) return
    uni.$emit('em-callkit:window', { type, surface, callId: card.callId, generation: card.generation, ...extra })
  }
  function layout(x, y) {
    const card = state.card
    if (!card) return
    const info = uni.getWindowInfo?.() || uni.getSystemInfoSync()
    const width = (nativeWindow && info.screenWidth) || info.windowWidth || info.screenWidth
    const height = (nativeWindow && info.screenHeight) || info.windowHeight || info.screenHeight
    const safe = info.safeAreaInsets || {}
    const top = (safe.top || info.statusBarHeight || 0) + 8
    const banner = card.mode === 'incoming-banner'
    const size = card.group ? 84 : 76
    const w = banner ? width - 24 : card.video ? 100 : size
    const h = banner ? 80 : card.video ? 140 : size
    const right = width - w - 12
    const bottom = height - Math.max(keyboard, (safe.bottom || 0) + 56) - h - 8
    x = banner ? 12 : Math.max(12, Math.min(right, x ?? (card.left ? 12 : right)))
    y = banner ? top : Math.max(top, Math.min(bottom, y ?? top + 12))
    box = { x, y, right }
    const sizeStyle = { width: w + 'px', height: h + 'px' }
    const bounds = { ...sizeStyle, left: x + 'px', top: y + 'px' }
    state.style = { ...(nativeWindow ? sizeStyle : bounds), backgroundColor: card.theme?.overlayBackgroundColor || '#202634' }
    nativeWindow?.setStyle(bounds)
  }
  function resize() { layout(box?.x, box?.y) }
  function keyboardChanged(event) { keyboard = event.height || 0; resize() }

  let unbindFailed = false
  function bindError(event) {
    const data = event?.detail || event
    if ((data?.operation ?? data?.get?.('operation')) === 'unbindVideo') {
      unbindFailed = true
      return
    }
    const uid = data?.uid ?? data?.get?.('uid')
    if (!bound || !state.card?.uid || (uid != null && Number(uid) !== state.card.uid)) return
    state.failed = true
  }

  // nvue iOS can return null and report errors through bind-error instead.
  // A newer window/UID invalidates both delayed acknowledgements and retries.
  function unbind(done) {
    const stamp = ++revision
    clearTimeout(retry)
    const old = bound
    if (!old) { done?.(true); return }
    let attempts = 0
    function attempt() {
      if (stamp !== revision) return
      unbindFailed = false
      let result
      try { result = old.unbindVideo() }
      catch (error) { unbindFailed = true; console.warn('[CallWindow]', error) }
      function finish() {
        if (stamp !== revision) return
        if (!unbindFailed && (result == null || Number(result) === 0)) {
          bound = null
          done?.(true)
        } else if (done && ++attempts < 3) retry = setTimeout(attempt, 60)
        else {
          state.failed = true
          done?.(false)
        }
      }
      if (result == null && done) retry = setTimeout(finish, 40)
      else finish()
    }
    attempt()
  }

  function bind(uid) {
    unbind(ok => {
      if (!ok || !uid) return
      state.failed = false
      const stamp = revision
      let attempts = 0
      function attempt() {
        if (stamp !== revision || !active || state.card?.uid !== uid) return
        try {
          const target = canvas()
          if (target) {
            bound = target
            state.failed = false
            // iOS nvue may only submit the request. Native failures arrive via bind-error.
            const result = target.bindVideo(uid)
            if ((result == null || Number(result) === 0) && !state.failed) return
          }
        } catch (error) { console.warn('[CallWindow]', error) }
        if (++attempts < 5) retry = setTimeout(attempt, 80)
        else state.failed = true
      }
      tick(attempt)
    })
  }
  function updateDuration() {
    const start = state.card?.startedAt
    const seconds = start ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : 0
    state.duration = start ? String(Math.floor(seconds / 60)).padStart(2, '0') + ':' +
      String(seconds % 60).padStart(2, '0') : ''
  }
  function clear() {
    unbind()
    bound = null
    clearInterval(timer)
    timer = drag = box = null
    state.card = null
    nativeWindow?.hide('none', 0)
  }
  function receive(card) {
    if (!active) return
    if (card.mode === 'hidden' || (card.surface && card.surface !== surface)) {
      const old = state.card
      if (card.release?.surface === surface && old && old.callId === card.release.callId &&
          old.generation === card.release.generation) {
        unbind(ok => {
          if (ok) clear()
          uni.$emit('em-callkit:window', {
            type: ok ? 'released' : 'release-failed', callId: old.callId, generation: old.generation, surface
          })
        })
      } else clear()
      return
    }
    const old = state.card
    const fresh = old?.callId !== card.callId || old?.generation !== card.generation
    if (fresh || old.avatar !== card.avatar) state.avatarFailed = false
    state.card = card
    if (fresh) {
      layout(card.position?.x, card.position?.y)
      nativeWindow?.show('none', 0)
      clearInterval(timer)
      updateDuration()
      if (card.mode === 'minimized') timer = setInterval(updateDuration, 1000)
    }
    if (!fresh && old.theme?.overlayBackgroundColor !== card.theme?.overlayBackgroundColor) {
      state.style = { ...state.style, backgroundColor: card.theme?.overlayBackgroundColor || '#202634' }
    }
    if (fresh || old.uid !== card.uid) bind(card.uid)
    if (!card.surface) action('shown')
  }
  function activate(value) {
    if (value === active) return
    active = value
    if (active) uni.$emit('em-callkit:window', { type: 'probe' })
    else {
      const old = state.card
      clear()
      if (old) uni.$emit('em-callkit:window', { type: 'hidden', surface, callId: old.callId, generation: old.generation })
    }
  }
  function start(event) {
    if (!state.card?.draggable || !box) return
    const point = event.touches[0]
    drag = { ...box, sx: point.screenX ?? point.pageX, sy: point.screenY ?? point.pageY, moved: false }
  }
  function move(event) {
    if (!drag) return
    const point = event.touches[0]
    const dx = (point.screenX ?? point.pageX) - drag.sx
    const dy = (point.screenY ?? point.pageY) - drag.sy
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 6) return
    drag.moved = true
    layout(drag.x + dx, drag.y + dy)
  }
  function end() {
    if (drag?.moved) {
      suppressUntil = Date.now() + 350
      if (state.card.snap) layout(box.x < (12 + box.right) / 2 ? 12 : box.right, box.y)
      action('move', box)
    }
    drag = null
  }
  function click(type) {
    if (!state.card?.busy && Date.now() >= suppressUntil) action(type)
  }
  uni.$on('em-callkit:overlay', receive)
  uni.onWindowResize?.(resize)
  const keyboardId = uni.onKeyboardHeightChange?.(keyboardChanged)
  function dispose() {
    activate(false)
    uni.$off('em-callkit:overlay', receive)
    uni.offWindowResize?.(resize)
    if (typeof keyboardId === 'number') uni.offKeyboardHeightChange?.(keyboardId)
    // #ifndef UNI-APP-X
    // 传统 App 注册时不返回 ID，解绑必须使用同一回调。
    else if (uni.onKeyboardHeightChange) uni.offKeyboardHeightChange?.(keyboardChanged)
    // #endif
  }
  return { activate, dispose, bindError, start, move, end, click }
}

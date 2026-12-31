import { createGroupInvite, type InviteAction } from './groupInvite'
import type { CallKitCore, RtcReport } from '@easemob-community/callkit-core-v5'
import type { CallUiBridge, CallViewProps } from './callUiBridge'

/**
 * 通话页（nvue）与宿主（vue）之间的通信协议。
 *
 * 为什么不能直接把 `callkit` 传给页面：
 * uni-app App 端 `.vue` 页面跑在 WebView 的 JS 里，`.nvue` 页面跑在原生渲染引擎独立的
 * JS 上下文里，**两者的模块单例不共享**（官方原文：「vue 和 nvue 之间不公用」）。
 * 所以在 index.vue 里创建的 callkit，到 call.nvue 里 `getCallKit()` 一定是 null。
 * globalData / vuex 也只能过 JSON 可序列化的数据，函数与类实例过不去。
 *
 * 因此约定：
 * - 宿主 → 页面：`uni.$emit(CALL_STAGE_VIEW, viewSnapshot)`，view 是纯 JSON
 * - 页面 → 宿主：`uni.$emit(CALL_STAGE_ACTION, { type, ... })`，宿主查表执行
 */
export const CALL_STAGE_VIEW = 'em-callkit:view'
export const CALL_STAGE_ACTION = 'em-callkit:action'

export type CallStageAction =
  /** Requests only the current snapshot; ready never mutates a call. */
  | { type: 'ready' }
  // Optional for source compatibility only. Untagged actions are rejected at runtime.
  | ({ callId?: string } & (
    | InviteAction
    | { type: 'accept' }
    | { type: 'refuse' }
    | { type: 'hangup' }
    | { type: 'back' }
    | { type: 'rtc-event'; report: RtcReport }
    | { type: 'audio-muted'; muted: boolean; commandId?: number }
    | { type: 'video-muted'; muted: boolean; commandId?: number }
    | { type: 'media-command-failed'; kind: 'audio' | 'video'; commandId: number; error?: string }
    | { type: 'error'; error: string }
    /** Also terminates a matching active call on unexpected page unload. */
    | { type: 'closed' }
  ))

export interface CallStageHostOptions {
  callUi: CallUiBridge
  core: CallKitCore
  getMessages?: () => import('./messages').CallMessages
  present?: (view: CallViewProps) => void
  consume?: (action: CallStageAction & { pageId?: string }) => boolean
  onAttempt?: (action: string, callId: string) => void
  /** nvue 页面退场回调（复位“是否已在通话页”的标记） */
  onClosed?: () => void
  onAcceptFailed?: (callId: string, error: unknown) => void
  onEndFailed?: (callId: string, error: unknown) => void
  logger?: (message: string, data?: unknown) => void
}

/**
 * 在 vue 侧挂载通信中继。登录成功后调用一次，`logout` 时释放。
 * 返回 detach 函数，可重复调用（幂等）。
 */
export function attachCallStageHost(options: CallStageHostOptions): () => void {
  const { callUi, core } = options
  const log = (message: string, data?: unknown) => options.logger?.(`[CallStageHost] ${message}`, data)
  let disposed = false

  let navigationCallId = callUi.getView().callId
  let endingCallId: string | undefined
  let acceptResetId = 0
  let endResetId = 0

  const invite = createGroupInvite(core, callUi, () => emitView())
  const emitView = (view: CallViewProps = callUi.getView()) => {
    if (disposed) return
    if (!view.visible || !view.ringing || accepting?.callId !== view.callId) accepting = undefined
    if (view.visible && view.callId) navigationCallId = view.callId
    // Send a snapshot, never a mutable bridge reference.
    const snapshot = { ...view, ...invite.snapshot(view), acceptResetId, endResetId }
    if (options.present) options.present(snapshot)
    else uni.$emit(CALL_STAGE_VIEW, snapshot)
  }


  // Core 发送失败通过 callError 同步通知，参数/生命周期异常则可能直接抛出。
  // 两个入口共享本次操作的回执，下一次重试有独立的回执。
  type Operation = 'accept' | 'refuse' | 'hangup'
  type Attempt = { callId: string; action: Operation; failed: boolean }
  let accepting: Attempt | undefined
  let ending: Attempt | undefined
  const offChange = callUi.onChange((view) => {
    // 群内重新邀请沿用原 callId，挂断防重只对本次参与有效。
    if (!view.visible) {
      ending = undefined
      endingCallId = undefined
    }
    emitView(view)
  })

  const fail = (attempt: Attempt, error: unknown) => {
    const { callId, action } = attempt
    const accept = action === 'accept'
    if (disposed || attempt.failed || attempt !== (accept ? accepting : ending)) return
    if (core.getCurrentCallId() !== callId) return
    attempt.failed = true
    if (accept) { accepting = undefined; acceptResetId++ }
    else endResetId++
    emitView()
    log(accept ? 'Accept failed' : 'End call failed', error)
    try {
      const callback = accept ? options.onAcceptFailed : options.onEndFailed
      callback?.(callId, error)
    } catch (callbackError) {
      log('Failure callback threw', callbackError)
    }
  }

  const offError = core.onEvent((event) => {
    if (event.type !== 'callError') return
    const { type, callId, context, error } = event.payload
    // 预取失败可在接听时补取。只有当前通话最终无法入房时才结束，复用挂断防重和资源释放。
    if ((type === 'rtcTokenFetchFailed' || type === 'rtcUidMissing') && context?.phase === 'join') {
      if (disposed || !callId || callId !== core.getCurrentCallId() || endingCallId === callId) return
      void run(callId, 'hangup')
      uni.showToast?.({ title: options.getMessages?.().tokenFailed || '无法获取通话凭证，请重新拨打', icon: 'none', duration: 3000 })
      return
    }
    const action = type === 'hangupSendFailed' ? 'hangup'
      : type === 'answerSendFailed' ? context?.result : undefined
    const attempt = action === 'accept' ? accepting : ending
    if (attempt && attempt.callId === callId && attempt.action === action) fail(attempt, error)
  })

  const run = async (callId: string, action: Operation) => {
    if (endingCallId === callId || (action === 'accept' && accepting?.callId === callId)) return
    const attempt = { callId, action, failed: false }
    if (action === 'accept') accepting = attempt
    else {
      invite.reset()
      ending = attempt
      endingCallId = callId
      accepting = undefined
    }
    try {
      options.onAttempt?.(action, callId)
      if (action === 'hangup') await core.hangup({ callId })
      else await core.answerCall({ callId, result: action })
    } catch (error) {
      fail(attempt, error)
    } finally {
      // A resolved send does not confirm the call. Keep the attempt for a delayed answerSendFailed.
      if (accepting === attempt && (!options.present || attempt.failed)) accepting = undefined
      if (ending === attempt) {
        ending = undefined
        if (attempt.failed) endingCallId = undefined
      }
    }
  }
  const end = (callId: string, refuse: boolean) => {
    void run(callId, refuse ? 'refuse' : 'hangup')
  }

  const handler = (action: CallStageAction) => {
    if (disposed || !action || typeof action.type !== 'string') return
    if (options.consume?.(action)) return
    if (action.type === 'ready') {
      emitView()
      return
    }
    const callId = action.callId
    if (typeof callId !== 'string' || !callId) return
    const activeCallId = core.getCurrentCallId()
    if (action.type === 'closed') {
      // Navigation belongs to the last visible call, even after Core has ended it.
      // Never reset the shared navigation flag for a newer active/visible call.
      if (callId === navigationCallId && (!activeCallId || activeCallId === callId)) {
        navigationCallId = undefined
        options.onClosed?.()
      }
      const view = callUi.getView()
      // A hidden snapshot is a normal finish, not an unexpected unload.
      if (callId === activeCallId && view.visible && view.callId === callId) end(callId, core.canAccept())
      return
    }
    if (callId !== activeCallId) return
    switch (action.type) {
      case 'group-invite':
        if (endingCallId !== callId) void invite.action(callId, action).catch(error => log('邀请成员失败', error))
        break
      case 'accept':
        void run(callId, 'accept')
        break
      case 'refuse':
        end(callId, true)
        break
      case 'hangup':
        end(callId, false)
        break
      case 'back':
        end(callId, core.canAccept())
        break
      case 'rtc-event':
        void callUi.reportRtcEvent(action.report).catch((error) => log('RTC 事件上报失败', error))
        break
      case 'audio-muted':
        callUi.syncMediaToCore({
          audioMuted: Boolean(action.muted),
          ...(typeof action.commandId === 'number' ? { audioCommandId: action.commandId } : {})
        })
        break
      case 'video-muted':
        callUi.syncMediaToCore({
          videoMuted: Boolean(action.muted),
          ...(typeof action.commandId === 'number' ? { videoCommandId: action.commandId } : {})
        })
        break
      case 'media-command-failed':
        callUi.handleMediaCommandError?.(action.kind, action.commandId, action.error || '原生媒体命令失败')
        break
      case 'error':
        log('Stage error', action.error)
        break
      default:
        log('未知动作', action)
        break
    }
  }

  uni.$on(CALL_STAGE_ACTION, handler)

  return () => {
    if (disposed) return
    disposed = true
    invite.reset()
    offError()
    offChange()
    uni.$off(CALL_STAGE_ACTION, handler)
  }
}

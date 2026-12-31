import { zhCN, formatMessage, rtcErrorKey, type CallMessages } from '../src/ui/messages'
import { pageSession } from '../src/rtc/pageSession.js'
import { inject, ref, computed, watch, onMounted, onBeforeUnmount } from 'vue'
import { RtcCallSession } from '@/uni_modules/em-agora-rtc-uts-x/rtc-call-session'
import {
  CALL_STATE,
  RTC_CONNECTION_STATE,
  RTC_ERROR_CATEGORY,
  RTC_EVENT,
  RtcError,
  createNativeError,
  rtcLogger
} from '@/uni_modules/em-agora-rtc-uts-x/rtc-facade'

/**
 * 默认通话 UI 的展示状态，由 RtcCallSession 状态事件派生。
 * 与 mixins/call-ui.js 中的定义保持一致。
 */
export const CALL_UI_STATE = Object.freeze({
  IDLE: 'idle',
  REQUESTING_PERMISSION: 'requesting-permission',
  INITIALIZING: 'initializing',
  JOINING: 'joining',
  JOINED: 'joined',
  LEAVING: 'leaving',
  FAILED: 'failed',
  DISPOSED: 'disposed'
} as const)

type CallUiState = (typeof CALL_UI_STATE)[keyof typeof CALL_UI_STATE]

const SESSION_TO_UI_STATE: Record<string, CallUiState> = {
  [CALL_STATE.IDLE]: CALL_UI_STATE.IDLE,
  [CALL_STATE.REQUESTING_PERMISSION]: CALL_UI_STATE.REQUESTING_PERMISSION,
  [CALL_STATE.INITIALIZING]: CALL_UI_STATE.INITIALIZING,
  [CALL_STATE.READY]: CALL_UI_STATE.IDLE,
  [CALL_STATE.JOINING]: CALL_UI_STATE.JOINING,
  [CALL_STATE.JOINED]: CALL_UI_STATE.JOINED,
  [CALL_STATE.LEAVING]: CALL_UI_STATE.LEAVING,
  [CALL_STATE.FAILED]: CALL_UI_STATE.FAILED,
  [CALL_STATE.DISPOSED]: CALL_UI_STATE.DISPOSED
}

const UI_STATE_STATUS_TEXT: Record<string, keyof CallMessages> = {
  [CALL_UI_STATE.IDLE]: 'prepare',
  [CALL_UI_STATE.REQUESTING_PERMISSION]: 'requesting',
  [CALL_UI_STATE.INITIALIZING]: 'initializing',
  [CALL_UI_STATE.JOINING]: 'joiningChannel',
  [CALL_UI_STATE.JOINED]: 'joined',
  [CALL_UI_STATE.LEAVING]: 'leaving'
}

export interface CallUiProps {
  appId?: string
  channelName?: string
  token?: string
  uid?: number | string
  mediaType?: string
  autoJoin?: boolean
  title?: string
  showHeader?: boolean
  showControls?: boolean
  initialAudioMuted?: boolean
  initialVideoMuted?: boolean
  videoEncoderWidth?: number
  videoEncoderHeight?: number
  videoEncoderFrameRate?: number
  videoOrientationMode?: string
  theme?: Record<string, string>
}

/** 皮肤/行为扩展钩子，对应 mixin 里通过 this.onXxx 探测的可选方法。 */
export interface CallUiHooks {
  onCallJoined?: (data: any) => void
  onCallLeft?: (data: any) => void
  onRemoteUserJoined?: (data: any) => void
  onRemoteUserOffline?: (data: any) => void
  onRemoteVideoState?: (data: any) => void
  onRemoteAudioState?: (data: any) => void
  onVideoSizeChanged?: (data: any) => void
  onConnectionStateChanged?: (data: any) => void
  onConnectionFailure?: (error: any) => void
  onLocalVideoChanged?: (muted: boolean) => void
  beforeLocalVideoDisabled?: () => void
  onPreviewResumed?: () => void
  beforeCallDispose?: () => void
}

export type CallUiEmit = (event: string, payload?: any) => void

/**
 * 默认通话 UI 的组合式行为层（uni-app x 蒸汽模式可用）。
 *
 * 与 mixins/call-ui.js 一一对应：只维护展示状态并代理 RtcCallSession；
 * 一对一/一对多组件只处理自己的远端用户展示与视频绑定。
 */
export function useCallUi(props: CallUiProps, emit: CallUiEmit, hooks: CallUiHooks = {}) {
  // 小窗模式仅持有页面代理，原生会话归宿主。
  const info = inject<() => any>('windowInfo', () => null)()
  const proxy = info ? pageSession(info) : null
  const session: RtcCallSession & { startedAt?: number; selected?: number; select?: (uid: number) => void } =
    proxy || new RtcCallSession()
  const callState = ref<CallUiState>(CALL_UI_STATE.IDLE)
  const busy = ref(false)
  // 主动挂断后保持退出态，直到页面销毁，避免闪回「加入通话」。
  const ending = ref(false)
  const disposed = ref(false)
  const localUid = ref(0)
  const joinedUid = ref(0)
  const audioMuted = ref(Boolean(props.initialAudioMuted))
  const videoMuted = ref(Boolean(props.initialVideoMuted))
  const speakerphoneEnabled = ref<boolean>(info?.speaker ?? true)
  const previewSuspended = ref(false)
  const reconnecting = ref(false)
  const getMessages = inject<() => CallMessages>('callMessages', () => zhCN)
  const m = computed(() => getMessages())
  const statusKey = ref<keyof CallMessages>('prepare')
  const statusText = computed(() => m.value[statusKey.value])
  const lastError = ref<Error | null>(null)
  const windowWidth = ref(375)
  const windowHeight = ref(667)
  const safeAreaTop = ref(0)
  const safeAreaBottom = ref(0)
  let windowResizeHandler: ((event: any) => void) | null = null
  let appPreviewHideHandler: (() => void) | null = null
  let appPreviewShowHandler: (() => void) | null = null
  let appPreviewHideBound = false
  let appPreviewShowBound = false
  let previewAppQueue: Promise<void> = Promise.resolve()
  let previewAppRunning = false
  let previewAppDesired: boolean | null = null
  let previewAppGeneration = 0

  const isVideo = computed(() => (props.mediaType || 'video') === 'video')
  const joined = computed(() => callState.value === CALL_UI_STATE.JOINED)
  const joining = computed(() =>
    callState.value === CALL_UI_STATE.JOINING ||
    callState.value === CALL_UI_STATE.REQUESTING_PERMISSION ||
    callState.value === CALL_UI_STATE.INITIALIZING
  )
  const canJoin = computed(() =>
    !ending.value && !busy.value && !joined.value && !joining.value &&
    callState.value !== CALL_UI_STATE.LEAVING &&
    callState.value !== CALL_UI_STATE.DISPOSED &&
    !disposed.value
  )
  const isPermissionError = computed(() =>
    Boolean(lastError.value && (lastError.value as any).category === RTC_ERROR_CATEGORY.PERMISSION)
  )

  const theme = computed(() => props.theme || {})
  const rootStyle = computed(() => ({
    backgroundColor: theme.value.backgroundColor || '#0b0b0f'
  }))
  const headerStyle = computed(() => ({ backgroundColor: theme.value.headerBackgroundColor || 'transparent' }))
  const textStyle = computed(() => ({ color: theme.value.textColor || '#ffffff' }))
  const mutedTextStyle = computed(() => ({ color: theme.value.mutedTextColor || 'rgba(255, 255, 255, 0.72)' }))
  const statusTextStyle = computed(() => ({ color: theme.value.statusTextColor || 'rgba(255, 255, 255, 0.88)' }))
  const errorTextStyle = computed(() => ({ color: theme.value.errorTextColor || '#ff9aa6' }))
  const placeholderStyle = computed(() => ({ backgroundColor: theme.value.placeholderBackgroundColor || '#1b1e25' }))
  const controlStyle = computed(() => ({ backgroundColor: theme.value.controlBackgroundColor || '#ffffff' }))
  const controlOffStyle = computed(() => ({ backgroundColor: theme.value.controlMutedColor || 'rgba(255, 255, 255, 0.32)' }))
  const accentStyle = computed(() => ({ backgroundColor: theme.value.accentColor || '#4d7cfe' }))
  const dangerStyle = computed(() => ({ backgroundColor: theme.value.dangerColor || '#ff3b30' }))

  function updateCallState(state: CallUiState, sessionState?: string) {
    if (callState.value === state) return
    callState.value = state
    emit('state-change', { state, sessionState: sessionState || null })
  }

  /** 销毁取消属于正常控制流，不产生误导性的 error 事件。 */
  function reportError(error: any) {
    if (disposed.value || (error && error.category === RTC_ERROR_CATEGORY.CANCELLED)) return
    const normalized = error instanceof Error ? error : new Error(String(error))
    rtcLogger.error('UI ERROR', { error: normalized })
    lastError.value = normalized
    statusKey.value = rtcErrorKey(normalized)
    emit('error', normalized)
  }

  function updateWindowMetrics(info?: any) {
    const system = info || (typeof uni !== 'undefined' && typeof (uni as any).getSystemInfoSync === 'function'
      ? (uni as any).getSystemInfoSync()
      : null)
    if (!system) return
    if (Number(system.windowWidth)) windowWidth.value = Number(system.windowWidth)
    if (Number(system.windowHeight)) windowHeight.value = Number(system.windowHeight)
    if (system.safeAreaInsets) {
      safeAreaTop.value = Number(system.safeAreaInsets.top) || 0
      safeAreaBottom.value = Number(system.safeAreaInsets.bottom) || 0
    }
  }

  function registerWindowResize() {
    if (typeof uni === 'undefined' || typeof (uni as any).onWindowResize !== 'function') return
    windowResizeHandler = (event: any) => {
      updateWindowMetrics(event && event.size ? event.size : null)
    }
    ;(uni as any).onWindowResize(windowResizeHandler)
  }

  function unregisterWindowResize() {
    if (windowResizeHandler && typeof (uni as any).offWindowResize === 'function') {
      ;(uni as any).offWindowResize(windowResizeHandler)
    }
    windowResizeHandler = null
  }

  /** Session 状态是唯一真源，UI 只做映射与文案。 */
  function handleSessionState(state: string, previous: string) {
    if (disposed.value) return
    // 主动挂断后 session 会从 leaving 回到 ready，这里不能再映射回 IDLE。
    if (ending.value) return
    const uiState = SESSION_TO_UI_STATE[state]
    if (!uiState) return
    if (uiState === CALL_UI_STATE.FAILED) {
      updateCallState(uiState, state)
      return
    }
    let text = UI_STATE_STATUS_TEXT[uiState]
    if (state === CALL_STATE.READY && previous === CALL_STATE.LEAVING) text = 'left'
    if (text && !reconnecting.value) statusKey.value = text
    updateCallState(uiState, state)
  }

  function handleJoinTimeout(data: any) {
    if (joining.value) return
    const error = new RtcError('加入频道超时，请检查网络或 Token', {
      category: RTC_ERROR_CATEGORY.TIMEOUT,
      operation: 'joinChannel',
      code: data && data.timeout,
      userMessage: '加入频道超时，请检查网络或 Token 后重试'
    } as any)
    updateCallState(CALL_UI_STATE.FAILED, CALL_STATE.FAILED)
    reportError(error)
  }

  /** 入房中的失败由 joinChannelAndWait 统一 reject，避免同一错误上报两次。 */
  function handleConnectionFailure(data: any) {
    if (joining.value) return
    const error = session.handleConnectionFailure(data)
    reportError(error)
    hooks.onConnectionFailure?.(error)
  }

  function handleConnectionStateChanged(data: any) {
    const state = Number(data.state)
    const reason = Number(data.reason)
    if (state === RTC_CONNECTION_STATE.RECONNECTING) {
      reconnecting.value = true
      statusKey.value = 'unstable'
    } else if (state === RTC_CONNECTION_STATE.CONNECTED) {
      if (reconnecting.value) {
        reconnecting.value = false
        statusKey.value = 'recovered'
      }
    } else if (state === RTC_CONNECTION_STATE.DISCONNECTED || state === RTC_CONNECTION_STATE.FAILED) {
      reconnecting.value = false
    }
    if (state === RTC_CONNECTION_STATE.FAILED) handleConnectionFailure(data)
    emit('connection-changed', { state, reason })
    hooks.onConnectionStateChanged?.(data)
  }

  function registerSessionEvents() {
    proxy?.onPreviewResumed(() => hooks.onPreviewResumed?.())
    proxy?.onSpeaker((enabled: boolean) => { speakerphoneEnabled.value = enabled })
    session.onStateChange((state, previous) => {
      handleSessionState(state, previous)
    })
    session.on(RTC_EVENT.ENGINE_INITIALIZED, () => {
      emit('ready')
    })
    session.on(RTC_EVENT.JOIN_CHANNEL_SUCCESS, (data: any) => {
      const uid = Number(data.uid)
      localUid.value = uid
      joinedUid.value = uid
      statusKey.value = 'joined'
      updateCallState(CALL_UI_STATE.JOINED, CALL_STATE.JOINED)
      emit('joined', data)
      hooks.onCallJoined?.(data)
    })
    session.on(RTC_EVENT.LEAVE_CHANNEL, (data: any) => {
      localUid.value = 0
      hooks.onCallLeft?.(data)
      emit('left', data)
    })
    session.on(RTC_EVENT.USER_JOINED, (data: any) => {
      hooks.onRemoteUserJoined?.(data)
      emit('user-joined', data)
    })
    session.on(RTC_EVENT.USER_OFFLINE, (data: any) => {
      hooks.onRemoteUserOffline?.(data)
      emit('user-offline', data)
    })
    session.on(RTC_EVENT.REMOTE_VIDEO_STATE_CHANGED, (data: any) => {
      hooks.onRemoteVideoState?.(data)
      emit('remote-video-state-changed', data)
    })
    session.on(RTC_EVENT.REMOTE_AUDIO_STATE_CHANGED, (data: any) => {
      hooks.onRemoteAudioState?.(data)
      emit('remote-audio-state-changed', data)
    })
    session.on(RTC_EVENT.VIDEO_SIZE_CHANGED, (data: any) => {
      hooks.onVideoSizeChanged?.(data)
    })
    session.on(RTC_EVENT.CONNECTION_STATE_CHANGED, (data: any) => {
      handleConnectionStateChanged(data)
    })
    session.on(RTC_EVENT.JOIN_CHANNEL_TIMEOUT, (data: any) => {
      handleJoinTimeout(data)
    })
    session.on(RTC_EVENT.ERROR, (data: any) => {
      // 入房阶段的鉴权错误由 joinChannelAndWait 统一 reject，避免重复上报。
      if (joining.value) return
      reportError(createNativeError(Number(data.code), 'rtcEvent'))
    })
  }

  /** 自动/手动入房共用入口。busy 与 callState 防止重复点击创建并行入房。 */
  async function join() {
    if (!canJoin.value) return
    const appId = String(props.appId || '').trim()
    const channelName = String(props.channelName || '').trim()
    if (!appId || !channelName) {
      const error = new RtcError('appId 和 channelName 不能为空', {
        category: RTC_ERROR_CATEGORY.PARAMETER
      } as any)
      reportError(error)
      throw error
    }
    // 手动入房前读取最新初始静音配置，避免 UI 快照与原生状态不一致。
    audioMuted.value = Boolean(props.initialAudioMuted)
    videoMuted.value = isVideo.value && Boolean(props.initialVideoMuted)
    busy.value = true
    lastError.value = null
    reconnecting.value = false
    statusKey.value = 'joiningChannel'
    emit('joining')
    try {
      const result = await session.join({
        appId,
        channelName,
        token: props.token,
        uid: Number(props.uid || 0),
        publishAudio: true,
        publishVideo: isVideo.value,
        autoSubscribeAudio: true,
        autoSubscribeVideo: isVideo.value,
        videoEncoderWidth: props.videoEncoderWidth,
        videoEncoderHeight: props.videoEncoderHeight,
        videoEncoderFrameRate: props.videoEncoderFrameRate,
        videoOrientationMode: props.videoOrientationMode,
        initialAudioMuted: props.initialAudioMuted,
        initialVideoMuted: isVideo.value && props.initialVideoMuted,
        permissionOptions: {
          audio: true,
          video: isVideo.value
        }
      } as any)
      // RtcCallSession 入房默认按 publishVideo 设音频路由（语音为听筒）；
      // CallKit 音视频统一默认开启扬声器，目标态与 publishVideo 不同时在入房后覆盖路由。
      if (!disposed.value && !info && typeof session.setSpeakerphoneEnabled === 'function' &&
        Boolean(speakerphoneEnabled.value) !== Boolean(isVideo.value)) {
        try {
          await session.setSpeakerphoneEnabled(Boolean(speakerphoneEnabled.value))
        } catch (routeError: any) {
          if (routeError && routeError.category === RTC_ERROR_CATEGORY.CANCELLED) throw routeError
          rtcLogger.warn('DEFAULT AUDIO ROUTE OVERRIDE ERROR', {
            enabled: Boolean(speakerphoneEnabled.value),
            error: routeError
          })
        }
      }
      return result
    } catch (error: any) {
      if (error && error.category === RTC_ERROR_CATEGORY.CANCELLED) {
        if (!disposed.value) updateCallState(CALL_UI_STATE.IDLE, session.state)
      } else {
        updateCallState(CALL_UI_STATE.FAILED, session.state)
        reportError(error)
      }
      throw error
    } finally {
      busy.value = false
    }
  }

  /** 离开频道并返回是否真正执行了离开流程。 */
  async function leave() {
    if (disposed.value) return false
    if (callState.value === CALL_UI_STATE.IDLE || callState.value === CALL_UI_STATE.LEAVING) return false
    busy.value = true
    previewSuspended.value = false
    // 先切到 LEAVING：canJoin 立即变为 false，退出过程中不会再出现「加入通话」。
    updateCallState(CALL_UI_STATE.LEAVING, CALL_STATE.LEAVING)
    try {
      session.cancelPendingOperations()
      if (session.engineReady) await session.leave()
      if (!disposed.value && !ending.value) {
        reconnecting.value = false
        updateCallState(CALL_UI_STATE.IDLE, session.state)
      }
      return true
    } catch (error) {
      reconnecting.value = false
      ending.value = false
      reportError(error)
      if (!disposed.value) {
        updateCallState(session.joined ? CALL_UI_STATE.JOINED : CALL_UI_STATE.IDLE, session.state)
      }
      throw error
    } finally {
      busy.value = false
    }
  }

  /** 只有确认结束（或本来就不在通话中）才发 hangup，避免宿主被误导。 */
  async function hangUp() {
    if (disposed.value) return
    const hangupUid = Number(joinedUid.value || localUid.value || 0)
    if (info) {
      emit('hangup', { uid: hangupUid })
      return
    }
    // 从点击挂断开始就进入退场态，覆盖 leave 尚未开始的场景。
    ending.value = true
    try {
      await leave()
    } catch (error) {
      ending.value = false
      throw error
    }
    if (disposed.value) return
    emit('hangup', { uid: hangupUid })
  }

  async function dispose() {
    if (disposed.value) return
    disposed.value = true
    previewSuspended.value = false
    previewAppDesired = null
    previewAppGeneration += 1
    reconnecting.value = false
    unregisterAppPreviewEvents()
    unregisterWindowResize()
    hooks.beforeCallDispose?.()
    await session.dispose()
    // 组件正在销毁，不再向上 emit，直接落最终展示状态。
    callState.value = CALL_UI_STATE.DISPOSED
  }

  function teardown() {
    if (disposed.value) return
    dispose().catch(() => {})
  }

  async function setAudioMuted(muted: boolean) {
    if (!session.engineReady || disposed.value) return
    const applied: unknown = await session.muteLocalAudio(Boolean(muted))
    if (disposed.value) return
    if (info) {
      if (applied) emit('audio-changed', { muted: Boolean(muted) })
      return
    }
    audioMuted.value = Boolean(muted)
    emit('audio-changed', { muted: audioMuted.value })
  }

  /** 关闭视频前先解绑旧 Canvas，再关闭采集；恢复时重新创建/绑定视图。 */
  async function setVideoMuted(muted: boolean) {
    if (!isVideo.value || !session.engineReady || disposed.value) return
    const nextMuted = Boolean(muted)
    if (nextMuted) hooks.beforeLocalVideoDisabled?.()
    let applied: unknown
    try {
      applied = await session.enableLocalVideo(!nextMuted)
      if (disposed.value) return
      if (!nextMuted && !info) {
        try {
          await session.startPreview()
          if (disposed.value) return
        } catch (error) {
          if (disposed.value) return
          // 预览失败时关闭刚恢复的采集，避免 UI 显示关闭而摄像头仍工作。
          await session.enableLocalVideo(false).catch(() => {})
          if (disposed.value) return
          throw error
        }
      }
    } catch (error) {
      // 关闭失败时恢复此前解绑的 Canvas；开启失败则保持原有关闭占位。
      if (!disposed.value && nextMuted) hooks.onLocalVideoChanged?.(videoMuted.value)
      throw error
    }
    if (info) {
      if (applied) emit('video-changed', { muted: nextMuted })
      return
    }
    videoMuted.value = nextMuted
    emit('video-changed', { muted: nextMuted })
    hooks.onLocalVideoChanged?.(nextMuted)
  }

  async function switchCamera() {
    if (!isVideo.value || videoMuted.value || !joined.value) return
    await session.switchCamera()
    if (disposed.value) return
    emit('camera-changed')
  }

  /** 原生路由设置成功后才更新 UI；外部耳机连接时系统可能覆盖该偏好。 */
  async function setSpeakerphoneEnabled(enabled: boolean) {
    if (!session.engineReady || disposed.value) return
    const nextEnabled = Boolean(enabled)
    await session.setSpeakerphoneEnabled(nextEnabled)
    if (disposed.value) return
    speakerphoneEnabled.value = nextEnabled
    emit('speaker-changed', { enabled: nextEnabled })
  }

  function registerAppPreviewEvents() {
    if (disposed.value || typeof uni === 'undefined') return
    const generation = previewAppGeneration
    if (!appPreviewHideHandler) {
      appPreviewHideHandler = () => {
        if (generation === previewAppGeneration) queueAppPreview(true)
      }
    }
    if (!appPreviewShowHandler) {
      appPreviewShowHandler = () => {
        if (generation === previewAppGeneration) queueAppPreview(false)
      }
    }
    if (typeof (uni as any).onAppHide === 'function' && !appPreviewHideBound) {
      ;(uni as any).onAppHide(appPreviewHideHandler)
      appPreviewHideBound = true
    }
    if (typeof (uni as any).onAppShow === 'function' && !appPreviewShowBound) {
      ;(uni as any).onAppShow(appPreviewShowHandler)
      appPreviewShowBound = true
    }
  }

  function unregisterAppPreviewEvents() {
    previewAppGeneration += 1
    if (typeof uni !== 'undefined') {
      if (appPreviewHideHandler && appPreviewHideBound && typeof (uni as any).offAppHide === 'function') {
        ;(uni as any).offAppHide(appPreviewHideHandler)
      }
      if (appPreviewShowHandler && appPreviewShowBound && typeof (uni as any).offAppShow === 'function') {
        ;(uni as any).offAppShow(appPreviewShowHandler)
      }
    }
    appPreviewHideHandler = null
    appPreviewShowHandler = null
    appPreviewHideBound = false
    appPreviewShowBound = false
  }

  function queueAppPreview(hidden: boolean): Promise<void> {
    if (disposed.value) return previewAppQueue
    if (previewAppDesired === hidden) return previewAppQueue
    previewAppDesired = hidden
    if (previewAppRunning) return previewAppQueue

    const generation = previewAppGeneration
    previewAppRunning = true
    previewAppQueue = (async () => {
      try {
        while (!disposed.value && generation === previewAppGeneration && previewAppDesired !== null) {
          const shouldHide = previewAppDesired
          previewAppDesired = null
          if (shouldHide) await suspendPreview()
          else await resumePreview()
        }
      } catch (error) {
        reportError(error)
      } finally {
        previewAppRunning = false
      }
    })()
    return previewAppQueue
  }

  async function suspendPreview() {
    if (!isVideo.value || videoMuted.value || disposed.value || !session.engineReady) return
    previewSuspended.value = true
    try {
      await session.stopPreview()
    } catch (error) {
      previewSuspended.value = false
      throw error
    }
  }

  /** 恢复预览后重新绑定原生视图，避免退后台后 Surface 已销毁。 */
  async function resumePreview() {
    if (!previewSuspended.value || disposed.value || !session.engineReady) return
    if (videoMuted.value) {
      previewSuspended.value = false
      return
    }
    await session.startPreview()
    previewSuspended.value = false
    if (!disposed.value) hooks.onPreviewResumed?.()
  }

  /** uvue 下 bind-error 的 detail 是 UTSJSONObject，直接读属性即可。 */
  function reportVideoBindError(data: any) {
    const code = Number(data && data.code)
    const operation = data && data.operation === 'unbindVideo' ? 'unbindVideo' : 'bindVideo'
    reportError(createNativeError(Number.isFinite(code) ? code : -1, operation))
  }

  /** 原生视图方法不走 Engine Facade，在 UI 边界补充可检索调用日志。 */
  function logVideoViewApi(operation: string, refName: string, uid: number, result: any) {
    const details = { ref: refName, uid, result }
    if (result === null || result === undefined) rtcLogger.debug(`API ${operation} SUBMITTED`, details)
    else if (Number(result) === 0) rtcLogger.debug(`API ${operation} SUCCESS`, details)
    else rtcLogger.error(`API ${operation} ERROR`, details)
  }

  // created 等价：注册事件、窗口尺寸。
  updateWindowMetrics()
  registerWindowResize()
  registerSessionEvents()

  watch(() => props.initialAudioMuted, (value) => {
    audioMuted.value = Boolean(value)
  })
  watch(() => props.initialVideoMuted, (value) => {
    const previous = videoMuted.value
    videoMuted.value = isVideo.value && Boolean(value)
    if (info && previous !== videoMuted.value && joined.value) hooks.onLocalVideoChanged?.(videoMuted.value)
  })

  onMounted(() => {
    if (!proxy) registerAppPreviewEvents()
    // 错误已通过 error 事件上报，这里避免自动入房产生未处理的 Promise reject。
    if (props.autoJoin !== false) join().catch(() => {})
  })
  onBeforeUnmount(() => {
    teardown()
  })

  return {
    session,
    callState,
    busy,
    ending,
    disposed,
    localUid,
    joinedUid,
    audioMuted,
    videoMuted,
    speakerphoneEnabled,
    previewSuspended,
    reconnecting,
    m, formatMessage, statusKey, statusText,
    lastError,
    windowWidth,
    windowHeight,
    safeAreaTop,
    safeAreaBottom,
    isVideo,
    joined,
    joining,
    canJoin,
    isPermissionError,
    rootStyle,
    headerStyle,
    textStyle,
    mutedTextStyle,
    statusTextStyle,
    errorTextStyle,
    placeholderStyle,
    controlStyle,
    controlOffStyle,
    accentStyle,
    dangerStyle,
    join,
    leave,
    hangUp,
    dispose,
    teardown,
    setAudioMuted,
    setVideoMuted,
    switchCamera,
    setSpeakerphoneEnabled,
    suspendPreview,
    resumePreview,
    reportError,
    reportVideoBindError,
    logVideoViewApi,
    updateCallState
  }
}

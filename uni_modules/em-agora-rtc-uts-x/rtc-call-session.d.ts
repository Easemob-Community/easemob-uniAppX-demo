import type { JoinChannelOptions, PermissionOptions, RtcEventMap } from './index'
import type { CallState, RtcError, RtcUnsubscribe } from './rtc-facade'
import { CALL_STATE, RTC_ERROR_CATEGORY, RTC_EVENT } from './rtc-facade'

/** Session 完整入房参数，在底层入房参数上增加 App ID、权限和初始静音配置。 */
export interface SessionJoinOptions extends JoinChannelOptions {
  appId : string
  /** 纯语音必须关闭 video，并同步关闭 publishVideo/autoSubscribeVideo。 */
  permissionOptions ?: PermissionOptions
  initialAudioMuted ?: boolean
  initialVideoMuted ?: boolean
}

/** 无头单频道控制器，不依赖 Vue、路由或原生视图。 */
export class RtcCallSession {
  state : CallState
  error : RtcError | null
  disposed : boolean
  appId : string
  readonly engineReady : boolean
  readonly joining : boolean
  readonly joined : boolean
  onStateChange(callback : (state : CallState, previous : CallState) => void) : RtcUnsubscribe
  on<K extends keyof RtcEventMap>(event : K, callback : (data : RtcEventMap[K], event : K) => void) : RtcUnsubscribe
  off<K extends keyof RtcEventMap>(event : K, callback ?: (data : RtcEventMap[K], event : K) => void) : void
  handleConnectionFailure(data : UTSJSONObject) : RtcError
  cancelPendingOperations() : void
  initialize(appId : string, permissionOptions ?: PermissionOptions) : Promise<void>
  join(options : SessionJoinOptions) : Promise<RtcEventMap['joinChannelSuccess']>
  leave() : Promise<void>
  dispose() : Promise<void>
  startPreview() : Promise<void>
  stopPreview() : Promise<void>
  enableLocalAudio(enabled : boolean) : Promise<void>
  enableLocalVideo(enabled : boolean) : Promise<void>
  muteLocalAudio(muted : boolean) : Promise<void>
  muteLocalVideo(muted : boolean) : Promise<void>
  switchCamera() : Promise<void>
  setSpeakerphoneEnabled(enabled : boolean) : Promise<void>
}

export { CALL_STATE, RTC_ERROR_CATEGORY, RTC_EVENT }
export { RTC_CONNECTION_STATE, REMOTE_MEDIA_STATE } from './rtc-facade'

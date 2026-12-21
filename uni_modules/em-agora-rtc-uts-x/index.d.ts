/**
 * 原生低层入口。Promise 门面请导入 rtc-facade，无头通话控制器请导入 rtc-call-session。
 * 低层 API 与高级门面不要混用同一 Engine 生命周期。
 */
export type VideoOrientationMode = 'adaptive' | 'portrait' | 'landscape'

export interface RtcEventMap {
  engineInitialized : { appId : string }
  joinChannelSuccess : { channel : string; uid : number; elapsed : number }
  joinChannelTimeout : { timeout : number }
  leaveChannel : { duration : number }
  userJoined : { uid : number; elapsed : number }
  userOffline : { uid : number; reason : number }
  connectionStateChanged : { state : number; reason : number }
  remoteVideoStateChanged : { uid : number; state : number; reason : number; elapsed : number }
  remoteAudioStateChanged : { uid : number; state : number; reason : number; elapsed : number }
  videoSizeChanged : { uid : number; width : number; height : number; rotation : number }
  error : { code : number; message ?: string }
}

/** 入房参数；App ID 由 createRtcEngine(appId) 单独设置。 */
export interface JoinChannelOptions {
  channelName : string
  /** 启用 App Certificate 时必填，必须与频道和 UID 匹配。 */
  token ?: string
  /** 0～2147483647 的整数；0 表示由 SDK 分配。 */
  uid : number
  publishAudio ?: boolean
  publishVideo ?: boolean
  autoSubscribeAudio ?: boolean
  autoSubscribeVideo ?: boolean
  /** 默认 960。 */
  videoEncoderWidth ?: number
  /** 默认 540。 */
  videoEncoderHeight ?: number
  /** 默认 24；支持 1、7、10、15、24、30、60 fps。 */
  videoEncoderFrameRate ?: number
  /** 默认 adaptive，跟随采集方向。 */
  videoOrientationMode ?: VideoOrientationMode
}

/** 纯语音场景传 { audio: true, video: false }。 */
export interface PermissionOptions {
  audio ?: boolean
  video ?: boolean
}

export type RtcEventCallback = (event : string, data : UTSJSONObject) => void

/** 设置唯一的原生事件监听器；传 null 可移除监听。 */
export function setEventListener(callback : RtcEventCallback | null) : void
export function requestPermissions(options : PermissionOptions, callback : (granted : boolean) => void) : void
/** 返回 0 表示成功或已使用相同 App ID 创建；其他值表示错误码。 */
export function createRtcEngine(appId : string) : number
export function destroyRtcEngine() : void
/** 返回 0 表示入房请求已提交，最终结果通过 joinChannelSuccess/error 事件通知。 */
export function joinChannel(options : JoinChannelOptions) : number
export function leaveChannel() : number
export function enableVideo() : number
export function startPreview() : number
export function stopPreview() : number
export function enableLocalAudio(enabled : boolean) : number
export function enableLocalVideo(enabled : boolean) : number
export function muteLocalAudioStream(muted : boolean) : number
export function muteLocalVideoStream(muted : boolean) : number
export function switchCamera() : number
export function setEnableSpeakerphone(enabled : boolean) : number

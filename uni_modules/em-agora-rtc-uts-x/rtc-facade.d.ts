import type { JoinChannelOptions, PermissionOptions, RtcEventMap } from './index'

export type { JoinChannelOptions, PermissionOptions, RtcEventMap } from './index'
export type RtcEventName = keyof RtcEventMap
export type RtcErrorCategory = 'parameter' | 'permission' | 'device' | 'auth' | 'network' | 'service' | 'state' | 'timeout' | 'cancelled' | 'native'
export type CallState = 'idle' | 'requestingPermission' | 'initializing' | 'ready' | 'joining' | 'joined' | 'leaving' | 'failed' | 'disposed'
export type RtcEventListener = (data : UTSJSONObject, event : string) => void
export type RtcUnsubscribe = () => void
/** Engine 所有权令牌；通常由 RtcCallSession 内部创建并传入。 */
export type RtcEngineOwner = UTSJSONObject

export const RTC_CONNECTION_STATE : Readonly<{ DISCONNECTED : 1; CONNECTING : 2; CONNECTED : 3; RECONNECTING : 4; FAILED : 5 }>
export const REMOTE_MEDIA_STATE : Readonly<{ STOPPED : 0; STARTING : 1; DECODING : 2; FROZEN : 3; FAILED : 4 }>
export const CALL_STATE : Readonly<{
  IDLE : 'idle'; REQUESTING_PERMISSION : 'requestingPermission'; INITIALIZING : 'initializing'
  READY : 'ready'; JOINING : 'joining'; JOINED : 'joined'; LEAVING : 'leaving'
  FAILED : 'failed'; DISPOSED : 'disposed'
}>
export const RTC_ERROR_CATEGORY : Readonly<{
  PARAMETER : 'parameter'; PERMISSION : 'permission'; DEVICE : 'device'; AUTH : 'auth'
  NETWORK : 'network'; SERVICE : 'service'; STATE : 'state'; TIMEOUT : 'timeout'
  CANCELLED : 'cancelled'; NATIVE : 'native'
}>
export const RTC_EVENT : Readonly<{
  ENGINE_INITIALIZED : 'engineInitialized'; JOIN_CHANNEL_SUCCESS : 'joinChannelSuccess'
  JOIN_CHANNEL_TIMEOUT : 'joinChannelTimeout'; LEAVE_CHANNEL : 'leaveChannel'
  USER_JOINED : 'userJoined'; USER_OFFLINE : 'userOffline'
  CONNECTION_STATE_CHANGED : 'connectionStateChanged'
  REMOTE_VIDEO_STATE_CHANGED : 'remoteVideoStateChanged'
  REMOTE_AUDIO_STATE_CHANGED : 'remoteAudioStateChanged'
  VIDEO_SIZE_CHANGED : 'videoSizeChanged'; ERROR : 'error'
}>

export interface RtcErrorOptions {
  category ?: RtcErrorCategory
  code ?: number
  operation ?: string
  reason ?: number
  cause ?: Error
  userMessage ?: string
}

/** 统一错误对象；category 用于业务恢复，code/reason 用于原生诊断。 */
export class RtcError extends Error {
  constructor(message : string, options ?: RtcErrorOptions)
  category : RtcErrorCategory
  code : number | null
  operation : string
  reason : number | null
  cause : Error | null
  userMessage : string
}

/** 多监听订阅；同一回调在同一事件上只注册一次，返回幂等退订函数。 */
export function on<K extends RtcEventName>(event : K, callback : (data : RtcEventMap[K], event : K) => void) : RtcUnsubscribe
/** 移除指定回调；省略 callback 会清除该事件的全部订阅，跨页面使用时需谨慎。 */
export function off<K extends RtcEventName>(event : K, callback ?: (data : RtcEventMap[K], event : K) => void) : void
export function requestPermissions(options ?: PermissionOptions) : Promise<boolean>
export function requestPermissionsOrThrow(options ?: PermissionOptions) : Promise<void>
export function openPermissionSettings() : Promise<void>
export function initialize(appId : string, owner ?: RtcEngineOwner | null) : Promise<void>
export function isEngineOwner(owner ?: RtcEngineOwner | null) : boolean
/** 仅提交入房请求；resolve 不代表已经收到 joinChannelSuccess。 */
export function joinChannel(options : JoinChannelOptions, owner ?: RtcEngineOwner | null) : Promise<void>
/** 等待真实入房结果；鉴权失败、连接失败、15 秒超时、离开和销毁均会 reject。 */
export function joinChannelAndWait(options : JoinChannelOptions, owner ?: RtcEngineOwner | null) : Promise<RtcEventMap['joinChannelSuccess']>
export function leaveChannel(owner ?: RtcEngineOwner | null) : Promise<void>
export function startPreview(owner ?: RtcEngineOwner | null) : Promise<void>
export function stopPreview(owner ?: RtcEngineOwner | null) : Promise<void>
export function enableLocalAudio(enabled : boolean, owner ?: RtcEngineOwner | null) : Promise<void>
export function enableLocalVideo(enabled : boolean, owner ?: RtcEngineOwner | null) : Promise<void>
export function muteLocalAudio(muted : boolean, owner ?: RtcEngineOwner | null) : Promise<void>
export function muteLocalVideo(muted : boolean, owner ?: RtcEngineOwner | null) : Promise<void>
export function switchCamera(owner ?: RtcEngineOwner | null) : Promise<void>
export function setSpeakerphoneEnabled(enabled : boolean, owner ?: RtcEngineOwner | null) : Promise<void>
export function destroy(owner ?: RtcEngineOwner | null) : Promise<void>

export const RTC_LOG_FILE_NAME : 'easemob-rtc.log'
export const RTC_LOG_MAX_BYTES : number
export function getRtcLogFilePath() : string
export function flushRtcLogs() : Promise<void>
export function setRtcLoggingEnabled(enabled : boolean) : void
export function clearRtcLogs() : Promise<void>
export const rtcLogger : {
  debug(message : string, data ?: UTSJSONObject | null) : string
  info(message : string, data ?: UTSJSONObject | null) : string
  warn(message : string, data ?: UTSJSONObject | null) : string
  error(message : string, data ?: UTSJSONObject | null) : string
}

export function nativeErrorHint(code : number) : string
export function rtcErrorMessage(code : number) : string
export function connectionErrorMessage(reason : number) : string
export function categorizeNativeError(code : number, operation ?: string) : RtcErrorCategory
export function createConnectionError(data ?: UTSJSONObject) : RtcError
export function createNativeError(code : number, operation : string) : RtcError

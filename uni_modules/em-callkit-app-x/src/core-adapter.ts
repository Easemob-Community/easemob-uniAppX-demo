import { loadGroupIds } from './im/groupMembers'
import {
  CALL_TYPE,
  CallKitCore,
  type CallKitEvent,
  type RtcAdapter
} from '@easemob-community/callkit-core-v5'
import { createSDK5IMAdapter, type SDK5ChatClient, type SDK5IMAdapter } from './im/SDK5IMConnectionAdapter'
import { createAgoraAppRtcAdapter } from './rtc/AgoraAppRtcAdapter'
import type { AgoraSessionFactory, AgoraUidUser } from './rtc/types'
import { createCallUiBridge, type CallUiBridge, type RtcOwnership } from './ui/callUiBridge'

export interface CreateUniappAppCallKitOptions {
  /** 已登录的 easemob-websdk 5.x ChatClient */
  client: SDK5ChatClient
  /**
   * 宿主注入：() => new RtcCallSession()
   * `rtcOwnership: 'component'` 时可不传（RTC 由 RTC 的 UI 组件自建）。
   */
  createRtcSession?: AgoraSessionFactory
  /**
   * RTC 所有权，默认 `'adapter'`，保持既有接入方行为不变。
   * 传 `'component'` 时不创建 AgoraAppRtcAdapter，改由 `callUi` 桥接层驱动 RTC 默认 UI。
   */
  rtcOwnership?: RtcOwnership
  /** 当前用户资料 */
  userProfile?: {
    userId: string
    nickname?: string
    avatarURL?: string
  }
  /** 群聊已知参与者，提前建立数字 UID 与 userId 映射 */
  knownParticipants?: AgoraUidUser[]
  /**
   * RTC App ID 兜底。正常不需要配：主叫拨出预览会调 SDK 的 `getRTCTokenInfo()`
   * 自动获取，与 Core 拉 token 同源。仅在需要固定某个项目或 SDK 不支持时使用。
   */
  defaultRtcAppId?: string
  /** 通话事件回调 */
  onEvent?: (event: CallKitEvent) => void
  /** 可选 RTC 适配器，用于测试或自定义能力 */
  rtcAdapter?: RtcAdapter
  /** `rtcOwnership: 'component'` 时用于补全对方昵称头像 */
  resolveProfile?: (userId: string) => { nickname?: string; avatarURL?: string } | undefined
  logger?: (message: string, data?: unknown) => void
}

export interface UniappAppCallKit {
  core: CallKitCore
  imAdapter: SDK5IMAdapter
  /** `rtcOwnership: 'component'` 时为 undefined（RTC 由 UI 组件持有） */
  rtcAdapter?: RtcAdapter
  /** `rtcOwnership: 'component'` 时存在，用于驱动 RTC 默认 UI */
  callUi?: CallUiBridge
  /** 账号切换：先更新 SDK5 ChatClient，再热更新 Core */
  updateClient: (client: SDK5ChatClient) => void
  /** 先由 Core 完成活动通话离房，再释放自有 RTC 与事件监听 */
  dispose: () => Promise<void>
}

function isVideoCallType(callType: CALL_TYPE | null): boolean {
  return callType === CALL_TYPE.VIDEO_1V1 || callType === CALL_TYPE.VIDEO_MULTI
}

/**
 * 创建 UniApp Android/iOS CallKit 实例。
 *
 * 两种 RTC 归属，二选一，不可同时使用：
 *
 * - `rtcOwnership: 'adapter'`（默认）：RTC 指令只由 CallKitCore 自动调用 rtcAdapter 触发；
 *   平台层不要手工处理 shouldJoinRtc/shouldPublishTracks/shouldLeaveRtc。
 * - `rtcOwnership: 'component'`：不创建 rtcAdapter，Core 只走信令；平台层用 `callUi`
 *   桥接层把 shouldJoinRtc 翻译成 RTC 组件的 props 与命令。
 *   同时挂载 adapter 与组件会让两个 RtcCallSession 争同一个 Agora Engine，属未定义行为。
 */
export function createUniappAppCallKit(options: CreateUniappAppCallKitOptions): UniappAppCallKit {
  if (!options || !options.client) {
    throw new TypeError('[createUniappAppCallKit] client 必传')
  }

  const ownership: RtcOwnership = options.rtcOwnership ?? 'adapter'
  if (ownership !== 'adapter' && ownership !== 'component') {
    throw new TypeError(`[createUniappAppCallKit] rtcOwnership 只能是 'adapter' 或 'component'，收到: ${String(ownership)}`)
  }
  if (ownership === 'adapter' && typeof options.createRtcSession !== 'function' && !options.rtcAdapter) {
    throw new TypeError('[createUniappAppCallKit] createRtcSession 或 rtcAdapter 必传')
  }

  // Core 的 incomingCall 只保留群名。按 callId 暂存原始邀请里的群头像。
  const avatars = new Map<string, string>()
  const imAdapter = createSDK5IMAdapter(options.client, (id, url) => {
    if (avatars.size >= 32) avatars.delete(avatars.keys().next().value!)
    avatars.set(id, url)
  }, options.logger)
  let core!: CallKitCore
  let callUi: CallUiBridge | undefined
  let disposed = false

  /**
   * 与 Core 拉 RTC Token 同源：直接用宿主 SDK 的 `getRTCTokenInfo()` 取 appId，
   * 宿主不需要再手工维护一份常量，也就不存在「预览用 A、入房用 B」的漂移。
   * 一次成功即缓存；换账号时必须重置，否则会沿用上一个账号所属项目的 appId。
   */
  let currentClient = options.client
  let cachedRtcAppId = ''
  let rtcAppIdTask: Promise<string | undefined> | null = null
  // 换账号自增；旧 client 的在途请求返回后不允许再写缓存
  let rtcAppIdEpoch = 0

  const resolveRtcAppId = async (channel: string): Promise<string | undefined> => {
    if (cachedRtcAppId) return cachedRtcAppId
    if (rtcAppIdTask) return rtcAppIdTask
    // SDK 要求 channelName 非空，主叫拨出时信令里已经有 channel，直接复用
    const channelName = String(channel || '').trim()
    if (!channelName) return undefined
    const client = currentClient as SDK5ChatClient & {
      getRTCTokenInfo?: (params: { channelName: string }) => Promise<{ appId?: string } | undefined>
    }
    if (typeof client.getRTCTokenInfo !== 'function') return undefined
    const epoch = rtcAppIdEpoch
    const task = Promise.resolve(client.getRTCTokenInfo({ channelName }))
      .then((info) => {
        const appId = info && info.appId ? String(info.appId) : ''
        if (appId && epoch === rtcAppIdEpoch) cachedRtcAppId = appId
        return appId || undefined
      })
      .finally(() => {
        if (rtcAppIdTask === task) rtcAppIdTask = null
      })
    rtcAppIdTask = task
    return task
  }

  const ownedRtcAdapter =
    ownership === 'component' || options.rtcAdapter
      ? null
      : createAgoraAppRtcAdapter({
          createSession: options.createRtcSession as AgoraSessionFactory,
          knownParticipants: options.knownParticipants,
          defaultAppId: options.defaultRtcAppId,
          resolveCallType: () => (isVideoCallType(core?.getCurrentCallType() ?? null) ? 'video' : 'audio'),
          resolveUserId: async (uid) => {
            const result = await imAdapter.connection.getUserIdByRTCUIds([uid])
            return result?.data?.[String(uid)]
          },
          logger: options.logger
        })

  const rtcAdapter = ownership === 'component' ? undefined : options.rtcAdapter || ownedRtcAdapter!

  core = new CallKitCore({
    imClient: imAdapter.connection,
    requireRtcAppId: (ownership === 'component' || !!ownedRtcAdapter) && !options.defaultRtcAppId?.trim(),
    userProfile: options.userProfile,
    // 'component' 时显式不传，Core 内部 handleRtcEvent 有 if (!adapter) return 守卫
    ...(rtcAdapter ? { rtcAdapter } : {}),
    createMessage: (payload: any) => imAdapter.createMessage(payload)
  })

  const offCore = core.onEvent((event) => {
    callUi?.handleEvent(event)
    options.onEvent?.(event)
  })

  ownedRtcAdapter?.setReportHandler((report) => {
    core.reportRtcEvent(report)
  })

  if (ownership === 'component') {
    callUi = createCallUiBridge({
      core,
      defaultRtcAppId: options.defaultRtcAppId,
      resolveRtcAppId,
      localUserId: options.userProfile?.userId,
      resolveProfile: options.resolveProfile,
      resolveGroupAvatar: id => avatars.get(id),
      resolveRtcUserId: async (uid) => {
        const known = options.knownParticipants?.find((participant) => String(participant.uid) === String(uid))
        if (known?.userId) return known.userId
        const result = await imAdapter.connection.getUserIdByRTCUIds([uid])
        return result?.data?.[String(uid)]
      },
      onError: (error, context) => {
        options.logger?.(`[createUniappAppCallKit] ${context} 失败`, error)
      },
      logger: options.logger
    })
    callUi.loadGroupIds = (groupId) => loadGroupIds(currentClient, groupId,
      currentClient.getCurrentUserId?.() || options.userProfile?.userId || '')
    callUi.loadInviteProfiles = imAdapter.fetchUserInfoById
  }

  return {
    core,
    imAdapter,
    rtcAdapter,
    callUi,
    updateClient(nextClient: SDK5ChatClient) {
      if (disposed) throw new Error('[createUniappAppCallKit] 实例已销毁')
      // 换账号后 RTC 项目可能不同，旧 appId 与在途请求都必须作废
      currentClient = nextClient
      cachedRtcAppId = ''
      rtcAppIdEpoch += 1
      rtcAppIdTask = null
      avatars.clear()
      callUi?.reset()
      callUi?.invalidateRtcAppId()
      imAdapter.updateClient(nextClient)
      core.updateImClient(imAdapter.connection)
    },
    async dispose() {
      if (disposed) return
      disposed = true
      offCore()
      callUi?.dispose()
      await core.destroy()
      if (ownedRtcAdapter) await ownedRtcAdapter.dispose()
    }
  }
}

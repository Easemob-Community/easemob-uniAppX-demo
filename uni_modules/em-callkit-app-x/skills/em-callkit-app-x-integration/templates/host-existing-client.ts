/**
 * 模式 B 模板：宿主已有 easemob-websdk 5.x ChatClient 登录实例，复用现有 IM 连接挂载 CallKit
 *
 * 前置要求：宿主的 ChatClient.init 必须注册 ChatManager（以及可选的 UserInfoManager、GroupManager）
 */
import { CALL_TYPE, type CallKitEvent } from '@easemob-community/callkit-core-v5'
import {
  attachCallStageHost,
  createUniappAppCallKit,
  type SDK5ChatClient,
  type UniappAppCallKit,
  type UserProfile
} from '@/uni_modules/em-callkit-app-x'

export { CALL_TYPE }

export interface AttachExistingImOptions {
  /** 已完成 login 的 easemob-websdk 5.x ChatClient */
  client: SDK5ChatClient
  /** 当前登录用户信息 */
  currentUser: {
    userId: string
    nickname?: string
    avatarURL?: string
  }
  /** 通话页路由，默认 /pages/call/call */
  callPageUrl?: string
  /** 可选兜底 RTC App ID（默认自动从 SDK getRTCTokenInfo 获取） */
  defaultRtcAppId?: string
  /** 自定义资料读取（如从业务自己的用户 store 同步读取昵称头像） */
  getCustomProfile?: (userId: string) => { nickname?: string; avatarURL?: string } | undefined
  onEvent?: (event: CallKitEvent) => void
}

let callkit: UniappAppCallKit | null = null
let detachStage: (() => void) | null = null
let detachView: (() => void) | null = null
let onCallPage = false
const profileCache: Record<string, { nickname?: string; avatarURL?: string }> = {}

export function getCallKitInstance(): UniappAppCallKit | null {
  return callkit
}

/** 手动向缓存写入用户昵称头像（用于业务自有资料源预热） */
export function setCallUserProfile(userId: string, profile: { nickname?: string; avatarURL?: string }): void {
  if (!userId) return
  profileCache[userId] = { ...profileCache[userId], ...profile }
  callkit?.callUi?.refreshProfiles?.()
}

/** 从环信 UserInfoManager 批量预热用户昵称头像 */
export async function primeCallUserProfiles(userIds: string[]): Promise<void> {
  if (!callkit || !userIds.length) return
  const target = callkit
  try {
    const list: UserProfile[] = await target.imAdapter.fetchUserInfoById(userIds)
    if (callkit !== target) return
    list.forEach((item) => {
      profileCache[item.userId] = {
        ...profileCache[item.userId],
        ...(item.nickname ? { nickname: item.nickname } : {}),
        ...(item.avatarURL ? { avatarURL: item.avatarURL } : {})
      }
    })
    target.callUi?.refreshProfiles?.()
  } catch (error) {
    console.warn('[CallKit] 预热用户资料失败', error)
  }
}

/** 在宿主 ChatClient 登录成功后调用一次 */
export async function attachCallKitToClient(options: AttachExistingImOptions): Promise<UniappAppCallKit> {
  await detachCallKit()

  const callPageUrl = options.callPageUrl || '/pages/call/call'
  profileCache[options.currentUser.userId] = {
    nickname: options.currentUser.nickname || options.currentUser.userId,
    avatarURL: options.currentUser.avatarURL
  }

  const instance = createUniappAppCallKit({
    client: options.client,
    // 使用内置 em-call-stage 通话页时必须固定为 'component'
    rtcOwnership: 'component',
    defaultRtcAppId: options.defaultRtcAppId,
    userProfile: {
      userId: options.currentUser.userId,
      nickname: options.currentUser.nickname || options.currentUser.userId,
      avatarURL: options.currentUser.avatarURL
    },
    resolveProfile: (userId) => options.getCustomProfile?.(userId) || profileCache[userId],
    onEvent: (event) => {
      const payload = event.payload as {
        callerUserId?: string
        calleeUserId?: string
        userId?: string
        invitedMembers?: string[]
        callerInfo?: { nickname?: string; avatarURL?: string }
        calleeInfo?: { nickname?: string; avatarURL?: string }
      }
      if (event.type === 'incomingCall' && payload.callerUserId) {
        if (payload.callerInfo && (payload.callerInfo.nickname || payload.callerInfo.avatarURL)) {
          profileCache[payload.callerUserId] = { ...profileCache[payload.callerUserId], ...payload.callerInfo }
          instance.callUi?.refreshProfiles?.()
        } else if (!profileCache[payload.callerUserId]) {
          void primeCallUserProfiles([payload.callerUserId])
        }
      } else if (
        (event.type === 'callAccepted' || event.type === 'singleCallAccepted') &&
        payload.calleeUserId &&
        payload.calleeInfo &&
        (payload.calleeInfo.nickname || payload.calleeInfo.avatarURL)
      ) {
        profileCache[payload.calleeUserId] = { ...profileCache[payload.calleeUserId], ...payload.calleeInfo }
        instance.callUi?.refreshProfiles?.()
      } else if (event.type === 'groupCallInit') {
        const candidates = Array.from(
          new Set([payload.callerUserId, ...(payload.invitedMembers || [])])
        ).filter((id): id is string => Boolean(id && id !== options.currentUser.userId && !profileCache[id]))
        if (candidates.length > 0) void primeCallUserProfiles(candidates)
      } else if (event.type === 'participantJoined' && payload.userId && !profileCache[payload.userId]) {
        void primeCallUserProfiles([payload.userId])
      }
      options.onEvent?.(event)
    }
  })

  const callUi = instance.callUi!
  onCallPage = false

  detachStage = attachCallStageHost({
    callUi,
    core: instance.core,
    onClosed: () => {
      onCallPage = false
    }
  })

  detachView = callUi.onChange((view) => {
    if (!view.visible || onCallPage) return
    onCallPage = true
    uni.navigateTo({
      url: callPageUrl,
      fail: () => {
        onCallPage = false
      }
    })
  })

  callkit = instance
  return instance
}

/** 一对一外呼 */
export async function inviteSingleCall(calleeUserId: string, callType: CALL_TYPE): Promise<void> {
  if (!callkit) throw new Error('[CallKit] 尚未挂载到 ChatClient')
  await primeCallUserProfiles([calleeUserId])
  await callkit.core.inviteCall({ calleeUserId, callType })
}

/** 群音视频外呼（请显式传入要邀请的群成员 userId 数组） */
export async function inviteGroupCall(params: {
  groupId: string
  participantIds: string[]
  callType: CALL_TYPE
}): Promise<void> {
  if (!callkit) throw new Error('[CallKit] 尚未挂载到 ChatClient')
  await primeCallUserProfiles(params.participantIds)
  await callkit.core.inviteGroupCall(params)
}

/** 宿主退出登录前调用（不会主动调用 client.logout，登出生命周期归宿主自己控制） */
export async function detachCallKit(): Promise<void> {
  detachView?.()
  detachStage?.()
  detachView = null
  detachStage = null
  onCallPage = false

  const current = callkit
  callkit = null
  if (current) {
    await current.dispose()
  }
}

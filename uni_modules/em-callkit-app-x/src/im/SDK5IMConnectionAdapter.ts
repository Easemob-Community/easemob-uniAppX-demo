import type { ChatClient, ChatManager, Message, UserInfoManager } from 'easemob-websdk'
import type { EasemobConnection, RtcReport } from '@easemob-community/callkit-core-v5'

/** ChatClient.init({ managers: [ChatManager, UserInfoManager] }) 的运行时形态 */
export type SDK5ChatClient = ChatClient & {
  chatManager: ChatManager
  userInfoManager?: UserInfoManager
}

export interface UserProfile {
  userId: string
  nickname?: string
  avatarURL?: string
}

export interface SDK5SignalMessageOptions {
  type: 'txt' | 'text' | 'cmd'
  to: string
  chatType?: 'singleChat' | 'groupChat'
  msg?: string
  action?: string
  ext?: Record<string, unknown>
  receiverList?: string[]
  /**
   * 是否仅投递给在线用户（SDK5 `createCmdMessage` 原生支持）。
   * alert / answerCall / busy 拒绝依赖它避免离线补投：重连后收到上一通的迟到信令
   * 会把用户重新拉回已结束的通话。
   */
  deliverOnlineOnly?: boolean
}

export interface SDK5IMAdapter {
  /** Core 实际消费的结构化 IM 连接 */
  connection: EasemobConnection
  /** 把 CallKit 的裸消息参数转换为 SDK5 Message */
  createMessage: (options: SDK5SignalMessageOptions) => Message
  /** 批量查询用户资料，返回统一 avatarURL 字段 */
  fetchUserInfoById: (userIds: string[]) => Promise<UserProfile[]>
  /** 账号切换时先更新当前 ChatClient，再调用 core.updateImClient(connection) */
  updateClient: (client: SDK5ChatClient) => void
}

interface NormalizedIncomingMessage {
  kind: 'text' | 'cmd'
  message: Record<string, any>
}

const RTC_UID_MAX = 2147483647
// 信令协议使用 Unix 毫秒；拒绝秒值、截断的 32 位值以及明显超前的时钟。
const MIN_SIGNAL_TIMESTAMP = Date.UTC(2000, 0, 1)
const MAX_SIGNAL_CLOCK_SKEW_MS = 60_000

function assertChatClient(client: SDK5ChatClient): void {
  if (!client || typeof client !== 'object') {
    throw new TypeError('[SDK5IMAdapter] 需要有效的 ChatClient')
  }
  if (!client.chatManager || typeof client.chatManager.createTextMessage !== 'function') {
    throw new TypeError('[SDK5IMAdapter] ChatClient 未注册 ChatManager')
  }
}

function getMessageId(message: Message): string {
  return message.msgLocalId || message.msgServerId || ''
}

function getCmdAction(message: Message): string {
  const body = message.body as any
  if (body && !Array.isArray(body) && typeof body.action === 'string') {
    return body.action
  }
  const extAction = message.ext?.action
  return typeof extAction === 'string' ? extAction : ''
}

function readSignalTimestamp(value: unknown, latest: number): number | undefined {
  const timestamp = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return typeof timestamp === 'number' && Number.isSafeInteger(timestamp) &&
    timestamp >= MIN_SIGNAL_TIMESTAMP && timestamp <= latest ? timestamp : undefined
}

function normalizeIncomingMessage(message: Message): NormalizedIncomingMessage | null {
  if (!message || (message.type !== 'text' && message.type !== 'cmd')) return null
  const { type, timestamp, isOnline } = message
  let ext = message.ext || {}
  const cmdAction = type === 'cmd' ? getCmdAction(message) : undefined
  const isCallSignal = type === 'text' ? ext.action === 'invite' : cmdAction === 'rtcCall'
  let time: number | undefined

  if (isCallSignal) {
    const latest = Date.now() + MAX_SIGNAL_CLOCK_SKEW_MS
    // 邀请的推送扩展以 JSON 传输，携带同一条信令的发送时间，可作为原始 ts 截断时的备份。
    const push = ext.em_push_ext as { custom?: { action?: unknown; callId?: unknown; ts?: unknown } } | undefined
    const pushInvite = type === 'text' && push?.custom?.action === 'invite' &&
      typeof ext.callId === 'string' && ext.callId && push.custom.callId === ext.callId ? push.custom : undefined
    const senderTime = readSignalTimestamp(ext.ts, latest) ?? readSignalTimestamp(pushInvite?.ts, latest)
    const legacyTime = readSignalTimestamp((message as Message & { time?: unknown }).time, latest)
    const sdkTime = readSignalTimestamp(timestamp, latest)
    // SDK 5 在信封缺少时间时可能用收包时间填充 timestamp；只有在线信令可单独使用该字段。
    if (isOnline !== true && senderTime === undefined && legacyTime === undefined) return null
    time = Math.min(senderTime ?? Infinity, legacyTime ?? Infinity, sdkTime ?? Infinity)
    if (!Number.isFinite(time)) return null
    // Core 仍用 time 判过期、用 ext.ts 比较信令顺序。过期判断取最早的有效时间，
    // 避免旧信令因 SDK 时间较新而复活；顺序判断则保留有效的发送时间。
    ext = { ...ext, ts: senderTime ?? time }
  }

  const base = { ...message, id: getMessageId(message), ext, ...(time === undefined ? {} : { time }) }
  if (type === 'text') {
    const body = message.body as any
    const msg = body && !Array.isArray(body) && typeof body.content === 'string' ? body.content : ''
    return { kind: 'text', message: { ...base, msg } }
  }
  return { kind: 'cmd', message: { ...base, action: cmdAction } }
}

function normalizeChatType(chatType?: 'singleChat' | 'groupChat'): 'singleChat' | 'groupChat' {
  return chatType === 'groupChat' ? 'groupChat' : 'singleChat'
}

function toRtcUid(value: number | string): number {
  const uid = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(uid) || uid < 0 || uid > RTC_UID_MAX) {
    throw new TypeError(`[SDK5IMAdapter] 非法 RTC UID: ${String(value)}`)
  }
  return uid
}

/**
 * 将 easemob-websdk 5.x ChatClient 适配为 CallKit Core 期望的 EasemobConnection。
 *
 * SDK5 与 SDK4 的关键差异均在此收敛：
 * - onMessage 统一事件拆分为文本/CMD
 * - chatManager.createTextMessage/createCmdMessage 替代 message.create
 * - getRTCTokenInfo 替代 getRTCToken
 * - getUserIdsWithRTCUids 替代 getUserIdByRTCUIds
 */
export function createSDK5IMAdapter(
  initialClient: SDK5ChatClient,
  onGroupAvatar?: (callId: string, avatar: string) => void,
  logger?: (message: string, data?: unknown) => void
): SDK5IMAdapter {
  assertChatClient(initialClient)
  let client = initialClient
  /**
   * 已注册到「当前 client」的 handler id。
   * connection 是稳定引用的包装对象，换 client 后 Core 的 unmount 只会打到新实例上，
   * 旧实例的 handler 若不在这里主动摘掉，会继续把旧账号的消息灌进新实例。
   */
  const registeredHandlerIds = new Set<string>()

  const createMessage = (options: SDK5SignalMessageOptions): Message => {
    assertChatClient(client)
    if (!options || typeof options.to !== 'string' || !options.to.trim()) {
      throw new TypeError('[SDK5IMAdapter] createMessage 缺少有效 to')
    }

    const conversationId = options.to.trim()
    const conversationType = normalizeChatType(options.chatType)
    const ext = options.ext || {}
    const receiverList =
      conversationType === 'groupChat' && options.receiverList?.length
        ? options.receiverList
        : undefined

    if (options.type === 'cmd') {
      return client.chatManager.createCmdMessage({
        conversationId,
        conversationType,
        action: options.action || 'rtcCall',
        ext,
        // 必须显式透传：SignalSender 对所有 alert/answerCall/busy 都传 true，
        // 丢弃后信令会退化成可离线补投
        ...(options.deliverOnlineOnly !== undefined
          ? { deliverOnlineOnly: options.deliverOnlineOnly }
          : {}),
        ...(receiverList ? { receiverList } : {})
      })
    }

    if (options.type === 'txt' || options.type === 'text') {
      return client.chatManager.createTextMessage({
        conversationId,
        conversationType,
        content: options.msg || '',
        ext,
        ...(receiverList ? { receiverList } : {})
      })
    }

    throw new TypeError(`[SDK5IMAdapter] 不支持的消息类型: ${String((options as any).type)}`)
  }

  const connection: EasemobConnection = {
    get user() {
      return client.getCurrentUserId?.() || ''
    },

    get context() {
      return {
        userId: client.getCurrentUserId?.() || '',
        jid: {
          clientResource: client.getClientResource?.() || ''
        }
      }
    },

    get token() {
      return ''
    },

    async send(message: any) {
      assertChatClient(client)
      if (!message || typeof message !== 'object') {
        throw new TypeError('[SDK5IMAdapter] send 需要有效的 Message')
      }
      return client.chatManager.sendMessage(message as Message)
    },

    addEventHandler(id: string, handlers: Record<string, (...args: any[]) => void>) {
      assertChatClient(client)
      const bridge = {
        onMessage: async (message: Message) => {
          const normalized = normalizeIncomingMessage(message)
          if (!normalized) return
          if (normalized.kind === 'text') {
            const ext = message.ext
            const avatar = (ext?.callkitGroupInfo as { groupAvatar?: unknown })?.groupAvatar
            if (ext?.action === 'invite' && typeof ext.callId === 'string' && typeof avatar === 'string') {
              onGroupAvatar?.(ext.callId, avatar)
            }
            await handlers.onTextMessage?.(normalized.message)
          } else {
            await handlers.onCmdMessage?.(normalized.message)
          }
        },
        onConnected: () => {
          handlers.onConnected?.()
        },
        onDisconnected: () => {
          handlers.onDisconnected?.()
        }
      }
      client.addEventHandler(id, bridge as Parameters<ChatClient['addEventHandler']>[1])
      registeredHandlerIds.add(id)
    },

    removeEventHandler(id: string) {
      registeredHandlerIds.delete(id)
      client.removeEventHandler(id)
    },

    async getRTCToken(channel: string) {
      assertChatClient(client)
      if (typeof client.getRTCTokenInfo !== 'function') {
        throw new Error('[SDK5IMAdapter] 当前 SDK5 不支持 getRTCTokenInfo')
      }
      if (!channel || !channel.trim()) {
        throw new TypeError('[SDK5IMAdapter] getRTCToken 缺少 channel')
      }
      const info = await client.getRTCTokenInfo({ channelName: channel.trim() })
      // SDK5 直接透传 expires_in / expire / expireAt。绝对时间必须与当前时间比较，
      // 不能把已过期的秒级时间戳当成有效期。短时长按秒计，从请求返回时开始。
      const raw = info.expireAt
      const now = Date.now()
      let expireIn = 0
      let format = 'invalid'
      if (Number.isSafeInteger(raw) && raw > 0) {
        if (raw >= 1e12) {
          format = 'epoch-ms'
          expireIn = Math.max(0, raw - now)
        } else if (raw >= 1e9 && raw < 1e10) {
          format = 'epoch-s'
          expireIn = Math.max(0, raw * 1000 - now)
        } else if (raw <= 7 * 86400) {
          // 仅兼容 7 天以内的秒数，避免把异常时间戳解释成超长有效期。
          format = 'ttl-s'
          expireIn = raw * 1000
        }
      }
      logger?.('[RTC] credential expiry', { raw, now, format, expireIn })
      return {
        data: {
          RTCToken: info.rtcToken,
          appId: info.appId,
          RTCUId: info.rtcUid,
          expireIn
        }
      }
    },

    async getUserIdByRTCUIds(uids: (number | string)[]) {
      assertChatClient(client)
      if (typeof client.getUserIdsWithRTCUids !== 'function') {
        throw new Error('[SDK5IMAdapter] 当前 SDK5 不支持 getUserIdsWithRTCUids')
      }
      const normalized = (uids || []).map(toRtcUid)
      if (normalized.length === 0) return { data: {} }
      const result = await client.getUserIdsWithRTCUids(normalized)
      const data: Record<string, string> = {}
      Object.entries(result || {}).forEach(([uid, userId]) => {
        data[String(uid)] = String(userId)
      })
      return { data }
    }
  }

  const fetchUserInfoById = async (userIds: string[]): Promise<UserProfile[]> => {
    assertChatClient(client)
    const ids = Array.from(new Set((userIds || []).filter((id) => typeof id === 'string' && id)))
    if (ids.length === 0) return []
    if (!client.userInfoManager || typeof client.userInfoManager.getUserInfoByAttribute !== 'function') {
      return []
    }
    try {
      const users = await client.userInfoManager.getUserInfoByAttribute({
        userIds: ids,
        attributes: ['nickname', 'avatarUrl']
      })
      return users.map((user) => ({
        userId: user.userId,
        nickname: user.nickname,
        avatarURL: user.avatarUrl
      }))
    } catch {
      return []
    }
  }

  return {
    connection,
    createMessage,
    fetchUserInfoById,
    updateClient(nextClient: SDK5ChatClient) {
      assertChatClient(nextClient)
      if (nextClient === client) return
      const previous = client
      // 先摘掉旧 client 的 handler，再切换引用；Core 随后的 unmount/mount 只作用于新 client
      registeredHandlerIds.forEach((id) => {
        try {
          previous.removeEventHandler(id)
        } catch {
          // 旧实例可能已被 SDK 注销，忽略即可
        }
      })
      client = nextClient
    }
  }
}

/** 保留给业务层对 RTC 事件做额外分发的类型别名 */
export type SDK5RtcReporter = (report: RtcReport) => void

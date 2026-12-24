/**
 * 模式 A 模板：宿主尚未接入环信 IM，由 createCallKitHost 一站式托管
 * （包含 ChatClient 初始化、Token 登录、通话页中继、自动导航与登出销毁）
 */
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'
import { createCallKitHost } from '@/uni_modules/em-callkit-app-x'
import type {
  CallKitHost,
  CreateCallKitHostOptions,
  ImConnectionChangeEvent
} from '@/uni_modules/em-callkit-app-x'

export { CALL_TYPE }

let host: CallKitHost | null = null

export function getCallKitHost(): CallKitHost | null {
  return host
}

export async function initAndLoginCallKit(options: CreateCallKitHostOptions): Promise<CallKitHost> {
  // 重复登录前先销毁旧实例，避免两个 IM 连接和 RTC 所有者并存
  await disposeCallKit()

  host = await createCallKitHost({
    callPageUrl: '/pages/call/call',
    ...options,
    onImConnectionChange: (event: ImConnectionChangeEvent) => {
      console.log('[CallKit][IM]', event.state, event.reason)
      options.onImConnectionChange?.(event)
    },
    onEvent: (event) => {
      console.log('[CallKit][Event]', event.type, event.payload)
      options.onEvent?.(event)
    }
  })

  return host
}

export async function startSingleCall(calleeUserId: string, isVideo: boolean): Promise<void> {
  if (!host) throw new Error('[CallKit] 尚未登录初始化')
  await host.inviteCall({
    calleeUserId,
    callType: isVideo ? CALL_TYPE.VIDEO_1V1 : CALL_TYPE.AUDIO_1V1
  })
}

export async function startGroupCall(
  groupId: string,
  isVideo: boolean,
  participantIds?: string[]
): Promise<number> {
  if (!host) throw new Error('[CallKit] 尚未登录初始化')
  return host.inviteGroupCall({
    groupId,
    participantIds,
    callType: isVideo ? CALL_TYPE.VIDEO_MULTI : CALL_TYPE.AUDIO_MULTI
  })
}

export async function disposeCallKit(): Promise<void> {
  const current = host
  host = null
  if (current) {
    await current.dispose()
  }
}

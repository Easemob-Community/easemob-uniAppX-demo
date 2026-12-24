import type { Message } from 'easemob-websdk'
import { MESSAGE_TYPE } from '../constants'
import type { EmMessageItem } from '../types'

type TranslateFn = (key: string, params?: Record<string, string | number>) => string

/** 通话结束后落入聊天记录的自定义消息 customEvent */
export const CALL_RECORD_CUSTOM_EVENT = 'rtcCallRecord'

/** 提取 rtcCallRecord 消息中的唯一 callId（用于被叫侧本地气泡与主叫侧漫游消息去重合并） */
export function callRecordIdOf(
  item: Pick<EmMessageItem, 'type' | 'customEvent' | 'customParams' | 'ext'>
): string {
  if (item.type !== MESSAGE_TYPE.CUSTOM || item.customEvent !== CALL_RECORD_CUSTOM_EVENT) return ''
  const fromParams = item.customParams?.['callId']
  if (typeof fromParams === 'string' && fromParams !== '') return fromParams
  const fromExt = item.ext?.['callId']
  if (typeof fromExt === 'string' && fromExt !== '') return fromExt
  return ''
}

/** 环信 CallKit 文本邀请信令判定（action='invite' + msgType='rtcCallWithAgora'） */
export function isCallInviteSignalExt(ext: Record<string, unknown> | null | undefined): boolean {
  if (ext == null) return false
  return ext['action'] === 'invite' && ext['msgType'] === 'rtcCallWithAgora'
}

/** SDK Message 是否为 CallKit 呼叫邀请文本信令（仅由 CallKit 消费，不进入消息列表渲染） */
export function isCallInviteSignalMessage(message: Pick<Message, 'type' | 'ext'>): boolean {
  if ((message.type as string) !== 'text') return false
  return isCallInviteSignalExt(message.ext as Record<string, unknown> | null | undefined)
}

/** 提取 CallKit 呼叫邀请信令中的唯一 callId（用于与后续 rtcCallRecord 配对抵消重复未读数） */
export function callInviteIdOf(message: Pick<Message, 'type' | 'ext'>): string {
  if (!isCallInviteSignalMessage(message)) return ''
  const callId = (message.ext as Record<string, unknown> | null | undefined)?.['callId']
  return typeof callId === 'string' ? callId : ''
}

/** CallKit 邀请信令作为会话列表最新消息时的摘要兜底（1=单聊视频，2=多人视频，其余按语音通话兜底） */
export function callInvitePreviewOf(ext: Record<string, unknown> | null | undefined, t: TranslateFn): string {
  const rawType = ext?.['type'] ?? ext?.['chatType']
  const isVideo = rawType === 1 || rawType === 2 || rawType === '1' || rawType === '2'
  return isVideo ? t('message.call.video') : t('message.call.audio')
}

/** 自定义消息摘要：识别通话记录（rtcCallRecord）显示 [语音通话]/[视频通话]，其余维持 [自定义消息] */
export function customMessagePreviewOf(
  customEvent: string,
  customParams: Record<string, unknown> | null | undefined,
  ext: Record<string, unknown> | null | undefined,
  t: TranslateFn
): string {
  if (customEvent === CALL_RECORD_CUSTOM_EVENT) {
    const media = customParams?.['media'] ?? ext?.['media']
    return media === 'video' ? t('message.call.video') : t('message.call.audio')
  }
  return t('message.custom')
}

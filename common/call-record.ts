import { CONVERSATION_TYPE, EmKit, MESSAGE_TYPE } from '@/uni_modules/easemob-uikit-uni/libs'
import type { ConversationTypeValue, EmMessageItem } from '@/uni_modules/easemob-uikit-uni/libs'

export const CALL_RECORD_EVENT = 'rtcCallRecord'

export type CallRecordMedia = 'audio' | 'video'

export interface ParsedCallRecord {
	callId: string
	media: CallRecordMedia
	duration: number
	reason: string
}

export interface SendCallRecordOptions {
	targetId: string
	chatType: ConversationTypeValue
	callId: string
	media: CallRecordMedia
	duration: number
	reason: string
}

export interface LocalCallRecordOptions {
	conversationId: string
	chatType: ConversationTypeValue
	callerUserId: string
	callId: string
	media: CallRecordMedia
	duration: number
	reason: string
}

type TranslateFn = (key: string, params?: Record<string, string | number>) => string

function parseNonNegativeInt(value: unknown): number {
	if (typeof value === 'number' && Number.isFinite(value)) {
		return Math.max(0, Math.floor(value))
	}
	if (typeof value === 'string' && value.trim() !== '') {
		const parsed = Number(value)
		if (Number.isFinite(parsed)) {
			return Math.max(0, Math.floor(parsed))
		}
	}
	return 0
}

function readStringField(primary: unknown, fallback: unknown): string {
	if (typeof primary === 'string' && primary !== '') return primary
	if (typeof fallback === 'string' && fallback !== '') return fallback
	return ''
}

export function isCallRecordMessage(message: EmMessageItem): boolean {
	return message.type === MESSAGE_TYPE.CUSTOM && message.customEvent === CALL_RECORD_EVENT
}

export function parseCallRecord(message: EmMessageItem): ParsedCallRecord | null {
	if (!isCallRecordMessage(message)) return null
	const params = message.customParams
	const ext = message.ext
	const rawMedia = readStringField(params['media'], ext['media'])
	const media: CallRecordMedia = rawMedia === 'video' ? 'video' : 'audio'
	const duration = parseNonNegativeInt(params['duration'] ?? ext['duration'])
	const reason = readStringField(params['reason'], ext['reason']) || 'hangup'
	const callId = readStringField(params['callId'], ext['callId'])
	return { callId, media, duration, reason }
}

function pad2(num: number): string {
	return num < 10 ? `0${num}` : `${num}`
}

export function formatCallDuration(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds))
	const hours = Math.floor(total / 3600)
	const minutes = Math.floor((total % 3600) / 60)
	const secs = total % 60
	if (hours > 0) {
		return `${pad2(hours)}:${pad2(minutes)}:${pad2(secs)}`
	}
	return `${pad2(minutes)}:${pad2(secs)}`
}

export function formatCallRecordText(message: EmMessageItem, t: TranslateFn): string {
	const record = parseCallRecord(message)
	if (record == null) return t('message.custom')
	if (record.duration > 0) {
		return t('demo.chat.call.record.duration', { duration: formatCallDuration(record.duration) })
	}

	const reason = record.reason
	const isGroup = message.chatType === CONVERSATION_TYPE.GROUP_CHAT
	if (isGroup) {
		if (reason === 'cancel' || reason === 'remoteCancel') {
			if (message.self) return t('demo.chat.call.record.canceled')
			return record.media === 'video'
				? t('demo.chat.call.record.groupVideoCanceled')
				: t('demo.chat.call.record.groupAudioCanceled')
		}
		if (message.self) return t('demo.chat.call.record.groupNoAnswer')
		return record.media === 'video'
			? t('demo.chat.call.record.groupVideoUnanswered')
			: t('demo.chat.call.record.groupAudioUnanswered')
	}

	if (reason === 'cancel' || reason === 'remoteCancel') {
		return message.self ? t('demo.chat.call.record.canceled') : t('demo.chat.call.record.peerCanceled')
	}
	if (reason === 'refuse' || reason === 'remoteRefuse') {
		return message.self ? t('demo.chat.call.record.peerRefused') : t('demo.chat.call.record.refused')
	}
	if (reason === 'busy') {
		return message.self ? t('demo.chat.call.record.peerBusy') : t('demo.chat.call.record.missedBusy')
	}
	if (reason === 'noResponse' || reason === 'remoteNoResponse') {
		return message.self ? t('demo.chat.call.record.peerNoAnswer') : t('demo.chat.call.record.missed')
	}
	return t('demo.chat.call.record.interrupted')
}

export async function sendCallRecord(options: SendCallRecordOptions): Promise<void> {
	const target = options.targetId.trim()
	if (target === '') return
	const safeDuration = Math.max(0, Math.floor(options.duration))
	const params: Record<string, string> = {
		callId: options.callId,
		media: options.media,
		duration: String(safeDuration),
		reason: options.reason
	}
	const ext: Record<string, unknown> = {
		callId: options.callId,
		media: options.media,
		duration: safeDuration,
		reason: options.reason
	}
	await EmKit.sendCustom(target, options.chatType, CALL_RECORD_EVENT, params, ext)
}

export function insertLocalCallRecord(options: LocalCallRecordOptions): void {
	const conversationId = options.conversationId.trim()
	const caller = options.callerUserId.trim()
	if (conversationId === '' || caller === '') return
	const safeDuration = Math.max(0, Math.floor(options.duration))
	const params: Record<string, string> = {
		callId: options.callId,
		media: options.media,
		duration: String(safeDuration),
		reason: options.reason
	}
	const ext: Record<string, unknown> = {
		callId: options.callId,
		media: options.media,
		duration: safeDuration,
		reason: options.reason
	}
	EmKit.insertLocalCustom(conversationId, options.chatType, caller, CALL_RECORD_EVENT, params, ext)
}

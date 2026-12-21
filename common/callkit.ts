// 环信 CallKit 服务层（模式 B：复用 EmKit 已登录的 easemob-websdk 5.x ChatClient 实例）
// 仅在 Android / iOS App 端启用（em-callkit-app-x 与 em-agora-rtc-uts-x 不支持 Web / 小程序 / 鸿蒙）

// #ifdef APP-ANDROID || APP-IOS
import { CALL_TYPE, type CallKitEvent } from '@easemob-community/callkit-core-v5'
import {
	attachCallStageHost,
	CALL_STAGE_ACTION,
	createUniappAppCallKit,
	type CallStageAction,
	type SDK5ChatClient,
	type UniappAppCallKit,
	type UserProfile
} from '@/uni_modules/em-callkit-app-x'
import {
	avatarOf,
	contactDisplayNameOf,
	CONVERSATION_TYPE,
	createLogger,
	displayNameOf,
	EmKit,
	groupAvatarOf,
	groupDisplayNameOf,
	groupMemberDisplayNameOf,
	groupStore,
	isRecording,
	stopAudio
} from '@/uni_modules/easemob-uikit-uni/libs'
import { cancelRecord } from '@/uni_modules/easemob-uikit-uni/libs/platform'
import { insertLocalCallRecord, sendCallRecord } from '@/common/call-record'
// #endif

export type CallMediaKind = 'audio' | 'video'
export type SingleCallMediaKind = CallMediaKind

export const CALL_PAGE_URL = '/pages/call/call'

// #ifdef APP-ANDROID || APP-IOS
const callLogger = createLogger('callkit')

let callkit: UniappAppCallKit | null = null
let attachedClient: SDK5ChatClient | null = null
let attachedUserId = ''
let activeGroupId = ''
let currentUserProfile: { userId: string; nickname?: string; avatarURL?: string } | null = null
let detachStage: (() => void) | null = null
let detachView: (() => void) | null = null
let detachActionMonitor: (() => void) | null = null
let onCallPage = false
let lifecycleQueue: Promise<void> = Promise.resolve()

const profileCache: Record<string, { nickname?: string; avatarURL?: string }> = {}

interface TrackedCallMeta {
	callId: string
	isGroup: boolean
	groupId: string
	calleeUserId: string
	callerUserId: string
	media: CallMediaKind
	/** 是否有至少一名远端成员已接听或入房（主叫侧判定群呼/单聊是否接通） */
	remoteConnected: boolean
	remoteConnectedAt: number
	/** 本机被叫是否已实际接听并进入通话（群呼被叫侧避免因其他成员接听而误判本机已接通） */
	localJoined: boolean
	localJoinedAt: number
	/** 对齐通话页 UI 计时起点（RTC 远端成员实际入房 userJoined 时刻） */
	rtcRemoteJoinedAt: number
	inviteFailed: boolean
}

const trackedCalls = new Map<string, TrackedCallMeta>()
const recordedCallIds = new Set<string>()
const MAX_TRACKED_CALLS = 50
const MAX_RECORDED_CALL_IDS = 50

function mediaFromCallType(callType: unknown): CallMediaKind {
	if (
		callType === CALL_TYPE.VIDEO_1V1 ||
		callType === CALL_TYPE.VIDEO_MULTI ||
		callType === 'video' ||
		callType === '1' ||
		callType === '2'
	) {
		return 'video'
	}
	return 'audio'
}

/** 通话振铃或外呼前释放聊天页正在占用的语音播放与录音麦克风，避免与铃声及 RTC 音频冲突 */
function releaseImAudioSession(): void {
	try {
		stopAudio()
	} catch (error) {
		callLogger.warn('stopAudio failed:', error)
	}
	if (isRecording()) {
		try {
			cancelRecord()
		} catch (error) {
			callLogger.warn('cancelRecord failed:', error)
		}
	}
}

function getOrCreateTrackedCall(callId: string, isGroup: boolean): TrackedCallMeta {
	let meta = trackedCalls.get(callId)
	if (meta == null) {
		meta = {
			callId,
			isGroup,
			groupId: '',
			calleeUserId: '',
			callerUserId: '',
			media: 'audio',
			remoteConnected: false,
			remoteConnectedAt: 0,
			localJoined: false,
			localJoinedAt: 0,
			rtcRemoteJoinedAt: 0,
			inviteFailed: false
		}
		trackedCalls.set(callId, meta)
		if (trackedCalls.size > MAX_TRACKED_CALLS) {
			const oldest = trackedCalls.keys().next().value
			if (typeof oldest === 'string') {
				trackedCalls.delete(oldest)
			}
		}
	}
	return meta
}

function markCallRecorded(callId: string): void {
	recordedCallIds.add(callId)
	if (recordedCallIds.size > MAX_RECORDED_CALL_IDS) {
		const oldest = recordedCallIds.values().next().value
		if (typeof oldest === 'string') {
			recordedCallIds.delete(oldest)
		}
	}
}

function enqueueLifecycle<T>(task: () => Promise<T>): Promise<T> {
	const next = lifecycleQueue.then(task, task)
	lifecycleQueue = next.then(
		() => undefined,
		() => undefined
	)
	return next
}

function resolveProfileFromStore(userId: string): { nickname?: string; avatarURL?: string } | undefined {
	if (userId === '') return undefined
	const cached = profileCache[userId]
	const groupMember = activeGroupId !== ''
		? (groupStore.memberMapByGroupId[activeGroupId] ?? []).find((m) => m.userId === userId)
		: undefined
	const groupName = activeGroupId !== '' ? groupMemberDisplayNameOf(activeGroupId, userId) : ''
	const storeName = (groupName !== '' && groupName !== userId ? groupName : '') || contactDisplayNameOf(userId) || displayNameOf(userId)
	const storeAvatar = (groupMember?.avatar != null && groupMember.avatar !== '' ? groupMember.avatar : '') || avatarOf(userId)
	const nickname = (storeName !== '' && storeName !== userId ? storeName : '') || cached?.nickname || storeName || undefined
	const avatarURL = storeAvatar !== '' ? storeAvatar : cached?.avatarURL
	if (nickname == null && avatarURL == null) return undefined
	return { nickname, avatarURL }
}

function syncCurrentUserProfile(): void {
	if (currentUserProfile == null) return
	const uid = currentUserProfile.userId
	const resolved = resolveProfileFromStore(uid)
	currentUserProfile.nickname = resolved?.nickname || uid
	currentUserProfile.avatarURL = resolved?.avatarURL
}

async function detachCallKitInternal(): Promise<void> {
	const current = callkit
	callkit = null

	// 先经仍在挂载态的事件桥向通话页推送 visible=false，确保被踢/登出时通话页能自动退场并卸载原生 RTC 视图
	if (current?.callUi != null) {
		try {
			current.callUi.reset()
		} catch (error) {
			callLogger.warn('reset callUi failed:', error)
		}
	}

	detachActionMonitor?.()
	detachView?.()
	detachStage?.()
	detachActionMonitor = null
	detachView = null
	detachStage = null
	onCallPage = false
	attachedClient = null
	attachedUserId = ''
	activeGroupId = ''
	currentUserProfile = null
	Object.keys(profileCache).forEach((key) => {
		delete profileCache[key]
	})
	trackedCalls.clear()
	recordedCallIds.clear()

	if (current != null) {
		try {
			await current.dispose()
		} catch (error) {
			callLogger.warn('dispose failed:', error)
		}
	}
}
// #endif

export function isCallKitSupported(): boolean {
	// #ifdef APP-ANDROID || APP-IOS
	return true
	// #endif
	// #ifndef APP-ANDROID || APP-IOS
	return false
	// #endif
}

/** 手动向缓存写入用户昵称与头像 */
export function setCallUserProfile(userId: string, profile: { nickname?: string; avatarURL?: string }): void {
	// #ifdef APP-ANDROID || APP-IOS
	if (userId === '') return
	profileCache[userId] = {
		...profileCache[userId],
		...(profile.nickname != null && profile.nickname !== '' ? { nickname: profile.nickname } : {}),
		...(profile.avatarURL != null && profile.avatarURL !== '' ? { avatarURL: profile.avatarURL } : {})
	}
	syncCurrentUserProfile()
	callkit?.callUi?.refreshProfiles?.()
	// #endif
}

/** 从环信 UserInfoManager 批量预热用户昵称与头像 */
export async function primeCallUserProfiles(userIds: string[]): Promise<void> {
	// #ifdef APP-ANDROID || APP-IOS
	if (callkit == null || userIds.length === 0) return
	const targets = Array.from(new Set(userIds.filter((id) => id !== '')))
	if (targets.length === 0) return
	const targetInstance = callkit
	EmKit.ensureUserInfos(targets)
	try {
		const list: UserProfile[] = await targetInstance.imAdapter.fetchUserInfoById(targets)
		if (callkit !== targetInstance) return
		list.forEach((item) => {
			if (item.userId === '') return
			profileCache[item.userId] = {
				...profileCache[item.userId],
				...(item.nickname != null && item.nickname !== '' ? { nickname: item.nickname } : {}),
				...(item.avatarURL != null && item.avatarURL !== '' ? { avatarURL: item.avatarURL } : {})
			}
		})
		syncCurrentUserProfile()
		targetInstance.callUi?.refreshProfiles?.()
	} catch (error) {
		callLogger.warn('prime user profiles failed:', error)
	}
	// #endif
}

/** 在 EmKit 登录成功后挂载 CallKit（幂等，复用同一 ChatClient） */
export async function ensureCallKitAttached(): Promise<void> {
	// #ifdef APP-ANDROID || APP-IOS
	await enqueueLifecycle(async () => {
		const userId = EmKit.state.userId
		if (userId === '') return
		const client = (await EmKit.getSDKClient()) as unknown as SDK5ChatClient
		if (EmKit.state.userId !== userId) return

		if (callkit != null && attachedUserId === userId) {
			if (attachedClient !== client) {
				callkit.updateClient(client)
				attachedClient = client
			}
			syncCurrentUserProfile()
			return
		}

		await detachCallKitInternal()

		const initialResolved = resolveProfileFromStore(userId)
		const profileObj: { userId: string; nickname?: string; avatarURL?: string } = {
			userId,
			nickname: initialResolved?.nickname || userId,
			avatarURL: initialResolved?.avatarURL
		}
		currentUserProfile = profileObj

		const instance = createUniappAppCallKit({
			client,
			// 使用内置 em-call-stage 通话页时必须固定为 'component'
			rtcOwnership: 'component',
			userProfile: profileObj,
			resolveProfile: (targetId) => resolveProfileFromStore(targetId),
			onEvent: (event: CallKitEvent) => {
				const payload = event.payload as {
					callId?: string
					callType?: unknown
					callerUserId?: string
					calleeUserId?: string
					callerInfo?: { nickname?: string; avatarURL?: string }
					calleeInfo?: { nickname?: string; avatarURL?: string }
					invitedMembers?: string[]
					groupId?: string
					userId?: string
					state?: string
					role?: string
					isCaller?: boolean
					type?: string
					reason?: string
					duration?: number
				} | undefined
				if (payload?.groupId != null && payload.groupId !== '') {
					activeGroupId = payload.groupId
				}
				const callId = payload?.callId ?? ''

				if (event.type === 'incomingCall' && payload?.callerUserId != null && payload.callerUserId !== '') {
					releaseImAudioSession()
					syncCurrentUserProfile()
					if (callId !== '') {
						const isGroup =
							(payload.groupId != null && payload.groupId !== '') ||
							payload.callType === CALL_TYPE.VIDEO_MULTI ||
							payload.callType === CALL_TYPE.AUDIO_MULTI
						const meta = getOrCreateTrackedCall(callId, isGroup)
						meta.isGroup = isGroup
						meta.callerUserId = payload.callerUserId
						meta.calleeUserId = payload.calleeUserId || meta.calleeUserId
						if (isGroup) {
							meta.groupId = payload.groupId || payload.calleeUserId || activeGroupId || meta.groupId
						}
						meta.media = mediaFromCallType(payload.callType)
					}
					if (payload.callerInfo != null && (payload.callerInfo.nickname || payload.callerInfo.avatarURL)) {
						profileCache[payload.callerUserId] = {
							...profileCache[payload.callerUserId],
							...(payload.callerInfo.nickname ? { nickname: payload.callerInfo.nickname } : {}),
							...(payload.callerInfo.avatarURL ? { avatarURL: payload.callerInfo.avatarURL } : {})
						}
						instance.callUi?.refreshProfiles?.()
					}
					const toWarm = [payload.callerUserId, ...(payload.invitedMembers ?? [])]
					EmKit.ensureUserInfos(toWarm)
					void primeCallUserProfiles(toWarm)
				} else if (event.type === 'groupCallInit') {
					if (callId !== '') {
						const meta = getOrCreateTrackedCall(callId, true)
						meta.isGroup = true
						meta.groupId = payload?.groupId || activeGroupId || meta.groupId
						meta.callerUserId = payload?.callerUserId || meta.callerUserId
						meta.media = mediaFromCallType(payload?.callType)
					}
					const toWarm = Array.from(
						new Set([payload?.callerUserId ?? '', ...(payload?.invitedMembers ?? [])])
					).filter((id) => id !== '')
					if (toWarm.length > 0) {
						EmKit.ensureUserInfos(toWarm)
						void primeCallUserProfiles(toWarm)
					}
				} else if (event.type === 'singleCallInvited' || event.type === 'groupCallInvited') {
					if (callId !== '') {
						const isGroup = event.type === 'groupCallInvited'
						const meta = getOrCreateTrackedCall(callId, isGroup)
						meta.isGroup = isGroup
						meta.callerUserId = payload?.callerUserId || meta.callerUserId
						meta.calleeUserId = payload?.calleeUserId || meta.calleeUserId
						if (isGroup) {
							meta.groupId = payload?.groupId || payload?.calleeUserId || activeGroupId || meta.groupId
						}
						meta.media = mediaFromCallType(payload?.callType)
					}
				} else if (
					event.type === 'singleCallAccepted' ||
					event.type === 'singleCallStarted' ||
					event.type === 'singleCallConnected'
				) {
					if (callId !== '') {
						const meta = getOrCreateTrackedCall(callId, false)
						const now = Date.now()
						if (!meta.remoteConnected) {
							meta.remoteConnected = true
							meta.remoteConnectedAt = now
						}
						if (!meta.localJoined) {
							meta.localJoined = true
							meta.localJoinedAt = now
						}
					}
					if (
						event.type === 'singleCallAccepted' &&
						payload?.calleeUserId != null &&
						payload.calleeUserId !== '' &&
						payload.calleeInfo != null &&
						(payload.calleeInfo.nickname || payload.calleeInfo.avatarURL)
					) {
						profileCache[payload.calleeUserId] = {
							...profileCache[payload.calleeUserId],
							...(payload.calleeInfo.nickname ? { nickname: payload.calleeInfo.nickname } : {}),
							...(payload.calleeInfo.avatarURL ? { avatarURL: payload.calleeInfo.avatarURL } : {})
						}
						instance.callUi?.refreshProfiles?.()
					}
				} else if (
					(event.type === 'shouldJoinRtc' && payload?.role === 'callee') ||
					(event.type === 'groupCallStarted' && payload?.isCaller === false) ||
					event.type === 'groupCallConnected'
				) {
					if (callId !== '') {
						const isGroup =
							event.type === 'groupCallStarted' ||
							event.type === 'groupCallConnected' ||
							payload?.callType === CALL_TYPE.VIDEO_MULTI ||
							payload?.callType === CALL_TYPE.AUDIO_MULTI
						const meta = getOrCreateTrackedCall(callId, isGroup)
						if (!meta.localJoined) {
							meta.localJoined = true
							meta.localJoinedAt = Date.now()
						}
					}
				} else if (event.type === 'participantJoined' || event.type === 'participantStateChanged') {
					const remoteUserId = payload?.userId ?? ''
					const selfId = EmKit.state.userId || attachedUserId
					const joined =
						event.type === 'participantJoined' ||
						payload?.state === 'accepted' ||
						payload?.state === 'joinedRtc'
					if (remoteUserId !== '' && remoteUserId !== selfId) {
						if (callId !== '' && joined) {
							const meta = getOrCreateTrackedCall(callId, true)
							if (!meta.remoteConnected) {
								meta.remoteConnected = true
								meta.remoteConnectedAt = Date.now()
							}
						}
						if (profileCache[remoteUserId] == null) {
							void primeCallUserProfiles([remoteUserId])
						}
					}
				} else if (event.type === 'callError') {
					if (
						callId !== '' &&
						(payload?.type === 'inviteSendFailed' || payload?.type === 'groupInviteSendFailed')
					) {
						const meta = trackedCalls.get(callId)
						if (meta != null) {
							meta.inviteFailed = true
						}
					}
				} else if (event.type === 'singleCallEnded' || event.type === 'groupCallEnded') {
					const isGroup = event.type === 'groupCallEnded'
					const fallbackGroupId = activeGroupId
					activeGroupId = ''
					const meta = callId !== '' ? trackedCalls.get(callId) : undefined
					if (callId !== '') {
						trackedCalls.delete(callId)
					}
					const selfId = EmKit.state.userId || attachedUserId
					const callerUserId = meta?.callerUserId || payload?.callerUserId || ''
					const rawReason = payload?.reason || 'hangup'
					if (
						selfId !== '' &&
						callerUserId !== '' &&
						meta?.inviteFailed !== true &&
						rawReason !== 'handleOnOtherDevice' &&
						(callId === '' || !recordedCallIds.has(callId))
					) {
						const isCaller = callerUserId === selfId
						const groupId = meta?.groupId || payload?.groupId || (isGroup ? payload?.calleeUserId : '') || fallbackGroupId
						const peerUserId = isCaller
							? (meta?.calleeUserId || payload?.calleeUserId || '')
							: callerUserId
						const conversationId = isGroup ? (groupId ?? '') : peerUserId
						if (conversationId !== '') {
							if (callId !== '') {
								markCallRecorded(callId)
							}
							const media = meta != null ? meta.media : mediaFromCallType(payload?.callType)
							// callkit-core-v5 的 payload.duration 单位为毫秒（Date.now() - startTime）
							const rawDurationMs = Math.max(0, Number(payload?.duration ?? 0))
							const rawDurationSec = Math.floor(rawDurationMs / 1000)
							const hasRtcJoined = (meta?.rtcRemoteJoinedAt ?? 0) > 0
							const wasConnected = isGroup
								? (isCaller
										? meta?.remoteConnected === true || hasRtcJoined
										: meta?.localJoined === true || hasRtcJoined)
								: meta?.remoteConnected === true || meta?.localJoined === true || hasRtcJoined || rawDurationMs > 0
							const fallbackConnectedAt = isCaller
								? (meta?.remoteConnectedAt || meta?.localJoinedAt || 0)
								: (meta?.localJoinedAt || meta?.remoteConnectedAt || 0)
							let duration = 0
							if (wasConnected) {
								if (hasRtcJoined) {
									// 优先对齐通话界面顶部计时器起点（远端实际进入 RTC 频道时刻）
									duration = Math.max(1, Math.floor((Date.now() - meta!.rtcRemoteJoinedAt) / 1000))
								} else if (isGroup) {
									const elapsed = fallbackConnectedAt > 0
										? Math.floor((Date.now() - fallbackConnectedAt) / 1000)
										: rawDurationSec
									duration = Math.max(1, elapsed)
								} else {
									const elapsed =
										rawDurationSec > 0
											? rawDurationSec
											: fallbackConnectedAt > 0
												? Math.floor((Date.now() - fallbackConnectedAt) / 1000)
												: 1
									duration = Math.max(1, elapsed)
								}
							}
							const reason =
								!wasConnected && rawReason === 'hangup'
									? (isCaller ? 'cancel' : 'remoteCancel')
									: rawReason
							const chatType = isGroup ? CONVERSATION_TYPE.GROUP_CHAT : CONVERSATION_TYPE.SINGLE_CHAT
							if (isCaller) {
								void sendCallRecord({
									targetId: conversationId,
									chatType,
									callId,
									media,
									duration,
									reason
								}).catch((err) => {
									callLogger.warn('sendCallRecord failed:', err)
								})
							} else {
								// 被叫侧即时插入本地气泡（from=主叫，展示在左侧对方头像旁）：
								// 兼容旧版/Web 等不发 rtcCallRecord 的主叫端；若新版主叫随后发来同 callId 服务端消息会自动去重升级
								insertLocalCallRecord({
									conversationId,
									chatType,
									callerUserId,
									callId,
									media,
									duration,
									reason
								})
							}
						}
					}
				}
				callLogger.info('event:', event.type)
			},
			logger: (message, data) => {
				callLogger.debug(message, data ?? '')
			}
		})

		const callUi = instance.callUi!
		onCallPage = false

		detachStage = attachCallStageHost({
			callUi,
			core: instance.core,
			onClosed: () => {
				onCallPage = false
			},
			logger: (message, data) => {
				callLogger.debug(message, data ?? '')
			}
		})

		const onStageAction = (action: CallStageAction): void => {
			if (action == null || action.type !== 'rtc-event') return
			const cid = typeof action.callId === 'string' ? action.callId : ''
			if (cid === '' || action.report?.type !== 'userJoined') return
			const meta = trackedCalls.get(cid)
			if (meta != null && meta.rtcRemoteJoinedAt === 0) {
				const now = Date.now()
				meta.rtcRemoteJoinedAt = now
				if (!meta.remoteConnected) {
					meta.remoteConnected = true
					meta.remoteConnectedAt = now
				}
				if (!meta.localJoined) {
					meta.localJoined = true
					meta.localJoinedAt = now
				}
			}
		}
		uni.$on(CALL_STAGE_ACTION, onStageAction)
		detachActionMonitor = () => {
			uni.$off(CALL_STAGE_ACTION, onStageAction)
		}

		detachView = callUi.onChange((view) => {
			if (!view.visible || onCallPage) return
			onCallPage = true
			uni.navigateTo({
				url: CALL_PAGE_URL,
				fail: (err) => {
					onCallPage = false
					callLogger.error('navigate to call page failed:', err)
				}
			})
		})

		callkit = instance
		attachedClient = client
		attachedUserId = userId
		callLogger.info('attached to existing ChatClient:', userId)
	})
	void primeCallUserProfiles([EmKit.state.userId])
	// #endif
}

/** 当前是否正处于通话或振铃中 */
export function isCallBusy(): boolean {
	// #ifdef APP-ANDROID || APP-IOS
	return callkit != null && !callkit.core.isIdle()
	// #endif
	// #ifndef APP-ANDROID || APP-IOS
	return false
	// #endif
}

/** 发起一对一语音或视频通话 */
export async function inviteSingleCall(calleeUserId: string, media: CallMediaKind): Promise<void> {
	// #ifdef APP-ANDROID || APP-IOS
	const target = calleeUserId.trim()
	if (target === '') {
		throw new Error('Invalid callee userId')
	}
	await ensureCallKitAttached()
	if (callkit == null) {
		throw new Error('CallKit unavailable')
	}
	if (!callkit.core.isIdle()) {
		throw new Error('CALL_BUSY')
	}
	const selfId = EmKit.state.userId
	releaseImAudioSession()
	await primeCallUserProfiles([selfId, target])
	if (callkit == null || EmKit.state.userId !== selfId) {
		throw new Error('CallKit unavailable')
	}
	if (!callkit.core.isIdle()) {
		throw new Error('CALL_BUSY')
	}
	activeGroupId = ''
	syncCurrentUserProfile()
	await callkit.core.inviteCall({
		calleeUserId: target,
		callType: media === 'video' ? CALL_TYPE.VIDEO_1V1 : CALL_TYPE.AUDIO_1V1
	})
	// #endif
	// #ifndef APP-ANDROID || APP-IOS
	throw new Error('CALLKIT_UNSUPPORTED')
	// #endif
}

/** 发起群聊语音或视频通话（显式传入勾选的群成员 userId 列表） */
export async function inviteGroupCall(
	groupId: string,
	participantIds: string[],
	media: CallMediaKind
): Promise<void> {
	// #ifdef APP-ANDROID || APP-IOS
	const targetGroupId = groupId.trim()
	if (targetGroupId === '') {
		throw new Error('Invalid groupId')
	}
	await ensureCallKitAttached()
	if (callkit == null) {
		throw new Error('CallKit unavailable')
	}
	if (!callkit.core.isIdle()) {
		throw new Error('CALL_BUSY')
	}
	const selfId = EmKit.state.userId
	const targets = Array.from(
		new Set(participantIds.map((id) => id.trim()).filter((id) => id !== '' && id !== selfId))
	)
	if (targets.length === 0) {
		throw new Error('EMPTY_PARTICIPANTS')
	}
	releaseImAudioSession()
	await primeCallUserProfiles([selfId, ...targets])
	if (callkit == null || EmKit.state.userId !== selfId) {
		throw new Error('CallKit unavailable')
	}
	if (!callkit.core.isIdle()) {
		throw new Error('CALL_BUSY')
	}
	activeGroupId = targetGroupId
	syncCurrentUserProfile()
	const groupName = groupDisplayNameOf(targetGroupId)
	const groupAvatar = groupAvatarOf(targetGroupId)
	await callkit.core.inviteGroupCall({
		groupId: targetGroupId,
		participantIds: targets,
		callType: media === 'video' ? CALL_TYPE.VIDEO_MULTI : CALL_TYPE.AUDIO_MULTI,
		ext: {
			...(groupName !== '' ? { groupName } : {}),
			...(groupAvatar !== '' ? { groupAvatar } : {})
		}
	})
	// #endif
	// #ifndef APP-ANDROID || APP-IOS
	throw new Error('CALLKIT_UNSUPPORTED')
	// #endif
}

/** 退出登录或会话失效时卸载 CallKit（不主动登出宿主 ChatClient） */
export async function detachCallKit(): Promise<void> {
	// #ifdef APP-ANDROID || APP-IOS
	await enqueueLifecycle(async () => {
		await detachCallKitInternal()
	})
	// #endif
}

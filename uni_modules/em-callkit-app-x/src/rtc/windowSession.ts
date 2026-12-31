import type { AgoraSessionFactory } from './types'
import type { CallUiBridge, CallViewProps } from '../ui/callUiBridge'
import type { RtcReport } from '@easemob-community/callkit-core-v5'

type Data = Record<string, any>
type Member = { joined: Data; video?: Data; audio?: Data }
const events = ['engineInitialized', 'joinChannelSuccess', 'leaveChannel', 'userJoined', 'userOffline',
  'remoteVideoStateChanged', 'remoteAudioStateChanged', 'videoSizeChanged', 'connectionStateChanged',
  'joinChannelTimeout', 'error'] as const

// Only the host reports RTC events to Core. Replaying state into a new page must never report a second join.
export function createWindowSession(callId: string, factory: AgoraSessionFactory, ui: CallUiBridge,
  refresh: () => void, log: (error: unknown) => void, isSpeaking: (uid: number) => boolean,
  terminate: () => void, subscribeSpeaker?: (callId: string, update: (uid: number) => void) => () => void,
  logger?: (message: string, data?: unknown) => void) {
  const members = new Map<number, Member>()
  let session: any
  let joined: Data | undefined
  let leftChannel = false
  let joining: Promise<any> | undefined
  let disposed = false
  let closing: Promise<void> | undefined
  let failed = false
  let reconnecting = false
  let attachedPage = ''
  let activeSpeaker = 0
  let speakerTimer: ReturnType<typeof setTimeout> | undefined
  let foreground = true
  let previewSuspended = false
  const actual = { audio: false, video: false }
  type Kind = keyof typeof actual
  let speaker = true
  let startedAt = 0
  let selected = -1
  let featured = 0
  let switchedAt = 0
  const applied = { audio: 0, video: 0 }
  const queues = { audio: Promise.resolve(), video: Promise.resolve() }
  const subscriptions: Array<() => void> = []
  const emit = (event: string, data: any, request?: Data) => {
    if (!disposed && (attachedPage || request)) uni.$emit('em-callkit:rtc-result', {
      event, data, callId, pageId: request?.pageId || attachedPage, requestId: request?.requestId
    })
  }
  function fatal(error: unknown) {
    if (failed || disposed) return
    failed = true
    joined = undefined
    members.clear()
    log(error)
    void ui.reportRtcEvent({ type: 'error', payload: { error: String(error) } }).catch(log)
    terminate()
  }

  function receive(event: string, data: Data = {}) {
    if (disposed || failed) return
    if (event === 'connectionStateChanged' || event === 'joinChannelSuccess' || event === 'remoteVideoStateChanged') {
      logger?.('[RTC] ' + event, { state: data.state, reason: data.reason, uid: data.uid })
    }
    if (event === 'connectionStateChanged') {
      // Agora RECONNECTING=4 is transient. FAILED=5 cannot recover in this channel.
      if (Number(data.state) === 5) {
        fatal(session.handleConnectionFailure?.(data) || new Error('RTC 连接失败'))
        return
      }
      reconnecting = Number(data.state) === 4
      refresh()
    }
    if (event === 'error' && !attachedPage) {
      void ui.reportRtcEvent({ type: 'error', payload: { errorCode: Number(data.code), error: String(data.message || 'RTC 错误') } }).catch(log)
    }
    const uid = Number(data.uid)
    let type: RtcReport['type'] | undefined
    if (event === 'joinChannelSuccess') {
      if (leftChannel) return
      joined = data
      type = 'rtcJoined'
    } else if (event === 'leaveChannel') {
      type = 'rtcLeft'
      joined = undefined
      leftChannel = true
      members.clear()
      startedAt = activeSpeaker = featured = switchedAt = 0
      selected = -1
      reconnecting = false
      clearTimeout(speakerTimer)
    } else if (event === 'userJoined') {
      if (leftChannel || !Number.isInteger(uid) || uid <= 0 || uid === Number(joined?.uid || ui.getView().uid)) return
      members.set(uid, { ...members.get(uid), joined: data })
      if (!startedAt) startedAt = Date.now()
      type = 'userJoined'
    } else if (event === 'userOffline') {
      members.delete(uid)
      if (selected === uid) selected = -1
      if (activeSpeaker === uid) activeSpeaker = 0
      type = 'userLeft'
    } else if (event === 'remoteVideoStateChanged' || event === 'remoteAudioStateChanged') {
      const video = event === 'remoteVideoStateChanged'
      const member = members.get(uid)
      const state = Number(data.state)
      if ([0, 2, 4].includes(state)) {
        if (member) member[video ? 'video' : 'audio'] = data
        type = video ? (state === 2 ? 'userVideoUnmuted' : 'userVideoMuted')
          : (state === 2 ? 'userAudioUnmuted' : 'userAudioMuted')
      }
    }
    if (type) {
      void ui.reportRtcEvent({ type, payload: { uid: uid || ui.getView().uid } } as RtcReport).catch(log)
      refresh()
    }
    emit(event, data)
  }

  function connect() {
    if (session) return
    session = factory()
    if (subscribeSpeaker && ui.getView().groupMode && ui.getView().mediaType === 'video') {
      try {
        subscriptions.push(subscribeSpeaker(callId, uid => {
          if (disposed || failed) return
          activeSpeaker = Number(uid) || 0
          clearTimeout(speakerTimer)
          refresh()
          const delay = 3000 - (Date.now() - switchedAt)
          if (activeSpeaker && activeSpeaker !== featured && delay > 0) speakerTimer = setTimeout(refresh, delay)
        }))
      } catch (error) { log(error) }
    }
    for (const event of events) subscriptions.push(session.on(event, (data: Data) => receive(event, data)))
    if (session.onStateChange) subscriptions.push(session.onStateChange((state: string) => emit('state', state)))
  }

  // UI and programmatic controls share one queue per device. A page can disappear
  // while the operation is running, so only this owner commits native results.
  const revision = { audio: 0, video: 0 }
  function setMuted(kind: Kind, muted: boolean, commandId?: number) {
    const seq = ++revision[kind]
    const task = queues[kind].then(async () => {
      if (disposed || failed || seq !== revision[kind]) return false
      try {
        if (kind === 'audio') await session.muteLocalAudio(muted)
        else {
          await session.enableLocalVideo(!muted)
          previewSuspended = false
          if (!muted && !disposed) {
            try {
              if (foreground) await session.startPreview()
              else {
                await session.stopPreview?.()
                previewSuspended = true
              }
            } catch (error) {
              if (!disposed) {
                try { await session.enableLocalVideo(false) }
                catch (rollback) { fatal(rollback) }
              }
              actual.video = true
              throw error
            }
          }
        }
        actual[kind] = muted
      } catch (error) {
        if (!disposed && !failed && seq === revision[kind]) {
          if (commandId) ui.handleMediaCommandError?.(kind, commandId, error)
          // A preceding superseded operation may already have changed the device.
          if (seq === revision[kind]) commit(kind)
        }
        throw error
      }
      if (!disposed && !failed && seq === revision[kind]) {
        commit(kind, commandId)
        return true
      }
      return false
    })
    queues[kind] = task.then(() => undefined, log)
    return task
  }

  function commit(kind: Kind, commandId?: number) {
    ui.syncMediaToCore(kind === 'audio'
      ? { audioMuted: actual.audio, audioCommandId: commandId }
      : { videoMuted: actual.video, videoCommandId: commandId })
    refresh()
  }

  function syncMedia(view: CallViewProps) {
    if (!joined || disposed || failed) return
    for (const kind of ['audio', 'video'] as const) {
      const id = (kind === 'audio' ? view.audioCommandId : view.videoCommandId) || 0
      if (id <= applied[kind]) continue
      applied[kind] = id
      void setMuted(kind, Boolean(kind === 'audio' ? view.audioMuted : view.videoMuted), id)
    }
  }

  // Only app visibility changes may suspend preview. Page navigation never does.
  function setForeground(visible: boolean) {
    foreground = visible
    if (disposed || failed || !joined || ui.getView().mediaType !== 'video') return
    queues.video = queues.video.then(async () => {
      if (disposed || failed || actual.video) return
      if (!visible && !previewSuspended && session.stopPreview) {
        await session.stopPreview()
        previewSuspended = true
      } else if (visible && previewSuspended) {
        await session.startPreview()
        previewSuspended = false
        emit('previewResumed', {})
      }
    }).catch(log)
  }

  function ensureJoined() {
    if (joining) return joining
    if (disposed || failed || joined) return Promise.resolve()
    const view = ui.getView()
    if (!view.shouldJoin || view.callId !== callId) return Promise.resolve()
    const video = view.mediaType === 'video'
    actual.audio = !!view.audioMuted
    actual.video = video && !!view.videoMuted
    applied.audio = view.audioCommandId || 0
    applied.video = view.videoCommandId || 0
    speaker = video
    joining = Promise.resolve().then(async () => {
      if (disposed || failed) return
      leftChannel = false
      connect()
      logger?.('[RTC] join', { video, group: view.groupMode })
      const result = await session.join({
        appId: view.appId, token: view.token, channelName: view.channelName, uid: view.uid,
        publishAudio: true, publishVideo: video, autoSubscribeAudio: true, autoSubscribeVideo: video,
        videoEncoderWidth: 960, videoEncoderHeight: 540, videoEncoderFrameRate: 24,
        videoOrientationMode: 'portrait', permissionOptions: { audio: true, video },
        initialAudioMuted: actual.audio, initialVideoMuted: actual.video
      })
      if (disposed || failed) return
      if (leftChannel) return
      if (!joined) receive('joinChannelSuccess', result)
      // 权限请求、初始化或入房期间可能已切到后台。
      if (video && !foreground) setForeground(false)
      if (!video) {
        try { await session.setSpeakerphoneEnabled(true); speaker = true }
        catch (error) { log(error) }
      }
      if (disposed || failed) return
      syncMedia(ui.getView())
      refresh()
    }).catch(error => {
      if (!disposed) fatal(error)
      throw error
    }).finally(() => { joining = undefined })
    return joining
  }

  async function command(request: Data) {
    const { method, value } = request
    if (disposed || failed || request.callId !== callId) return
    let applied: boolean | undefined
    try {
      if (!ui.getView().shouldJoin) throw new Error('尚未确认入房')
      if (method === 'join') {
        await ensureJoined()
        if (disposed || failed || !joined) return
        attachedPage = request.pageId
        emit('speaker', speaker)
        emit('joinChannelSuccess', joined)
        members.forEach(member => {
          emit('userJoined', member.joined)
          if (member.video) emit('remoteVideoStateChanged', member.video)
          if (member.audio) emit('remoteAudioStateChanged', member.audio)
        })
        if (reconnecting) emit('connectionStateChanged', { state: 4 })
      } else if (method === 'select') {
        selected = Number(value)
      } else if (!session || !joined) throw new Error('RTC 会话不可用')
      else if (method === 'muteLocalAudio') applied = await setMuted('audio', Boolean(value))
      else if (method === 'enableLocalVideo') applied = await setMuted('video', !value)
      else if (method === 'setSpeakerphoneEnabled') {
        await session.setSpeakerphoneEnabled(Boolean(value))
        speaker = Boolean(value)
        emit('speaker', speaker)
        refresh()
      } else if (method === 'switchCamera') {
        await session.switchCamera()
      } else throw new Error('不支持的 RTC 操作')
      emit('done', applied, request)
    } catch (error: any) {
      emit('failed', { message: String(error?.message || error), category: error?.category, code: error?.code }, request)
    }
  }

  function snapshot() {
    const available = (uid: number) => Number(members.get(uid)?.video?.state) === 2
    const candidates = ui.getView().mediaType === 'video' ? [...members.keys()].filter(available) : []
    const active = candidates.includes(activeSpeaker) ? activeSpeaker : candidates.find(isSpeaking)
    const previous = featured
    if (!candidates.length) featured = 0
    else if (available(selected)) featured = selected
    else if (!available(featured)) featured = active || candidates[0] || 0
    else if (active && Date.now() - switchedAt >= 3000) featured = active
    if (previous !== featured) switchedAt = Date.now()
    return {
      startedAt, speaker, selected, featured, reconnecting,
      // Invitations and acceptance alone do not establish RTC presence.
      count: joined ? members.size + 1 : 0,
      connected: !!joined && !!startedAt,
      ...(joined ? { audioMuted: actual.audio, videoMuted: actual.video } : {})
    }
  }
  function dispose() {
    if (closing) return closing
    disposed = true
    clearTimeout(speakerTimer)
    for (const off of subscriptions) {
      try { off?.() } catch (error) { log(error) }
    }
    members.clear()
    const leave = !!joined || failed
    joined = undefined
    closing = Promise.resolve().then(async () => {
      if (!session) return
      try {
        if (leave) await session.leave()
        else session.cancelPendingOperations?.()
      } finally {
        await session.dispose()
      }
    }).catch(log)
    return closing
  }
  return { snapshot, command, syncMedia, ensureJoined, setForeground, dispose, detachPage() { attachedPage = '' } }
}

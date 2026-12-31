// A page only owns subscriptions. The host owns the native engine through navigation.
export function pageSession(window) {
  const { callId, pageId } = window
  const listeners = new Map()
  const pending = new Map()
  let sequence = 0
  let disposed = false
  function receive(message) {
    if (disposed || message.callId !== callId || message.pageId !== pageId) return
    const { event, data, requestId } = message
    if (requestId) {
      const job = pending.get(requestId)
      if (!job) return
      pending.delete(requestId)
      if (event === 'failed') job.reject(Object.assign(new Error(data.message), data))
      else job.resolve(data)
      return
    }
    if (event === 'state') api.state = data
    if (event === 'engineInitialized' || event === 'joinChannelSuccess') api.engineReady = true
    if (event === 'joinChannelSuccess') api.joined = true
    if (event === 'leaveChannel') api.joined = false
    listeners.get(event)?.(data)
  }
  function send(method, value) {
    if (disposed) return Promise.resolve()
    const requestId = pageId + ':' + ++sequence
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject })
      uni.$emit('em-callkit:rtc', { callId, pageId, requestId, method, value })
    })
  }
  const api = {
    hosted: true, engineReady: false, joined: false, state: 'idle',
    startedAt: window.startedAt, speaker: window.speaker, selected: window.selected,
    on: (event, callback) => listeners.set(event, callback),
    onStateChange: callback => listeners.set('state', callback),
    onPreviewResumed: callback => listeners.set('previewResumed', callback),
    onSpeaker: callback => listeners.set('speaker', callback),
    select(uid) { send('select', uid).catch(console.warn) },
    async dispose() {
      disposed = true
      uni.$off('em-callkit:rtc-result', receive)
      pending.forEach(job => job.reject(Object.assign(new Error('页面已关闭'), { category: 'cancelled' })))
      pending.clear()
      listeners.clear()
    }
  }
  for (const method of ['join', 'muteLocalAudio', 'enableLocalVideo',
    'switchCamera', 'setSpeakerphoneEnabled']) api[method] = value => send(method, method === 'join' ? undefined : value)
  uni.$on('em-callkit:rtc-result', receive)
  return api
}

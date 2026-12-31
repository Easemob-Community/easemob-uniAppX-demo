// node --experimental-strip-types --test tests/*.test.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes, registerHooks } from 'node:module'
import { setImmediate as tick } from 'node:timers/promises'
import { CALL_TYPE, CallKitCore } from '@easemob-community/callkit-core-v5'
import { createCallUiBridge } from '../uni_modules/em-callkit-app-x/src/ui/callUiBridge.ts'
import { overlayController, overlayState } from '../uni_modules/em-callkit-app-x/src/ui/overlay.js'

// 用可切换的 UTS 替身保留真实 native.js 桥接逻辑，默认模拟基座没有原生能力。
const nativeStub = 'data:text/javascript,' + encodeURIComponent(`
  export let sendMiniWindow, setMiniWindowListener
  export function setPort(port) {
    sendMiniWindow = port?.sendMiniWindow
    setMiniWindowListener = port?.setMiniWindowListener
  }
`)
const { setPort } = await import(nativeStub)

// Node 的 TS 加载器要求扩展名，Vapor 插件内部使用无后缀导入。
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/uni_modules/em-callkit-app-x') return next(nativeStub, context)
    if (context.parentURL?.includes('/em-callkit-app-x/') && specifier.startsWith('.') && !/\.\w+$/.test(specifier)) {
      return next(specifier + '.ts', context)
    }
    return next(specifier, context)
  }
})
const { attachCallWindow } = await import('../uni_modules/em-callkit-app-x/src/host/callWindow.ts')
const { CALL_STAGE_ACTION } = await import('../uni_modules/em-callkit-app-x/src/ui/callStageHost.ts')
const { resolveMessages } = await import('../uni_modules/em-callkit-app-x/src/ui/language.ts')
hooks.deregister()

// 在 Node 中注入 uni、Vue 生命周期与 SDK，直接运行 Demo 的 TS 和页面脚本。
const noop = () => {}
const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
function run(code, scope, exports = '') {
  const body = code.replace(/^\s*import [^'"]*from ['"][^'"]+['"]/gm, '').replace(/^export /gm, '')
  return Function(...Object.keys(scope), stripTypeScriptTypes(body) + '\nreturn {' + exports + '}')(...Object.values(scope))
}

function setup(canvas = null) {
  const bus = new EventEmitter()
  const records = [], pages = [], backs = [], warnings = [], toasts = []
  globalThis.uni = {
    $on: bus.on.bind(bus), $off: bus.off.bind(bus), $emit: bus.emit.bind(bus),
    navigateTo: opts => pages.push(opts), navigateBack: () => backs.push(true),
    createInnerAudioContext: () => ({ play: noop, stop: noop, destroy: noop }),
    getWindowInfo: () => ({ windowWidth: 390, windowHeight: 844 }), showToast: opts => toasts.push(opts)
  }
  const card = overlayState()
  const overlay = overlayController(card, () => canvas, fn => fn())
  overlay.activate(true)
  const sessions = []
  class RtcCallSession {
    events = new EventEmitter()
    constructor() { sessions.push(this) }
    on(event, handler) { this.events.on(event, handler); return () => this.events.off(event, handler) }
    async join() { return { uid: 11 } }
    async setSpeakerphoneEnabled() {}
    async leave() { this.left = true }
    async dispose() { this.disposed = true }
  }
  let active
  const core = {
    onEvent: fn => { bus.on('core', fn); return () => bus.off('core', fn) },
    reportRtcEvent: noop, getCurrentCallId: () => active, canAccept: () => true,
    getSingleCallState: () => ({ audioEnabled: true, videoEnabled: true })
  }
  const callUi = createCallUiBridge({ core, localUserId: 'me' })
  const incoming = (id, extra = {}) => {
    active = id
    callUi.handleEvent({ type: 'incomingCall', payload: {
      callId: id, uid: 11, token: 'rtc', callerUserId: 'caller', callType: CALL_TYPE.AUDIO_1V1, channel: 'room', appId: 'app', ...extra
    } })
  }
  const end = () => {
    const callId = active
    active = undefined
    callUi.handleEvent({ type: 'callEnded', payload: { callId } })
  }
  const EmKit = { state: { userId: 'me' }, getSDKClient: async () => ({}), ensureUserInfos: noop }
  let onEvent
  const service = run(source('common/callkit.ts'), {
    EmKit, CALL_TYPE, attachCallWindow, CALL_STAGE_ACTION,
    RtcCallSession, incomingRingtone: 'incoming.mp3', getLocale: () => 'en',
    CONVERSATION_TYPE: { SINGLE_CHAT: 'single' }, sendCallRecord: async record => records.push(record),
    createLogger: () => ({ info: noop, debug: noop, error: noop, warn: msg => warnings.push(msg) }),
    contactDisplayNameOf: id => id, avatarOf: () => '',
    useLocale: () => ({ t: key => key }),
    createUniappAppCallKit: opts => {
      onEvent = opts.onEvent
      return { callUi, core, dispose: async () => {}, imAdapter: { fetchUserInfoById: async () => [] } }
    }
  }, 'ensureCallKitAttached, attachCallKitAfterLogin, retryCallKitIfNeeded')
  function load(index) {
    if (index == null && card.card) overlay.click('restore')
    let unload, back
    const query = Object.fromEntries(new URLSearchParams(pages.at(index ?? -1).url.split('?')[1]))
    const script = source('pages/call/call.uvue').split('<script setup>')[1].split('</script>')[0]
    const handlers = run(script, {
      ref: value => ({ value }), computed: noop, watch: noop, provide: noop, nextTick: fn => fn(), useLocale: () => ({ t: key => key }),
      onLoad: fn => fn(query), onUnload: fn => { unload = fn }, onBackPress: fn => { back = fn }
    }, 'onJoinFailed, onAccept, onHangup, ending, view, sendAction, minimize, shrinking')
    return Object.assign(unload, handlers, { back })
  }
  return { sessions, card, overlay, records, service, onEvent: e => onEvent(e), EmKit, core, callUi, incoming, end, load, pages, backs, warnings, toasts }
}

test('页面初始化前取消，结束快照关闭页面并释放入口', async () => {
  const s = setup()
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  s.overlay.click('restore')
  s.end()
  const unload = s.load(0)
  assert.equal(s.backs.length, 1)
  unload()
  s.incoming('B')
  assert.equal(s.card.card.callId, 'B')
  s.end()
})

for (const early of [true, false]) {
  test('旧页面' + (early ? '初始化前' : '卸载前') + '新来电，只补开最新通话', async () => {
    const s = setup()
    await s.service.ensureCallKitAttached()
    s.incoming('A')
    s.overlay.click('restore')
    let unload = early ? null : s.load(0)
    s.end()
    s.incoming('B')
    s.end()
    s.incoming('C')
    if (early) unload = s.load(0)
    assert.equal(s.backs.length, 1)
    assert.equal(s.pages.length, 1)
    unload()
    uni.$emit(CALL_STAGE_ACTION, { type: 'closed', callId: 'A' })
    assert.equal(s.card.card.callId, 'C')
    const latest = s.load()
    assert.equal(latest.view.value.callId, 'C')
    assert.notEqual(s.pages[0].url, s.pages[1].url)
    s.end()
    latest()
  })
}

test('Token 重登后挂载失败仍保留登录凭证', async () => {
  const { EmKit, service, warnings } = setup()
  EmKit.login = async () => {}
  EmKit.getSDKClient = async () => { throw Error('unavailable') }
  const history = []
  const renewal = run(source('common/token-renewal.ts'), {
    EmKit, ...service, getLoginCredentials: () => ({ userId: 'me', token: 'test' }),
    saveLoginCredentials: () => history.push('saved'), clearLoginCredentials: () => history.push('cleared')
  }, 'tokenExpiredHandler')
  renewal.tokenExpiredHandler()
  await tick()
  assert.deepEqual(history, ['saved'])
  assert.equal(warnings.length, 1)
})

test('接听失败事件与 Promise 拒绝均恢复，忽略旧通话、拒接及已接通后的错误', async () => {
  const s = setup()
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const unload = s.load()
  s.core.answerCall = async () => {}
  unload.onAccept()
  const fail = (callId, result) => uni.$emit('core', { type: 'callError',
    payload: { type: 'answerSendFailed', callId, context: { result } } })
  fail('B', 'accept')
  fail('A', 'refuse')
  assert.equal(s.toasts.length, 0)
  fail('A', 'accept')
  assert.equal(unload.view.value.acceptResetId, 1)
  assert.equal(s.toasts.length, 1)
  await tick()
  s.core.answerCall = async () => { throw Error('offline') }
  unload.onAccept()
  await tick()
  assert.equal(s.toasts.length, 2)
  s.callUi.handleEvent({ type: 'callConnected', payload: { callId: 'A' } })
  fail('A', 'accept')
  assert.equal(s.toasts.length, 2)
  s.end()
  unload()
})

test('自动登录成功后 CallKit 初始化失败，凭证仍保存且进入会话列表', async () => {
  const { EmKit, service, warnings } = setup()
  EmKit.state = { userId: '', appkey: '' }
  EmKit.init = noop
  EmKit.login = async ({ userId }) => { EmKit.state.userId = userId }
  EmKit.getSDKClient = async () => { throw Error('unavailable') }
  const history = []
  uni.reLaunch = opts => history.push(opts.url)
  const script = source('pages/login/login.uvue')
  const functions = ['tryAutoLogin', 'loginIm'].map(name =>
    script.match(new RegExp('async function ' + name + '\\([\\s\\S]*?\\n\\t}'))[0]).join('\n')
  const login = run(functions, {
    EmKit, ...service, loginLogger: { info: noop }, loginLoading: {}, getLogLevel: noop,
    tokenWillExpireHandler: noop, tokenExpiredHandler: noop, ensureNetworkAvailable: async () => true,
    getPhoneCredentials: () => null, getEffectiveAppKey: () => 'app',
    getLoginCredentials: () => ({ userId: 'me', token: 'test' }),
    saveLoginCredentials: () => history.push('saved'), clearLoginCredentials: () => history.push('cleared')
  }, 'tryAutoLogin')
  await login.tryAutoLogin()
  await tick()
  assert.deepEqual(history, ['saved', '/pages/conversation/conversation'])
  assert.equal(warnings.length, 1)
})

test('导航失败重试一次，仍失败则拒接当前来电', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = setup()
  const answers = []
  s.core.answerCall = async action => answers.push(action)
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  s.overlay.activate(false)
  t.mock.timers.tick(800)
  s.pages[0].fail()
  t.mock.timers.tick(800)
  assert.equal(s.pages.length, 2)
  s.pages[1].fail()
  assert.deepEqual(answers, [{ callId: 'A', result: 'refuse' }])
  s.end()
})

test('结束信令未返回时只回收当前实例，恢复来电入口', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = setup()
  await s.service.ensureCallKitAttached()
  s.core.hangup = () => new Promise(() => {})
  s.incoming('A')
  uni.$emit(CALL_STAGE_ACTION, { type: 'hangup', callId: 'A' })
  t.mock.timers.tick(8000)
  await tick()
  assert.equal(s.toasts.at(-1).title, 'demo.call.endTimeout')
  s.incoming('B')
  assert.equal(s.card.card.callId, 'B')
  s.end()
})

test('入房失败立即挂断对应通话，忽略其他通话的失败', async () => {
  const s = setup()
  const ends = []
  s.core.hangup = async ({ callId }) => ends.push(callId)
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const unload = s.load()
  s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
    callId: 'A', uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.AUDIO_1V1
  } })
  unload.onJoinFailed({ callId: 'B' })
  unload.onJoinFailed({ callId: 'A', category: 'permission' })
  assert.deepEqual(ends, ['A'])
  assert.equal(s.toasts.at(-1).title, 'demo.call.permissionFailed')
  s.end()
  unload()
})

test('结束异常后页面解除锁定并允许重试', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = setup()
  let attempts = 0
  s.core.hangup = async () => { if (++attempts === 1) throw Error('offline') }
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const unload = s.load()
  unload.onHangup()
  await tick()
  t.mock.timers.tick(0)
  assert.equal(unload.ending.value, false)
  assert.equal(s.toasts.at(-1).title, 'demo.call.endFailed')
  unload.onHangup()
  assert.equal(attempts, 2)
  s.end()
  unload()
})

test('入房超时结束通话，rtcJoined 会取消超时', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = setup()
  const ends = []
  s.core.canAccept = () => false
  s.core.hangup = async ({ callId }) => ends.push(callId)
  await s.service.ensureCallKitAttached()
  for (const callId of ['A', 'B']) {
    s.incoming(callId)
    const unload = s.load()
    s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
      callId, uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.AUDIO_1V1
    } })
    if (callId === 'B') await tick()
    t.mock.timers.tick(20000)
    s.end()
    unload()
  }
  assert.deepEqual(ends, ['A'])
})

test('信令接听不产生时长，收到远端 RTC 入房才开始计时', async () => {
  const s = setup()
  await s.service.ensureCallKitAttached()
  for (const callId of ['A', 'B']) {
    s.incoming(callId)
    const payload = { callId, callerUserId: 'me', calleeUserId: 'peer', duration: 5000 }
    s.onEvent({ type: 'singleCallInvited', payload })
    s.onEvent({ type: 'singleCallAccepted', payload })
    if (callId === 'B') {
      s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
        callId, uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.AUDIO_1V1
      } })
      await tick()
      s.sessions[0].events.emit('userJoined', { uid: 22 })
    }
    s.end()
    s.onEvent({ type: 'singleCallEnded', payload })
  }
  assert.deepEqual(s.records.map(record => record.duration), [0, 1])
})

test('IM 在线后可重试失败的挂载，已挂载时不重复创建', async () => {
  const s = setup()
  let attempts = 0
  s.EmKit.getSDKClient = async () => {
    if (++attempts === 1) throw Error('offline')
    return {}
  }
  s.service.attachCallKitAfterLogin()
  await tick()
  s.EmKit.state.status = 'online'
  s.service.retryCallKitIfNeeded()
  await tick()
  s.service.retryCallKitIfNeeded()
  await tick()
  assert.equal(attempts, 2)
  s.incoming('A')
  assert.equal(s.card.card.mode, 'incoming-banner')
  s.end()
})

test('Core 在发送单聊和群聊邀请前拦截无效 RTC 凭证并释放拨号锁', async () => {
  const errors = []
  let sends = 0
  let data = { RTCToken: 'test', RTCUId: 0, appId: 'app' }
  const core = new CallKitCore({
    requireRtcAppId: true,
    imClient: {
      user: 'me', addEventHandler: noop, removeEventHandler: noop,
      getRTCToken: async () => ({ data }), send: async () => { sends++ }
    },
    logger: { info: noop, warn: noop, debug: noop, error: noop }
  })
  const off = core.onEvent(event => {
    if (event.type === 'callError') errors.push(event.payload.type)
  })
  try {
    await assert.rejects(core.inviteCall({ calleeUserId: 'peer', callType: CALL_TYPE.AUDIO_1V1 }))
    assert.equal(core.isIdle(), true)
    data = { RTCToken: '', RTCUId: 42, appId: 'app' }
    await assert.rejects(core.inviteGroupCall({
      groupId: 'group', participantIds: ['peer'], callType: CALL_TYPE.VIDEO_MULTI
    }))
    assert.deepEqual(errors, [
      'rtcUidMissing', 'inviteSendFailed',
      'rtcTokenFetchFailed', 'groupInviteSendFailed'
    ])
    assert.equal(sends, 0)
    assert.equal(core.isIdle(), true)
  } finally {
    off()
    await core.destroy()
  }
})

test('群通话按返回只关闭选人面板，再次打开可追加邀请', async () => {
  const s = setup()
  const invited = []
  s.core.isInCall = () => true
  s.core.getGroupCallParticipants = () => [{ userId: 'me', isLocal: true }]
  s.core.inviteMoreParticipants = async ids => invited.push(ids)
  s.callUi.loadGroupIds = async () => ['me', 'peer']
  await s.service.ensureCallKitAttached()
  const group = { callType: CALL_TYPE.VIDEO_MULTI, groupId: 'group', channel: 'room', uid: 11, appId: 'app', token: 'rtc' }
  s.incoming('A', group)
  const page = s.load()
  s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: { ...group, callId: 'A', role: 'callee' } })
  const invite = (op, userId) => page.sendAction('group-invite', { op, userId })
  invite('open')
  await tick()
  assert.deepEqual(page.view.value.invitePicker.rows.map(row => row.userId), ['peer'])
  assert.equal(page.back(), true)
  assert.equal(page.view.value.invitePicker, undefined)
  assert.equal(page.ending.value, false)
  invite('open')
  await tick()
  invite('toggle', 'peer')
  invite('send')
  await tick()
  assert.deepEqual(invited, [['peer']])
  s.end()
  page()
})

test('旧页面不能结束当前通话，接听中拦截返回，语言跟随 Demo', async () => {
  const s = setup()
  const answers = []
  s.core.answerCall = async action => answers.push(action)
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const page = s.load()
  assert.ok(page.view.value.pageId)
  assert.equal(page.view.value.messages.accept, resolveMessages('en').accept)
  uni.$emit(CALL_STAGE_ACTION, { type: 'back', callId: 'A', pageId: 'old' })
  page.onAccept()
  assert.equal(page.back(), true)
  assert.equal(page.ending.value, false)
  assert.deepEqual(answers, [{ callId: 'A', result: 'accept' }])
  s.end()
  page()
})

test('悬浮栏接听后缩小、拖动吸边、跨页恢复，RTC 会话保持到挂断', async t => {
  const s = setup()
  const answers = []
  const other = overlayState()
  const next = overlayController(other, () => null, fn => fn())
  t.after(() => { s.end(); s.overlay.dispose(); next.dispose() })
  s.core.answerCall = async action => answers.push(action)
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  assert.equal(s.pages.length, 0)
  assert.equal(s.card.card.mode, 'incoming-banner')
  s.overlay.click('accept')
  assert.deepEqual(answers, [{ callId: 'A', result: 'accept' }])
  s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
    callId: 'A', uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.AUDIO_1V1
  } })
  const page = s.load()
  await tick()
  const session = s.sessions[0]
  session.events.emit('userJoined', { uid: 22 })
  assert.equal(page.view.value.canMinimize, true)
  const start = page.view.value.windowSession.startedAt
  assert.ok(start)
  assert.equal(page.back(), true)
  assert.equal(s.backs.length, 1)
  page()
  assert.equal(s.card.card.mode, 'minimized')
  assert.equal(s.card.card.startedAt, start)
  s.overlay.start({ touches: [{ screenX: 320, screenY: 50 }] })
  s.overlay.move({ touches: [{ screenX: 60, screenY: 250 }] })
  s.overlay.end()
  assert.equal(s.card.style.left, '12px')
  s.overlay.click('restore')
  assert.equal(s.pages.length, 1)
  s.overlay.activate(false)
  next.activate(true)
  assert.equal(other.style.left, '12px')
  assert.equal(other.style.top, '220px')
  next.click('restore')
  const restored = s.load()
  assert.equal(restored.view.value.windowSession.startedAt, start)
  assert.equal(s.sessions.length, 1)
  assert.ok(!session.left && !session.disposed)
  assert.equal(answers.length, 1)
  s.end()
  restored()
  await tick()
  assert.ok(session.left && session.disposed)
  assert.equal(other.card, null)
})

test('悬浮栏拒接或对方取消后清空浮层，不创建 RTC 会话', async () => {
  const s = setup()
  const answers = []
  s.core.answerCall = async action => answers.push(action)
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  s.overlay.click('refuse')
  s.end()
  s.incoming('B')
  s.end()
  assert.deepEqual(answers, [{ callId: 'A', result: 'refuse' }])
  assert.equal(s.card.card, null)
  assert.equal(s.sessions.length, 0)
  assert.equal(s.pages.length, 0)
})

test('视频小窗恢复前解绑远端画布，恢复后不重复入房', async t => {
  const events = []
  const s = setup({
    bindVideo(uid) { events.push(['bind', uid]); return 0 },
    unbindVideo() { events.push(['unbind']); return 0 }
  })
  t.after(() => { s.end(); s.overlay.dispose() })
  await s.service.ensureCallKitAttached()
  s.incoming('video', { callType: CALL_TYPE.VIDEO_1V1 })
  const page = s.load()
  s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
    callId: 'video', uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.VIDEO_1V1
  } })
  await tick()
  const session = s.sessions[0]
  session.events.emit('userJoined', { uid: 22 })
  session.events.emit('remoteVideoStateChanged', { uid: 22, state: 2 })
  page.minimize()
  assert.equal(page.shrinking.value, true)
  page()
  assert.deepEqual(events, [['bind', 22]])
  uni.navigateTo = opts => { events.push(['open']); s.pages.push(opts) }
  s.overlay.click('restore')
  assert.deepEqual(events, [['bind', 22], ['unbind'], ['open']])
  const restored = s.load()
  assert.equal(restored.view.value.windowSession.featured, 22)
  assert.equal(s.sessions.length, 1)
  assert.ok(!session.disposed)
  s.end()
  restored()
})

test('缩小导航失败后保持全屏，可以再次收起为来电栏', async () => {
  const s = setup()
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const page = s.load()
  const back = uni.navigateBack
  uni.navigateBack = options => options.fail()
  page.minimize()
  assert.equal(page.shrinking.value, false)
  assert.equal(page.view.value.visible, true)
  assert.equal(s.card.card, null)
  uni.navigateBack = back
  page.minimize()
  page()
  assert.equal(s.card.card.mode, 'incoming-banner')
  s.end()
})

test('收起超时恢复全屏后，迟到的导航失败不取消第二次收起', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const s = setup()
  await s.service.ensureCallKitAttached()
  s.incoming('A')
  const page = s.load()
  const attempts = []
  uni.navigateBack = options => attempts.push(options)
  page.minimize()
  assert.equal(page.shrinking.value, true)
  t.mock.timers.tick(3500)
  assert.equal(page.shrinking.value, false)
  page.minimize()
  assert.equal(attempts.length, 2)
  attempts[0].fail()
  assert.equal(page.shrinking.value, true)
  page()
  assert.equal(s.card.card.mode, 'incoming-banner')
  s.end()
})

test('各页面卸载只按数字 ID 移除自己的键盘监听，包括 ID 0', () => {
  const listeners = new Map()
  globalThis.uni = {
    $on: noop, $off: noop, $emit: noop,
    onKeyboardHeightChange(callback) {
      const id = listeners.size
      listeners.set(id, callback)
      return id
    },
    offKeyboardHeightChange(id) {
      assert.equal(typeof id, 'number')
      assert.equal(listeners.delete(id), true)
    }
  }
  const first = overlayController(overlayState(), noop, noop)
  const second = overlayController(overlayState(), noop, noop)
  first.dispose()
  assert.deepEqual([...listeners.keys()], [1])
  second.dispose()
  assert.equal(listeners.size, 0)
})

for (const showFirst of [true, false]) {
  test('视频小窗切页保留位置且画布只绑定一次，' + (showFirst ? '先显示新页面' : '先隐藏旧页面'), async t => {
    const events = []
    const canvas = name => ({
      bindVideo(uid) { events.push([name, uid]); return 0 },
      unbindVideo() { events.push([name, 'off']); return 0 }
    })
    const s = setup(canvas('A'))
    const other = overlayState()
    const target = canvas('B')
    // 同时覆盖已挂载的 Tab 和通话中才打开的页面。
    const mount = () => overlayController(other, () => target, fn => fn())
    let next = showFirst ? mount() : null
    t.after(() => { s.end(); next?.dispose(); s.overlay.dispose() })
    await s.service.ensureCallKitAttached()
    s.incoming('video', { callType: CALL_TYPE.VIDEO_1V1 })
    const page = s.load()
    s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
      callId: 'video', uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.VIDEO_1V1
    } })
    await tick()
    const session = s.sessions[0]
    session.events.emit('userJoined', { uid: 22 })
    session.events.emit('remoteVideoStateChanged', { uid: 22, state: 2 })
    page.minimize()
    page()
    s.overlay.start({ touches: [{ screenX: 300, screenY: 30 }] })
    s.overlay.move({ touches: [{ screenX: 40, screenY: 230 }] })
    s.overlay.end()
    if (!next) next = mount()
    const startedAt = s.card.card.startedAt
    assert.equal(other.card, null)
    assert.deepEqual(events, [['A', 22]])
    if (showFirst) next.activate(true)
    s.overlay.activate(false)
    assert.equal(s.card.card, null)
    if (!showFirst) next.activate(true)
    assert.equal(other.card?.mode, 'minimized')
    assert.equal(other.style.left, '12px')
    assert.equal(other.style.top, '220px')
    assert.equal(other.card.startedAt, startedAt)
    assert.deepEqual(events, [['A', 22], ['A', 'off'], ['B', 22]])
    next.activate(false)
    s.overlay.activate(true)
    assert.deepEqual(events.slice(3), [['B', 'off'], ['A', 22]])
    assert.equal(s.sessions.length, 1)
    s.end()
    assert.equal(s.card.card, null)
    assert.equal(other.card, null)
  })
}

for (const allowed of [true, false]) {
  test(allowed ? '原生小窗解绑后才恢复全屏' : '主动收起时引导授权，拒绝后回退页面小窗且本通不再提示', async t => {
    const s = setup()
    const commands = []
    let listener
    setPort({
      sendMiniWindow: raw => commands.push(JSON.parse(raw)),
      setMiniWindowListener: callback => { listener = callback }
    })
    t.after(() => { s.end(); s.overlay.dispose(); setPort(null) })
    const reply = type => {
      const { surface, seq } = commands.at(-1)
      listener(JSON.stringify({ type, surface, seq }))
    }
    uni.showModal = t.mock.fn()
    await s.service.ensureCallKitAttached()
    s.incoming('A')
    const page = s.load()
    s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: {
      callId: 'A', uid: 11, token: 'rtc', appId: 'app', channel: 'room', callType: CALL_TYPE.AUDIO_1V1
    } })
    await tick()
    s.sessions[0].events.emit('userJoined', { uid: 22 })
    page.minimize()
    assert.equal(commands[0].op, 'prepare')
    assert.equal(page.shrinking.value, false)
    reply(allowed ? 'ready' : 'permission')
    if (!allowed) {
      assert.equal(page.shrinking.value, false)
      assert.equal(uni.showModal.mock.callCount(), 1)
      uni.showModal.mock.calls[0].arguments[0].success({ confirm: false })
      assert.ok(!commands.some(command => command.op === 'settings'))
    }
    assert.equal(page.shrinking.value, true)
    page()
    assert.equal(uni.showModal.mock.callCount(), allowed ? 0 : 1)
    if (allowed) {
      assert.equal(s.card.card, null)
      reply('restore')
      assert.equal(commands.at(-1).op, 'release')
      assert.equal(s.pages.length, 1)
      reply('released')
    } else {
      assert.equal(s.card.card.mode, 'minimized')
      s.overlay.click('restore')
    }
    assert.equal(s.pages.length, 2)
    const restored = s.load()
    assert.equal(listener, null)
    if (!allowed) {
      restored.minimize()
      reply('permission')
      assert.equal(uni.showModal.mock.callCount(), 1)
      assert.equal(restored.shrinking.value, true)
    }
    assert.equal(s.sessions.length, 1)
    assert.ok(!s.sessions[0].disposed)
    s.end()
    restored()
  })
}

for (const callType of [CALL_TYPE.AUDIO_MULTI, CALL_TYPE.VIDEO_MULTI]) {
  test('同一群通话退出后可再次从横幅接听、拒接或从全屏接听 ' + callType, async t => {
    const s = setup()
    t.after(() => { s.end(); s.overlay.dispose() })
    const answers = []
    s.core.answerCall = async ({ result }) => answers.push(result)
    s.core.hangup = async () => {}
    s.core.getGroupCallParticipants = () => []
    await s.service.ensureCallKitAttached()
    const group = { callId: 'A', callType, groupId: 'g', channel: 'room', uid: 11, appId: 'app', token: 'rtc' }
    const join = () => s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: group })
    s.incoming('A', group)
    join()
    const first = s.load()
    await tick()
    assert.equal(s.sessions.length, 1)
    first.onHangup()
    await tick()
    s.end()
    first()
    for (const action of ['accept', 'refuse', 'fullscreen']) {
      s.incoming('A', group)
      const page = action === 'fullscreen' ? s.load() : null
      if (page) page.onAccept()
      else s.overlay.click(action)
      assert.equal(answers.length, ['accept', 'refuse', 'fullscreen'].indexOf(action) + 1)
      if (action !== 'refuse') {
        join()
        await tick()
        assert.equal(s.sessions.length, action === 'accept' ? 2 : 3)
      }
      s.end()
      page?.()
    }
    assert.deepEqual(answers, ['accept', 'refuse', 'accept'])
  })
}

test('退房后迟到的音视频关闭事件不能把原主叫从可邀请列表中移除', async t => {
  const s = setup()
  t.after(() => { s.end(); s.overlay.dispose() })
  const peer = { userId: 'caller', state: 'joinedRtc' }
  s.core.isInCall = () => true
  s.core.getGroupCallParticipants = () => [peer]
  s.callUi.loadGroupIds = async () => ['caller']
  await s.service.ensureCallKitAttached()
  const group = { callType: CALL_TYPE.VIDEO_MULTI, groupId: 'g', channel: 'room', uid: 11, appId: 'app', token: 'rtc' }
  s.incoming('A', group)
  const page = s.load()
  s.callUi.handleEvent({ type: 'shouldJoinRtc', payload: { ...group, callId: 'A', role: 'callee' } })
  const report = type => s.callUi.reportRtcEvent({ type, payload: { uid: 2, userId: 'caller' } })
  await report('userJoined')
  await report('userLeft')
  peer.state = 'left'
  s.callUi.handleEvent({ type: 'participantStateChanged', payload: { ...peer, callId: 'A' } })
  await report('userAudioMuted')
  await report('userVideoMuted')
  page.sendAction('group-invite', { op: 'open' })
  await tick()
  assert.deepEqual(page.view.value.invitePicker.rows.map(row => row.userId), ['caller'])
  await report('userJoined')
  assert.deepEqual(page.view.value.invitePicker.rows, [])
  s.end()
  page()
})

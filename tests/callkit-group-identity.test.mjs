// node --experimental-strip-types --test tests/callkit-group-identity.test.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'
import { createCallUiBridge } from '../uni_modules/em-callkit-app-x/src/ui/callUiBridge.ts'

function setup(resolveRtcUserId) {
  const reports = []
  const bridge = createCallUiBridge({
    core: {
      getSingleCallState: () => ({ audioEnabled: true, videoEnabled: true }),
      reportRtcEvent: report => reports.push(report.payload.userId)
    },
    localUserId: 'me',
    resolveProfile: id => ({ nickname: id === 'caller' ? '主叫' : '另一位被叫' }),
    resolveRtcUserId
  })
  const payload = {
    callId: 'test', callType: CALL_TYPE.VIDEO_MULTI, channel: 'room', groupId: 'group',
    callerUserId: 'caller', invitedMembers: ['me', 'peer'], appId: 'app', uid: 303
  }
  bridge.handleEvent({ type: 'groupCallInit', payload })
  bridge.handleEvent({ type: 'incomingCall', payload })
  assert.equal(bridge.getView().ringing, true)
  bridge.handleEvent({ type: 'shouldJoinRtc', payload: { ...payload, role: 'callee' } })
  assert.equal(bridge.getView().callDirection, 'incoming')
  assert.equal(bridge.getView().ringing, false)
  assert.deepEqual(bridge.getView().groupParticipants.map(p => p.userId), ['peer'])
  const join = uid => bridge.reportRtcEvent({ type: 'userJoined', payload: { uid } })
  return { bridge, reports, join }
}

test('另一位被叫已接听，主叫先入房时不能占用该被叫的身份', async () => {
  const { bridge, join } = setup(uid => uid === 101 ? 'caller' : 'peer')
  bridge.handleEvent({ type: 'participantJoined', payload: { callId: 'test', userId: 'peer' } })
  await join(101)
  await join(202)
  const profiles = bridge.getView().groupRtcProfiles
  assert.equal(profiles[101].nickname, '主叫')
  assert.equal(profiles[202].nickname, '另一位被叫')
})

for (const order of [[101, 202], [202, 101]]) {
  test('三人群通话，被叫端收到远端 UID ' + order.join(' → '), async () => {
    const ids = { 101: 'caller', 202: 'peer' }
    const { bridge, reports, join } = setup(async uid => ids[uid])
    await Promise.all(order.map(join))
    const profiles = bridge.getView().groupRtcProfiles
    assert.deepEqual(reports, order.map(uid => ids[uid]))
    assert.equal(profiles[101].nickname, '主叫')
    assert.equal(profiles[202].nickname, '另一位被叫')
  })
}

test('首次解析失败时不冒用其他成员身份，后续事件可补齐映射', async () => {
  let ready = false
  const { bridge, join } = setup(async uid => ready ? (uid === 101 ? 'caller' : 'peer') : undefined)
  await join(101)
  assert.equal(bridge.getView().groupRtcProfiles[101], undefined)
  ready = true
  await join(202)
  await bridge.reportRtcEvent({ type: 'userVideoUnmuted', payload: { uid: 101 } })
  assert.equal(bridge.getView().groupRtcProfiles[101].userId, 'caller')
  assert.equal(bridge.getView().groupRtcProfiles[202].userId, 'peer')
})

test('群成员 UID 解析短暂失败后重试，后续静音事件复用已确认身份', async () => {
  let calls = 0
  const { bridge, reports, join } = setup(async () => {
    if (++calls === 1) throw new Error('temporary failure')
    return 'caller'
  })
  await join(101)
  await bridge.reportRtcEvent({ type: 'userAudioMuted', payload: { uid: 101 } })
  assert.equal(calls, 2)
  assert.deepEqual(reports, ['caller', 'caller'])
})

test('事件已携带身份时无需查询，两个账号可以有相同的昵称', async () => {
  let calls = 0
  const { bridge } = setup(() => { calls++ })
  for (const [uid, userId] of [[201, 'a'], [202, 'b']]) {
    await bridge.reportRtcEvent({ type: 'userJoined', payload: { uid, userId } })
  }
  const profiles = bridge.getView().groupRtcProfiles
  assert.equal(calls, 0)
  assert.equal(profiles[201].nickname, profiles[202].nickname)
  assert.notEqual(profiles[201].userId, profiles[202].userId)
})

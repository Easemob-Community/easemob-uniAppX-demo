import { GroupPaginationError } from '../im/groupMembers'
import type { CallKitCore } from '@easemob-community/callkit-core-v5'
import type { CallUiBridge, CallViewProps } from './callUiBridge'
import type { UserProfile } from '../im/SDK5IMConnectionAdapter'

export type InviteAction = { type: 'group-invite'; op: 'open' | 'close' | 'prev' | 'next' | 'toggle' | 'send'; userId?: string }

// 仅把当前页发给原生舞台，避免大群在每次勾选时跨上下文复制完整群成员列表。
const pageSize = 20

export function createGroupInvite(core: CallKitCore, ui: CallUiBridge, refresh: () => void) {
  type Picker = {
    error: string
    callId: string
    groupId: string
    ids: string[]
    selected: Set<string>
    profiles: Map<string, UserProfile>
    page: number
    loading: boolean
    sending: boolean
    hidden?: boolean
    errorKey?: '' | 'incomplete' | 'loadFailed' | 'sendFailed'
  }
  let picker: Picker | undefined

  function available(view: CallViewProps) {
    return !!(ui.loadGroupIds && view.visible && view.groupMode && view.groupId &&
      view.shouldJoin && !view.ringing)
  }

  function active(p: Picker) {
    const view = ui.getView()
    return picker === p && available(view) && view.callId === p.callId && view.groupId === p.groupId &&
      core.isInCall() && core.getCurrentCallId() === p.callId
  }

  function candidates(p: Picker, view: CallViewProps) {
    const blocked = new Set(core.getGroupCallParticipants()
      .filter(m => m.isLocal || m.state === 'joinedRtc' || m.state === 'accepted').map(m => m.userId))
    // 追加邀请的成员可能只通过 RTC 被本机发现，尚未进入 Core 的初始成员表。
    for (const m of view.groupParticipants) {
      if (m.state === 'accepted' || m.state === 'joinedRtc') blocked.add(m.userId)
    }
    for (const m of Object.values(view.groupRtcProfiles)) blocked.add(m.userId)
    blocked.forEach(id => p.selected.delete(id))
    return p.ids.filter(id => !blocked.has(id))
  }

  function snapshot(view: CallViewProps) {
    if (!available(view)) {
      picker = undefined
      return {}
    }
    if (picker && (picker.callId !== view.callId || picker.groupId !== view.groupId)) picker = undefined
    const p = picker
    if (!p || p.hidden) return { canInvite: true }
    const ids = candidates(p, view)
    const pages = Math.max(1, Math.ceil(ids.length / pageSize))
    p.page = Math.min(p.page, pages - 1)
    const rows = ids.slice(p.page * pageSize, (p.page + 1) * pageSize).map(userId => ({
      userId, name: p.profiles.get(userId)?.nickname || userId, selected: p.selected.has(userId),
      pending: view.groupParticipants.some(m => m.userId === userId && m.state === 'invited')
    }))
    return { canInvite: true, invitePicker: {
      rows, page: p.page + 1, pages, count: p.selected.size, loading: p.loading, sending: p.sending, error: p.error, errorKey: p.errorKey
    } }
  }

  async function action(callId: string, input: InviteAction) {
    const view = ui.getView()
    if (!available(view) || view.callId !== callId || !core.isInCall() || !ui.loadGroupIds) return
    if (input.op === 'close') {
      // 关闭界面不取消已提交的 IM 请求。重开时复用同一通话的发送锁和选择。
      if (picker?.sending) picker.hidden = true
      else picker = undefined
      refresh()
      return
    }
    if (picker?.hidden) {
      if (input.op === 'open') {
        picker.hidden = false
        refresh()
      }
      return
    }
    if (picker?.sending || picker?.loading) return
    if (input.op === 'open') {
      if (picker && !picker.error) return
      const p: Picker = { callId, groupId: view.groupId, ids: [], profiles: new Map(), selected: new Set(),
        page: 0, loading: true, sending: false, error: '' }
      picker = p
      refresh()
      try {
        const ids = await ui.loadGroupIds(p.groupId)
        if (!active(p)) return
        p.ids = Array.from(new Set(ids.filter(Boolean)))
      } catch (error) {
        p.error = error instanceof GroupPaginationError ? error.message + '，点击重试' : '群成员加载失败，点击重试'
        p.errorKey = error instanceof GroupPaginationError ? 'incomplete' : 'loadFailed'
      }
      if (!active(p)) return
      p.loading = false
    }
    const p = picker
    if (!p || !active(p)) return
    const ids = candidates(p, ui.getView())
    if (input.op === 'send') {
      const targets = ids.filter(id => p.selected.has(id))
      if (!targets.length) return refresh()
      p.sending = true
      p.errorKey = ''
      p.error = ''
      refresh()
      try {
        await core.inviteMoreParticipants(targets)
        if (!active(p)) return
        picker = undefined
      } catch {
        if (!active(p)) return
        p.error = '邀请发送失败，请重试'
        p.errorKey = 'sendFailed'
        p.sending = false
      }
      refresh()
      return
    }
    if (input.op === 'toggle') {
      const id = input.userId
      if (!id || !ids.includes(id)) return
      if (p.selected.has(id)) p.selected.delete(id)
      else p.selected.add(id)
      p.errorKey = ''
      p.error = ''
      refresh()
      return
    }
    if (input.op === 'prev' && p.page > 0) p.page--
    if (input.op === 'next' && (p.page + 1) * pageSize < ids.length) p.page++
    refresh()
    const missing = ids.slice(p.page * pageSize, (p.page + 1) * pageSize).filter(id => !p.profiles.has(id))
    if (missing.length && ui.loadInviteProfiles) {
      const profiles = await ui.loadInviteProfiles(missing).catch(() => [])
      if (!active(p)) return
      profiles.forEach(profile => p.profiles.set(profile.userId, profile))
      refresh()
    }
  }

  return { snapshot, action, reset: () => { picker = undefined } }
}

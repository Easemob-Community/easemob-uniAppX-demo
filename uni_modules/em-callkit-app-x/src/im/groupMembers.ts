import type { GroupManager } from 'easemob-websdk/managers/group'
import type { SDK5ChatClient } from './SDK5IMConnectionAdapter'

export class GroupPaginationError extends Error {}

export async function loadGroupIds(client: SDK5ChatClient & { groupManager?: GroupManager }, groupId: string, localId: string): Promise<string[]> {
  const manager = client.groupManager
  if (!manager || typeof manager.getGroup !== 'function') {
    throw new Error('[createCallKitHost] 当前 SDK 未注册 GroupManager，无法读取群成员')
  }
  const group = manager.getGroup(groupId)
  if (!group || typeof group.getMembers !== 'function') {
    throw new Error(`[createCallKitHost] 群 ${groupId} 不存在或不可读`)
  }
  const ids = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined
  // 防止异常服务端不断返回新的游标。只有确认末页后才允许使用名单。
  for (let page = 0; page < 100; page++) {
    const result = await group.getMembers({ pageSize: 200, ...(cursor ? { cursor } : {}) })
    for (const item of result.items) {
      const id = item.user?.userId
      if (id && id !== localId) ids.add(String(id))
    }
    cursor = result.cursor
    if (result.hasMore === false || (!cursor && !result.hasMore)) return [...ids]
    if (!cursor || cursors.has(cursor)) {
      throw new GroupPaginationError('群成员分页游标缺失或重复，名单不完整')
    }
    cursors.add(cursor)
  }
  throw new GroupPaginationError('群成员列表超过 100 页，名单不完整')
}

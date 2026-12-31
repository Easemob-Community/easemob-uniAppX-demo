# em-callkit-app-x

> **1.1.2 升级提示**　修复 `onAttempt` 回调未转发和浮层键盘监听解绑问题。从 1.1.0 或 1.1.1 升级无需更新 Core、RTC 插件或重新制作自定义基座。
>
> **从 1.0.x 升级**　业务 API 请从 `@/uni_modules/em-callkit-app-x/index` 导入。插件根路径供 UTS 使用。请同步更新通话页模板并重做自定义基座。

环信 CallKit SDK 5 的 UniApp X App 适配插件，提供一对一/群语音视频通话 UI、IM 与 Core 桥接、通话页状态中继和 Agora RTC 会话能力。插件使用 `.uvue`、composable 与 `em-agora-rtc-uts-x`，**仅适用于开启蒸汽模式（Vapor）的 UniApp X App 工程**。

> **重要兼容性提示**：本插件依赖 `easemob-websdk` 5.x 与 `@easemob-community/callkit-core-v5`（JS 运行时），宿主 `manifest.json` 必须开启 `"uni-app-x": { "vapor": true }`；未开启 Vapor 的 `uni-app x` 标准模式（全量 UTS 原生编译）工程不支持直接导入本插件。

## 通话语言

插件默认使用简体中文。传入 `language: 'system'` 后，插件读取设备语言，监听运行时语言变化，并在回到前台时重新读取。也可固定为 `zh-CN`、`zh-TW` 或 `en`。`zh-Hant`、港澳台地区的繁体中文和英语地区变体会匹配对应语言包。没有匹配语言时回退到简体中文。

```ts
const host = await createCallKitHost({
  appKey, userId, token,
  language: 'system',
  languagePacks: {
    en: { accept: 'Pick up', invite: 'Invite ({count})' },
    'zh-TW': { groupIncomingVoice: '{name} 邀請你加入群組語音通話' }
  }
})
```

通话中可调用 `host.setLanguage('en')` 切换，调用 `host.setLanguage('system')` 恢复跟随。`host.getLanguage()` 返回当前配置，例如 `system`。切换只影响 CallKit，设置随宿主实例释放。复用现有 IM 连接时向 `attachCallKitToClient` 传入相同选项，调用模板中的 `setCallLanguage`。

`languagePacks` 支持自定义语言代码和部分覆盖。优先使用地区包，其次是基础语言包，最后使用匹配的内置文案。完整键名见 `src/ui/messages.ts` 的 `CallMessages`，请保留 `{name}` 和 `{count}` 占位符。显式传给组件的 `acceptText`、`rejectText` 优先级最高。昵称、群名、业务自绘内容和 SDK 原始错误不参与翻译。

升级时合并 `skills/em-callkit-app-x-integration/templates/call.uvue`，自建页面请将包含 `messages` 的完整 `view` 传给 `em-call-stage`。已有的语言包与 `themeMode` 可独立组合。

## 通话主题

`themeMode` 仅支持 `dark`（默认）和 `light`，控制来电悬浮栏、通话小窗和邀请面板。一对一和群通话全屏页默认保持深色。

```ts
const host = await createCallKitHost({
  appKey, userId, token,
  themeMode: 'dark',
  theme: { accentColor: '#345edf' } // 可选，优先于浅色和深色预设
})
```

升级时请移除旧的 `themeMode` 系统跟随配置，或指定固定主题。语言配置保持独立。

通话中可调用 `host.setThemeMode('light')`，调用 `host.setThemeMode('dark')` 恢复深色。`host.getThemeMode()` 返回配置模式。复用已有 IM 连接时，向 `attachCallKitToClient` 传相同选项，使用模板的 `setCallThemeMode` 切换。

升级时请同步合并 `skills/em-callkit-app-x-integration/templates/call.uvue` 到通话页。自建页面需将 `view.theme` 传给 `em-call-stage` 的 `theme` 属性，并根据 `view.theme.surfaceAppearance || view.theme.appearance` 调整状态栏。保留旧页写死的颜色会覆盖动态配色。

## 1. 平台与版本要求

| 项目 | 要求 |
|---|---|
| HBuilderX / uni-app x | 5.34 或兼容的更新版本（开启 Vapor 蒸汽模式） |
| Vue | Vue 3 |
| Android | API 21 及以上 |
| iOS | iOS 16 及以上 |
| 页面类型 | `.uvue` |
| 运行方式 | 自定义基座或正式 App 安装包 |
| CallKit 插件版本 | 1.1.2 |
| RTC 依赖版本 | 1.1.3 或兼容的更新版本。原生小窗由 CallKit 提供，首次接入或从 1.0.x 升级需重新制作自定义基座 |

不支持 H5、小程序、鸿蒙 NEXT、传统 nvue 页面和 Vue 2。插件不包含后台保活、系统来电、PushKit/CallKit、应用被杀后的唤醒或 RTC Token 自动续期。

## 2. 安装依赖

### 2.1 安装 uni_modules 插件

从 DCloud 插件市场导入 `em-callkit-app-x`，其 `uni_modules.dependencies` 固定声明：

```text
uni_modules/
├── em-callkit-app-x
└── em-agora-rtc-uts-x
```

HBuilderX 应根据依赖声明自动获取 RTC 插件。业务工程不要再安装传统 RTC 插件，也不要把两个 RTC 包同时放进 `uni_modules`。

### 2.2 安装 npm 依赖

```bash
npm install "easemob-websdk@^5" "@easemob-community/callkit-core-v5@^0.2.1"
```

这两个包都是宿主 npm 依赖，HBuilderX 只自动安装 `uni_modules.dependencies`，不会安装 npm 包，需要在项目根目录手动执行。宿主应统一控制 `easemob-websdk` 版本，避免业务 IM 与 CallKit 使用不同 SDK 实例。

## 3. 配置通话页

插件提供通话组件，不替宿主注册页面。请在宿主 `pages.json` 中注册：

```json
{
  "path": "pages/call/call",
  "style": {
    "navigationBarTitleText": "通话",
    "navigationStyle": "custom",
    "disableScroll": true
  }
}
```

页面文件必须是 `pages/call/call.uvue`，并显式导入通话舞台：

```vue
<script setup lang="ts">
import EmCallStage from '@/uni_modules/em-callkit-app-x/components/em-call-stage/em-call-stage.uvue'
</script>
```

完整页面还需要处理 `em-callkit:view` 和 `em-callkit:action` 事件桥。推荐直接复制验证工程的 `pages/call/call.uvue`，不要仅复制上面的组件导入片段。

### 为什么需要事件桥

宿主页面创建 Host，通话页负责展示和返回用户动作，两者通过 UniApp 事件总线传递可序列化数据：

- 宿主 → 通话页：`em-callkit:view` 推送通话快照。
- 通话页 → 宿主：`em-callkit:action` 返回 `ready`、`accept`、`refuse`、`hangup`、`audio-muted`、`video-muted`、`closed` 等动作。

从路由参数 `ckPage` 取得 `pageId`，先订阅 `em-callkit:view`，再通过 `em-callkit:action` 发送 `{ type: 'ready', pageId }`。只处理匹配的页面快照。绑定当前 `callId` 后，接听、挂断、媒体操作和 `closed` 都携带 `callId` 与 `pageId`。卸载时移除监听并只上报一次 `closed`。

保留 `@invite-action="sendAction('group-invite', $event)"`。系统返回时优先关闭选人面板，接听处理中拦截返回。允许收起且已配置 `backToMinimize` 时进入小窗，其余场景交给宿主处理 `back`。升级时同步替换通话页模板。自定义页面在导航失败时通过 `cancel-collapse` 原样回传 `pageId`、`callId` 和本次 `collapseId`，收到宿主的 `collapse: false` 后清除 `shrinking`。这样迟到的失败回调不会打断下一次收起。

收起后 3.5 秒未收到 `closed` 时，宿主检查页面栈。确认通话页已退出就完成收起，否则恢复全屏。原生小窗恢复全屏后 5 秒未收到页面 `ready` 时回到小窗。进入后台暂停这两项检查，回到前台重新计时。

不要把 Host、Core、RtcCallSession 等类实例通过页面参数或事件总线传递。

## 4. 快速接入

```ts
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'
import { createCallKitHost } from '@/uni_modules/em-callkit-app-x/index'

const host = await createCallKitHost({
  appKey: 'org#app',
  userId: 'user001',
  token: 'SDK5_TOKEN',
  nickname: '当前用户',
  callPageUrl: '/pages/call/call',
  onImConnectionChange: event => {
    console.log('[IM]', event.state, event.reason)
  },
  onEvent: event => {
    console.log('[CallKit]', event.type)
  }
})

// 一对一视频外呼
await host.inviteCall({
  calleeUserId: 'user002',
  callType: CALL_TYPE.VIDEO_1V1
})
```

`createCallKitHost` 会完成 ChatClient 初始化、token 登录、CallKit 创建、通话页中继和自动导航，内部固定使用 `rtcOwnership: 'component'`。宿主不需要再创建 RTC Session，也不需要手工处理 Core 的入房和退房事件。

### 使用 AI 工具一键接入（内置 Skill）

插件包内置了标准 Agent Skill（`skills/em-callkit-app-x-integration/`），适用于 Claude Code、Cursor、Antigravity、Codex 等 AI 编程工具，包含新项目一站式接入与**已有环信 SDK 5 `ChatClient` 实例复用**两种标准模板：

1. **方式一（直接对话指定）**：在 AI 工具中发送指令：
   > 请阅读 `uni_modules/em-callkit-app-x/skills/em-callkit-app-x-integration/SKILL.md` 并按照其中的步骤帮当前项目接入环信音视频通话。
2. **方式二（安装为项目级 Skill 自动识别）**：将目录复制到宿主项目根目录的 AI 技能目录：
   ```bash
   mkdir -p .agents/skills && cp -R uni_modules/em-callkit-app-x/skills/em-callkit-app-x-integration .agents/skills/
   ```

### 复用已有 IM 连接

已有登录态时，将 [已有 IM 模板](./skills/em-callkit-app-x-integration/templates/host-existing-client.ts) 复制到业务工程的 `common/host-existing-client.ts`。在现有 IM 初始化处注册 `ChatManager`，群成员选择需要 `GroupManager`，读取用户资料需要 `UserInfoManager`。

```ts
import { attachCallKitToClient, detachCallKit } from '@/common/host-existing-client'

const kit = await attachCallKitToClient({
  client,
  currentUser: { userId, nickname },
  callPageUrl: '/pages/call/call',
  // ...windowOptions
})

// 在业务退出登录或切换账号前调用
async function beforeLogout() {
  await detachCallKit()
}
```

模板调用 `createUniappAppCallKit` 并指定 `rtcOwnership: 'component'`，随后只挂载一次 `attachCallWindow`。它负责页面导航、事件中继和窗口切换。`detachCallKit()` 先销毁窗口，再释放 CallKit，IM 登出仍由业务负责。

## 5. Host 配置

| 选项 | 必填 | 说明 |
|---|---|---|
| `appKey` | 是 | 环信应用 AppKey |
| `userId` | 是 | 当前登录用户 ID |
| `token` | 是 | SDK 5 token；不支持密码直接登录 |
| `nickname` | 否 | 当前用户通话昵称 |
| `defaultRtcAppId` | 否 | RTC App ID 兜底；默认优先通过 SDK `getRTCTokenInfo()` 自动获取 |
| `callPageUrl` | 否 | 通话页路径，默认 `/pages/call/call` |
| `onNavigate` | 否 | 自定义导航；不传时使用 `uni.navigateTo` |
| `onImConnectionChange` | 否 | IM 断连、恢复和断开原因回调 |
| `onEvent` | 否 | CallKit 通话事件，用于日志和埋点 |
| `logger` | 否 | Host 诊断日志回调 |

账号退出或宿主会话销毁时必须调用：

```ts
await host.dispose()
```

`dispose()` 会移除监听、销毁 CallKit 并登出。重复登录前应先销毁旧 Host，避免两个 IM 连接和 RTC 所有者同时存在。

## 6. 发起通话

### 一对一语音或视频

```ts
await host.inviteCall({
  calleeUserId: 'user002',
  callType: CALL_TYPE.AUDIO_1V1
})
```

```ts
await host.inviteCall({
  calleeUserId: 'user002',
  callType: CALL_TYPE.VIDEO_1V1
})
```

### 群语音或群视频

推荐先通过 `fetchGroupMemberIds()` 和宿主成员选择 UI 获取用户勾选的成员，再显式传入：

```ts
const selectedUserIds = ['user002', 'user003']

await host.inviteGroupCall({
  groupId: 'group_001',
  participantIds: selectedUserIds,
  callType: CALL_TYPE.VIDEO_MULTI
})
```

群语音使用 `CALL_TYPE.AUDIO_MULTI`。`participantIds` 可省略，省略后邀请全部群成员（排除自己）；需要精确邀请时不要省略。服务端只向实际被邀请且能够接收实时消息的成员投递邀请，不提供可靠的离线群呼补投。

## 7. 高级 Host API

| API | 用途 |
|---|---|
| `host.core` | Core 信令、通话状态和媒体状态操作 |
| `host.callUi` | UI Bridge，通常由通话页中继使用 |
| `host.imAdapter` | SDK 5 IM 适配器 |
| `host.fetchGroupMemberIds(groupId)` | 获取群成员 ID，排除自己 |
| `host.primeUserProfiles(userIds)` | 预热昵称头像缓存 |
| `host.markCallPageClosed()` | 通话页异常退场后复位导航标记 |
| `host.dispose()` | 销毁并登出 |

UI Bridge 查询昵称头像时使用同步缓存。异步资料源应先调用 `primeUserProfiles()`，不要等通话页面渲染后再临时请求。

## 8. 内置组件

发布包包含：

- `em-callkit-app-x`：同名插件入口组件，内部直接复用 `em-call-stage`，props 与事件完全一致。
- `em-call-stage`：通话舞台、主叫预览、振铃、接听/拒绝操作条和一对一/群通话切换。
- `agora-call-one-to-one`：一对一通话 UI。
- `agora-call-group`：群通话网格、等待成员和视频小窗。
- `em-call-video-view`：标准模式 Agora 原生视频视图包装。

业务通常只需要在通话页使用 `em-call-stage`，不需要直接组合底层组件。

### 常用主题字段

```ts
const theme = {
  backgroundColor: '#0b0b0f',
  textColor: '#ffffff',
  mutedTextColor: 'rgba(255, 255, 255, 0.72)',
  accentColor: '#4d7cfe',
  dangerColor: '#ff3b30',
  placeholderBackgroundColor: '#1b1e25'
}
```

群通话网格在 1~4 人平铺时自适应最多 2 列（单卡居中 / `1×2` / 上2下1居中 / `2×2` 田字格），5 人及以上默认 3 列，可通过 `groupColumns`（1~4）调整。操作条文案可通过 `acceptText`、`rejectText` 等属性配置。

## 9. RTC 与原生视频约束

X RTC 高级能力位于独立入口：

```ts
import { RtcCallSession } from '@/uni_modules/em-agora-rtc-uts-x/rtc-call-session'
import * as rtc from '@/uni_modules/em-agora-rtc-uts-x/rtc-facade'
```

默认全屏接入无需直接导入 RTC。小窗使用 `RtcCallSession` 创建会话工厂。`rtc-facade` 留给自行管理 RTC 的场景。

原生视频必须遵守：

1. 本地预览 UID 为 `0`，必须显式调用 `bindVideo(0)`。
2. 同一时刻只能有一个原生视图绑定 `uid=0`。
3. 远端视频使用 Core/Session 给出的数字 UID。
4. `em-agora-rtc-uts-x` 1.1.1+ 在 `<native-view>` `@init` 前会自动排队 `bindVideo` 请求并在初始化后重放，同时保留失败重试兜底。
5. 挂断和切页时先解绑视图，再销毁 Session 或 Engine。
6. Android 默认使用 `texture`，不要随意改回 `surface`。
7. 原生视图层级可能覆盖普通 UI，不能仅靠提高 CSS `z-index` 解决遮挡。
8. 视频组件使用显式 `.uvue` 导入，不依赖 easycom 猜测组件路径。

默认视频编码基线为 960×540、24 fps、Adaptive 方向。主叫预览优先自动获取 RTC App ID，并在接听后交接本地视图，避免摄像头中断和黑屏。

## 10. 权限与自定义基座

RTC 插件声明 Android 所需权限，但业务仍需在合适时机申请运行时麦克风和摄像头权限。iOS 宿主应配置对应的用途说明。

标准基座不包含 Agora 原生模块。安装或升级 RTC 后：

1. 重新制作自定义调试基座，或构建正式安装包。
2. 卸载或替换设备上的旧基座。
3. 重新运行并授予权限。
4. 检查本地预览、远端视频和音频设备切换。

只重新编译前端代码不会更新旧基座内的原生 Agora SDK。

## 11. 常见问题

### `Agora RTC 4.x not found` 或通话页白屏

检查是否使用自定义基座、RTC 插件是否完整安装，以及设备是否仍运行旧基座。

### 本地预览黑屏或 `bind-error`

检查是否重复绑定 `uid=0`、是否显式绑定本地视图、预览是否已执行视频启用，以及正式会话就绪后旧预览视图是否已解绑。

### 通话页一直“正在准备通话”

确认宿主已创建 Host、已调用通话页中继，页面已注册 `em-callkit:view` 并发送 `ready`。检查 `callPageUrl` 是否与实际页面一致。

### 群成员没有收到邀请

确认被叫在 `participantIds` 中、当时在线并且能够接收实时 WebSocket 消息。离线、后台挂起或服务端未投递时，登录后不会自动补收群呼邀请。

### 静音或切摄像头无效

确认没有同时创建第二个 RTC Session/Adapter，也不要在页面手工重复处理 Core 的入房、发布和退房事件。

## 12. 发布包与验收说明

发布包只应包含公开插件源码、组件、静态资源、类型、`package.json` 和本 README，不包含示例页面、测试、`unpackage`、`.DS_Store` 或两个 RTC 插件。

实际上架前必须完成：

- 包内只声明 `em-agora-rtc-uts-x` 依赖。
- 不包含 `.nvue`、mixin 和传统 RTC 高级 API 路径。
- Vapor 蒸汽模式（`uni-app-x.vapor=true`）编译通过。
- Android 与 iOS 分别进行一对一、群语音和群视频真机回归。
- 验证主叫预览、接听交接、拒接、取消、挂断、重连、前后台、静音和摄像头切换。
- 在空白 UniApp X 工程中从市场新装，确认只自动下载匹配的 RTC 插件。
- 安装 `easemob-websdk`、注册通话页并重新制作自定义基座后跑通核心流程。

生成发布目录或通过 typecheck 不代表已完成真机验收或插件市场上架。


## 通话失败处理

从 1.0.7 开始需配套 CallKit Core V5 0.2.0 或兼容更新版本。发起单聊、群聊时请捕获 Promise 异常。预取凭证失败仍可发送邀请或接听。Core 在入房前重试，若再次失败，宿主会提示用户并挂断匹配的通话。没有服务端 App ID 时请提供 `defaultRtcAppId`。

SDK5 适配层优先按毫秒时间戳解析 `expireAt`，兼容 10 位秒级时间戳和 1 至 604800 秒的相对有效期。零值、负值、格式异常和已过期的时间戳均视为无效。通过 `logger` 查看 `[RTC] credential expiry` 中的原值、解析方式和剩余毫秒数，以及入房、连接状态和远端视频状态。这些诊断字段不包含 Token。

- `createCallKitHost` 和 `attachCallWindow` 支持 `onAcceptFailed(callId, error)` 和 `onEndFailed(callId, error)`。接听失败保留原振铃期限，结束信令发送失败仍会在本地结束，请以通话状态决定是否退场。
- 页面应原样转交通话快照。接听失败后组件根据 `acceptResetId` 自动恢复，自定义页面也可调用通话舞台的 `resetAccepting()`。如果页面维护结束按钮锁，请在 `endResetId` 变化时释放。
- 监听 `@join-failed` 获取 `{ callId, category, error }`，仅对仍匹配的通话处理。权限失败为 `permission`，鉴权失败为 `auth`，Token 过期或无效可进一步检查 `error.code`（109、110）或 `error.reason`（8、9）。主动取消不触发此事件。
- 通用 `error` 用于诊断，视频绑定错误可看 `error.operation`（`bindVideo`、`unbindVideo`）。媒体控制失败可监听 `media-command-failed`。避免在通用错误和入房失败两个回调里重复挂断。
- 不同 RTC UID 并行查询，同一 UID 的事件按顺序上报。查询超过 3 秒时先上报 UID，后续事件可重新查询。

## 群语音和群视频通话中邀请成员

使用 `createCallKitHost` 返回的 Host 时，只有省略 `participantIds` 才会邀请全群。显式传入空数组会报错。直接调用 Core 时必须提供非空成员列表。成员查询按游标翻页，每页请求 200 人。若游标重复、缺失或读取 100 页后仍有下一页，查询失败，避免用残缺名单发送邀请。

发送追加邀请时关闭面板不会取消请求。重新打开仍能看到发送状态，失败后可以重试。

入房后点击右上角带有人数和人像加号的按钮，选择群成员并点击「邀请」。可跨页多选，也可以再次邀请尚未接听的成员。已接听、已入房的成员和自己不会出现在选项中。按系统返回键先关闭选人面板，当前通话继续。

使用 `createCallKitHost` 时已注册 `GroupManager`。复用已有 IM 客户端时请注册 `GroupManager`，并使用 `attachCallWindow` 统一管理通话窗口。升级已有通话页时，请同步本插件 `skills` 下的通话页模板，特别是舞台的 `@invite-action="sendAction('group-invite', $event)"` 以及 `onBackPress` 中对 `view.invitePicker` 的处理。

## 前台来电栏和通话小窗

两个功能可独立开启。默认全屏来电，关闭小窗。请先更新通话页为本插件 `skills` 下的 `call.uvue` 模板，再把以下选项传给 `createCallKitHost` 或已有 IM 模板的 `attachCallKitToClient`。

```ts
import { RtcCallSession } from '@/uni_modules/em-agora-rtc-uts-x/rtc-call-session'
import incomingRingtone from '@/uni_modules/em-callkit-app-x/static/ringtones/incoming.mp3'

const windowOptions = {
  incomingCallMode: 'banner' as const,
  incomingRingtone,
  miniWindow: {
    enabled: true,
    mode: 'auto' as const,
    createSession: () => new RtcCallSession(),
    draggable: true,
    snapToEdge: true,
    backToMinimize: true,
    defaultPosition: 'top-right' as const
  }
}
```

### 原生通话小窗

`miniWindow.mode` 只影响接通后收起的通话。省略或设为 `page` 沿用原有页面实现，`auto` 优先使用可用的原生能力且不跳转设置，`native` 在 Android 用户主动收起时提供悬浮窗授权入口，每通电话最多提示一次。程序调用 `minimize()` 不触发授权。拒绝、无权限声明、基座未包含 CallKit 原生模块或原生窗口不可用时回退页面，再无页面宿主时尝试恢复全屏。请保留原页面配置用于降级和来电横幅。

原生小窗可通过 `miniWindow.icons` 分别设置单聊语音 `voice`、群聊语音 `groupVoice` 和视频无画面时的占位图 `video`。每项独立可选，支持项目静态路径（如 `/static/call/voice.png`）、纯 Base64 或带 `data:image/png;base64,` 前缀的图片。建议使用方形 PNG。不请求网络图片。未配置、文件读取超时或图片解码失败时，该项使用插件默认图标。页面小窗及来电横幅保持原样。

```ts
// 放在 miniWindow 内，与 mode 和 createSession 同级
icons: {
  voice: '/static/call/voice.png',
  groupVoice: '/static/call/group.png',
  video: videoIconBase64  // 业务提供的 Base64 字符串
}
```

请使用配套的 RTC 1.1.3 或更高版本。原生小窗由 CallKit 的 `utssdk` 实现，直接复用 RTC 的视频渲染接口。从 1.0.x 升级时将业务导入路径改为 `@/uni_modules/em-callkit-app-x/index`，插件根路径留给 UTS 原生接口。首次接入或从 1.0.x 升级时，请重新制作包含 CallKit 和 Agora 的自定义基座并重新打包发行，仅更新 JS 无法添加原生模块。

- Android 8+ 使用 TYPE_APPLICATION_OVERLAY，具备跨应用显示能力。只在需要该功能的宿主 AndroidManifest.xml 声明 `<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />`。插件自身不合入该权限。系统设置返回后重新检查授权。需要严格限制在应用内时请在 Android 选择 `page`。
- iOS 小窗挂载于通话所在 UIWindow，复用当前引擎渲染远端 UIView。仅用于前台，不启用系统 PiP 或后台摄像头。
- 宿主监听应用前后台。如运行环境缺少 uni.onAppShow / uni.onAppHide，在 App.uvue 的应用显示和隐藏回调中分别执行 `uni.$emit('em-callkit:app-show')` 和 `uni.$emit('em-callkit:app-hide')`。不要在页面生命周期中发送。应用退后台移除原生窗，回到前台根据当前通话重建。
- 原生小窗支持拖动、吸边、计时、主题、静音与摄像头状态、群人数和远端选流。视频不可用时使用图标。恢复全屏等待小窗解绑确认，导航失败允许再次点击。切页无需重新入房。


使用 `rtcOwnership: 'component'`。已有 IM 模板通过 `attachCallWindow` 统一导航和中继，不要再挂一份 `attachCallStageHost` 或 RTC Adapter。自定义 `onNavigate(url)` 必须保留 `ckPage` 查询参数，导航失败时抛错或返回拒绝的 Promise。退出账号前先销毁窗口宿主。

在每个业务页和 TabBar 页的根容器末尾放置 `<em-call-overlay :active="active" />`，放在滚动容器外。使用自定义导航栏，避免原生导航栏覆盖。

```ts
import { ref } from 'vue'
import { onShow, onHide } from '@dcloudio/uni-app'
import EmCallOverlay from '@/uni_modules/em-callkit-app-x/components/em-call-overlay/em-call-overlay.uvue'

const active = ref(false)
onShow(() => { active.value = true })
onHide(() => { active.value = false })
```

点来电栏主体展开全屏，点红绿按钮拒接或接听。接通后点左上角缩小，拖动小窗松手吸边，点按恢复。宿主可调用 `minimize()`、`restore()`、`getWindowMode()`。当前页没有可用浮层时回退到全屏。小窗需要 `createSession`，会话在首次入房时创建，收起时仅解绑画布。群视频优先显示选中且有画面的远端成员，Core 提供发言状态时优先发言者，否则保持现有可用画面。绑定失败可点头像恢复全屏。仅支持应用内前台，未接入锁屏通知或系统画中画。

### 小窗模式的会话管理

启用小窗后，宿主负责入退房、媒体命令、应用前后台预览切换和资源释放。单聊视频外呼先等待全屏页完成本地预览交接。收起或恢复页面只切换画布与事件订阅。挂断会立即锁定窗口操作，信令发送不依赖退房回执。短暂重连会显示“重连中”，RTC 明确报告连接失败时宿主结束本次通话。开启视频后预览失败会关闭采集，若关闭也失败则结束通话。

业务已具备声量检测时，可提供 `miniWindow.subscribeActiveSpeaker(callId, update)`。使用 `update(远端RTC数字UID)` 通知发言者，传 0 清空，函数应返回退订方法。选中的可用远端画面优先。发言者切换间隔至少 3 秒，当前画面不可用时立即重选。当前配套 RTC 插件没有提供音量事件，未接入该选项时依赖 Core 已有状态和稳定画面兜底。

当前页没有可用浮层时，宿主会尝试打开全屏页，连续导航失败最多尝试 3 次。可通过 `onNavigationFailed(error, callId)` 记录异常或提供业务恢复入口。页面再次显示后可重新尝试。画布解绑失败会有限重试，仍失败时保留可点击的小窗。

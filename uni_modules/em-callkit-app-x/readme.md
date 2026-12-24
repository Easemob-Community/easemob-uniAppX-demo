# em-callkit-app-x

环信 CallKit SDK 5 的 UniApp X App 适配插件，提供一对一/群语音视频通话 UI、IM 与 Core 桥接、通话页状态中继和 Agora RTC 会话能力。插件使用 `.uvue`、composable 与 `em-agora-rtc-uts-x`，**仅适用于开启蒸汽模式（Vapor）的 UniApp X App 工程**。

> **重要兼容性提示**：本插件依赖 `easemob-websdk` 5.x 与 `@easemob-community/callkit-core-v5`（JS 运行时），宿主 `manifest.json` 必须开启 `"uni-app-x": { "vapor": true }`；未开启 Vapor 的 `uni-app x` 标准模式（全量 UTS 原生编译）工程不支持直接导入本插件。

## 1. 平台与版本要求

| 项目 | 要求 |
|---|---|
| HBuilderX / uni-app x | 5.34 或兼容的更新版本（开启 Vapor 蒸汽模式） |
| Vue | Vue 3 |
| Android | API 21 及以上 |
| iOS | iOS 16 及以上 |
| 页面类型 | `.uvue` |
| 运行方式 | 自定义基座或正式 App 安装包 |
| CallKit 插件版本 | 1.0.6 |
| RTC 依赖版本 | 1.1.1 或兼容的更新版本 |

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
npm install "easemob-websdk@^5" "@easemob-community/callkit-core-v5@^0.1.0"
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
- 页面打开后发送 `ready`，主动获取当前快照，避免导航晚于通话事件时白屏。
- 页面关闭时发送 `closed`，释放导航占用状态。

不要把 Host、Core、RtcCallSession 等类实例通过页面参数或事件总线传递。

## 4. 快速接入

```ts
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'
import { createCallKitHost } from '@/uni_modules/em-callkit-app-x'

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
    console.log('[CallKit]', event.type, event.payload)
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

普通 Host 接入不需要这些导入。只有绕过内置 UI、自行管理 RTC 的高级业务才应直接使用。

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

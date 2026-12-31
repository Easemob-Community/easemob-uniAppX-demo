---
name: em-callkit-app-x-integration
description: >-
  Guides AI coding assistants to integrate the Easemob CallKit SDK 5 UniApp X plugin (em-callkit-app-x)
  into a UniApp X Android/iOS (.uvue / Vapor) project. Covers environment validation, npm dependency installation,
  two host integration modes (standalone createCallKitHost vs reusing an existing easemob-websdk 5.x ChatClient),
  registering pages/call/call.uvue with its cross-page JSON event bridge, 1v1 and group audio/video calling,
  foreground incoming banners, floating call windows, in-call group invitations, call UI localization,
  user profile pre-warming, native permissions (AndroidManifest.xml & Info.plist), and custom debug base verification.
  Activate when the user asks to integrate, setup, configure, or troubleshoot em-callkit-app-x, Easemob CallKit in UniApp X,
  or audio/video calling in a .uvue App project.
---

# `em-callkit-app-x` 快速接入指南（AI Skill）

本 Skill 用于指导 AI 助手在 **UniApp X 蒸汽模式（Vapor，Android / iOS）** 宿主工程中一次性正确接入环信音视频通话插件 `em-callkit-app-x`。

执行接入前请严格按以下 **6 个步骤** 顺序检查与实施，并遵守文末的 **禁止事项**。

---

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

验证时在来电、全屏通话、成员面板和小窗中切换三种语言。检查动态人数、邀请人姓名、错误重试提示和无障碍标签，确认计时不中断、视频未重复绑定。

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

集成验证时，在来电、全屏通话、邀请面板和小窗状态切换固定主题，确认全屏通话保持深色、文字清晰、计时连续，视频不重复绑定，返回业务页后状态栏正常。

## Step 1：宿主环境与插件依赖预检

在修改任何代码前，先检查宿主项目根目录：

1. **确认平台与页面类型**：
   - 检查 `manifest.json` 与 `pages/`：目标项目必须是 **开启 Vapor 蒸汽模式的 uni-app x（`"uni-app-x": { "vapor": true }`，Android API 21+ / iOS 16+，`.uvue` 页面，Vue 3，HBuilderX 5.34+）**。
   - **不支持** Web/H5、微信小程序、鸿蒙 NEXT、Vue 2 或传统 `.nvue`。若宿主是上述不支持平台，立即停止并告知用户。
2. **确认 `uni_modules` 插件**：
   - 确认存在 `uni_modules/em-callkit-app-x`。
   - 确认存在匹配的原生 RTC 插件 `uni_modules/em-agora-rtc-uts-x`（由 DCloud 插件市场自动拉取或随工程提供）。
   - **冲突排查**：确保 `uni_modules/` 下**没有**同时放入旧版非 X 的 RTC 插件（避免两个原生 Agora SDK 冲突）。

---

## Step 2：安装并对齐宿主 npm 依赖

HBuilderX 只会自动下载 `uni_modules.dependencies`，**不会**自动安装 npm 依赖。检查宿主根目录 `package.json`：

1. 确保存在并安装以下两个依赖：
   ```bash
   npm install "easemob-websdk@^5" "@easemob-community/callkit-core-v5@^0.2.1"
   ```
2. **单一 SDK 实例约束**：如果宿主已经安装了 `easemob-websdk`，确认其主版本为 `5.x`，不要在子目录重复安装另一份 `easemob-websdk`。

---

## Step 3：识别宿主 IM 状态并创建 CallKit 服务层

先在宿主代码库中搜索 `easemob-websdk` 或 `ChatClient.init`，判断宿主是否已经自行维护了环信 IM 登录连接，**二选一**实施：

### 模式 A：宿主尚未接入 IM（推荐，使用 `createCallKitHost` 一站式托管）

适用场景：新项目，或希望由 CallKit 直接完成 `ChatClient` 初始化、Token 登录、断线监听与通话页自动跳转。

- 参考模板：[templates/host-standalone.ts](./templates/host-standalone.ts)
- 核心要点：
  - 使用 `createCallKitHost({ appKey, userId, token, nickname, callPageUrl: '/pages/call/call', ... })`（SDK 5 仅支持 Token 登录；若业务是密码登录，需先调服务端接口换取 Token）。
  - 内部固定 `rtcOwnership: 'component'`，通过 `attachCallWindow` 统一处理导航和事件。无须再次订阅 `callUi.onChange` 跳转。
  - 切换账号或退出登录前**必须**调用 `await host.dispose()`，防止双 IM 连接与双 RTC 所有者并存。

### 模式 B：宿主已有 `easemob-websdk` 5.x `ChatClient` 实例（复用现有连接）

适用场景：宿主聊天业务已经初始化并登录了 `ChatClient`。**严禁**再调用 `createCallKitHost` 创建第二个 `ChatClient` 登录同一账号（会导致同端互踢或信令分流）。

- 参考模板：[templates/host-existing-client.ts](./templates/host-existing-client.ts)
- 核心要点：
  1. 确保宿主原有的 `ChatClient.init` 已注册所需 Managers：
     ```ts
     import { ChatManager } from 'easemob-websdk/managers/chat'
     import { UserInfoManager } from 'easemob-websdk/managers/user-info'
     import { GroupManager } from 'easemob-websdk/managers/group'
     // ChatClient.init({ appKey, managers: [ChatManager, UserInfoManager, GroupManager] })
     ```
  2. 群成员选择需要 `GroupManager`。复制已有 IM 模板，登录后调用 `attachCallKitToClient({ client, currentUser: { userId, nickname } })`。模板通过 `createUniappAppCallKit` 选择 `rtcOwnership: 'component'`，再挂载一次 `attachCallWindow`。
  3. 退出登录或更换账号前调用 `await detachCallKit()`，先释放窗口和通话实例。由业务负责 IM 登出，新账号登录后重新挂载。

---

## Step 4：创建通话页并注册路由（必须包含事件桥）

插件不替宿主注册页面，且宿主与通话页之间**严禁传递类实例（`host` / `core` / `RtcCallSession`）**，必须通过 `uni.$emit` / `uni.$on` 传递纯 JSON 快照与动作。

1. **创建 `pages/call/call.uvue`**：
   - 直接基于完整模板创建：[templates/call.uvue](./templates/call.uvue)
   - **不可省略的关键机制**：
     - 显式导入 `.uvue` 组件：`import EmCallStage from '@/uni_modules/em-callkit-app-x/components/em-call-stage/em-call-stage.uvue'`（不要依赖 easycom 猜测）。
     - 保留模板中的 `EmCallStage`、`AgoraCallIcon`、`windowInfo` 和缩小按钮。群聊顶栏已经处理顶部安全区，外层不要重复添加。保留根容器与舞台的 `flex: 1`。

从路由参数 `ckPage` 取得 `pageId`，先订阅 `em-callkit:view`，再通过 `em-callkit:action` 发送 `{ type: 'ready', pageId }`。只处理匹配的页面快照。绑定当前 `callId` 后，接听、挂断、媒体操作和 `closed` 都携带 `callId` 与 `pageId`。卸载时移除监听并只上报一次 `closed`。

保留 `@invite-action="sendAction('group-invite', $event)"`。系统返回时优先关闭选人面板，接听处理中拦截返回。允许收起且已配置 `backToMinimize` 时进入小窗，其余场景交给宿主处理 `back`。升级时同步替换通话页模板。自定义页面在导航失败时通过 `cancel-collapse` 原样回传 `pageId`、`callId` 和本次 `collapseId`，收到宿主的 `collapse: false` 后清除 `shrinking`。这样迟到的失败回调不会打断下一次收起。

收起后 3.5 秒未收到 `closed` 时，宿主检查页面栈。确认通话页已退出就完成收起，否则恢复全屏。原生小窗恢复全屏后 5 秒未收到页面 `ready` 时回到小窗。进入后台暂停这两项检查，回到前台重新计时。

2. **在宿主 `pages.json` 中注册路由**：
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

---

### 可选功能：前台来电栏和通话小窗

默认全屏，两项可独立启用。为选定的模式合并 `windowOptions`，只创建一个宿主。自定义 `onNavigate(url)` 要完整保留 `ckPage`，导航失败时抛错或返回拒绝的 Promise。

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


- 模式 A 调用 `initAndLoginCallKit({ appKey, userId, token, ...windowOptions })`。
- 模式 B 调用 `attachCallKitToClient({ client, currentUser: { userId }, ...windowOptions })`。
- 小窗启用后，宿主通过工厂创建 RTC 会话，管理入退房和媒体命令。收起时仅解绑画布。不要另外挂载 `attachCallStageHost`、新建第二个 RTC 会话或在页面卸载时直接退房。
- 业务页没有可用浮层时会回退全屏。模式 A 返回的 Host 支持 `minimize()`、`restore()` 和 `getWindowMode()`。只支持应用前台。

在每个业务页和 TabBar 页的根容器末尾放置 `<em-call-overlay :active="active" />`，放在滚动容器外。使用自定义导航栏，避免原生导航栏覆盖。

```ts
import { ref } from 'vue'
import { onShow, onHide } from '@dcloudio/uni-app'
import EmCallOverlay from '@/uni_modules/em-callkit-app-x/components/em-call-overlay/em-call-overlay.uvue'

const active = ref(false)
onShow(() => { active.value = true })
onHide(() => { active.value = false })
```

## Step 5：接入拨号业务入口与用户资料预热

下列示例的 `callkitHost` 是模式 A 返回的 Host，每次选择一种呼叫。模式 B 使用模板导出的 `inviteSingleCall(calleeUserId, callType)` 或 `inviteGroupCall({ groupId, participantIds, callType })`，群呼显式传入成员列表。

### 5.1 一对一语音 / 视频外呼

```ts
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'

// 一对一语音
await callkitHost.inviteCall({
  calleeUserId: 'target_user_id',
  callType: CALL_TYPE.AUDIO_1V1
})

// 一对一视频
await callkitHost.inviteCall({
  calleeUserId: 'target_user_id',
  callType: CALL_TYPE.VIDEO_1V1
})
```

### 5.2 群语音 / 群视频外呼

群聊推荐先拉取群成员（或结合业务群成员选择器），显式传入 `participantIds`（注意：服务端仅向在线且能接收实时消息的被邀请成员投递，无离线群呼补投）：

```ts
import { CALL_TYPE } from '@easemob-community/callkit-core-v5'

// 1. 可选：拉取群内除自己以外的成员列表供用户勾选
const memberIds = await callkitHost.fetchGroupMemberIds(groupId)
// 2. 发起群视频（群语音用 CALL_TYPE.AUDIO_MULTI）
await callkitHost.inviteGroupCall({
  groupId,
  participantIds: selectedUserIds, // 省略则默认邀请全群成员（排除自己）
  callType: CALL_TYPE.VIDEO_MULTI
})
```

#### 通话中追加邀请

使用 `createCallKitHost` 返回的 Host 时，只有省略 `participantIds` 才会邀请全群。显式传入空数组会报错。直接调用 Core 时必须提供非空成员列表。成员查询按游标翻页，每页请求 200 人。若游标重复、缺失或读取 100 页后仍有下一页，查询失败，避免用残缺名单发送邀请。

发送追加邀请时关闭面板不会取消请求。重新打开仍能看到发送状态，失败后可以重试。

群语音和群视频入房后共用右上角人数与人像加号按钮。人数统计自己和已入房的远端成员。点击整个按钮可跨页多选、重邀未接听成员，列表排除本人及已接听或已入房成员。追加邀请沿用原 `callId`、频道和媒体类型，使用 `inviteMoreParticipants`，不要重新发起群呼。

### 5.3 用户昵称与头像预热（同步缓存机制）

`CallUiBridge` 查询昵称和头像是**同步读取**缓存的：
- 模式 A 的 `inviteCall` / `inviteGroupCall` 内部会自动调用 `primeUserProfiles` 从环信 `UserInfoManager` 预热。
- 若宿主的头像昵称存在**自有业务服务器**而非环信用户属性中，请在呼叫前或收到 `incomingCall` / `groupCallInit` 时提前写入自定义 `userCache`，或调用 `primeUserProfiles(userIds)`。

---

## Step 6：原生权限配置与真机自定义基座检查

### 6.1 Android 权限（`AndroidManifest.xml`）

检查宿主根目录 `AndroidManifest.xml`，确保包含音视频采集与音频路由所需权限：

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <uses-permission android:name="android.permission.ACCESS_WIFI_STATE" />
    <uses-permission android:name="android.permission.CAMERA" />
    <uses-permission android:name="android.permission.RECORD_AUDIO" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.WAKE_LOCK" />
    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
</manifest>
```

### 6.2 iOS 隐私描述（`Info.plist`）

检查宿主根目录 `Info.plist`（或 `manifest.json` 的 iOS 隐私配置），确保包含摄像头与麦克风用途说明，否则 iOS 真机采集会直接崩溃或被拒：

```xml
<key>NSCameraUsageDescription</key>
<string>视频通话需要使用摄像头</string>
<key>NSMicrophoneUsageDescription</key>
<string>语音/视频通话需要使用麦克风</string>
```

### 6.3 核对自定义基座

完成代码接入后，**必须明确告知开发者**：
1. HBuilder V 和 HBuilderX 的**标准基座不包含 Agora 原生模块**（直接运行会出现 `Agora RTC 4.x not found` 或视频白屏）。
2. 使用包含匹配 Agora 插件的自定义调试基座。新增或升级原生依赖后重新制作基座。
3. 本插件不包含系统级后台保活、PushKit/CallKit 系统来电界面、杀进程离线唤醒及长通话 RTC Token 自动续期。

---

### 6.4 升级和真机验收

已有项目先对照模板合并宿主和通话页改动，保留业务主题与登录逻辑。替换旧的手动导航监听，检查 `ckPage`、`windowInfo`、`group-invite` 和返回键处理。在 Android、iOS 分别验证下列场景。

- [ ] 用两个账号测试单聊语音和视频。前台来电可展开、接听或拒接，对方取消后浮层消失。
- [ ] 全屏收起后切换业务页，拖动并恢复小窗。声音连续，静音和摄像头状态一致，挂断后摄像头释放。另测入房途中切到后台，回前台后预览应恢复且保持原摄像头开关。
- [ ] 用第三个群成员分别验收群语音和群视频。确认右上角人数随入房变化，追加邀请沿用原频道和媒体类型，返回键只关闭选人面板。
- [ ] 模拟凭证预取失败后补取成功、补取仍失败两种情况。后者应提示并结束当前通话，计时停止，下一通可正常发起。

若接听后只有计时没有画面，先区分信令接通与 RTC 入房。查看 `callError` 的 `payload.type` 和 `payload.context.phase`。`prefetch` 失败时保留振铃，Core 会在入房前补取。`join` 阶段的 `rtcTokenFetchFailed` 或 `rtcUidMissing` 由宿主提示并挂断匹配的通话。使用模式 A 时通过 `logger` 查看 `[RTC] credential expiry` 的 `raw`、`format` 和 `expireIn`，再核对 `joinChannelSuccess` 与 `remoteVideoStateChanged`。模式 B 可在模板的 `createUniappAppCallKit` 与 `attachCallWindow` 两处传入同一个 `logger`。避免记录 Token 和完整事件载荷。

## 🚫 AI 接入红线（禁止事项自检清单）

生成完代码后，逐条核对以下红线：

- [ ] **禁止只引 `<em-call-stage>` 而不写事件桥**：`pages/call/call.uvue` 必须完整处理 `em-callkit:view` 和 `em-callkit:action`（含 `ready` 与 `closed`）。
- [ ] **禁止跨页面传递非序列化实例**：不要通过 URL 参数、`globalData` 或 `uni.$emit` 传递 `host`、`core` 或 `RtcCallSession` 实例。
- [ ] **禁止双 RTC 所有者并存**：使用内置 `em-call-stage` UI 时，`rtcOwnership` 必须为 `'component'`；除 `miniWindow.createSession` 工厂外不要额外创建 RTC 会话，也**不要**手动监听 `shouldJoinRtc` / `shouldLeaveRtc` 去调 RTC 接口。
- [ ] **禁止双 IM 实例抢同一账号**：已有 `ChatClient` 的项目必须走模式 B（`createUniappAppCallKit`），严禁再用 `createCallKitHost` 重复登录。
- [ ] **禁止同时绑定两个 `uid=0` 原生视频视图**：除非完全弃用 `em-call-stage` 自研 UI，否则不要在通话页外层再挂载 `<agora-video-view :uid="0" />`。

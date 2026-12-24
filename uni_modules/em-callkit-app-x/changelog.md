# 更新日志

## 1.0.6 (2026-12-21)
- 修复群视频通话中主叫先入房时，被叫端可能将两路视频显示为同一成员昵称和头像的问题。
- 群通话入房或发布媒体时，若首次查询成员身份失败，将自动重试一次。仍无法确认时暂时显示 RTC UID，后续媒体事件可补齐成员资料。
## 1.0.5 (2026-12-21)

- 修复群视频三人通话时末行卡片和昵称可能被裁切的问题。宫格按可用宽高等比例缩放，末行居中，空间不足时可纵向滚动。
- 群视频底部控制栏背景透明，通话中常驻并独立占位。控制栏高度变化后自动调整宫格，小卡片紧凑显示头像、状态和静音标记。
- 修复 Vapor 首帧读取空布局导致的渲染异常，以及 Android 放大画面和控制栏按默认窗口宽度排版导致的右侧越界问题。

## 1.0.4 (2026-12-18)

- 优化 `agora-call-group.uvue` 群音视频宫格排版：支持按人数自适应分栏（1人居中 / 2人 `1×2` / 3人上2下1居中 / 4人 `2×2` 田字格 / 5人起 3~4 列且不满整行尾行水平居中）、消除行末多余右间距使网格与主窗口严格对齐、群语音切换为 `1:1` 紧凑方卡（群视频保持 `3:4` 竖卡），并为本地“我”卡片补齐静音角标与昵称防溢出省略
- 优化 `agora-call-one-to-one.uvue` 与 `em-call-stage.uvue` 一对一音视频布局：统一呼叫/振铃页为圆形图标按钮（主叫居中红色取消、被叫对称红色拒绝/绿色接听）并消除来电异步 `appId` 就绪时的双呼叫页闪切；补齐 1v1 语音通话与视频关摄像头态真实头像/首字母展示；对齐主叫等待右上角 `100×140` 预览浮窗坐标防止接通跳变；新增 1v1 视频远端静音提示条与小窗静音角标，并优化语音舞台纵向视觉重心
- 调整音频通话（单聊/群聊语音）默认音频路由为开启扬声器（`speakerphoneEnabled = true`），通话中仍可手动切换听筒/扬声器

## 1.0.3 (2026-12-17)

- 修复 `em-call-stage.uvue` 中 `<agora-call-group v-if="...">` 与 `<agora-call-one-to-one v-else-if="...">` 互斥分支共用 `:key="componentKey"` 触发 Vue / UTS 模板编译器 `v-if/else branches must use unique keys` 报错的问题（分别加 `'group:'` / `'single:'` 分支前缀区分，并保留通话切换销毁重建语义）

## 1.0.2 (2026-12-17)

- 同步升级配套原生插件 `em-agora-rtc-uts-x` 至 `1.1.1`（修复 Vapor 页面内存泄漏、加固主线程回调、支持 `<native-view>` `@init` 前排队绑定与 Android Manifest 模块包名修正）
- 新增同名入口组件 `components/em-callkit-app-x/em-callkit-app-x.uvue`，满足插件市场 `component-vue` 规范并对齐平台兼容矩阵，明确插件适用范围为 UniApp X 蒸汽模式（Vapor）
- 修复 `em-call-stage.uvue` 主叫等待预览的引擎所有权跨桥实现，改用 `RtcCallSession` 原生侧稳定 `owner` 并完善接听交棒释放兜底
- 修正 `useCallUi.ts` 与 `agora-call-one-to-one.uvue` 的 `rtcLogger` 结构化参数契约，并消除 `em-call-video-view` 重复 `bind-error` 派发
- 补齐单聊接听回传 `calleeInfo` 昵称头像更新，以及来电/群成员资料异步预热后的 `refreshProfiles()` 自动刷新

## 1.0.1 (2026-12-08)

- 新增内置 AI 快速接入技能包（`skills/em-callkit-app-x-integration/`），支持在 Claude Code、Cursor、Antigravity、Codex 等 AI 编程工具中一键完成环境预检、依赖安装、路由注册与原生权限配置
- 提供两套标准接入代码模板：新项目 `createCallKitHost` 一站式托管模板（`host-standalone.ts`）、已有环信 SDK 5 `ChatClient` 实例复用模板（`host-existing-client.ts`）以及带完整跨页事件桥的 `call.uvue` 通话页模板
- 完善插件 `README.md` 中的 AI 工具一键接入指引

## 1.0.0 (2026-12-03)

首个发布版本。

- 支持 UniApp x Vapor（蒸汽模式）
- 支持一对一、群聊语音与视频通话：主叫、被叫、接听、拒接、取消、挂断、超时与忙线
- 基于 `easemob-websdk` 5.x 与 `@easemob-community/callkit-core-v5` 0.1.x，信令逻辑与平台无关
- 配套 `em-agora-rtc-uts-x` 1.1.0，导入插件时由 HBuilderX 自动安装
- `@easemob-community/callkit-core-v5` 与 `easemob-websdk` 为宿主 npm 依赖，需在项目根目录安装
- 内置默认通话 UI：呼叫等待、一对一双窗、群聊网格与来电/回铃声
- 支持本地预览、前后台切换恢复预览、静音、扬声器/听筒切换与切换摄像头
- 要求 HBuilderX / uni-app x 5.34 或兼容版本，需要自定义基座或正式安装包

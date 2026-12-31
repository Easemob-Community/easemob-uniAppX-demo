# 更新日志

## 1.1.3 (2026-12-31)
iOS 将 AgoraRtcKit 设为内部实现依赖，修复其他 UTS 插件引用 RTC 时找不到 AgoraRtcKit 模块的问题。公共通话 API 保持不变，升级后请重新制作 iOS 自定义基座或重新打包。
## 1.1.1 (2026-12-15)
稳定性、内存管理与平台规范加固。

- 修复 Vapor 字节码模式下的页面内存泄漏：`AgoraVideoView` 不再长期持有 `UniNativeViewElement` 实例字段，避免跨桥代理缓存期间驻留 `UniPage` 与已销毁的 `Activity`。
- 加固原生线程安全：Android `IRtcEngineEventHandler` 与 iOS `AgoraRtcEngineDelegate`、`AVCaptureDevice.requestAccess` 回调统一派发回主线程，避免标准模式下跨线程触发 UI 操作崩溃。
- 改进 Android `<native-view>` 圆角裁剪：新增 `OnLayoutChangeListener` 在首次布局完成及宽高变化时自动重算圆角，支持圆角归零清理，并移除常驻轮询调试定时器。
- 改进 `agora-video-view.uvue` 绑定时序：支持在 `<native-view>` `@init` 前排队 `bindVideo(uid)` 并在初始化后重放，`unbindVideo` 失败时上报真实已绑定 `uid`。
- 修正 `utssdk/app-android/AndroidManifest.xml` 模块包名为 `uts.sdk.modules.emAgoraRtcUtsX`，并补齐 20 项 UTS 核心自动化回归测试。

## 1.1.0 (2026-12-01)
补齐 uni-app x 工程能力，同时保留原生低层 API 的兼容性。

- 新增 `rtc-facade.uts`：统一 `RtcError` 错误模型、多监听 `on/off`、Promise API、Engine 操作串行化与 owner 隔离。
- 新增 `joinChannelAndWait`：等待真实入房结果，处理鉴权失败、连接失败、15 秒超时、主动离开及销毁取消。
- 新增 `rtc-call-session.uts`：提供 `RtcCallSession` 状态机、代际取消、断线失败重试和设备操作。
- 新增 `rtc-logger.uts`：脱敏诊断日志写入 App 私有用户目录，单文件 2 MiB 截断，支持开关、flush 和清空。
- 新增 `rtc-facade.d.ts` 与 `rtc-call-session.d.ts` 类型声明；原生低层入口及现有 `agora-video-view` 用法保持不变。
- 不包含传统 uni-app 的 nvue 组件和默认通话 UI。

## 1.0.0 (2026-12-01)
首个独立 uni-app x 发布版本。

- 支持 uni-app x 标准模式与蒸汽模式（Vapor），要求 HBuilderX / uni-app x 5.34 或兼容的更新版本。
- 支持 Android/iOS 单频道音视频通话，原生 SDK 为 Agora RTC 4.5.2。
- 提供回调式 UTS API、TypeScript 声明，以及基于 `.uvue + native-view` 的标准模式 `agora-video-view` 组件。
- 支持本地预览、远端视频渲染、摄像头切换、麦克风静音、扬声器/听筒切换、预览暂停与恢复。
- 默认视频编码基线为 960×540、24 fps、Adaptive 方向和标准码率。
- Android 默认使用 `TextureView`，需要时可显式改用 `SurfaceView`。
- Android 内置 RTC 必需权限声明，运行时仍由业务调用权限申请 API。
- 不包含传统 uni-app nvue、Promise JS Facade、`RtcCallSession` 或本地诊断日志功能。

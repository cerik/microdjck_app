# HarmonyOS NEXT 端

原生 ArkTS。传输与界面规则以 [`../Common/docs/design.md`](../Common/docs/design.md) 为准，
UI 以 [`../Common/prototype/microduck-drive-prototype.html`](../Common/prototype/microduck-drive-prototype.html) 为准。

> 目标：HarmonyOS NEXT（最新稳定版；工程 `compatibleSdkVersion` 从 API 12 起，按目标机型上调）。
> **没有 APK 通道**：只能 ArkTS 原生应用，或 ArkWeb 承载 Web。

## 为什么不能照抄官方 App

官方 App 是 Tauri 2（[`microduck/docs/design/mobile-app.md`](../../microduck/docs/design/mobile-app.md)），
**Tauri 2 没有鸿蒙后端**，且其仓库私有。鸿蒙这条线只能自己写，能借鉴的只有 `reachy_mini_mobile_app`
的壳层经验（权限、edge-to-edge、BLE 掉线处理）。

## 先做探针（M0，半天）

ArkWeb 是否足以承载驾驶页，决定后面两条完全不同的路。**探针已写好**：
[`probe/README.md`](probe/README.md) + [`probe/Index.ets`](probe/Index.ets)，页面本体在
[`../Common/probe/probe.html`](../Common/probe/probe.html)（Windows Chromium 上已实测 PASS，
见 [`../Common/docs/m0-report.md`](../Common/docs/m0-report.md)）。

| 探针项 | 期望 | 不成立时 |
|---|---|---|
| `RTCPeerConnection` 建立到 `8443` | 成功 | 走「原生 WebRTC」库 |
| H.264 视频解码 | 有画面、5 fps | 走「原生 WebRTC」或 JPEG 降级 |
| datachannel 双向 JSON-RPC | `hello`/`health` 有应答 | 同上 |
| mDNS 候选（hotspot 场景） | 能连通 `10.42.0.1` | 直接用 IP，不依赖 mDNS |

探针页面已写好（[`../Common/probe/probe.html`](../Common/probe/probe.html)），壳只要一个 `Web` 组件；
**连真机**（不是模拟器）跑，结论写回本节与 M0 报告。

## 工程建议

| 项 | 建议 |
|---|---|
| 状态机 | ArkTS 单例 `RobotSession`，与 iOS 同名同状态（`discover/wifi/signaling/negotiating/connected/degraded/reconnecting`） |
| 传输 | 优先 `Web`（ArkWeb）承载原型页；若探针失败，用原生 WebRTC 实现同一 `Transport` 接口 |
| 摇杆 | `Canvas` 或 `Stack` + `PanGesture`，抬手回中，半径 0.30 |
| 布局 | `Navigation` + 单页驾驶；横屏用 `window.getLastWindow().setPreferredOrientation()` |
| 单测 | 状态机纯逻辑，不依赖真机（`@ohos/hypium`） |

## BLE（配网与更新，M0.5 起）

设计、权限边界、三个配网流程见 [`../Common/docs/ble-provisioning.md`](../Common/docs/ble-provisioning.md)。
鸿蒙侧要用的 API 与权限：

| 项 | 做法 |
|---|---|
| 扫描 | `ble.startBLEScan([], { dutyMode: SCAN_MODE_LOW_LATENCY })`，**不过滤 service**；结果里自己按 `6f5d2a10-…` 判别 |
| 广告解析 | `manufacturerData` 里 company `0xFFFF` 的 4 字节 = IPv4；带 `0x01` 的是扩展孪生 |
| 连接 | `ble.createGattClientDevice(deviceId)` → `connect()` |
| 特征 | 服务 `6f5d2a10-…`，RPC 特征 `6f5d2a11-…`（同一个 UUID 既写又订阅） |
| 分帧 | NDJSON，换行即帧；按 `clamp(mtu-3, 20, 512)` 切块，**512 是特征值上限** |
| 权限 | `ohos.permission.ACCESS_BLUETOOTH`（新版本可能还要「附近设备」相关权限，按 DevEco 报错补） |
| 线程 | BLE 回调不在 UI 线程，状态更新要切回主线程 |

> 本机 `btd` 还没装，所以这一节现在只能写代码、不能联调。先用
> [`../Common/probe/probe.html`](../Common/probe/probe.html) 的 WebRTC 部分推进 M1/M2。

## 鸿蒙特有项

| 项 | 做法 |
|---|---|
| 网络权限 | `module.json5` → `requestPermissions`: `ohos.permission.INTERNET`；mDNS/局域网发现按版本再补 |
| 明文 HTTP | `module.json5` 的 `cleartextTrafficPermitted: true`（只对局域网；不要全局放开） |
| BLE（M3） | `@ohos.bluetooth.ble`；服务/特征 UUID 用 `duck-ble/src/gatt.rs` 的 `6f5d2a10-…`（service）与 `6f5d2a11-…`（RPC，单特征双向）；附近设备权限按系统版本申请 |
| 屏幕常亮 | `window.setWindowKeepScreenOn(true)` |
| 安全区 | `expandSafeArea` + 横屏避开手势条 |
| 后台 | 按「断链是常态」处理；回前台重连重订阅，不做保活 |
| 分发 | 华为 AGC：实名认证 → 应用签名（.p7b/.cer/.p12）→ 内测/上架 AppGallery |

## 下一步（M2）

1. 探针（上表四项）→ 把结论写回本节。
2. 定传输：`Web` 承载 vs 原生 WebRTC。
3. 按原型实现驾驶页 + 状态胶囊 + 三按钮。
4. 真机验收：8443 握手、10 Hz `robot.move`、`robot.stop`、断链 deadman 显示。

## 不要做

- 不要为遥控走 BLE：`btd/src/route.rs` 明确拒绝驾驶类调用，且有测试钉死。
- 不要把 `Tauri` 当跨端方案：鸿蒙没有后端。

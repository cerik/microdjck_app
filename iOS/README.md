# iOS 端

原生 Swift。传输与界面规则以 [`../Common/docs/design.md`](../Common/docs/design.md) 为准，
UI 以 [`../Common/prototype/microduck-drive-prototype.html`](../Common/prototype/microduck-drive-prototype.html) 为准。

> 目标：iOS 18 及以上。

**先跑 M0 探针**：[`probe/README.md`](probe/README.md)（Safari 或 WKWebView 打开
[`../Common/probe/probe.html`](../Common/probe/probe.html)，5 分钟出结论）。

## 待建工程

| 项 | 建议 |
|---|---|
| 最低版本 | iOS 18 |
| 语言 / UI | Swift 6 + SwiftUI |
| WebRTC | 原生 `GoogleWebRTC`（`RTCPeerConnection` + datachannel），不要用 WKWebView 承载页面 |
| 摇杆 | 自绘 `View` + `DragGesture`，抬手回中；限制半径 0.30 |
| 状态机 | `RobotSession`（`discover → wifi → signaling → negotiating → connected → degraded/reconnecting`） |
| 单测 | 状态机 + 意图限幅（纯逻辑，不依赖真机） |

## 平台说明

- **BLE 配网**：[`../Common/docs/ble-provisioning.md`](../Common/docs/ble-provisioning.md) ——
  两端都是原生 API：`CoreBluetooth`（`CBCentralManager` / `CBPeripheral`）。
  需要的 `Info.plist` 键：`NSBluetoothAlwaysUsageDescription`（用途写「配对并在配网时把 Wi-Fi 密码
  安全地传给机器人」）、`NSLocalNetworkUsageDescription`。后台模式**不需要** `bluetooth-central`：
  配网是一次性动作，配完就断开，驾驶走 Wi-Fi。
- 扫描：**不要按 service UUID 过滤**（`app-path-design.md` §3.3 实测会漏掉已 bond 的设备），
  扫全部后按 `6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019` 判别。
- **多机身份**：本批板子 BD 地址都是 `10:11:12:13:14:15`，而 iOS 的 peripheral 标识由地址派生
  ⇒ 两台会互相覆盖。M0.5 要逐台写唯一地址，否则 App 侧只能用「名字 + IP」作键并让用户确认。

## 必须处理的 iOS 特有项

| 项 | 做法 |
|---|---|
| 本地网络权限 | `Info.plist` 加 `NSLocalNetworkUsageDescription`（说明“用于连接同一 Wi-Fi 上的机器人”）；**不加则访问 `192.168.x` 静默失败** |
| Bonjour | 若用 mDNS 发现机器人，`NSBonjourServices` 填 `mediad`/`webrtcsink` 实际广播的服务类型（**待确认**，不要凭猜写） |
| 明文 HTTP | ATS 只开局部：`NSAllowsLocalNetworking = true`；**不要** `NSAllowsArbitraryLoads` |
| 后台 | WebView/WebRTC 进后台会被挂起；回前台按「重连 + 重订阅」处理，不做保活 |
| 屏幕常亮 | `UIApplication.shared.isIdleTimerDisabled` |
| 朝向 | 驾驶页允许横屏，其余竖屏（`supportedInterfaceOrientations` 按页面切换） |
| 安全区 | `safeAreaInset` + `viewport-fit` 等价处理，横屏时摇杆避开 Home 指示条 |
| 权限文案 | 本地网络被拒时给「设置 → 隐私与安全性 → 本地网络」的直达路径 |

## 分发

- TestFlight 内测 → App Store。
- 审核备注里要写清：**这是局域网设备控制器**，评审需要一台机器人或一段演示视频
  （对应设计文档的“必须有 demo”一条），否则容易被以「无法验证功能」拒。

## 下一步（M1）

1. 建工程与 `RobotSession` 状态机（可用假 Transport 跑测试）。
2. 驾驶页按原型 1:1 实现（视频区、双摇杆、三按钮、状态胶囊）。
3. 接真机：8443 握手 → datachannel → 10 Hz `robot.move` → `robot.stop`。
4. 补健康页、技能页、设置页（锁状态文案照设计文档）。

## 不要做

- 不要为鸿蒙复用写跨端 DSL；两端各自实现，行为以 `Common/docs/design.md` 为准。
- 不要在 iOS 里偷偷走 BLE 遥控：`btd/src/route.rs` 明确拒绝 `RobotMove` 等驾驶类调用。

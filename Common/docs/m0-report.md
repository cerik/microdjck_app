# M0 报告：机器人端能力 + WebRTC 基线

> 2026-10-28 · 环境：Orange Pi Zero 3W `192.168.0.9`（IMU 已接，舵机与摄像头未接）
> 探针：[`../probe/probe.html`](../probe/probe.html) · 原始结果：[`m0-results-chromium-windows.json`](m0-results-chromium-windows.json)

## 1. 结论先说

| 判据 | 结果 | 依据 |
|---|---|---|
| 机器人端 `8080` + `8443` 同时可用 | ✅ | 端口监听 + 页面 `/frame` 200 |
| `8443` 信令 → session → offer/answer | ✅ | 探针 479–711 ms 走完 |
| **H.264 视频真的解码出帧** | ✅ | `video/H264` 256×144 @5 fps，151 ms 出帧 |
| **datachannel JSON-RPC 往返** | ✅ | `robot.health` 3.4 ms、`robot.mode` 3.6 ms |
| 权限边界与文档一致 | ✅ | `system.authenticate` 被拒：`-32601 not available over WebRTC` |
| 鸿蒙 ArkWeb 能否做同样的事 | ⬜ **待真机** | 见 §5 |

**一句话**：机器人侧这条链路是通的、快的、可编程的；M0 剩下的唯一未知是**鸿蒙 ArkWeb 的 WebRTC 实现**，
用同一个 `probe.html` 在真机上跑一遍就能定。

## 2. 机器人侧事实（SSH 实测）

| 项 | 值 |
|---|---|
| 主机 | `orangepizero3w` · Linux `6.6.98-sun60iw2` aarch64 |
| 系统 | `Orange Pi 1.0.2 Resolute`（Ubuntu 26.04） |
| 版本 | `0.17.2`（`rev unknown, not a CI build`） |
| **API** | **`v41`**（App 要求 ≥ 31，满足） |
| 服务 | `robotd` / `mediad` / `configd` / `updaterd` = **active**；`btd` / `padd` / `netpadd` / `tofd` / `nfcd` = inactive |
| 监听 | `0.0.0.0:8080`（页面+快照）、`0.0.0.0:8443`（WebRTC 信令） |
| 页面 | 已注入 `const SERVED_PORT = Number("8443")`，信令地址由 `location.hostname` 拼 |
| `/frame` | `HTTP 200`，`image/png`，**10,492 B** |
| IMU | `LSM6DSV16X` found，`imu.ready=true`（片上融合） |
| 舵机总线 | `missing: [20..24, 30..34, 10..14]`，`startup_failures=270` → `degraded` |
| 控制环 | `ticks=0`、`achieved_hz=null`（总线没人应答，环没起来） |
| 摄像头 | `5.0 fps, 256×144 UYVY — no viewer`（测试源，不是真摄像头） |

> 这两条对 App 很重要：**`loop –` 和 `health degraded` 在「没接舵机」时是正常的**，UI 不能把它渲染成
> 「连接失败」；`health.imu.ready` 已经是 true，说明身部 IMU 通路是好的。

## 3. 探针结果（Windows / Chromium 150，同一局域网）

时间轴（从点击「运行探针」算，单位 ms）：

| at_ms | 步骤 | 说明 |
|---|---|---|
| 479 | `ws-open` | `ws://192.168.0.9:8443` |
| 573 | `welcome` | 服务端先开口 |
| 617 | `list` | 1 个 producer，`meta` 已带 `name` / `release` / `api_version` |
| 658 | `session-started` | 拿到 `sessionId` |
| 706 | `offer` + 编码 | **只有 `a=rtpmap:96 H264/90000`**，没有 VP8 |
| 708 | `track` | video track 到达 |
| 966 | `connected` | ICE/DTLS 完成，**255 ms** |
| 980 | `dc-open` | `control` 通道打开 |
| 1171 | `video-frames` | **151 ms 后解码出第 1 帧** |
| 2209 | 权限自检 | `system.authenticate` 被拒 |

首帧与 RPC（同一会话内）：

| 指标 | 值 |
|---|---|
| 编码 | `video/H264`（`profile-level-id=42e01f`，`packetization-mode=1`，来自页面 `getStats` 的 codecId） |
| 分辨率 / 帧率 | **256×144 @ 5 fps**（测试源尺寸；真摄像头未接） |
| 码率 | 约 170–270 kbps（页面读数；10 s 内 33.5 KB） |
| RTT | 6–10 ms（局域网） |
| DTLS | connected |
| `hello` | 10.4 ms → `api v41`、`daemon 0.17.2` |
| `system.info` | 11.9 ms |
| `robot.mode` | 3.6 ms → `walk` |
| `robot.health` | 3.4 ms |
| `robot.move(0,0,0)` | 2.6 ms → `accepted: true` |
| 全程 | **2.2 s** |

> 单消费者：同一条 `8443` 只服务一个 session。测试前必须先断开页面上的 `connect`，否则会撞上
> 「robot busy / session rejected」——App 里要按「接管前先断开」处理。

## 4. 与设计的对照（已核实）

| 设计里的说法 | 实测 |
|---|---|
| 视频只有 H.264，没有 VP8 备选 | ✅ offer 里只有 `H264/90000` |
| `net.connect` / `update.apply` / `system.authenticate` 在 WebRTC 上被拒 | ✅ 拒绝消息原样：`is not available over WebRTC` |
| `robot.move` 10 Hz 意图流可用 | ✅ 零速被接受 |
| 无摄像头板子显示测试图 | ✅ 256×144 测试源，`/frame` 正常出 PNG |
| 控制环没起来时 `health` 报 `degraded` | ✅ |
| App 版本门槛 31 | ✅ 机器人 41 |

## 5. 还差什么（M0 收尾）

| 待办 | 怎么做 | 通过标准 |
|---|---|---|
| **鸿蒙 ArkWeb 能力** | 见 [`../../HarmonyOS/probe/README.md`](../../HarmonyOS/probe/README.md)：把 `probe.html` 塞进 `Web` 组件，真机跑 | 视频「通」+ 控制「通」 |
| iOS 基线 | 见 [`../../iOS/probe/README.md`](../../iOS/probe/README.md)：Safari / WKWebView 打开同一页 | 同上（iPhone 上还需要本地网络授权） |
| 有舵机后的总线验收 | 接上 15 颗后重跑探针，`health.bus.missing` 应为空 | `bus 15/15`、`loop 50 Hz` |

**分支判定**：
- 鸿蒙探针 **PASS** → M2 直接在 ArkTS 的 `Web` 组件里跑同一套页面协议，先出能用的版本；
- 鸿蒙探针 **FAIL（视频或 datachannel 不通）** → 转「原生 WebRTC」实现 `Transport`，或启用设计文档 §9 的
  `POST /rpc` + JPEG 降级（那时才需要动机器人端）。

## 6. 复现

```powershell
# 机器人在线检查
foreach ($p in 8080,8443,22) { Test-NetConnection 192.168.0.9 -Port $p -InformationLevel Quiet }

# 打开探针（任何设备上都可以）
start "E:\Respository\Microduck\mobile_app\Common\probe\probe.html"
```

探针只做四件会被拒绝或零副作用的事：`hello`、`system.info`、`robot.mode`、`robot.health`、
`system.authenticate`（预期被拒）、`robot.move` **零速**。它不会让机器人动。

## 2026-12-10 复查（新板子 duck-4feb）

板子已换成 Radxa Zero 3W，域名意义上的同一台鸭子在 `192.168.3.182`（Armbian、固件 `0.17.2 rev e8800ad`、
API 41）。旧的 `192.168.0.9` 那一组数字只作历史记录，下面是现在的：

| 项 | 值 |
|---|---|
| 信令 + ICE | `welcome → list → startSession → sessionStarted → offer/answer → ice` 全通；机器人给出 6 host + 3 srflx 候选，`pc=connected` |
| 控制通道 | 机器人主动建 `control`，`readyState=open` |
| `robot.health` | `healthy:true`、100 %、8.31 V、50.09 Hz、`missed:1`、IMU ready、电机 20 °C、CPU 43 °C |
| `system.info` / `robot.mode` | `duck-4feb` / `80785dacabe2a820`；`walk` |
| `hello` | ❌ `Updater is not answering: No such file or directory` —— `updaterd` 没运行，BLE 和 WebRTC 同样失败 |

复现（无 Android 设备时验证 App 的信令序列）：

```powershell
pip install aiortc
python E:\Work\Microduck_github\microduck_app\Common\probe\duck_webrtc_probe.py 192.168.3.182
```

它只读：`hello`、`robot.health`、`system.info`、`robot.mode`，不发驾驶也不发技能。

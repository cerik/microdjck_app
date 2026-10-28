# 设计：Microduck 手机 App（iOS + HarmonyOS NEXT）

> 决策记录，不是操作手册。相关文档：
> [`ui-spec.md`](ui-spec.md)（一致性 + 横竖屏）、[`tech-options.md`](tech-options.md)（方案对比）、
> [`ble-provisioning.md`](ble-provisioning.md)（BLE 配网）、
> [`m0-report.md`](m0-report.md)（实测）、可点原型
> [`../prototype/microduck-drive-prototype.html`](../prototype/microduck-drive-prototype.html)。

## 1. 前提

原生双端（Swift / ArkTS），**传输沿用机器人端现状，不改 `microduck/`**。因此 App 的能力边界
完全由两张权限表决定：`mediad/src/route.rs` 的 `permits()`（WebRTC 侧）与
`btd/src/route.rs` 的 `permits()`（BLE 侧）。两者互补——**配网只在 BLE，驾驶只在 WebRTC**。

> ⚠️ 本机实测（2026-10-28）：`btd` **未安装**（`Unit btd.service could not be found`，
> 二进制不在 `/opt/robot/daemon/current/bin`）。BLE 配网的代码是现成的，**部署这一步还没做**。
> 详见 [`ble-provisioning.md`](ble-provisioning.md) §1、§7。

## 2. 传输分层

```text
        ┌──────────────────────────────────────────────┐
        │   Transport（两端各一份实现，行为必须一致）      │
        │   connect() · call(method, params)            │
        │   onVideoFrame() · onChannelState()           │
        └──────┬───────────────┬───────────────┬───────┘
               │               │               │
          A: WebRTC       B: HTTP-RPC      C: 快照
       （现在就有）    （需改机器人端·待定）   （现在就有）
```

| 层 | 能力 | 触发条件 | 机器人端改动 |
|---|---|---|---|
| **A WebRTC** | H.264 视频 + 10 Hz 驾驶 + 全部 `permits=true` 的调用 | 默认 | 无 |
| **B HTTP-RPC** | 控制全功能，视频退化为 5 fps JPEG | A 失败，或用户手动省流 | **需要**：`POST /rpc`（复用白名单 + Bearer）、`/frame?fmt=jpeg` —— **待定，未采纳** |
| **C 快照** | 只能看 | 只有 8080 可达 | 无（`/frame` 已存在） |

**降级规则（写死，不许笼统报错）**

| 触发 | 动作 | 文案 |
|---|---|---|
| 8443 TCP 不通 | 直接 C，或停在失败页 | 「信令端口未响应（8443）」+ 说明「8080 通只代表网页端口通」 |
| datachannel 5 s 无 pong | 重建一次，仍失败转 C | 「控制通道未建立」 |
| 视频 track 到位但 10 s 无关键帧 | 保持控制，标记视频故障 | 「解码失败」+ 提示换端/换浏览器（页面无 VP8 备选） |
| 链路断开 | 什么都不做（机器人 deadman 500 ms 已停） | 「链路断开 · 机器人已自行停止」 |

## 3. 屏幕 ↔ 协议

> **BLE 那一列不是补充，是首启的唯一入口**：新机没有网络，`net.connect` 在 WebRTC 上被
> `mediad/src/route.rs` 拒绝，只在 BLE 上放行。完整流程见 [`ble-provisioning.md`](ble-provisioning.md)。

| 屏幕 | 调用 | 传输 |
|---|---|---|
| 我的机器人 | mDNS 浏览、BLE 扫描（广告带 IPv4）、`system.info` | BLE / A / C |
| 首启 / 配网 | `system.authenticate`、`net.scan`、`net.connect`、`net.forget`、`net.status` | **仅 BLE** |
| 连接 | `hello` + 版本握手（`API_VERSION`） | A |
| **驾驶** | `robot.move`（10 Hz）、`robot.look`、`robot.head`、`robot.stop`、`robot.subscribe` | **仅 A** |
| 站起来 / 放下 | `robot.init`、`robot.enable`、`robot.relax`、`robot.rest`、`robot.rebootMotors` | A |
| 技能 | `robot.skills`、`robot.do`、`robot.sound` | A |
| 健康 | `robot.health`、`robot.mode`（1 Hz） | A |
| 策略 | `robot.policies`、`robot.loadPolicy`、`robot.reloadPolicies` | A |
| 日志 / 更新（只读） | `system.logs`、`update.check/status/log/listInstalled` | A |
| 设置（只读） | `system.info`、`net.status`、`net.scan`、`system.setName`、`system.reboot` | A |
| OTA 执行 | `update.apply/rollback/select` | **仅 BLE** |

设置页里这两项**必须是锁状态并写明原因**，不能是灰色不可点的哑按钮：
`更换 Wi-Fi 🔒 需要蓝牙`、`应用更新 🔒 需要蓝牙` —— 但**首启时它们就是主流程**（见 §4 的
`ble_*` 前缀），锁只出现在「已经配好、正通过 WebRTC 驾驶」的会话里。

## 4. 连接状态机

```text
（首启，仅有蓝牙）ble_scanning → ble_connecting → ble_bonding → ble_authenticating
                                        │                            │
                                        └── wrong_pin ───────────────┘（3 次关会话）
                                                                     ▼
                                                    provisioning（net.scan/connect/status）
                                                                     ▼
（之后，有网络）discover ──pick──▶ wifi ──▶ signaling(8443) ──▶ negotiating(SDP/ICE)
                     │            │                    │
                     │            └──fail──▶ failed ──┴─▶ datachannel ──▶ driving
                     └──fail──▶ failed                          │
                                                                 ├─ link lost ──▶ reconnecting(3 s)
                                                                 └─ video only ──▶ degraded
```

- 配网成功后**主动断开 BLE**：驾驶不需要它，留着只是耗电与占住唯一的连接槽。
- `degraded`（快照）→ 摇杆 disabled，横幅说明「控制需要 8443」。
- `reconnecting` 期间**不要**假装还在驾驶：摇杆清零、显示机器人已停。
- 版本不匹配：新 App 连旧机器人只提示不拒绝（daemon 的规则）；旧 App 连新机器人正常。

## 5. 交互规范

| 项 | 规则 |
|---|---|
| 连上到能开 | ≤ 3 次点击：选机器人 → 自动 connect → 「站起来」 |
| 驾驶页 | 左摇杆移动、右摇杆自转；`pointer capture`，抬手回中；横屏视频满屏 |
| 常驻按钮 | STOP、站起来/放下、技能 —— 三个，不再多 |
| 状态可见性 | 通道 / 视频 / 健康三类状态**永远可见**（胶囊 + 黄条） |
| 无摄像头 | 显示「无摄像头 · 测试图」，不当作故障（你现在的板子 `[media] source="test"`） |
| 未站稳 | 黄条 `robot.move 会被拒绝（not home yet）`，摇杆不可用 |
| 缺席关节 | 黄条 + 健康页列 ID（10–14 右腿 / 20–24 左腿 / 30–34 颈头嘴） |
| 断链 | **不重连动画刷屏**；倒计时 3 s 自动重连，期间摇杆禁用 |

## 6. 视觉 token（两端共用）

| token | 值 | 用途 |
|---|---|---|
| `bg` | `#0B0F14` | 页面底 |
| `surface` | `#151A20` / 悬停 `#1B222B` | 卡片、按钮 |
| `stroke` | `rgba(255,255,255,.09)` | 描边 |
| `accent` | `#FFC53D` | 主操作、选中、标注 |
| `ok` / `warn` / `bad` | `#3DDC84` / `#FFB020` / `#FF5F57` | 通道、降级、故障 |
| `text` / `dim` | `#EEF2F6` / `#93A0AE` | 正文/次要 |
| 圆角 | 卡片 18、按钮 14、胶囊 999 | |
| 字号 | 标题 19、正文 13、胶囊 11、标注 9.5 | |
| 安全区 | `viewport-fit=cover` + 系统 inset | 两端都套 |

## 7. 验收（缺一不可）

1. 冷启动 → 选机器人 → 能开：≤ 3 次点击。
2. 关 App / 断 Wi-Fi：机器人 0.5 s 内停；App 显示「已自行停止」，不是「连接失败」。
3. 8443 被挡：给出「信令端口未响应」+ 只能看模式，可切。
4. 无摄像头板子：测试图状态，摇杆可用。
5. 缺 2 颗舵机：`bus 13/15` + 健康页列出 ID。
6. 未站稳点技能：`robot.do — not home yet`（原样透出，不翻译）。
7. 横屏单手握持可完成「前进 + 转向 + 停」。
8. 热点直连 `10.42.0.1`：不依赖 mDNS 也能用。
9. 版本握手：App 连低于 `API_VERSION` 的机器人只提示。

## 8. 风险

| 风险 | 对策 |
|---|---|
| 鸿蒙 WebRTC / H.264 / datachannel 未验证 | M0 探针先测；不成立则启用 B 层（同时给 iOS 当降级） |
| `mediad` 不鉴权（PIN 共享 `000000`） | 只限私有网段；B 层必须带 Bearer；不做公网映射 |
| 机器端无摄像头（Orange Pi 版） | UI 按「无摄像头」设计，别做成故障态 |
| BLE 配网要写两遍（Swift + ArkTS） | 放 M3，v1 用板子热点/SSH 兜底 |
| 官方 App 私有 | 只借鉴 [`docs/design/mobile-app.md`](../../../microduck/docs/design/mobile-app.md) 的决策 |

## 9. 待定（需要拍板才动机器人端）

- `POST /rpc`（Bearer + 复用 `route.rs` 白名单）是否要做：解决鸿蒙 WebRTC 不确定性与 iOS 降级。
- `/frame` 增加 `fmt=jpeg&quality=&maxw=`：PNG 现在偏大，快照模式体验受限。
- `mediad` 打包进 release 的 `staged/`：否则 `update apply` 后遥控静默消失。

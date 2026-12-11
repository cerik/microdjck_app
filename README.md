# Microduck 手机 App

iOS + HarmonyOS NEXT + Android 的遥控 App。**本目录是 App 的全部产出，不改动 [`../microduck`](../microduck) 工程**
（机器人端今天就能用：8080 页面/快照 + 8443 WebRTC；BLE 侧需按 [`bring-up-from-scratch.md`](Common/docs/bring-up-from-scratch.md) 装 `btd`）。

## 目录约定

| 目录 | 放什么 | 不放什么 |
|---|---|---|
| [`Common/`](Common) | 平台无关：设计文档、UI 原型、探针、协议映射、验收用例、视觉 token 源、部署与补丁 | 任何 Swift / ArkTS 代码 |
| [`iOS/`](iOS) | Swift 工程、Xcode 配置、签名与 TestFlight 说明；`DesignTokens.swift` 由脚本生成 | 可在两端复用的内容 |
| [`HarmonyOS/`](HarmonyOS) | ArkTS 工程、DevEco 配置、AGC 签名与上架说明；`DesignTokens.ets` 由脚本生成 | 同上 |
| [`Android/`](Android) | Kotlin + Jetpack Compose 工程；`DesignTokens.kt` 由脚本生成；首个只读状态/视频里程碑 | 可在三端复用的内容 |
| [`mockups/`](mockups) | 视觉稿 v1：整板 PNG、七张单屏 PNG、可离线打开的单文件 HTML | 任何 Swift / ArkTS / Kotlin 代码 |
| [`scripts/`](scripts) | `gen-tokens.py`（token 唯一来源的生成器，`--check` 供 CI 用） | 业务逻辑 |

> **改颜色/圆角/字号只改 [`Common/docs/ui-tokens.json`](Common/docs/ui-tokens.json)**，然后
> `python scripts/gen-tokens.py`。手改两端的 `DesignTokens.*` 会被 `--check` 判为 stale。

## 四条硬约束（来自机器人端代码，不是设计选择）

1. **对外只有两个面**：`8080` 的 HTML 页面与 `/frame` 快照，`8443` 的 WebRTC 信令与 datachannel。
   HTTP 侧**没有 JSON-RPC** —— 出处 [`mediad/src/web.rs`](../microduck/mediad/src/web.rs)（只有 `/` 与 `/frame`）。
2. **datachannel 的权限表**允许驾驶、`robot.init/enable/relax/rebootMotors/stop`、`health`、`skills/policies`、
   `system.*`、`net.status/scan`、`update.check/status/log`；**拒绝** `net.connect/forget`、`update.apply/rollback/select`、
   `system.authenticate`、配对 PIN —— 出处 [`mediad/src/route.rs`](../microduck/mediad/src/route.rs)。
3. **BLE 侧是另一张权限表**（[`btd/src/route.rs`](../microduck/btd/src/route.rs)）：`net.connect/forget/scan/status`、
   `system.authenticate`、`update.*`、`robot.init/enable/do/health` 放行；**驾驶类全部拒绝**。
   即「配网与更新只能 BLE，驾驶只能 WebRTC」，两者不是备选关系。
4. **Tauri 2 没有鸿蒙后端**；鸿蒙 NEXT 只能 ArkTS 原生，或 ArkWeb 承载 Web。官方 App
   （`pollen-robotics/microduck-app`，**私有仓库**）是 Tauri 2 + React 19 + `tauri-plugin-blec`，
   只覆盖 iOS/Android，**代码不可得，只能借鉴其设计**（[`docs/design/mobile-app.md`](../microduck/docs/design/mobile-app.md)）。

## 现在有什么

- **从零开始的操作手册**：[`Common/docs/bring-up-from-scratch.md`](Common/docs/bring-up-from-scratch.md)
  —— 全新 Orange Pi Zero 3W → 手机能配网、能驾驶，含 `btd` 编译/安装/配对补丁/重启持久化/排障。
- **M0 探针（可点）**：[`Common/probe/probe.html`](Common/probe/probe.html)
  —— 打开 → 填机器人 IP → 3 秒出结论（视频 / 控制 / H.264 / WebRTC API）。实测 PASS，见
  [`Common/docs/m0-report.md`](Common/docs/m0-report.md)。
- **BLE 探针（命令行）**：[`Common/probe/duck_ble_probe.py`](Common/probe/duck_ble_probe.py)
  —— 扫描 → 广播 IP → 连接 → 认证 → `net.scan`/`net.status`。实测通，见
  [`Common/docs/m0.5-ble-report.md`](Common/docs/m0.5-ble-report.md)。
- **WebRTC 探针（命令行）**：[`Common/probe/duck_webrtc_probe.py`](Common/probe/duck_webrtc_probe.py)
  —— 用 App 同一套信令序列连 8443，只读 `hello`/`robot.health`/`system.info`/`robot.mode`；
  没有 Android 设备时用它验证 App 的传输层。实测通（`hello` 因 `updaterd` 未运行而失败）。
- **配对探针（两端，手机跑）**：[`iOS/probe/bond/`](iOS/probe/bond/)、[`HarmonyOS/probe/bond/`](HarmonyOS/probe/bond/)
  —— 只回答「手机能不能 bond + 能不能读写加密特征」。判定见 [`Common/docs/bond-check.md`](Common/docs/bond-check.md)。
- **UI 原型（可点）**：[`Common/prototype/microduck-drive-prototype.html`](Common/prototype/microduck-drive-prototype.html)
  —— 含连接失败、快照降级、缺舵机、掉线 deadman、技能被拒、横屏、协议标注。
- **视觉稿 v1（先看这个）**：[`mockups/microduck-app-mockup.png`](mockups/microduck-app-mockup.png)
  —— 七块屏的整板效果图；单屏在 [`mockups/screens/`](mockups/screens)，可编辑源是
  [`mockups/microduck-app-mockup.html`](mockups/microduck-app-mockup.html)。
- **Android 首个里程碑**：[`Android/`](Android) —— Kotlin + Compose 工程，`assembleDebug` 通过；
  只读连接 `192.168.3.182:8443`，接收 WebRTC 视频与 `robot.health`，不发 `robot.move/stop/do`。
  协议已用同一序列的无头客户端在真机上跑通（见 [`Android/README.md`](Android/README.md)）。
- **机器人侧就绪**：部署套件在 [`../microduck_build/radxa/deploy/`](../microduck_build/radxa/deploy/README.md)，
  `./deploy.sh --app` 一条命令把 8443、`hello`、BLE 配对、NetworkManager 全部配好，
  交接信息写在板子的 `/etc/robot/app.txt`。

### 文档（顺序即阅读顺序）

| 文件 | 一句话 |
|---|---|
| [`Common/docs/decisions.md`](Common/docs/decisions.md) | **已定的四件事**（先看这个） |
| [`Common/docs/bring-up-from-scratch.md`](Common/docs/bring-up-from-scratch.md) | **从全新板子到当前状态的完整步骤** |
| [`Common/docs/tech-options.md`](Common/docs/tech-options.md) | 五个技术方案的对比与推荐 |
| [`Common/docs/ui-spec.md`](Common/docs/ui-spec.md) | 两端 UI 一致性怎么保证 + 横竖屏评估 |
| [`Common/docs/ui-tokens.json`](Common/docs/ui-tokens.json) | 视觉 token 唯一来源 |
| [`Common/docs/design.md`](Common/docs/design.md) | 架构、传输分层、屏幕↔协议、状态机、验收 |
| [`Common/docs/ble-provisioning.md`](Common/docs/ble-provisioning.md) | BLE 配网：能力、三个流程、缺什么 |
| [`Common/docs/m0.5-ble-report.md`](Common/docs/m0.5-ble-report.md) | **BLE 实测**：`btd` 部署、配对根因与修复 |
| [`Common/docs/bond-check.md`](Common/docs/bond-check.md) | **配对验证**：判定流程与兜底 |
| [`Common/docs/m0-report.md`](Common/docs/m0-report.md) | WebRTC 基线与机器人事实 |
| [`Common/docs/evidence/`](Common/docs/evidence) | HCI 级抓包证据（配对失败/成功） |
| [`Common/patches/`](Common/patches) | `btd` 配对补丁（可评审，未落进 `microduck/`） |
| [`Common/deploy/`](Common/deploy) | `btd` 安装 runbook 与两个 systemd drop-in |

## 两条传输，各管一段

| | BLE（`btd`） | WebRTC（`mediad` 8443） |
|---|---|---|
| 配网 `net.connect` / `net.scan` | ✅ **唯一入口** | ❌ 被拒 |
| OTA `update.apply` | ✅ | ❌ |
| 驾驶 `robot.move` / `robot.stop` | ❌ | ✅ **唯一入口** |
| 视频 | ❌（BLE 传不了） | ✅ H.264 |
| 扫描即得 IP | ✅（广播里 4 字节 IPv4） | 需要先连上 |

**新机首启只有蓝牙可用**，所以配网必须在 BLE 上完成；配完断 BLE，切 WebRTC 驾驶。

## 里程碑

| | 内容 | 状态 |
|---|---|---|
| M0 | 设计 + UI 原型 + WebRTC 探针 + Windows 基线 | ✅ |
| M0.5 | **BLE**：板上编译安装 `btd`、PIN、`--require-pairing`、**手机配对** | ✅（[报告](Common/docs/m0.5-ble-report.md)）；重启持久化待新卡验证（[§12.5](Common/docs/bring-up-from-scratch.md)） |
| M1 | iOS 壳 + 发现/BLE 配网 + 驾驶 → TestFlight | ⏸ **暂停**（等机器人系统稳定） |
| M2 | 鸿蒙 ArkTS 壳 + 同一套 spec → AGC 内测 | ⏸ **暂停**（DevEco 已装，探针未跑） |
| M3 | 机器人端 `net.hotspot`（AP 模式，恢复用） | ⏸ 本期不做（决定 3） |
| M4 | 打磨：多机、截图回归、录像、崩溃上报 | ⬜ |

## 机器人当前状态（2026-12-11，duck-4feb / 192.168.3.182）

| 项 | 值 |
|---|---|
| 固件 | `0.17.2 rev e8800ad`，API 41；`robot.health` 正常（50 Hz、IMU ready、100%、8.3 V） |
| WebRTC | 8443 信令 + datachannel + 视频轨可用；`hello/robot.health/system.info/robot.mode` 全部通过 |
| 部署方式 | `microduck_build/radxa/deploy` → `./deploy.sh --app`（见 [kit README](../microduck_build/radxa/deploy/README.md)） |
| `btd` | **active，且要求配对**（`--require-pairing`）；未配对的电脑连 GATT 被拒 |
| 广播 IPv4 | `192.168.3.182`（不再是 `0.0.0.0`：`configd` 现在有 NetworkManager 可用） |
| wifi | NetworkManager 接管 `wlan0`（`robot-wifi`），`net.scan`/`net.connect` 可用 |
| `updaterd` | active（`trusted_keys` 与 `updater.toml` 由部署包装上），所以 `hello` 能回答 |
| 交接信息 | `/etc/robot/app.txt`：name / serial / address / webrtc / ble / pin |
| PIN | `000000`（**出厂默认 = 公开**，出货前每台 `robotctl system set-pin` 换掉） |
| 已知风险 | BD 地址 `10:11:12:13:14:15` 全批相同；MITM 标志为名义（无屏设备的固有限制） |

## 规则

- 任何「为了 App 改机器人端」的想法（例如加 `POST /rpc`、JPEG 流），**先写进 `Common/docs/design.md` 的「待定」**，
  不要在 `microduck/` 里动手；确认后再单独提。
- 平台的权限、签名、上架备注写各自的 README，不写进 Common。
- **不要在这块板子上直接跑 `cargo build`**（写 1–2 GB，老卡吃不消）；交叉编译或用高耐久卡，见 bring-up §8.1。

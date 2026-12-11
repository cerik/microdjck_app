# HarmonyOS NEXT 端（真机可跑）

网页承载 + 原生补口子：**界面与传输在 ArkWeb 里（`entry/src/main/resources/rawfile/app/`），
BLE / 转屏 / 常亮在原生侧（`entry/src/main/ets/`）**。

选这条路的依据不是偏好，是 M0 探针的实测结论：这台机器（HUAWEI Mate 80 Pro，HarmonyOS 7.0.0.111，
ArkWeb 7.0.0.111）上 `RTCPeerConnection` 能连机器人 `8443`，**H.264 视频解码通、datachannel 通、
`hello` / `robot.health` 有应答**；而 ArkTS 没有可用的 WebRTC 库。探针页面本体在
`entry/src/main/resources/rawfile/probe.html`。

## 现在的样子

七块屏与 [`../mockups/README.md`](../mockups/README.md) 的编号一一对应，数值来自
[`../Common/docs/ui-tokens.json`](../Common/docs/ui-tokens.json)：

| # | 屏 | 传输 | 状态 |
|---|---|---|---|
| 01 | 发现 · 我的机器人 | BLE 广播 + 手动 IP | 可用（广播里直接读 IPv4） |
| 02 | 首启 · BLE 配网 | 仅 BLE | **只到「找到机器人」**，见下面的已知问题 |
| 03 | 驾驶 · 横屏 | WebRTC 8443 | 可用（H.264 + 10 Hz `robot.move` + 站立/驱动/放松 + STOP） |
| 04 | 健康 | WebRTC | 可用（15 关节、电池、温度、控制环、IMU） |
| 05 | 技能 / 策略槽位 | WebRTC | 可用（`robot.skills`、`robot.policies` 只读） |
| 06 | 设置 | WebRTC | 可用（SSID/信号、真实版本号、诊断、日志、重启） |
| 07 | 连接失败 / 快照降级 | 8080 `/frame` | 可用（四步连接链逐步标出停在哪） |

真机实测（`192.168.3.182` / 0.24.1 / API 73）：`bus 15/15`、`8.31 V`、`55 °C`、
`256×144 · 5 fps · H264 · 15 ms`、`rtt 32 ms`、`channel ok`。
这台板子没有摄像头，`[media] source="test"`，视频是测试图，**这不是故障**。

## 构建 / 安装 / 自测（全部命令行）

```powershell
# 一键：hvigor 构建 → hdc 安装 → 启动 → 把 ArkWeb 的 DevTools 端口转发到本机 9222
powershell -File tools\build-install.ps1

# 然后在真机上驱动真实页面（点击 / 取值 / 截图），不需要人来点
python tools\duck_cdp.py --seq "eval:document.body.dataset.view|click:#btnConnect|wait:8000|shot:drive.png"
```

- `tools/build-install.ps1`：`hvigorw assembleHap` + `hdc install` + `aa start` + `hdc fport`。
  调试 socket 名字带进程号（`@webview_devtools_remote_<pid>`），每次重启都会变，脚本会先删旧转发再加新的。
- `tools/duck_cdp.py`：CDP 客户端，`--seq` 一次连接跑完一串动作（`eval` / `click` / `fill` / `wait` / `shot`）。
  依赖 `pip install websocket-client`。
- `tools/make-icons.py`：生成应用图标（`AppScope/.../app_icon.png` 1024、`entry/.../icon.png` 512）。
  颜色取自 `ui-tokens.json` 的 `accent`，所以改主题时不用再找一张图去手动改色。
  **不要自己在图里画圆角**——桌面会按系统形状裁切，画两层圆角就露馅了。
- 为什么不用 `uitest uiInput` 点页面：它注入的点击进不到 ArkWeb（系统弹窗倒是能点，
  坐标要用**物理像素**，例如屏幕 1280×2832 时截图坐标 ×1.54）。

DevTools 开关在 [`entry/src/main/ets/pages/Index.ets`](entry/src/main/ets/pages/Index.ets) 的
`setWebDebuggingAccess(true)`。**发布前必须改成 false**：开着它，任何能执行 `hdc` 的人都能读到页面内容。

## 已知问题

### 1. BLE 在 HarmonyOS 上只走到「连上」，服务发现失败（2900099）

| 环节 | 结果 | 证据 |
|---|---|---|
| 扫描 + 广播解析 | ✅ | 拿到 `duck-4feb` / `192.168.3.182` / `-36 dBm`，UUID 与厂商数据都对 |
| GATT 连接 | ✅（需保持扫描） | `state=1 → state=2`，`mtu=517` |
| **服务发现** | ❌ | `getServices()` 与 `getServices(cb)` 都失败：`2900099 Operation failed`，表是空的 |

已经排除/确认过的：

- **必须保持扫描再连**。HarmonyOS 把「这是随机地址」放在扫描缓存里，扫描一停就按 public 去连，
  HCI 侧连事件都没有，`state` 永远停在 CONNECTING。现在的做法是连接期间保持扫描、连上再停
  （`BleCentral.connect` 里的 `startScanRaw` + `endWarmScan`）。
- **不是机器人不响应**：同一时刻用 Windows/bleak 连同一台机器人，能枚举出完整服务表；
  机器人侧 `hcitool con` 能看到链路且是 `AUTH ENCRYPT`。
- **不是地址类型**：连随机地址（`A4:19:…`）和连公共地址（`7C:E7:…`）失败方式一样。
- **不是权限**：`ACCESS_BLUETOOTH` 已用 `atm perm -g` 授予，扫描正常（未授予时是 `201 Permission denied`）。

### 2. 更正：之前那条「btd 卡住不广播」的结论是错的

2026-12-11 我先写过「`btd` 重启后进程在、日志停在启动、广告不再发」，**这条不成立**，证据有两条：

- `btmgmt info` 的 `current settings` 里没有 `advertising`，**不能用来判断机器人有没有在广播**：
  BlueZ 走 `LEAdvertisingManager1`（D-Bus）注册广播时不置这个 MGMT 标志。实测同一时刻
  手机能扫到、能连上、ATT 发现也跑完了，`btmgmt info` 照样不显示 `advertising`。
- 「日志停在启动」是我查错了：`journalctl --since "-100 min"`（带空格）会解析失败并回空，
  换成 `--since "30 min ago"` 立刻能看到 `serving BLE adapter` / `GATT application registered`。

真正让「扫描到 0 台」的原因是**运行时权限没授予**：`ACCESS_BLUETOOTH` 是 user_grant，
未授予时 `bluetooth_service` 打的是

```text
check ACCESS_BLUETOOTH permission failed → StartScan failed
```

而 App 侧只能看到「扫描完成 · 0 台」。所以扫不到时先看这一行，再怀疑机器人。


因此配网页现在提供**逃生路径**：广播里本来就带着机器人的 IPv4，选中设备后可以直接
「用 192.168.3.x 连接（跳过蓝牙）」，驾驶 / 健康 / 技能 / 设置都不受影响。

## 原生侧结构

| 文件 | 作用 |
|---|---|
| [`entry/src/main/ets/pages/Index.ets`](entry/src/main/ets/pages/Index.ets) | `Web` 组件 + `javaScriptProxy`（`DuckNative`）+ 调试开关 |
| [`entry/src/main/ets/common/HostApi.ets`](entry/src/main/ets/common/HostApi.ets) | 桥：`appInfo` / `setOrientation` / `setKeepScreenOn` / `bleState` / `bleScan` / `bleConnect` / `bleCall` / `bleDisconnect` |
| [`entry/src/main/ets/common/BleCentral.ets`](entry/src/main/ets/common/BleCentral.ets) | GATT 客户端、NDJSON 分帧、MTU 切块写、按请求号回填 |

**桥为什么是「请求号 + 回调」而不是 Promise**：`javaScriptProxy` 的 `asyncMethodList` 在这台机器的
ArkWeb（26.0.0）上不把返回值包成 Promise——实测 `typeof DuckNative.bleScan(50)` 是 `number`。
现在的写法是 JS 递一个请求号，原生干完活 `runJavaScript` 调 `window.__duckResolve(id, json)`；
另外，**调用时必须带着 `DuckNative` 当 receiver**（`DuckNative[name](...)`），
把方法摘下来再调会报 `bridge method can't be invoked on a non-injected object`。

## 网页侧结构

| 文件 | 作用 |
|---|---|
| `rawfile/app/index.html` | 七块屏的静态结构 + 图标 sprite |
| `rawfile/app/app.css` | 全部样式（数值来自 `ui-tokens.json`） |
| `rawfile/app/core.js` | `Link`（WebRTC 信令 + datachannel JSON-RPC）、`Snapshot`、`Ble`、`parseHealth` |
| `rawfile/app/app.js` | 视图切换、摇杆、轮询、各屏渲染、配网流程 |

驾驶约定与网页控制台一致：按住摇杆 10 Hz 发 `robot.move`（`tell` 语义，不等回包），
抬手立刻补一次零速，STOP 发零速 + `robot.stop`；机器人自己还有 500 ms deadman。

**「站起来」只是手柄 Start 键的前一半**。`robot.move` 是无条件接受的 intent，所以
`enabled=false` 时它照样回 `accepted: true`，机器人却一步不走——这正是「推了没反应」的来源。
驾驶页因此按 `robot.policies` 的三态显示：

| `homed` / `enabled` | 顶栏按钮 | 摇杆 | 横幅 |
|---|---|---|---|
| 未站稳 | **站立**（`robot.init`） | 禁用 | `还没站稳：robot.move 会被拒绝（not home yet）` |
| 站稳、未驱动 | **驱动** ▶（`robot.enable {toggle:true}`） | 禁用 | `策略未启动：robot.move 会被接受却不会动` |
| 站稳、驱动中 | **暂停** ⏸（绿色，再按即停） | 可用 | — |

按钮文字统一两个字，状态差别靠图标（▶ / ⏸）和绿色底，不再用「开始驱动 / 停止驱动」这种四字标签。

`robot.enable` 一律用 `toggle: true`（附带 `on` 字段——它是必填，缺了会回
`missing field 'on'`），因为客户端自己记一份 on/off 会在 `robot.relax`、关机、任一端重启后漂移。
⚠️ 按钮（`robot.relax`，切断力矩、机器人软倒）带确认弹层，放在 STOP 左边。

`window.DuckDiag` 是留给现场排查的只读入口（`state()` / `raw(method)` / `trail()` / `bleScan()`），
不提供任何发命令的捷径。

## 不要做

- 不要为遥控走 BLE：`btd/src/route.rs` 明确拒绝驾驶类调用，且有测试钉死。
- 不要把 Tauri 当跨端方案：鸿蒙没有后端（官方 App 是 Tauri 2，其仓库私有）。
- 不要把 `setWebDebuggingAccess(true)` 带到发布包。

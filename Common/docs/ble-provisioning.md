# BLE 配网：能不能做、怎么做、缺什么

> 需求：新机拿到手没有任何网络，用户只能靠 BLE 把它配上网；并且要能选「连局域网」还是「开热点」，
> 还要能拿到它的 IP。
> **结论先说**：**能做，但机器人端现在缺 `btd`**（本机实测 `not-found`，二进制不在
> `/opt/robot/daemon/current/bin`）；而「开热点」**没有 API**，只有「加入别人」这一个方向。
> 详见 §2、§3。

## 1. 机器人端现状（2026-10-28 实测 `192.168.0.9`）

| 项 | 实测 | 含义 |
|---|---|---|
| 蓝牙控制器 | `hci0` **UP RUNNING**，HCI 5.4，roles `central` + `peripheral`，`SupportedInstances: 6` | 硬件与内核侧就绪 |
| BD 地址 | `10:11:12:13:14:15` | **BSP 占位地址，整批板子相同**（见 §6） |
| `btd` 服务 | `Unit btd.service could not be found` / `inactive` | **没装**，所以现在扫不到、连不上 |
| `/opt/robot/daemon/current/bin` | `configd mediad robotctl robotd sounds updaterd` | 六个二进制，没有 `btd` |
| `rfkill` | `sunxi-bt` / `bluetooth` soft blocked，`hci0` 未被 block | 不影响（BlueZ 用的是 `hci0`），但如果 btd 起不来先看这里 |
| Wi-Fi | `wlan0` `ZTE_DFF9A8` → `192.168.0.9`，`net.scan` 正常 | `configd` 的 `net.*` 这一层是好的 |
| 代码 | `btd` 在 Cargo workspace 内；`bluer 0.17.4` + `dbus/vendored`，注释写明「a full aarch64 release build links clean」 | **能编，只是没装** |

> 也就是说：**不是「做不到」，是「这一步还没部署」**。

## 2. BLE 能做什么（来自 `btd/src/route.rs` 的 `permits()`，不是猜的）

| 能力 | 调用 | BLE | WebRTC |
|---|---|---|---|
| 身份 / 版本 | `hello`、`system.info`、`system.services` | ✅ | ✅ |
| **认证（PIN）** | `system.authenticate` | ✅（`btd` 本地处理，不转发） | ❌ 明确拒绝 |
| 改名 | `system.setName` | ✅ | ✅ |
| 看网络 | `net.status`、`net.scan` | ✅ | ✅ |
| **换网络** | `net.connect`、`net.forget` | ✅ | ❌ |
| 日志 / 重启 | `system.logs`、`system.reboot` | ✅ | ✅ |
| **更新执行** | `update.apply/rollback/select` | ✅ | ❌（只能看状态） |
| 站起来 / 使能 / 重启舵机 / 进入休息 | `robot.init`、`robot.enable`、`robot.rebootMotors`、`robot.rest` | ✅ | ✅ |
| 技能 / 策略 | `robot.do`、`robot.sound`、`robot.skills`、`policy.*` | ✅ | ✅ |
| 健康 | `robot.health` | ✅ | ✅ |
| **驾驶** | `robot.move/head/look/pose/mouth`、`pad.input` | ❌ | ✅ |
| **停止 / 放松 / 模式 / 订阅** | `robot.stop`、`robot.relax`、`robot.mode`、`robot.subscribe` | ❌ | ✅ |
| 配对 PIN 读写 / 恢复出厂 | `system.pairingPin`、`setPairingPin`、`resetToGolden` | ❌ | ❌ |

两条推论，直接影响 App 的形态：

1. **BLE 天生就是「配置面」**，不是驾驶面。所以 BLE 只在「配网 / 首启 / 修砖 / 更新」时用，
   配完就断开，驾驶走 WebRTC —— 这也是设计文档 §1.2 的说法。
2. **你的需求（配 WLAN、拿 IP）恰好全在 ✅ 那一列**，唯一缺的是「开热点」（§3）。

## 3. 三个配网流程

### 3.1 流程 A：加入局域网（今天就能设计，代码已支持）

```text
扫描（不过滤 service，见 §5.1）
  └─ 广告里直接读到 name + IPv4（可能 0.0.0.0）
连接 → 读到加密/明文状态 → system.authenticate{pin}
  └─ net.scan                       → 列出 SSID（含 security / signal / saved）
  └─ net.connect{ssid, psk}         → 成功
  └─ 轮询 net.status（1 s × 15）     → state=connected，ip4=…
  └─ 用 http://<ip>:8080/frame 验活 → 200 + image/png
断开 BLE → 切 WebRTC
```

- **IP 不用问**：`btd` 每 5 s 把 `configd` 的地址写进广告（`btd/src/bluez.rs` 的 `ADV_POLL`），
  配网成功后最多 5 s，扫描结果里的 IP 就变成新的；同时 `net.status` 立刻就有。
- **失败要能说清**：密码错、SSID 不存在、DHCP 超时是三种不同错误，UI 不能都显示「连接失败」。

### 3.2 流程 B：手机开热点，让机器人连手机（**推荐，户外/演示首选**）

同 §3.1，只是 SSID/密码填手机自己的热点：

| 平台 | 用户要做什么 | App 要提示什么 |
|---|---|---|
| iOS | 设置 → 个人热点 → 打开「最大兼容性」（= 2.4 GHz） | **App 读不到本机热点 SSID/密码**，必须让用户手输；提示「名字默认是你的设备名」 |
| 鸿蒙 | 设置 → 个人热点 → 2.4 GHz 频段 | 同上 |

好处：

- **不需要机器人支持 AP 模式**，今天就能做；
- 手机本来就「在自己这个网里」，不用问路由器要地址；
- 户外无路由器的场景成立（比 AP 模式少一轮 DHCP 与 `shared` 转发配置）。

代价：iPhone 热点空闲一段时间会关；App 在配网成功后应立刻把 `http://<ip>:8080/frame` 探活，
失败就重试 `net.connect`。

### 3.3 流程 C：机器人自己开热点（**缺 API，需要改机器人端**）

现状：`duck-ipc-proto` 只有 `NetStatus` / `NetScan` / `NetConnect{ssid,psk}` / `NetForget{ssid}`，
**没有任何 AP 模式调用**；`configd` 的 `net.connect` 就是 `nmcli` 加入 STA。

而 [orangepi 文档 §9.1.3](../../../microduck/doc-cerik/orangepi-zero3w-adaptation.md) 已经有等价的手工命令
（`nmcli connection add type wifi … 802-11-wireless.mode ap … ipv4.method shared`，板子固定 `10.42.0.1`）。
把它变成 API 的工作量与契约：

```text
net.hotspot { ssid, psk }   → 建 AP profile（mode ap, band bg, ipv4.method shared）
                              成功 = 机器人 10.42.0.1，手机连之
net.hotspotStop             → down 掉，回到已保存的 STA
net.status                  → 需要一个 mode 字段（sta | ap），否则 App 分不清「连上了谁」
```

需要动的地方（都要改 `microduck/`，**你现在说的是「先不动」，所以这条列为 M3 待批**）：

| 文件 | 改动 | 规模 |
|---|---|---|
| `duck-ipc-proto/src/lib.rs` | 新增 `Call::NetHotspot` / `NetHotspotStop`，`NetStatusResult` 加 `mode` | ~80 行 + 测试 |
| `configd/src/main.rs` + `net` 模块 | 转发到 NetworkManager；psk 走现有 Redacted Debug | ~120 行 |
| `btd/src/route.rs` | 两个新调用加入 `permits()` ✅，并补进白名单测试 | ~20 行 |
| `mediad/src/route.rs` | 与 `net.connect` 一致：WebRTC 上**拒绝** | ~10 行 |
| `API_VERSION` | +1（App 的版本门槛逻辑已有） | — |

**为什么还是建议做**：流程 B 依赖手机热点正常；一旦用户手机热点被系统关掉、或机器人被配到一个
再也回不来的网络，**只有 AP 模式能把机器人救回来**（`net.forget` 只能删配置，不能凭空给地址）。

## 4. 设备发现与 IP（不需要连接那一步）

广告的构成（`duck-ble/src/adv.rs`）：

| 字段 | 内容 | 备注 |
|---|---|---|
| Flags + 128-bit Service UUID | `6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019` | **扫描时用它做判别**；`0xFFFF` 公司号不是身份标识 |
| Manufacturer data（company `0xFFFF`） | **4 字节 IPv4** | 无网时是 `0.0.0.0` 而不是缺字段；缺字段 = 老固件 |
| Scan response | Local Name（机器人名） | 名字由 `configd` 决定，`system.setName` 改 |
| Extended 孪生广告 | 4 字节 IP + `0x01` | 与 legacy 同名的第二份，用于绕过控制器对 CSA#2 的限制 |

所以「通过 BLE 获取 IP」是**零连接**的：扫描就能显示，字段缺失/为 0 还能区分「老固件」与「没联网」。

## 5. App 侧设计

### 5.1 扫描

- **不要按 service UUID 过滤**（`app-path-design.md` §3.3 实测：部分平台对带过滤的扫描会漏掉已 bond 的设备）；
  扫全部、自己按 `6f5d2a10-…` 判别，并**轮询**而不是 sleep 一次取快照。
- 去重：legacy 与 extended 是两条广播、两个随机地址、同名 —— 用 `0x01` 标记配对（`adv::is_extended`）。
- 列表项显示：名字、IP（或「未联网」）、信号强度、`已配对/新设备`。

### 5.2 连接与认证

```text
connect → 订阅 RPC 特征（write + notify 同一个 UUID 6f5d2a11-…）
       → hello{api_version}                （版本低于门槛只提示不拒绝）
       → system.authenticate{pin}
             ├─ ok            → 进入配网页
             ├─ wrong_pin     → 显示剩余次数（attempts_remaining）
             └─ 3 次失败      → 会话被关闭，必须重连（每次 BLE 连接 + bond 都有成本）
```

### 5.3 帧与 MTU

- NDJSON，**换行就是帧边界**，没有长度头（`framing.rs`）；
- 单次通知上限 `clamp(mtu - 3, 20, 512)`；**512 是特征值上限，不是 MTU−3**（517 MTU 会静默截断 2 字节）；
- 回复方向上限 64 KiB，请求方向 8 KiB；
- 实现要点：读到的字节先拼缓冲、再按 `\n` 切；**不要**假设一条通知就是一条消息。

### 5.4 状态机（接在 `design.md` §4 之前）

```text
ble_scanning → ble_connecting → ble_bonding → ble_authenticating → provisioning
                                                      │                  │
                                                      └─ wrong_pin ──────┤
                                                                         ├─ wifi_joining → wifi_joined → (断开 BLE) → WebRTC
                                                                         └─ wifi_failed（分三类原因）
```

### 5.5 平台实现

| 项 | iOS | HarmonyOS |
|---|---|---|
| API | `CoreBluetooth`：`CBCentralManager` / `CBPeripheral` | `@ohos.bluetooth.ble`：`startBLEScan` / `GattClientDevice` |
| 权限 | `NSBluetoothAlwaysUsageDescription` | `ohos.permission.ACCESS_BLUETOOTH`（按系统版本可能还要「附近设备」） |
| 特征读写 | `writeValue(_:for:type:.withResponse)` + `setNotifyValue` | `writeCharacteristicValue` + `on('BLECharacteristicChange')` |
| MTU | iOS 自己协商（实测常见 185 / 517），**不要主动要 517** | `getBLEMtuSize` 或按 20 起步 |
| 后台 | `bluetooth-central` 后台模式；但配网是一次性动作，**不需要常驻** | 不需要长时任务 |
| 已知坑 | 特征值 512 上限（§5.3）；bond 只在读加密特征时触发 | 扫描与连接的回调线程模型不同，注意切 UI 线程 |

两端可以共享的三份逻辑（先各自实现 + 同一组 fixture 对齐，后续再考虑编 Rust）：

1. 广告解析（4 字节 IP、`0x01` 扩展标记）；
2. NDJSON 分帧与重组（含 512 上限）；
3. 调用名与参数结构（`net.connect{ssid,psk}` 等，直接从 `duck-ipc-proto` 抄）。

## 6. 安全：上线前必须补的四件事

| # | 问题 | 现状 | 必须做的 |
|---|---|---|---|
| 1 | **链路是否加密** | `--require-pairing` **默认关闭**（`btd/src/main.rs`），此时特征读写不要求加密 → **Wi-Fi 密码与 PIN 明文过空口** | 量产必须开 `--require-pairing`；App 侧要能显示「链路未加密」 |
| 2 | **PIN** | 出厂 `000000`，公开在仓库里 | 逐台 `robotctl system set-pin`，贴机身标签；App 首次配对要求输入 |
| 3 | **BD 地址全同** | 所有板子 `10:11:12:13:14:15` | iOS 的 peripheral 标识由地址派生 ⇒ **两台机器人会互相覆盖**；逐台写唯一地址（或用「名字 + IP」做键并在 UI 上要求确认） |
| 4 | 爆破 | 三次错 PIN 关会话（好），但跨会话无全局限速 | 可接受（每次重连成本高）；不要放宽 |

> 第 1 条最容易被忽略：不开 `--require-pairing` 时，**BLE 配网 = 把公司 Wi-Fi 密码广播给房间里的
> 任何人**（只要他知道默认 PIN）。这一条不做，配网功能不该上线。

## 7. 机器人端待办（要你批才能动 `microduck/`）

| 优先级 | 事项 | 位置 | 估 |
|---|---|---|---|
| **P0** | 编译并安装 `btd`（`cargo board` 已支持 aarch64），systemd unit + `--require-pairing` | 部署，不改代码 | 0.5 天 |
| **P0** | 逐台设置 PIN 与（若可行）唯一 BD 地址 | 运维脚本 | 0.5 天 |
| P1 | `net.hotspot` / `net.hotspotStop` / `net.status.mode`（流程 C） | proto + configd + 两个 route.rs | 2–3 天 |
| P2 | `system.setName` 之后让广告立即刷新（现在是 5 s 轮询） | `btd/src/bluez.rs` | 0.5 天（不必做） |

## 8. 验收（缺一不可）

1. **全新板**（无 WiFi 配置）：只开蓝牙，App 能扫到、能认证、能列 SSID、能连上、能读到 IP。
2. 密码输错：报「密码错误」，不是「连接失败」，且剩余次数递减。
3. PIN 输错三次：会话关闭，重连后计数重置。
4. 配网成功后 **≤5 s**，扫描结果里的 IP 变成新地址。
5. 断网恢复：把机器人配到一个不存在的 SSID，用 BLE `net.connect` 改回来。
6. 两台机器人在同一房间：列表不串号（名字 + IP + 弱信号都正确）。
7. 开启 `--require-pairing` 后，未 bond 的手机写入被拒，UI 提示「先配对」。
8. 配网过程中拔掉机器人电源再上电：App 能重新扫到并继续。

## 9. 实测：HarmonyOS（ArkWeb）这一侧的边界

2026-12-11 在 HUAWEI Mate 80 Pro（HarmonyOS 7.0.0.111）+ 0.24.1 上实测，结论分两半：

| 环节 | 结果 | 备注 |
|---|---|---|
| 扫描 + 广播解析（名字 / IPv4 / RSSI） | ✅ | `startBLEScan([], options)` 回 `401 Invalid parameter`，必须带 `{ serviceUuid }` 过滤器 |
| GATT 连接 | ✅ 有条件 | **连接期间必须保持扫描**；扫描一停就按 public 地址去连，`state` 卡在 CONNECTING，机器人侧连 HCI 事件都没有 |
| 服务发现 `getServices()` | ❌ `2900099 Operation failed` | 同一时刻 Windows/bleak 能枚举出完整服务表；`hcitool con` 显示链路在、且是 `AUTH ENCRYPT` |
| `ACCESS_BLUETOOTH` | 需运行时申请 | 未授予时扫描回 `201 Permission denied`；`atm perm -g -i <tokenId> -p ohos.permission.ACCESS_BLUETOOTH` 可命令行授予（仅 debug 包） |

由此，**广播里的 IPv4 是 HarmonyOS 侧最可靠的那条信息**：扫到就能直接走 8443，所以 App 的
配网页保留「用这个 IP 连接（跳过蓝牙）」这条路。详细证据与复现见
[`../../HarmonyOS/README.md`](../../HarmonyOS/README.md) 的「已知问题」。

另外一条更正：我曾写过「`btd` 某次重启后会进程在、广告不再发」，**那条不成立**。
`btmgmt info` 的 `current settings` 里没有 `advertising` 并不能说明机器人没在广播
（BlueZ 走 `LEAdvertisingManager1` 时不置这个标志，实测同一时刻手机能扫到、能连上）；
「日志停在启动」也查错了：`journalctl --since "-100 min"`（带空格）会解析失败回空，
用 `--since "30 min ago"` 就能看到 `serving BLE adapter` / `GATT application registered`。

真正导致「扫描到 0 台」的是**运行时权限未授予**：`ACCESS_BLUETOOTH` 是 user_grant，
未授予时蓝栈打的是 `check ACCESS_BLUETOOTH permission failed → StartScan failed`，
App 侧只看到「0 台」。扫不到时先看这一行，再怀疑机器人。

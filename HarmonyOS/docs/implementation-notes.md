# 实现笔记（HarmonyOS 端）

> 这里放**会随实现变化**的技术细节。`README.md` 只描述这个工程是什么、怎么跑，
> 不写「为什么 ArkWeb 的 asyncMethodList 不返回 Promise」这类会过期的内容。
>
> 跨平台的部分（传输分层、状态机、协议）在
> [`../../Common/docs/design.md`](../../Common/docs/design.md)，不在这里重复。

## 1. 为什么是 ArkWeb 承载界面

不是偏好，是 M0 探针在这台机器上的实测结论（HUAWEI Mate 80 Pro，HarmonyOS 7.0.0.111）：
ArkWeb 能连机器人 `8443`，**H.264 解码通、datachannel 通、`hello` / `robot.health` 有应答**；
而 ArkTS 没有可用的 WebRTC 库。探针页面留在 `entry/src/main/resources/rawfile/probe.html`。

于是分工是：**界面与传输在网页里**（`rawfile/app/`），**ArkWeb 没有的能力在原生侧**
（`entry/src/main/ets/`）—— 只有三样：BLE、屏幕方向、常亮。

## 2. 能力桥（`DuckNative`）

`entry/src/main/ets/common/HostApi.ets` 通过 `javaScriptProxy` 暴露给网页。

### 2.1 桥是「请求号 + 回调」，不是 Promise

`javaScriptProxy` 的 `asyncMethodList` 在这台机器的 ArkWeb（26.0.0）上**不会**把返回值包成
Promise——实测 `typeof DuckNative.bleScan(50)` 是 `number`。所以异步方法统一是：

```text
JS:  const id = ++seq; DuckNative.bleScan(id, 6000);   // 立即返回
原生: 干完活 → controller.runJavaScript(`window.__duckResolve(${id}, ${json})`)
```

### 2.2 必须带 `DuckNative` 当 receiver

```ts
DuckNative[name](id, ...args);   // 对
const fn = DuckNative[name]; fn(id);   // 报 bridge method can't be invoked on a non-injected object
```

### 2.3 返回值形状

原生一律回 `{ok, error, data}` 的 JSON **字符串**，`data` 本身又是 JSON 文本。
拿到非字符串就直接报错，不要静默当成「没有结果」——曾经因此多查了一轮。

## 3. BLE 在 HarmonyOS 侧的边界

| 环节 | 结果 |
|---|---|
| 扫描 + 广播解析（名字 / IPv4 / RSSI） | ✅ 可用 |
| GATT 连接 | ✅ 可用，**但连接期间必须保持扫描**，且地址会变（见 3.2） |
| 服务发现 `getServices()` | ✅ 可用，**但必须等 2 s 再调**（见 3.3） |
| 读 / 订阅 RPC 特征 | ✅ 可用（btd 跑 `--insecure-no-pairing`；配对那条路断了，见 3.4） |
| `ACCESS_BLUETOOTH` | 需运行时申请；未授予时扫描回 `201 Permission denied` |

**2026-12-12 实测：蓝牙配网端到端通了。** 步骤：把板子的 WiFi profile 删掉（`nmcli con delete`），
板子广播 `0.0.0.0` → 手机 BLE 连上 → PIN 认证 → `net.scan` 列出 18 个网络 → 选 `HOME-HW`、
输密码 → `net.connect` 回 `配网成功 · 192.168.3.182`，板子上多了一个 `HOME-HW.nmconnection`。
在此之前这条路上有三个互不相干的坑，全都只有真机能发现。

### 3.1 必须保持扫描再连

鸿蒙把「这是随机地址」放在扫描缓存里。扫描一停就按 public 地址去连，`CONNECT_IND` 发给一个
没人拥有的地址，表现是 `state` 永远停在 CONNECTING，机器人侧连 HCI 事件都没有。
现在的做法：连接期间保持扫描、连上再停（`BleCentral.connect` 的 `startScanRaw` / `endWarmScan`）。

### 3.2 地址会变，变了要重扫（不是重试同一个地址）

btd **每结束一次会话就注销并重建 GATT 应用**，控制器随之给它一个新的随机地址：

```
09:44:40 BLE registration ended; registering again after the retry delay retry_in=5s
09:44:45 serving BLE bd_addr=...        ← 地址换了
```

手机侧看到的就是 `D4:C6:…` → `40:83:…` 这样的跳变。拿旧地址去 `connect()`：`state` 停在
CONNECTING 十秒超时，机器人侧连连接事件都没有。

所以 `connect()` 第一次失败后**重新扫一次、按名字找新地址**（`resolveFreshAddress`），
而不是拿同一个地址再试一遍。**更不能在这里 `pairDevice`** —— 那正是「配对框弹两次」的来源
（见 3.4）。

### 3.3 `getServices()` 要等 2 秒，且不能连着调

真机量出来的（`DuckDiag.bleProbe(deviceId)` 是这件事的自测入口，它会自己连、按
2/3/6/12/18 s 五轮取样再断开）：

| 调用的时机 | 结果 |
|---|---|
| 连上后立刻调（约 1 s） | `0` 个服务 |
| 紧接着再调一次 | `2900099 Operation failed` |
| 连上后**等 2 s** 再调，之后每隔 ≥2 s 再调 | **4 个服务，6–16 ms** |

原因：链路建立后鸿蒙自己会做一次发现，1~2 s 内完成并放进缓存。缓存还空着的时候调
`getServices()`，它立刻回空**并把发现重启**，紧接着的第二次调用就撞上这次重启。

ATT 层一直是正常的 —— `btmon` 里 duck 的服务明确在 `0x0023–0x0026` 回了
`UUID: Vendor specific (6f5d2a10-…)`。以前「服务发现 2900099 = 鸿蒙走不通」的结论是错的。

### 3.4 配对：本来就谈得成，是三处配置让「没人应答」

`btd` 的 RPC 特征是 `encrypt_read/encrypt_write`，连接一建立它就要加密链路，手机于是弹
「蓝牙配对请求」。曾经抓到的失败长这样（`btmon` 原文）：

```
SMP: Pairing Request   (phone: IO=KeyboardDisplay, MITM, SC)
SMP: Pairing Response  (duck:  IO=NoInputNoOutput, MITM, SC)
@ MGMT Event: User Confirmation Request  Confirm hint: 0x01
@ MGMT Command: User Confirmation NEGATIVE Reply        ← 1 ms 后
SMP: Pairing Failed    Reason: Numeric comparison failed (0x0c)
```

以前把这段读成「`btd` 的 agent 不会被调用，只能改 `btd` 并重编」——**错的**。真正的原因是
「我们测配对时，`btd` 正跑在不让它注册 agent 的模式里」：

1. `--insecure-no-pairing` 下 `btd` **不注册 agent、也不设 `Pairable`**；
2. bluetoothd 只从**默认 agent** 那里取 IO capability，没有 agent 就落回内核默认
   `DisplayYesNo` → 配对请求带 MITM → SMP 选 **numeric comparison** 而不是 just-works →
   bluetoothd 要 `RequestConfirmation`，**没人可问** → 那个 1 ms 的 `NEGATIVE` 是「缺席」；
3. 板子的 `/etc/bluetooth/main.conf` 里 `JustWorksRepairing` 还是注释掉的默认 `never`
   （`setup-board.sh` 那步从没在这块板子上跑过），而机器人侧还留着一条手机已经没有的旧 bond。

2026-12-12 实测：补上 `JustWorksRepairing = always`、删掉孤儿 bond、`btd` 用默认的
`--require-pairing` 启动，**同一台手机第一次就配对成功，只弹一次框**：

```
Error: Insufficient Encryption (0x0f)      ← 读加密特征被拒，配对就是从这里开始的
SMP: Pairing Request / Pairing Response
MGMT Command: User Confirmation Reply      ← 正面应答
Encryption Change: Enabled with AES-CCM, size 16
```

journal 里第一次出现 `btd::agent: authorizing phone bond before PIN check`。

对 App 的含义：

- **不要调 `pairDevice`**。第一次受保护读/写会自己触发配对，弹一次框，这就是期望行为；
- `waitBond()` 只等 `bondStateChange` 是对的；
- 配对成功后链路是 AES-CCM 加密的，WiFi 密码不再是明文；
- **`--require-pairing` 与 setup code（Noise）不冲突**，官方那套「bond 管加密链路 + Noise 管身份」
  用现有 `btd` 就能跑，不需要重编 —— 前提是板子按 `setup-board.sh` 配好。

还有一个运维坑：`systemctl restart bluetooth` 之后再启 `btd` 会卡在
`Failed to register advertisement`，内核 `Opcode 0x2036 failed: -16`（EBUSY），
必须**控制器断电重上电**（`bluetoothctl power off` / `power on`）才清掉。

### 3.5 三个以前写错的结论

- 「服务发现是鸿蒙的边界」—— 错。是调用时机（3.3）。
- 「`pairDevice` 能兜住连接失败」—— 错。它既弹第二个框，又回 `2900099`，真正的兜底是重扫（3.2）。
- 「配对是机器人侧 agent 的问题，只能改 `btd` 重编」—— 错。是板子配置 + 我们自己在跑不让注册 agent 的模式（3.4）。

### 3.6 `ACCESS_BLUETOOTH` 是 user_grant

没授予时 `bluetooth_service` 打 `check ACCESS_BLUETOOTH permission failed → StartScan failed`，
App 侧只看到「扫到 0 台」。命令行授予（仅 debug 包）：

```powershell
hdc shell bm dump -n com.microduck.app | Select-String accessTokenId    # 取 tokenId
hdc shell "atm perm -g -i <tokenId> -p ohos.permission.ACCESS_BLUETOOTH"
```

### 3.7 「扫描已在进行」曾经会永久卡死

真机上报「扫描失败：扫描已在进行」，之后**每次**点扫描都是同一句，只能杀 App。原因不在蓝牙：

```ts
async scan(ms) {
  if (this.scanning) return BridgeReply.fail('扫描已在进行');   // ← 就是这里
```

`this.scanning` 是手工维护的标志，而 `disconnect()` **从不复位它**。`connect()` 里任何一条提前
返回的路径走出去，标志就永远留在 `true` 上，之后每次扫描都被这句守卫挡掉。

两条修法（都在 `BleCentral.ets`）：

- `scan()` **不再因为标志位拒绝**，而是强制接管：先 `stopScanRaw()` → 等 300 ms → 起自己的；
  起不来再停一次、等 400 ms、重试一遍。标志位和系统里真实的扫描一旦失步，就得靠「先停再起」自愈。
- `disconnect()` 里补 `this.scanning = false` + `stopScanRaw()` —— `connect()` 的每条提前返回
  路径都从这儿出去。

### 3.8 连上 20–40 秒后掉线、报「读取错误」，是机器人侧的孤儿 bond

App 侧的症状：`state=1 → state=2`（连上了）、`mtu=517`，然后 `getServices` 第 1 轮回 0 个、
第 2–4 轮全是 `2900099`；或者认证时 `system.authenticate` 永远等不到回音。手机日志里落一句
`state=0 reason=2`，时间在连上后 18–40 秒之间。

不是鸿蒙、不是扫描、也不是配网。是**手机留着它那半配对记录**时改用可解析私有地址（RPA），而
`btd` 的 `watch_session_peer` 拿 RPA 去查 `Device1.Connected`，BlueZ 按身份地址存对象 —— 查空
两次就判定「手机走了」，销毁会话，BlueZ 随即断链。板上 `bluetoothctl devices Paired` 里能看到
手机、手机里已经忘了它，就是这个状态。

```bash
sudo bluetoothctl remove <手机地址>        # 手机侧那份留着无害，验证过
```

判据与代码在 [`microduck/docs/design/app-path-design.md` §8.8](../../../microduck/docs/design/app-path-design.md)。
**不要**用「手机里删掉配对」当常规排查手段：清完反而会在板上留下孤儿 bond，正好制造这个症状。

## 4. 驾驶：`homed` / 使能 与 `robot.move` 的语义

`robot.move` 是**无条件接受**的 intent —— 没使能时它照样回 `accepted: true`，机器人却一步不走。
所以「能推摇杆」和「会动」是两件事，界面必须把状态说出来。

**两个字段最容易被读错（2026-12-15 实测纠正）：**

- `robot.policies.enabled` **不是使能**。它是配置项 `[policy] enabled`（策略到底有没有加载），
  robotd 开机读一次、整个进程生命周期都是同一个值（本机一直是 `true`），`robot.enable` 从来不碰它。
  以前驾驶页拿它当「驱动中」，于是机器人一站稳，主按钮就成了绿色的「暂停」、按了也不变 ——
  看不出到底 init 了没有、enable 了没有。
- `robot.policies.homed` 是真的：`bringup == Ready`（力矩开着、关节到了 home / seat 位），
  `robot.init` 的 2 s 斜坡（`HOME_RAMP`）走完才变 true。
- **使能（`robot.enable` 的开关）只在 `robot.state` 流里看得出**：`robot.subscribe {hz: 4}` 之后每帧的
  `policy` 是这一帧谁在驱动 —— `walk` / `stand` / `ground_pick` … 是驱动；`held`（没使能）、`homing`、
  `rest`、`limp_fall` / `limp_pose` 不是。`robot.state` 是**没有 `id` 的通知**，`core.js` 的
  `Rpc.onMessage` 以前直接丢掉；现在多一个 `Rpc.onNotify`，`app.js` 的 `startRobotStream()` 在握手时
  订阅，`onRobotState()` 每来一帧重画驾驶页。`robot.enable` 回执的 `reason`
  （`enabled — driving` / `disabled — returning to the home pose`）作为立刻生效的 `enabledHint`
  （1.2 s 窗口），下一帧流到达后以流为准；`robot.relax` 同时把它清成关。

驾驶页顶栏保持**三颗按钮**：主按钮（`#btnStart`，手柄 Start 的两半都在它身上）+ 技能 + 放松。
主按钮是一颗状态机，当前状态与下一步动作都写在字上：

| 状态（`driveState()`） | 来源 | 主按钮 | 摇杆 | 横幅 |
|---|---|---|---|---|
| `unhomed` 未站稳 | `homed == false` | 电源「站立」；按 → 确认 → `robot.init` | 锁住 | `还没站稳：robot.move 会被拒绝（not home yet）· 先按「站立」` |
| `homing` 回位中（约 2 s） | 流的 `policy == "homing"` | 琥珀底「站立中…」，不可按 | 锁住 | `正在站立回位 · robot.init 已下发…` |
| `idle` 站稳、未使能 | `homed == true` 且 `policy == "held"` | 播放「已站立 · 驱动」（坐姿时「已在坐姿 · 驱动」，`robot.policies.sitting`）；按 → `robot.enable` 开 | 锁住 | `已站稳，但策略没在驱动 … 按「驱动」` |
| `driving` 驱动中 | 流的 `policy` 是 `walk` / `stand` / 技能… | 暂停、绿色底「驱动中 · 暂停」；按 → `robot.enable` 关 | 可用 | — |

细节：

- `homing` 的缝：斜坡走完 robotd 立刻把 `homed` 置真，但 `robot.policies` 是 0.4 s 一次的快轮询
  （`standUp()` 只在回位期间这么快），这半秒里按「刚从流里看到过 `homing`」（`homingSeenAt` 1.5 s 内）
  继续算 `homing`，按钮不会闪回「站立」。
- `robot.enable` 用 `toggle: true` 让机器人自己拥有开关状态（客户端记账会在 `robot.relax`、关机、
  任一端重启后漂移）。**但它必须同时带 `on`**：`EnableParams` 没有 `serde(default)` 且是
  `deny_unknown_fields`，只发 `toggle` 会回 `missing field 'on'`；`on` 填取反后的期望值。
- 被拿起来（`safety.picked_up`）时流里 `policy` 也是 `held`，但使能仍开着 —— 这一种 `held` 不算关
  （`policyDriving()` 里单独判）。
- 顶栏为什么不放四颗按钮（站立、驱动各一颗）：三颗是原布局，主按钮的四态已经能把 init / enable
  说清；四颗会把中间那组挤到 285 px，小屏横屏会和右侧 `channel ok` 相碰。

真机实测（2026-12-15，duck `192.168.3.182`，固件 0.24.1 rev c20ac76 / API 74）：初始 `homed=false`、
`policy=held` → 主按钮「站立」；按主按钮 → 确认弹层「站立 · robot.init」→「确认站立」→
「站立中…」+ 横幅「正在站立回位」→ 约 2 s 后「已站立 · 驱动」（该次被判为坐姿 `sitting=true`，
提示「robot.init 完成 · 机器人在坐姿，按「驱动」继续」）→ 按主按钮：`robot.enable` 开、`policy=walk`，
「驱动中 · 暂停」绿色底、摇杆解锁、横幅消失 → 再按：`policy=held`，「已站立 · 驱动」、摇杆锁回 →
`放松`：`robot.relax`，回到「站立」。

### 4.1 摇杆方向与 `MoveParams` 的符号

`MoveParams` 用的是机器人躯干坐标系（`duck-ipc-proto` 里那段注释是唯一出处）：`vx` 向前、
**`vy` 向左为正**、`vyaw` 逆时针为正。屏幕坐标两个轴都相反，所以横向那两处取负：

| 手势 | 报文 |
|---|---|
| 左摇杆右推 | `vy` **负** |
| 左摇杆左推 | `vy` 正 |
| 右摇杆顺时针拧 | `vyaw` **负** |

`vy` 曾经漏了负号，于是「右推走左」。三个符号现在只在 `twistOf()` 里写一次，并由
`DuckDiag.twist(mx, my, turnX)` **只算不发**地暴露出来 —— 方向对不对不必用真机去试，
那是要人看着才能做的事。

转向是水平手势，所以右盘的「左转 / 右转」标在圆盘的**左右两侧**（`.cap.left` / `.cap.right`），
不是上下；标在上下会让人以为往上推是左转。

### 4.2 技能：在驾驶页里开合，不旋转

点「技能」曾经调 `show('skills')`，而 `show()` 里有 `setOrientation('portrait')` —— 于是
一次点按 = 强制转竖屏 + 丢视频 + 丢摇杆。现在是一个页内浮层（`.skpal`），按钮开、再点关，
`setOrientation` 根本不参与；离开驾驶页/断链时收起。

**浮层里的名单是机器人给的，不是写死的。** `robot.skills` 返回 `skills`（表里的，带时长）与
`built_in`（daemon 自己驱动的 `ground_pick` / `sit_toggle`）；`robot.do` 认的名字还要多一类：
情绪名（`do_names()` 里最后那段）。所以：

- 图标走 `SKILL_LOOK` 的**关键字匹配 + 兜底**（`Skill = String`，名字来自配置），未知名字显示火花图标 + 原名；
- 空表是正常状态，不是错误：这台机器人的策略集里只有 `velstand.onnx`，`robot.skills` 返回 `{"skills":[]}`，
  浮层就老老实实说「没有技能」并给出刷新，而不是跳到一个空页面。

执行期间摇杆锁住（`robot.move` 与技能抢同一个策略），浮层换成「正在执行 · 名字 + 进度条 + STOP」，
到时自动解锁。

**两个只在真机上才暴露的 `robot.do` 错误**（都改在 `runSkill`）：

| 错 | 真相 |
|---|---|
| 发 `{name: ...}` | `DoParams` 是 `{skill: Skill}` 且 `deny_unknown_fields`，解析直接失败 |
| `ok === true` 就当成功 | 拒绝是**正常结果**：`IntentResult{accepted:false, reason}`，`ok` 仍为 true —— 于是「press Start」也被显示成「已接受」 |

自测入口：`DuckDiag.palette([...])` 用假列表渲染浮层（验布局与图标，不碰机器人），
`DuckDiag.runUi('roulade', 3)` 只画执行态（验进度条与摇杆锁定，**不发** `robot.do`）。

**技能从哪来**（`robot.skills` 是策略集的反映，不是常量）：

| 来源 | 怎么进表 |
|---|---|
| 官方策略集的 `manifest.json` | 集里声明了哪些一次性策略，`builtin_skills()` 就造出哪几个（路径在 `/opt/robot/policies/current/`） |
| `[policy] roulade/kick_left/…` 槽位 | 覆盖或关掉上面的默认值，`none` 是「这台机器人没有它」 |
| `[[policy.skill]]` | 自己加的一条：`name` + `path` + `duration`（新名字必须给时长） |
| daemon 自带 | `ground_pick`（要 `ground_pick` 槽位有网）、`sit_toggle`（要 `sitstand` 槽位有网） |
| 情绪 | **不在 `robot.skills` 里**，只在 `robot.subscribe` 的 `skills` 尾部；`robot.do` 认它们 |

板上加一条、删一条（不重启 daemon，`robot.setSkill` 写配置后请求一次 Reload）：

```bash
sudo robotctl policy add hold_stand /opt/robot/policies/current/velstand.onnx --hold 2
sudo robotctl policy remove hold_stand
sudo robotctl robot do hold_stand        # 需要 enabled 且 homed，否则回拒绝原因
```

**没有技能网络时怎么验链路**：公开的一次性策略（`roulade`、`ball_kick_*`）要从 Hub 取，
板子没有外网就取不到。此时可以把**同一个 `velstand.onnx` 挂成一个技能**（零指令 = 原地站住），
名字取得诚实一点（`hold_stand`），它照样走完「列表 → 确认 → `robot.do` → 执行态 → 自动解锁」。
换真技能时把这条删掉即可。

### 4.3 配置 Wi-Fi 有两个入口，但**写操作只有一条通道**

设置页那一行不叫「更换 Wi-Fi」而叫「**配置 Wi-Fi**」（2026-12-15 改名）：鸭子还没有 Wi-Fi
（新机、第一次配网、被搬走）或正在用自己的热点时，没有东西可「换」；这一行做的是「配置鸭子要加入
哪个 Wi-Fi」，在线时直接用当前连接改，离线时只能走蓝牙。页面标题（`#provTitle`）同样写「配置 Wi-Fi」；
在线时徽标是「直接配置」，离线时「需要蓝牙」、副标题「鸭子不在线 —— 配置 Wi-Fi 只能走蓝牙」。

以前「设置 → 配置 Wi-Fi」和「设置 → 蓝牙配网」都调 `openProvision(null)`：两个入口一个去处。
现在按「鸭子还能不能被当前网络够到」分开：

| 入口 | 什么时候是对的 | 扫描 | 下发连接 |
|---|---|---|---|
| 配置 Wi-Fi（`#rowWifi`） | 鸭子在线 | 现在这条连接（`net.scan` 是只读的，实测一次 20 个网络） | 就近建一条 BLE 会话 |
| 蓝牙配网（`#rowBt`） | 鸭子没网（新环境、第一次、被搬走） | BLE 会话 | 同一条 BLE 会话 |

**写操作（`net.connect` / `net.forget` / `net.mode`）在 WebRTC 通道上是拒绝的**，机器人回得很直白：

```
net.forget is not available over WebRTC
```

这是 `mediad/src/route.rs` 里的策略：配网归蓝牙。所以「配置 Wi-Fi」这一页的分工是：列表和扫描走当前
网络（快、不用先配对），点「连接这个网络」时用 `bleForNet()` 临时连上蓝牙再下发。蓝牙不在（没开、
太远、权限被拒）就把原因摆出来，并提示去「蓝牙配网」手动连一次——那一页有 PIN 输入框，`bleForNet()`
用的是上次保存的 PIN。

实测（2026-12-13）：选一个邻居的网络、故意填错密码 → `失败：bad_key · NetworkManager state 120,
reason 7`，鸭子留在原网络。也就是说这条路上**回音是拿得到的**，不必把「没等到回音」当正常结果
（旧的 `joinOverLan` 那么猜，已删除）。

界面上的配套改动：局域网模式下藏起「蓝牙 / 认证 / 选网 / 连接」四条步骤条并换标题
（`#provTitle` 写「配置 Wi-Fi」）；`#provBack` 记住从哪进来就回哪（以前一律回「发现」）；
设置页两行的副标题分别报「当前网络」和「BLE 状态」。

### 4.4 WiFi 密码要能看得见

手输密码打错是常态，所以密码框旁边有个「显示 / 隐藏」药丸按钮。两个细节：

- **切换时只改 `input.type`，不重画界面。** 重画会把这行已经输进去的密码清空，而那正是用户
  想看的时候。当前态存在 `State.ble.pskVisible`，重画时用它决定初始 `type` 和按钮文字。
- **按钮要够大。** 第一版 23×19 px，脚本点三次都没中；现在 58×30，带边框和 `--accent` 颜色。

配套：`autocomplete="off" autocapitalize="off" autocorrect="off"`，别让输入法把 WiFi 密码
首字母大写。换选另一个网络时会重新渲染、已输入的密码被清掉（原有行为）。

### 4.5 「关于」里的作者信息

设置 → 关于 里有一块「开发者信息」：作者 / 邮箱 / 微信 / 地址。块标题叫「开发者信息」而不是
「作者」，否则会和第一行的标签撞名。邮箱和微信号各带一个「复制」按钮 —— 它们是拿去用的，
不是拿来读的。

- 联系方式集中在 `app.js` 顶部的 `AUTHOR` 常量，改只改那一处。
- 复制走 `navigator.clipboard.writeText`，失败退回「临时 textarea + `execCommand('copy')`」；
  和 `probe.html` 里那条能力自检是同一套，ArkWeb 上验证可用（点完按钮变「已复制」）。

### 4.6 无 Wi-Fi 直连：让鸭子自己开热点

设置 →「无 Wi-Fi 直连」= 鸭子开热点、手机连它来控制，代替「手机开热点」。手机热点要吃掉流量和电，
鸭子的 AP 只有 `10.42.0.0/24`，手机可以留着蜂窝网络（但要关掉，见下）。

- **开和关都走 BLE。** 两次都是 `net.mode`，理由同 §4.3：WebRTC 通道不转发配网指令。开之前鸭子不在
  任何网络里，只有蓝牙够得着；关的时候手机虽然已经连在 `10.42.0.1` 上，那条连接同样发不出它
  （实测 `unknown method "net.mode"`——板上跑的 mediad 0.24.1 根本不认识这个方法名）。
  所以设置页那一行改成：先弹一张说明（「这一步要靠近鸭子、用蓝牙」），确认后 `bleForNet()` 建会话再下发。
- **口令每次现生成**：10 位，字母表去掉 `0/o/1/l`（要在系统 WiFi 框里手输）；只显示这一次、带「复制」，
  不落盘；机器人侧也不持久化，重启就回去 join 自己的网络。不能固定口令的理由在设计文档 §8.9：
  同一个 AP 上的任何人都能驱动鸭子（8443 的老路径没有自己的强认证）。
- **热点的 SSID 会出现在「附近的 Wi-Fi」列表里**（`net.scan` 扫得到自己）。选它 = 让鸭子「加入」自己
  正在服务的网络，热点被顶掉、手机掉线，报的是 state 120 / reason 53，和密码错看起来一模一样。
  列表里给它加「· 鸭子自己的热点」标签、选中时再给一条警告，但**不过滤**：用户在系统列表里能看见的
  网络，App 里藏起来只会更让人困惑。
- **手机嫌它没网**：系统会问「保持连接？」；移动数据必须关掉，否则 WebRTC 只把蜂窝地址报给对端，
  ICE 建不起来（实测：关掉移动数据后 `transport-connected → channel-open → connected`，H264 5 fps、
  rtt 7–11 ms）。鸭子切回原网络后，手机会自己跳回去。
- 设置页那一行在**断开**时写「已断开」而不是「直连中」：`State.robot` 还留着最后一次的地址，
  照它照抄会让人以为链路还在。

## 5. 构建与工具

```powershell
powershell -File tools\build-install.ps1        # 构建 → 安装 → 启动 → 转发调试端口
python tools\duck_cdp.py --seq "eval:document.body.dataset.view|click:#btnConnect|wait:8000|shot:a.png"
python tools\make-icons.py                      # 重新生成图标
```

- 命令行构建必须 `JAVA_HOME=<DevEco>\jbr`，否则 `spawn java ENOENT`。
- `compatibleSdkVersion` / `targetSdkVersion` 必须是**字符串**；OpenHarmony 工程还要写
  `compileSdkVersion`（纯 HarmonyOS 工程反过来不能写）。
- `build-install.ps1` 在**没有 `BUILD SUCCESSFUL` 或没有新产物时直接抛错**：早先它会照旧
  `hdc install`，把上一次的旧包装一遍还显示「安装成功」，白改过一版代码。
- 调试 socket 名带进程号（`webview_devtools_remote_<pid>`），每次重启都变；`duck_cdp.py` 会先
  按实际 socket 名重建转发，否则旧的转发规则会抢同一个本地端口，报 `ConnectionResetError`。
- `uitest uiInput` 注入的点击**进不到 ArkWeb**（系统弹窗倒是能点），所以真机自测走 CDP；
  坐标要用物理像素（屏幕 1280×2832）。
- `setWebDebuggingAccess(true)` 只在调试期开，发布前必须关掉。

## 6. 图标

图形不在这里设计，**照抄 Android 的矢量**：`../../Android/app/src/main/res/drawable/ic_launcher.xml`
（108×108 viewport：鸭头圆 + 圆角喙 + 一颗眼睛）。`tools/make-icons.py` 只做「按矢量坐标重绘 +
缩放」，两端因此长得一样。改图形请改那份 vector，再重新生成。

不在图里画圆角：桌面会按系统形状裁切，画两层圆角会露馅。

**界面里的 sprite 是手写的，`make-icons.py` 不管它。** 全部在
`rawfile/app/index.html` 的 `<symbol id="i-…">` 里，统一走 `.ic`（`stroke: currentColor`、
`fill: none`、`stroke-width: 1.8`、圆头圆角），所以新图标也必须是**描边**画法，不能塞实心图形。

`i-bt` 曾经是一段乱画的折线（`M9 6.5l6 5-6 5M15 6.5l-6 11`），看着像个纸飞机。现在的标准蓝牙
符文是一条连续折线，改一处全好（设置页那行、配网页设备列表用的是同一个 symbol）：

```html
<symbol id="i-bt" viewBox="0 0 24 24"><path d="M6.5 7.5L17.5 16.5L12 21V3L17.5 7.5L6.5 16.5"/></symbol>
```

`i-hotspot` 是为「无 Wi-Fi 直连」那一行加的：**它一开始直接借用了上面的 `i-bt`**，于是「让鸭子
自己开热点」这条 Wi-Fi 功能顶着蓝牙图标 —— 抄相邻一行是最容易出的错。个人热点的通用画法是
「Wi-Fi 弧 + 一台设备」，和 `i-wifi`（三道弧 + 一个点）、`i-bt`（符文）放在一起互不混淆：

```html
<symbol id="i-hotspot" viewBox="0 0 24 24"><path d="M5 7.6a9.8 9.8 0 0 1 14 0"/><path d="M7.7 10.8a6 6 0 0 1 8.6 0"/><rect x="8.5" y="14.6" width="7" height="5" rx="1.5"/></symbol>
```

## 7. 已经修掉的显示问题（留个记录，别再犯）

- 失败弹层曾经把**所有步骤**打叉：链路建立过之后才断（四步全 ✓）时，兜底分支连已经成功的
  「信令 8443 ok」也标成失败。现在按 `State.linkSteps` 的真实进度渲染，全通之后才断的另起
  一行「链路在建立之后断开」。
- 「已站稳但策略没驱动」曾经没有任何提示，用户只会看到「推了没反应」。见 §4。
- 主按钮看不出 init 了没有 / enable 了没有：`robot.policies.enabled`（配置 `[policy] enabled`，
  恒为 true）被当成使能，站稳后按钮直接是绿色的「暂停」且按了不变。现在主按钮四态 + `robot.state` 流，见 §4。
- 设置里那行「更换 Wi-Fi」在鸭子还没有 Wi-Fi 或正开着自己的热点时名不副实，改为「配置 Wi-Fi」，见 §4.3。
- 左摇杆左右相反：`vy` 少了一个负号，proto 里 `vy` 的正方向是「左」。见 §4.1。
- 右盘的「左转 / 右转」曾经标在上下两端，与水平手势对不上，现在在左右两侧。
- 点「技能」会转竖屏并离开驾驶页。现在是页内开合，见 §4.2。
- 蓝牙配网曾经完全不通，且被归因成「鸿蒙的边界」。真因是调用时机与地址变化，见 §3.3 / §3.2。
- 配对框弹**两次**：`connect()` 失败后会 `pairDevice`，而 btd 的 Security Request 已经让系统
  弹了一次。现在失败只重试，不再 `pairDevice`，见 §3.2 / §3.4。

## 8. 界面语言（简体中文 / English / 跟随系统）

`设置 → 应用 → 语言`，三档，存 `Store('lang')`，缺省 `简体中文`（和加这个功能之前完全一致）。
右上角显示当前档位，选中那一档在弹层里是主色按钮。

**做法是「渲染后翻译」，不是「给每个字符串套 `t()`」。** 所有界面文本都由 innerHTML 拼出来，
`app.js` 里 3500 行、近 400 条中文；逐条改成键值调用等于把整个界面重写成另一份代码，而翻译本身
只需要一次替换。所以 `i18n.js` 里是一张 `中文原文 → English` 的表，加一个遍历 DOM 的替换器：

- 长键优先（`已连接` 不会先吃掉 `已连接到`），一次 `String.replace` 扫完，替换进去的文本不再二次匹配。
- 没写进表里的中文**原样留着**，并把片段连同前后文记进 `I18N.missing()` —— 控制台一句
  `I18N.missing()` 就知道还差哪句（英文态下走一遍各个页面即可）。
- 切回中文靠节点上记的原文（`node.__zh` / `node.__out`），要求切语言**不重开 App**：
  重开会丢掉当前连接和视频。这里踩过一次坑 —— 还原分支一开始沿用了翻译分支的
  「含汉字才处理」判断，于是要还原的英文节点全被跳过，动态文本看起来恢复了（其实是轮询重画了
  一遍中文），静态标签却还是英文。**还原时不能拿「有没有汉字」当门槛。**
- 机器人自己回的原文不翻：`pre`、`.mono`、`data-i18n-skip` 整棵跳过（`system.logs`、
  策略路径、RPC 错误原文都在这一类里）。界面上写着「机器人原样给的答案，没有翻译」，翻了就是自相矛盾。

两处不能走片段替换的地方用精确小表：

| 表 | 用在哪 | 为什么 |
|---|---|---|
| `I18N_CAPS` | 摇杆圆盘的 `前/后/左/右/左转/右转` | 单个字，片段替换会误伤「左摇杆…」；位置也放不下 `left`。英文用 `FWD/BACK/L/R` 与 `↺ / ↻` |
| `I18N_ACTIONS` | 按钮上的 `连接` / `重试` | 同一个词在标题里是名词、在按钮上是动词（`连接` 是分区名，也是那颗按钮），按元素类型分开翻比改文案干净 |

`<html lang>` 跟着变（`zh-Hans` / `en`），选项名一律写它自己的语言（`简体中文` 永远是「简体中文」），
否则英文界面下三条都成了英文，谁也认不出哪条是自己的语言。

实测：英文态走一遍机器人 / 驾驶 / 技能 / 健康 / 设置 / 两个配网页 / 关于 / 诊断，
`I18N.missing()` 返回空；再切回中文，静态标签、输入框占位、底部导航、圆盘标记全部还原。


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
| GATT 连接 | ✅ 可用，**但连接期间必须保持扫描** |
| 服务发现 `getServices()` | ❌ 拿不到表（`2900099`） |
| `ACCESS_BLUETOOTH` | 需运行时申请；未授予时扫描回 `201 Permission denied` |

### 3.1 必须保持扫描再连

鸿蒙把「这是随机地址」放在扫描缓存里。扫描一停就按 public 地址去连，`CONNECT_IND` 发给一个
没人拥有的地址，表现是 `state` 永远停在 CONNECTING，机器人侧连 HCI 事件都没有。
现在的做法：连接期间保持扫描、连上再停（`BleCentral.connect` 的 `startScanRaw` / `endWarmScan`）。

### 3.2 服务发现为什么会失败

真机 `btmon` 抓到 ATT 层 **34 个请求 / 34 个响应**，一个都没丢——机器人侧是正常的。
问题在鸿蒙这一侧：`getServices()` 只给缓存 **2 秒**，而它**每次调用都会重新发起一次
`DiscoverServices`**，把上一次的发现打断。一次完整发现约 34 个 PDU × 50 ms 连接间隔 ≈ 2 s，
正好贴着超时边界。

因此：**不要用「每 500 ms 重试一次」的写法**——那等于让发现永远跑不完（早先几十次失败里
有一部分就是这么自己造成的）。现在是「只发起一次发现，等 6 秒再取」。

这个限制没有绕过的最小改动；要根治只能在机器人侧缩短发现时间（更短的连接间隔或更小的 GATT 表）。
在此之前，配网页保留「用广播里的 IP 直接连接」这条路——广播里本来就带着 IPv4。

### 3.3 `ACCESS_BLUETOOTH` 是 user_grant

没授予时 `bluetooth_service` 打 `check ACCESS_BLUETOOTH permission failed → StartScan failed`，
App 侧只看到「扫到 0 台」。命令行授予（仅 debug 包）：

```powershell
hdc shell bm dump -n com.microduck.app | Select-String accessTokenId    # 取 tokenId
hdc shell "atm perm -g -i <tokenId> -p ohos.permission.ACCESS_BLUETOOTH"
```

## 4. 驾驶：`homed` / `enabled` 与 `robot.move` 的语义

`robot.move` 是**无条件接受**的 intent —— `enabled=false` 时它照样回 `accepted: true`，
机器人却一步不走。所以「能推摇杆」和「会动」是两件事，界面必须把状态说出来。

`robot.policies` 是唯一同时给出 `homed` 与 `enabled` 的调用，驾驶页按它三态渲染：

| `homed` / `enabled` | 按钮 | 摇杆 | 横幅 |
|---|---|---|---|
| 未站稳 | 站立（`robot.init`） | 锁住 | `还没站稳：robot.move 会被拒绝（not home yet）` |
| 站稳、未驱动 | 驱动 ▶（`robot.enable`） | 锁住 | `策略未启动：robot.move 会被接受却不会动` |
| 站稳、驱动中 | 暂停 ⏸（绿色） | 可用 | — |

`robot.enable` 用 `toggle: true` 让机器人自己拥有开关状态（客户端记账会在 `robot.relax`、
关机、任一端重启后漂移）。**但它必须同时带 `on`**：`EnableParams` 没有 `serde(default)`
且是 `deny_unknown_fields`，只发 `toggle` 会回 `missing field 'on'`。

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

## 7. 已经修掉的显示问题（留个记录，别再犯）

- 失败弹层曾经把**所有步骤**打叉：链路建立过之后才断（四步全 ✓）时，兜底分支连已经成功的
  「信令 8443 ok」也标成失败。现在按 `State.linkSteps` 的真实进度渲染，全通之后才断的另起
  一行「链路在建立之后断开」。
- 「已站稳但策略没驱动」曾经没有任何提示，用户只会看到「推了没反应」。见 §4。
- 左摇杆左右相反：`vy` 少了一个负号，proto 里 `vy` 的正方向是「左」。见 §4.1。
- 右盘的「左转 / 右转」曾经标在上下两端，与水平手势对不上，现在在左右两侧。
- 点「技能」会转竖屏并离开驾驶页。现在是页内开合，见 §4.2。

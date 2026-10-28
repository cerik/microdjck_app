# 鸿蒙 bond 探针（10 分钟，和 iOS 那份一一对应）

> **要回答的**：HarmonyOS 手机能不能和这台机器人**配对（bond）**。
> 与 [`../../../iOS/probe/bond/`](../../../iOS/probe/bond/) 同样的常量、同样的顺序、同样的日志措辞，
> 便于两端失败直接对比。

## 1. 建工程

1. DevEco Studio → **New Project → Empty Ability**（ArkTS）
2. 用 [`Index.ets`](Index.ets) 覆盖 `entry/src/main/ets/pages/Index.ets`
3. `entry/src/main/module.json5` 加权限：

   ```json5
   "requestPermissions": [
     { "name": "ohos.permission.INTERNET" },
     { "name": "ohos.permission.ACCESS_BLUETOOTH" }
   ]
   ```

   （新版本系统可能还要「附近设备」类权限，按 DevEco 的报错补。）

4. 真机运行，手机与机器人相距 1 m 内。

## 2. 会看到什么

PASS：

```text
扫描中（不过滤 service —— 过滤会漏已配对设备）
发现 orangepizero3w · rssi -45 · adv IP = 192.168.0.9
连接中（第一次读加密特征时系统会弹配对框）…
已连接；发现服务
RPC 特征已找到
读加密特征（这一步触发配对，看系统是否弹框）…
读成功（0 字节）→ 链路已加密（配对成功）
已订阅通知
→ hello
← {"jsonrpc":"2.0","id":1,"result":{"api_version":41,…}}
→ system.authenticate
← {"jsonrpc":"2.0","id":2,"result":{"authenticated":true,"attempts_remaining":3}}
```

| 失败 | 含义 | 下一步 |
|---|---|---|
| `读失败：<code> <message>`，码在 2900000 段 | 加密不足 ⇒ 配对没成 | 忘记设备、重启蓝牙、再跑；同时看机器人侧日志 |
| `发现` 都没打印 | 广播里没有服务 UUID，或手机没给蓝牙权限 | `systemctl is-active btd`；检查权限 |
| `写失败` | 写类型不是带应答 | 与 `btd` 的属性（`write` + `write-without-response`）对齐 |

## 3. 与 iOS 的差异（知道就好）

| 项 | iOS | HarmonyOS |
|---|---|---|
| 扫描回调 | `didDiscover` 逐个 | `on('BLEDeviceFind')` 批量数组 |
| 广告数据 | `CBAdvertisementDataManufacturerDataKey` **去掉**了公司号 | `ScanResult.data` 是原始 AD 结构，**要自己按 `[len][type]` 解析** |
| 128-bit UUID 字节序 | CoreBluetooth 已解析 | 空口上小端，需要倒序（文件里已处理） |
| 配对触发 | 读需要加密的特征时自动发起 | 同上（系统弹框） |
| 特征值上限 | 512（Core spec） | 同样 512，别按 `mtu-3` 一路乘 |

## 4. 把结果发回来

`console.info('[bond-probe] …')` 会打印完整 JSON（DevEco 的 Log 面板搜 `bond-probe`），
或直接截屏日志区。机器人侧同时抓：

```bash
sudo journalctl -u bluetooth -f
sudo journalctl -u btd -f
```

两边都静默 = SMP 没开始（和 Windows 一样）；有交互但失败 = 把日志发我。

## 5. 机器人当前状态

| 项 | 值 |
|---|---|
| 名字 | `orangepizero3w` |
| PIN | `123456`（`robotctl system pin` 可查） |
| 配对要求 | 开（`--require-pairing`） |
| 广播 IP | `192.168.0.9`，每 5 s 刷新 |

# iOS bond 探针（10 分钟，回答一个问题）

> **要回答的**：iPhone 能不能和这台机器人**配对（bond）**。
> `btd` 跑在 `--require-pairing` 下，RPC 特征要求加密链路；Windows 配不上
> （[`../../../Common/docs/m0.5-ble-report.md`](../../../Common/docs/m0.5-ble-report.md) §3）。
> 配不上对，App 就改不了 Wi-Fi，所以这一步排在 M1 最前面。

## 1. 建工程

1. Xcode → **New Project → iOS App**
2. Product Name `BondProbe`，Interface **SwiftUI**，Language **Swift**
   - ⚠️ **Swift Language Version 选 5**（不是 6）。Swift 6 的严格并发会让
     `CBCentralManagerDelegate` 的隔离检查报错，这一页不值得为此返工。
3. 删除生成的 `ContentView.swift`，把 [`BondProbe.swift`](BondProbe.swift) 整份粘进去
   （文件里已含 `@main`，所以 `BondProbeApp.swift` 也删掉）。

## 2. Info.plist

必须是**你自己的描述文字**，不能空：

```xml
<key>NSBluetoothAlwaysUsageDescription</key>
<string>用于连接并配置同一房间内的 Microduck 机器人</string>
<key>NSLocalNetworkUsageDescription</key>
<string>用于在配网后通过局域网控制机器人</string>
```

## 3. 跑

- **真机**（模拟器没有蓝牙），手机与机器人相距 1 m 内；
- 点「扫描 → 连接 → 读特征」。

## 4. 会看到什么

正常（PASS）：

```text
central state = 5
发现 orangepizero3w · rssi -45 · adv IP = 192.168.0.9
连接中（第一次读加密特征时 iOS 会弹配对框）…
已连接；发现服务
RPC 特征 notify write
读加密特征（这一步触发配对，看系统是否弹框）…
已订阅通知
读成功 → 链路已加密（配对成功）
← hello: {"api_version":41,"daemon_version":"0.17.2"}
← system.authenticate: {"authenticated":true,"attempts_remaining":3}
```

失败的样子与含义：

| 看到 | 含义 | 下一步 |
|---|---|---|
| `读失败：Encryption is insufficient` / `Authentication is insufficient` | **配对没成**：系统没弹框或用户取消了 | 见 §5 |
| 卡在「连接中」 | 距离/干扰，或机器人已被别的中心占着 | 关掉其他连接 App 再试 |
| `12 s 内没找到…` | 服务 UUID 没广播出来 | 机器人上 `systemctl is-active btd` |
| `hello` 无回复 | 写入没到（用 `.withResponse`）或分帧问题 | 把 JSON 发我 |

## 5. 系统不弹配对框时

iOS 只在**读/写一个需要加密的特征**时才发起配对，所以顺序很重要：

1. 确认机器人是 `--require-pairing` 起的：`systemctl show btd -p ExecStart`；
2. 设置 → 蓝牙 → 忘记 `orangepizero3w`，重启手机蓝牙，再跑一次；
3. 仍然不弹：看机器人侧日志——配对交换会在 BlueZ 留下痕迹：

   ```bash
   sudo journalctl -u bluetooth -f      # 另开一个终端，跑探针时盯着
   sudo journalctl -u btd -f
   ```

   **两边都静默** = SMP 没开始（和 Windows 一样）；**有交互但失败** = 把日志发我，那是另一个问题（很可能
   是 IO capability / agent 的问题，可以改 `btd`）。

## 6. 把结果发回来

点「复制结果 JSON」，整段贴回来。里面有：系统版本、central 状态、是否加密、逐步日志。

## 7. 如果确实配不上

不是死路，但要知道代价：

```bash
# 机器人上（台架兜底，明文链路；Wi-Fi 密码会明文过空口，出货前必须解决）
sudo cp ../../Common/deploy/btd-no-pairing.conf /etc/systemd/system/btd.service.d/10-require-pairing.conf
sudo systemctl daemon-reload && sudo systemctl restart btd
```

然后 App 侧 `DUCK_SKIP_PAIR` 等价的路径即可继续联调（iOS 上就是「不读加密特征、直接写」）。
**这条只用于验证功能，不能发布。**

## 8. 已知的机器人状态（2026-10-28）

| 项 | 值 |
|---|---|
| 名字 | `orangepizero3w` |
| BD 地址 | `10:11:12:13:14:15`（BSP 占位，**全批相同**） |
| PIN | `123456`（已写进探针的默认值；机器人上 `robotctl system pin` 可查） |
| 广播 IP | 跟随 `configd`，每 5 s 刷新 |

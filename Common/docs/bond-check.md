# Bond 验证：为什么它是 M1 的第一件事，以及怎么判定

> **状态（2026-10-28 更新）：已通过。** Huawei Mate 80 Pro 配对成功（`Bonded: yes`、`Encryption Change`）。
> 失败原因是 **Numeric Comparison 被 agent 否决**，修法是给 `btd` 加一个总是确认的
> `request_confirmation`：[补丁](../patches/btd-auto-confirm.patch) ·
> [btmon 证据](evidence/btmon-huawei-numeric-comparison.md) ·
> [报告 §3](m0.5-ble-report.md)。
> 本文保留判定流程，用于 iOS 与后续机型。

## 1. 现状证据

| 平台 | 结果 | 证据 |
|---|---|---|
| Windows（Intel AX211 + `bleak`） | 配不上 | `pair(protection_level=0/1/2)` 全部 `FAILED`；未配对时读被拒（`BleakGATTProtocolError`）→ 加密门生效 |
| Huawei Mate 80 Pro（HarmonyOS） | ✅ **通过**（自动确认后） | `User Confirmation Reply: Success`、`Encryption Change`、`bluetoothctl info → Bonded: yes` |
| iOS | ⬜ 待跑 | [`../../iOS/probe/bond/`](../../iOS/probe/bond/) |

Windows 的失败**不算机器人的错**：WinRT 的 `PairAsync` 要求已连接、且桌面不会像手机那样主动发起 SMP。
真正的原因在手机那次才暴露出来（Numeric Comparison）。

## 2. 为什么它排在「能驾驶」之前

```text
新机 → 只有蓝牙 → 要连 Wi-Fi → 需要 net.connect → 需要 system.authenticate → 需要加密链路
```

而 `btd` 的 PIN 校验在**应用层**（`btd/src/route.rs` 把 `system.authenticate` 路由到 `Route::Local`），
链路加密由 `--require-pairing` 决定。两者缺一不可：

- 没有 PIN：谁都能配网；
- 没有加密：PIN 与 Wi-Fi 密码明文过空口（`--require-pairing` 关掉时就是这样，仓库文档明确写过）。

## 3. 判定表

| 观测 | 判定 | 动作 |
|---|---|---|
| 弹系统配对框 → 读成功 → `authenticated: true` | ✅ **PASS** | M1 正常推进 |
| 不弹框 / 弹了失败，且**机器人侧 BlueZ 无任何日志** | ⚠️ SMP 未开始 | 先排除手机侧缓存（忘记设备、重启蓝牙）；仍不行则改 `btd` 的 pairing agent（`btd/src/pairing.rs`） |
| 机器人侧有交互但失败（`journalctl -u bluetooth`） | ⚠️ 协议层不匹配 | 抓日志回来分析，大概率是 IO capability |
| 手机端报「配对但不加密」 | ⚠️ 降级成全 0 密钥 | 同上，不能接受（等于明文） |

## 4. 兜底（只用于联调）

[`../deploy/btd-no-pairing.conf`](../deploy/btd-no-pairing.conf) 一条命令回到明文链路。
**这台机器人现在 `--require-pairing` 在线**，兜底文件只是备用，没有生效。

## 5. 出货前必须解决的三件事（都在这条线上）

1. **bond 必须在两端都成功**（iOS + HarmonyOS），否则配网不可用；
2. **PIN 必须逐台随机**并贴在机身上（现在为了联调是 `123456`）；
3. **BD 地址必须逐台唯一**（现在全批 `10:11:12:13:14:15`，iOS 会串号）。

## 6. 与 App 代码的关系

两端探针的**顺序与日志措辞完全一致**（`ui-spec.md` §1 的同一条原则），所以：

- 探针里跑通的调用顺序，就是 `RobotSession` 的 BLE 段：
  `scan → connect → read(触发 bond) → notify → hello → authenticate → net.scan/connect/status`；
- 探针失败时的每一条日志，都会变成 App 里的**一条错误文案**；先把它写成中英文各一句，不要临时编。

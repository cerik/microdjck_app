# 已定事项（2026-10-28）

| # | 决定 | 影响 |
|---|---|---|
| 1 | **技术路线 = A**：双原生（SwiftUI + ArkUI）+ 共享规范 | 一致性靠 [`ui-spec.md`](ui-spec.md) 四层约束；不写共享 UI 代码 |
| 2 | **方向 = 竖屏为主，驱动页锁定横屏** | 见 [`ui-spec.md`](ui-spec.md) §2.2；驱动页提供「单摇杆模式」作为单手兜底 |
| 3 | **BLE 配网范围 = 加入局域网 + 手机热点** | **不做**机器人自开 AP；即不改 `configd`/proto，只部署 `btd` |
| 4 | **机器人端 = 现在就装 `btd`**，开 `--require-pairing`，逐台设 PIN | M0.5 的第一步 |

## 由决定 3 推出的两条边界

1. **「机器人开热点」不在本期**。恢复路径靠「手机热点 + BLE 改回局域网」；真要 AP 模式，按
   [`ble-provisioning.md`](ble-provisioning.md) §3.3 的契约另开一单（要改 `duck-ipc-proto` 与
   `configd`，并 bump `API_VERSION`）。
2. **`net.connect` 是本期的唯一配网动词**。UI 上不需要「模式」开关，只需要两个入口：
   「加入我的 Wi-Fi」（列 SSID）与「连接我的手机热点」（提示开最大兼容性）。

## 由决定 4 推出的前置检查（已核实）

| 项 | 状态 |
|---|---|
| `bluetooth`（bluetoothd） | `active` + `enabled` ✅ |
| `hci0` | UP RUNNING，HCI 5.4，roles central+peripheral ✅ |
| `configd` 已允许 btd | `ExecStart=… --allow-user btd,nfcd` ✅ |
| `updater.toml` 已允许 btd | `allow_users = ["btd", "mediad"]` ✅ |
| `robot` / `bluetooth` 组 | 存在（gid 983 / 984）✅ |
| `btd` 用户 | ✅ 已建（`btd:x:980:980`） |
| `btd` 二进制 | ✅ 板上编译并安装（7.3 MB，`btd 0.17.2`） |
| `btd.service` | ✅ 已启用，`--require-pairing` 生效 |
| PIN | ✅ 已按指定改为 `123456`（非出厂；`robotctl system pin` 可查） |
| 手机配对（bond） | ✅ **已打通**（Huawei Mate 80 Pro）；根因＝Numeric Comparison 被否决，修法见 [`patches/btd-auto-confirm.patch`](../patches/btd-auto-confirm.patch) |

**M0.5 已完成，报告见 [`m0.5-ble-report.md`](m0.5-ble-report.md)。**
配对已打通（HarmonyOS），iOS 端与「在 App 里走一遍 GATT 流程」是 M1 的头两件事：
[`bond-check.md`](bond-check.md) + [`../../HarmonyOS/probe/bond/`](../../HarmonyOS/probe/bond/) +
[`../../iOS/probe/bond/`](../../iOS/probe/bond/)。

## 尚未定（下一批）

- iOS 与鸿蒙的项目命名 / Bundle ID / 团队签名。
- 是否把 `duck-ble` 的 `framing`/`gatt`/`adv` 收成共享 Rust 库（决定 1 的 C 变体，M1 之后再议）。
- 截图回归放 `Common/regression/` 还是各平台目录。

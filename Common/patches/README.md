# 补丁：`btd` 自动确认 Numeric Comparison

> **2026-12-11：已落地 `microduck`。** 这段代码现在是 `btd/src/bluez.rs`
> `serve_on_an_adapter()` 里的正式实现（Radxa 这一轮重新编译后蓝牙配对又失败，原因正是这份补丁
> 没进仓库）。**不要再手工打这个 patch**，本文与 `.patch` 文件保留作证据与来历。
> 校验：`grep -n 'request_confirmation' microduck/btd/src/bluez.rs` 应有命中。

> 存放位置：`mobile_app/Common/patches/` —— **`microduck/` 工程未被修改**（按你的要求）。
> 目标文件：`btd/src/bluez.rs`，`serve_on_an_adapter()` 里注册 agent 的那一段。

## 1. 它解决什么

手机（HarmonyOS / iOS）配对时声明 **MITM**，机器人声明 `NoInputNoOutput`，LE Secure Connections
下这对 IO 能力对应 **Numeric Comparison**：双方屏上显示同一 6 位数、**双方都要确认**。
机器人没有屏，`btd` 原来的 agent 没有任何 handler，BlueZ 于是自动回 `User Confirmation Negative Reply`
→ SMP `Pairing Failed / Numeric comparison failed (0x0c)` → 手机报「配对码或要配对的设备配置错误」。

补丁做一件事：注册 `request_confirmation`，**总是 `Ok(())`**，并把码写进 journal。

完整证据（修复前/修复后的 btmon）：
[`../docs/evidence/btmon-huawei-numeric-comparison.md`](../docs/evidence/btmon-huawei-numeric-comparison.md)

## 2. 怎么用

```bash
# 在含有 btd 源码的树上（例如板上的 ~/duckbuild）
git apply /path/to/btd-auto-confirm.patch     # 或手动对照下面 §3 改 8 行
cargo build --release -p btd
sudo cp target/release/btd /opt/robot/daemon/current/bin/btd
sudo systemctl restart btd
```

## 3. 改了什么（核心 8 行）

```rust
 let _agent = if require_pairing {
+    let confirmation: bluer::agent::RequestConfirmationFn = Box::new(|request| {
+        Box::pin(async move {
+            tracing::warn!(passkey = %format_args!("{:06}", request.passkey), device = %request.device,
+                "numeric comparison auto-confirmed: no display on this robot, so nothing checked \
+                 the code — the bond is encrypted, its MITM flag is nominal");
+            Ok(())
+        })
+    });
     Some(
         bt.register_agent(Agent {
             request_default: true,
+            request_confirmation: Some(confirmation),
             ..Default::default()
         })
         .await?,
     )
```

## 4. 代价（必须写进发布说明）

| 项 | 影响 |
|---|---|
| **MITM 标志是名义的** | 没有人核对那 6 位数，理论上近距离攻击者可插入。加密是真的，防窃听是真的，防中间人不成立 |
| 与 `--insecure-no-pairing` 的比较 | 那个连加密都没有，Wi-Fi 密码明文过空口；这个至少加密 |
| 真正的 MITM 防护 | 需要硬件：机器人上一个按键（确认）或一块小屏（显示）。软件补不了 |
| 应用层 PIN | **不受影响**，仍是 `system.authenticate`，三次失败关会话。它才是 API 的真正门 |

## 5. 建议的上游方式

1. 把本补丁作为独立提交提到 `microduck`（`btd: answer BlueZ's numeric-comparison request`），
   提交信息里带 btmon 证据；
2. 若上游坚持「不自动确认」，替代方案是给 agent 一个可配置的确认钩子（`--confirm-pairing`），
   出货镜像默认开、开发镜像默认关；
3. 顺手把 `JustWorksRepairing` 与 `ControllerMode` 的取值写进部署文档（当前只在板上改了 `main.conf`）。

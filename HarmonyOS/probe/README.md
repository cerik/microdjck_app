# 鸿蒙 M0 探针（真机，10 分钟）

目标只有一个：**ArkWeb 能不能承载驾驶页的 WebRTC**。用同一份
[`../../Common/probe/probe.html`](../../Common/probe/probe.html)，不要另写。

## 为什么不能用模拟器

模拟器的网络与 WebRTC 实现都和真机不同，`ws://` 到局域网这一层尤其不可信。**必须真机**，且手机与
机器人（`192.168.0.9`）在同一 Wi-Fi。

## 步骤

1. **DevEco Studio** → New Project → **Empty Ability**（ArkTS）
   - 设备类型：Phone
   - `compatibleSdkVersion` ≥ 12（按你装的最新 SDK 选，App 侧逻辑不依赖更高版本）
2. 把 [`../../Common/probe/probe.html`](../../Common/probe/probe.html) 复制到
   `entry/src/main/resources/rawfile/probe.html`（`rawfile` 目录不存在就新建）
3. 用本目录的 [`Index.ets`](Index.ets) 覆盖 `entry/src/main/ets/pages/Index.ets`
4. `entry/src/main/module.json5` 加网络权限：

   ```json5
   "requestPermissions": [
     { "name": "ohos.permission.INTERNET" }
   ]
   ```

5. **允许明文 `ws://`**：在 `AppScope/app.json5`（或 `module.json5`）里按当前 SDK 的 schema 打开
   `cleartextTrafficPermitted`。字段位置随 API 版本变过，**以 DevEco 的补全/报错为准**，别照抄旧博客。
   探针里的 `MixedMode.All` 是 Web 组件的另一半。
6. 真机运行 → 输入 `192.168.0.9` → 「运行探针」→ 等 3 秒。

## 结果怎么算

| 页面上的判定 | 含义 |
|---|---|
| **视频 通** + **控制 通** | ✅ ArkWeb 可用，M2 直接按「Web 承载」走 |
| 视频 FAIL、控制 通 | datachannel 通但没有 H.264 解码 → 走原生 WebRTC，或启用设计文档 §9 的 JPEG 降级 |
| 控制 FAIL | `ondatachannel` 没触发或通道没打开 → ArkWeb 的 WebRTC 实现不可用，直接走原生 |
| 两项都 FAIL 且卡在 `ws-open` | 不是 WebRTC 问题：权限/明文/网络拦截，看 §排错 |

把页面底部「结果 JSON」贴回 [`../../Common/docs/m0-report.md`](../../Common/docs/m0-report.md) §5 的表格。

## 排错

| 现象 | 先查 |
|---|---|
| 卡在 `ws-open` 超时 | 手机与机器人是否同一 Wi-Fi；先用 App 内置浏览器打开 `http://192.168.0.9:8080/` 看页面能不能出 |
| `8443 打不开` | 机器人上 `ss -ltnp \| grep 8443`；防火墙；`mediad` 是否 active |
| 连上了但 `list` 没有 producer | 机器人管线没到 PLAYING：`journalctl -u mediad -b -n 30` |
| `sessionRejected` / robot busy | 同一时刻只允许一个消费者：先关掉网页控制台的 `connect` |
| 视频不出帧、控制正常 | 记录页面上的 `codec=` 与 offer 里的编码；这决定要不要转原生 WebRTC |
| 判定项显示「不支持」 | `RTCRtpReceiver.getCapabilities` 或 `MediaSource` 在 ArkWeb 上缺失，把 UA 一起记下来 |

## 注意

- 探针只发**零速** `robot.move`，不会让机器人动。
- 机器人现在**没接舵机**，`robot.health` 一定是 `degraded`、`control_loop.ticks=0`——这是正常的，
  不是探针失败。

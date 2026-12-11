# Microduck 手机端 · HarmonyOS

Microduck 机器鸭的鸿蒙上位机：在手机上看到机器人拍的画面、用两个摇杆驾驶、读健康状态、
执行技能、配网和更新。鸿蒙端与 Android 端共用同一套协议、同一份视觉 token、同一张图标。

## 能做什么

| 屏幕 | 能力 |
|---|---|
| 发现 | 蓝牙扫描附近机器人（广播里直接带 IPv4）、手动填 IP |
| 配网 | 蓝牙配对 → PIN 认证 → 读 Wi-Fi 列表 → 连上并拿到新地址 |
| 驾驶（横屏） | 视频满屏、双摇杆 10 Hz 控制、站立 / 驱动 / 放松、STOP 永远在右上角 |
| 健康 | 15 个关节、电池、板温、控制环、IMU、电机温度 |
| 技能 | 机器人自带的技能与策略槽位（只读展示） |
| 设置 | Wi-Fi 现状、配对状态、单摇杆模式、真实版本号、日志、重启、连接诊断 |
| 连接失败 | 四步连接链逐步标出停在哪，可降级成快照模式 |

安全约定：任何一条链路断开，机器人都会在 500 ms 内自行停止；界面不会把这件事说成「连接失败」。

## 跑起来

需要 DevEco Studio（含 SDK 26.0.0）与一台开着 USB 调试的鸿蒙手机。

```powershell
# 构建 → 安装 → 启动 → 把 ArkWeb 的调试端口转发到本机 9222
powershell -File tools\build-install.ps1
```

签名：`build-profile.json5` 里是占位符。真机自签用 DevEco 的
`File → Project Structure → Signing Configs` 自动填好即可；口令不要提交。

## 目录

```
HarmonyOS/
├─ AppScope/                    应用级配置与图标
├─ entry/src/main/ets/          原生侧（ArkTS）：页面、BLE、能力桥
├─ entry/src/main/resources/
│  └─ rawfile/app/              界面与传输（HTML/CSS/JS，在 ArkWeb 里跑）
├─ tools/                       构建、真机自测、图标生成
└─ docs/                        实现笔记（技术细节都在这里）
```

## 已知限制

- **蓝牙配网目前只到「找到机器人」**：鸿蒙侧的服务发现拿不到 GATT 表，配网页因此提供
  「用广播里的 IP 直接连接」的替代路径。驾驶、健康、技能、设置都不受影响。
- 板子没有摄像头时视频是测试图（`[media] source="test"`），这不是故障。

原因、证据与排查方法见 [docs/implementation-notes.md](docs/implementation-notes.md)。

## 相关文档

| 文档 | 内容 |
|---|---|
| [docs/implementation-notes.md](docs/implementation-notes.md) | 实现笔记：桥、BLE、构建参数、工具链的坑 |
| [../Common/docs/design.md](../Common/docs/design.md) | 传输分层、状态机、屏幕↔协议 —— 两端共用 |
| [../Common/docs/ui-spec.md](../Common/docs/ui-spec.md) | 组件契约、横竖屏、文案 |
| [../Common/docs/ui-tokens.json](../Common/docs/ui-tokens.json) | 颜色/圆角/字号的唯一来源 |
| [../mockups/README.md](../mockups/README.md) | 七块屏的视觉稿 |

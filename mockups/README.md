# Microduck 手机 App · 视觉稿 v1

> **先看整板**：[`microduck-app-mockup.png`](microduck-app-mockup.png)（2× 导出，5120 × 3320；CSS 板面 2560 × 1660）。
> **看单屏**：[`screens/`](screens)（每屏 2× 导出，含横屏驾驶）。
> **改图**：[`microduck-app-mockup.html`](microduck-app-mockup.html) —— 单文件、零依赖，浏览器直接打开。

这不是最终像素稿，也不是 App 代码；它回答的是「打开 App 的第一眼应该长什么样、拇指怎么放、
失败时先看到什么」。数值沿用 [`../Common/docs/ui-tokens.json`](../Common/docs/ui-tokens.json)，
交互契约沿用 [`../Common/docs/ui-spec.md`](../Common/docs/ui-spec.md)，传输边界沿用
[`../Common/docs/design.md`](../Common/docs/design.md)。

## 七块屏

| # | 文件 | 屏幕 | 传输 | 一句话 |
|---|---|---|---|---|
| 03 | [`screens/03-drive-landscape.png`](screens/03-drive-landscape.png) | **驾驶 · 横屏** | WebRTC 8443 | 视频满屏，左摇杆移动、右摇杆自转，STOP 永远在右上角 |
| 01 | [`screens/01-discover.png`](screens/01-discover.png) | **发现 · 我的机器人** | BLE + mDNS | 上次连接一张大卡直接「连接并驾驶」；未配网的机器也能从附近列表进来 |
| 02 | [`screens/02-provisioning.png`](screens/02-provisioning.png) | **首启 · BLE 配网** | 仅 BLE | 三步条 + 可视网络列表；密码只走蓝牙 |
| 04 | [`screens/04-health.png`](screens/04-health.png) | **健康** | WebRTC | 15/15 关节环 + 三组舵机 ID + 子系统；无摄像头显示测试图，不报红 |
| 05 | [`screens/05-skills.png`](screens/05-skills.png) | **技能** | WebRTC | 运行中卡片 + 双列技能网格；`not home yet` 原样透出 |
| 06 | [`screens/06-settings.png`](screens/06-settings.png) | **设置** | WebRTC / BLE | 换 Wi-Fi / OTA 明确标「需要蓝牙」，不是灰色哑按钮 |
| 07 | [`screens/07-link-failed.png`](screens/07-link-failed.png) | **连接失败 · 快照降级** | 8080 `/frame` | 说清 8443 不通、机器人已自停，并给「以快照模式查看」 |

## 设计取舍

1. **驾驶锁横屏，其余竖屏**。配网要键盘 + 列表，竖屏才够；驾驶要两个拇指同时按住 deadman，
   横屏才够。转屏只发生在进出驾驶页。
2. **底部五个位置，中间是「驾驶」**。不是把网页的侧栏塞进手机：主操作永远是中间那颗琥珀色按钮，
   其余四个入口保持安静。
3. **琥珀色只表示「现在能做什么」**。通道正常、关节在线用绿色；降级/缺摄像头/仅快照用琥珀；
   红色只给真正的故障（STOP、8443 失败）。
4. **状态永远可见**。驾驶页左上四颗胶囊（`bus 15/15` / `8.2 V` / `41°C` / `rtt 18 ms`），
   右上 `channel ok`；失败页四步连接链逐步标出停在哪。
5. **拒绝不翻译**。`robot.do — not home yet`、`信令端口未响应（8443）` 都保留原始信息，
   因为这句话本身就是诊断。
6. **同一套 token，两端一致**。颜色、圆角、字号、摇杆尺寸全部来自 `ui-tokens.json`；
   iOS 用 SwiftUI、鸿蒙用 ArkUI，字体各用各的，但数值不各写一份。

## 重新导出

整板（2×，5120 × 3320）：

```powershell
$edge = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"
$dir  = "E:\Work\Microduck_github\microduck_app\mockups"
& $edge --headless=new --disable-gpu --hide-scrollbars `
  --window-size=2560,1660 --force-device-scale-factor=2 `
  --screenshot="$dir\microduck-app-mockup.png" `
  "file:///$($dir.Replace('\','/'))/microduck-app-mockup.html"
```

单屏（HTML 支持 hash 选屏）：

```powershell
# 01 发现 / 02 配网 / 04 健康 / 05 技能 / 06 设置 / 07 失败
& $edge --headless=new --disable-gpu --hide-scrollbars `
  --window-size=460,944 --force-device-scale-factor=2 `
  --screenshot="$dir\screens\01-discover.png" `
  "file:///$($dir.Replace('\','/'))/microduck-app-mockup.html#01"

# 03 驾驶（横屏）
& $edge --headless=new --disable-gpu --hide-scrollbars `
  --window-size=940,470 --force-device-scale-factor=2 `
  --screenshot="$dir\screens\03-drive-landscape.png" `
  "file:///$($dir.Replace('\','/'))/microduck-app-mockup.html#hero"
```

> 没有 Edge 时，Chrome 的 `--headless=new` 参数相同；也可以直接打开 HTML 截图。

## 注意

- 图中的电量、RTT、温度、SSID、固件版本都是**仿真值**，用来检查信息密度与状态色，不是协议字段。
  2026-12-10 实机是 `192.168.3.182` / 固件 `0.17.2` / **API 41**；图中的 `10.42.0.1` / `0.14.2` / API 31
  是早期占位值，落地时以实机为准。
- 场景（客厅 / 机器鸭 / 窗光）是内嵌 SVG 示意图，没有使用外部图片；换真实摄像头截图时只替换
  [`microduck-app-mockup.html`](microduck-app-mockup.html) 里的 `#scene-room` 即可。
- 这是视觉方向稿，不是最终交互稿：真实实现以 `ui-spec.md` §3 的组件尺寸和 §3.1 的文案为准。

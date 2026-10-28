# iOS M0 探针（5 分钟）

用同一份 [`../../Common/probe/probe.html`](../../Common/probe/probe.html) 在 iPhone 上跑一遍，
确认 **Safari / WKWebView 能跑通 H.264 + datachannel**，并留下 UA 与统计。

## 方式 A：Safari（最快）

`file://` 在 iOS 上不好传，用一条局域网 HTTP 服务最省事：

```bash
# 在这台 Windows 上（Python 已装），于 mobile_app 目录执行
cd E:\Respository\Microduck\mobile_app
python -m http.server 8099 --bind 0.0.0.0
```

iPhone（与电脑、机器人同一 Wi-Fi）打开：

```
http://<这台电脑的局域网 IP>:8099/Common/probe/probe.html
```

> 第一次会弹「本地网络」授权，**必须允许**，否则访问 `192.168.0.x` 会静默失败。

## 方式 B：WKWebView

1. 新建 SwiftUI 工程，把 `probe.html` 加进 bundle。
2. `WKWebView` 加载：

   ```swift
   let url = Bundle.main.url(forResource: "probe", withExtension: "html")!
   webView.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
   ```

3. `Info.plist` 至少要有：

   ```xml
   <key>NSLocalNetworkUsageDescription</key>
   <string>用于连接同一 Wi-Fi 上机器人的 8080 / 8443 端口</string>
   <key>NSAppTransportSecurity</key>
   <dict><key>NSAllowsLocalNetworking</key><true/></dict>
   ```

   `NSAllowsLocalNetworking` 覆盖 `http://192.168.x` 与 `ws://192.168.x`，**不要**开 `NSAllowsArbitraryLoads`。

## 结果怎么算

| 判定 | 含义 |
|---|---|
| 视频 通 + 控制 通 | ✅ iOS 基线成立（Safari 的 WebKit 与 WKWebView 同源，后续原生壳直接接原生 WebRTC 亦可） |
| 视频 FAIL | iPhone 的 H.264 解码能力/封装差异，记录 `codec=` 与 UA |
| 控制 FAIL | `ondatachannel` 或通道未开 |

把底部「结果 JSON」贴回 [`../../Common/docs/m0-report.md`](../../Common/docs/m0-report.md) §5。

## 注意

- iOS Safari 上 `MediaSource` 历来不可用（`isTypeSupported` 可能为 false），探针会显示「仅 MSE」或
  `n/a`——**这不代表 H.264 不能解**，以「视频 通」为准。
- 同一时刻只允许一个消费者：先在网页控制台上 `disconnect`，再跑探针。

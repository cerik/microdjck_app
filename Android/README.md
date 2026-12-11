# Microduck Android

Kotlin + Jetpack Compose 的 Android 上位机。第一个里程碑只做**只读**：

- 连接板子 8443 的 WebRTC 信令（地址在 App 里填）；
- 接收视频轨（当前机器人是测试图）；
- 在 datachannel 上调用 `hello`、`robot.health`、`system.info`、`robot.mode`；
- 展示发现/状态/健康页；
- **不发送** `robot.move`、`robot.stop`、`robot.do`。

驾驶页目前是只读预览，摇杆不接线；技能页明确写着“暂不启用”。

**状态**：`:app:assembleDebug` 通过（APK ~53 MB），`:app:testDebugUnitTest` 4 项通过；
8443 的信令/ICE/datachannel 已用同一序列的探针在真机上跑通。
还没在 Android 设备上跑过（手头没有 Android 真机，模拟器测不了 BLE）。

## 目录

```text
Android/
  app/src/main/java/com/microduck/app/
    MainActivity.kt
    ui/                  Compose 页面 + 底部导航
    data/                RobotSession / RobotHealth
    transport/           WebRTC 信令、PeerConnection、JSON-RPC、tokens
    common/DesignTokens.kt   由 scripts/gen-tokens.py 生成
  app/src/main/res/      manifest / theme / icon
```

## 工具链（本机）

| 项 | 路径 / 版本 |
|---|---|
| JDK | `D:\Android\jdk-21`（Microsoft OpenJDK 21.0.13.1 LTS） |
| Android SDK | `D:\Android\Sdk`（command-line tools；platform/build-tools 由 sdkmanager 安装） |
| Gradle | `D:\Android\gradle\gradle-8.11.1` |
| AGP / Kotlin | `8.7.3` / `2.0.21` |
| WebRTC | `io.github.webrtc-sdk:android:125.6422.07` |

Android Studio 不是必须的；用命令行构建即可。装 Android Studio 后把 SDK 指向
`D:\Android\Sdk` 即可打开本工程。

## 构建

用工程自带的 wrapper（首次会从腾讯镜像下载 Gradle 8.11.1，约 130 MB）：

```powershell
$env:JAVA_HOME = "D:\Android\jdk-21"
$env:ANDROID_HOME = "D:\Android\Sdk"
$env:ANDROID_SDK_ROOT = "D:\Android\Sdk"

cd <repo>\microduck_app\Android
.\gradlew.bat :app:assembleDebug
```

APK 在 `app/build/outputs/apk/debug/app-debug.apk`（debug 包 ~53 MB，WebRTC 原生库占大头）。

不装 wrapper 也可以用本机的 Gradle：

```powershell
D:\Android\gradle\gradle-8.11.1\bin\gradle.bat -p <repo>\microduck_app\Android :app:assembleDebug
```

单元测试：

```powershell
.\gradlew.bat :app:testDebugUnitTest        # 4 passed
```

`RobotHealthTest` 用的是真机 `robot.health` / `system.info` / `robot.mode` 的原样报文，
覆盖电池、控制环、IMU、电机温度，以及「没有电池/没有舵机」「模拟机 serial=null」两种缺字段情况。

首次构建要联网拉 AGP/Kotlin/Compose/WebRTC 依赖；`settings.gradle.kts` 里已配阿里云镜像
（`gradle-plugin`、`public`、`central`），Gradle 发行包走腾讯镜像。

## 协议验证（无头客户端，与 App 同序列）

没有 Android 真机时，用 [`Common/probe/duck_webrtc_probe.py`](../Common/probe/duck_webrtc_probe.py)
（`aiortc`）跑**与 App 完全相同的序列**：
`welcome → list → startSession(peerId) → sessionStarted → peer(offer) → answer → peer(ice) → datachannel`。

跑通的结论（每一步的报文原文与数字属于测量记录，在 [m0 报告](../Common/docs/m0-report.md) 里）：

- 信令 `list` 的 `meta` 已经带 `name` / `release` / `api_version`，客户端不必猜对面是谁；
- ICE 机器人给 host + srflx 候选，`pc state=connected`；
- 控制通道由**机器人**创建，客户端只接收，`readyState=open`；
- `hello` / `robot.health` / `system.info` / `robot.mode` 返回真机报文 —— `RobotHealthTest`
  的夹具就是这几条原样报文。

**`hello` 曾经在两条传输上都失败**，原因不在协议：`updaterd` 没运行，且 `/etc/robot/trusted_keys`
是空的（`updaterd` 拒绝以空信任锚启动）。`install.sh --app` 会装 `trusted_keys` 与 `updater.toml`
并启用 `updaterd` —— 所以 `hello` 失败要读作「板子没配好」，不是「App 有 bug」。

## 在模拟器上能测什么

- Compose UI、连接状态、`/frame` 测试图；
- WebRTC 8443 的信令/视频/datachannel（模拟器所在的网络能到板子时）；
- **不能测 BLE**：Android 模拟器没有真实 GATT，`BluetoothLeScanner` 不可用。
  因此 BLE 端到端必须用一台 Android 真机；暂时用 Windows + `bleak` 的实测结果作为协议基线。

Windows BLE 基线（`bleak`，测量记录见 [m0.5 报告](../Common/docs/m0.5-ble-report.md)）：

- 扫得到广播、连得上 GATT，`system.authenticate` / `robot.health` / `system.info` 在同一连接里通过；
- 板子开了 `--require-pairing` 之后，**未配对的链路读 GATT 就被拒**
  （`duck_ble_probe.py` 以 exit=4 明确报这一条）。

## 协议事实（与具体某台板子无关）

| 项 | 值 |
|---|---|
| WebRTC 信令 | `ws://<板子>:8443`，**明文**（manifest 里 `usesCleartextTraffic="true"`） |
| 视频 | H.264；分辨率与帧率由 `mediad` 的管线决定，**不是常量**，别写死 |
| 控制通道 | 机器人创建 datachannel，客户端只接收 |
| API 版本 | 客户端在 `hello` 里报自己的；不一致只作提示、不是门禁（不认识的调用会明确回错） |
| 8080 | 页面 + `/frame` 快照，不是视频流 |
| 地址与凭据 | `/etc/robot/app.txt`（0640 root:robot，含 PIN）—— 每台板子自己的值只在这里 |

## 下一步

1. 拿到 Android 真机后在设备上跑一遍：`adb install -r app-debug.apk`，确认 8443 视频 + `robot.health`；
   模拟器只能测 UI/WebRTC，测不了 BLE；
2. 接 BLE 客户端（扫描/连接/authenticate/health），需要 Android 真机；现在机器人要求配对，
   未配对的电脑连 GATT 就会被拒——`Common/probe/duck_ble_probe.py` 会以 exit=4 明确报告这一点；
3. 经确认后再接摇杆与 `robot.move`，STOP 永远保持可见；
4. 驾驶页横屏 + 视频满屏，按 `ui-spec.md` 的尺寸落地；
5. `helloError` 只在真的失败时显示 —— 板子配好之后它不该常驻。

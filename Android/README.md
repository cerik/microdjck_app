# Microduck Android

Kotlin + Jetpack Compose 的 Android 上位机。第一个里程碑只做**只读**：

- 连接 `192.168.3.182:8443` 的 WebRTC 信令；
- 接收视频轨（当前机器人是测试图）；
- 在 datachannel 上调用 `hello`、`robot.health`、`system.info`、`robot.mode`；
- 展示发现/状态/健康页；
- **不发送** `robot.move`、`robot.stop`、`robot.do`。

驾驶页目前是只读预览，摇杆不接线；技能页明确写着“暂不启用”。

**状态**：`:app:assembleDebug` 通过（APK ~53 MB），`:app:testDebugUnitTest` 4 项通过；
8443 的信令/ICE/datachannel 已用同一序列的探针在真机上跑通。
还没在 Android 设备上跑过——本机只有 HarmonyOS 真机，模拟器又测不了 BLE。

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

cd E:\Work\Microduck_github\microduck_app\Android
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

## 真机协议验证（2026-12-10，无 Android 设备）

没有 Android 真机/模拟器时，用 [`Common/probe/duck_webrtc_probe.py`](../Common/probe/duck_webrtc_probe.py)
（`aiortc`）跑**与 App 完全相同的序列**：
`welcome → list → startSession(peerId) → sessionStarted → peer(offer) → answer → peer(ice) → datachannel`。
结果：

| 步骤 | 结果 |
|---|---|
| 信令 | `producer id=b7520b3f…`，`meta={api_version:41, name:duck-4feb, release:0.17.2…}` |
| ICE | 机器人给出 6 个 host + 3 个 srflx 候选（含 `192.168.3.182`），`pc state=connected` |
| 控制通道 | 机器人主动建 `control`，`readyState=open` |
| `hello` | ❌→✅（2026-12-11 起）`{"api_version":41,"daemon_version":"0.17.2","revision":"e8800ad…"}` |
| `robot.health` | ✅ `healthy:true`、100.0 %、8.278 V、50.03 Hz、`missed:1`、IMU ready、电机 20 °C、CPU 40 °C |
| `system.info` | ✅ `duck-4feb` / `80785dacabe2a820` / uptime 354 s |
| `robot.mode` | ✅ `walk` |

**`hello` 曾经在两条传输上都失败**，原因是 `updaterd` 没运行、且 `/etc/robot/trusted_keys` 是空的
（`updaterd` 拒绝以空信任锚启动）。部署套件的 `install.sh --app` 现在会装 `trusted_keys` 与
`updater.toml` 并启用 `updaterd`，所以 `hello` 正常返回；`helloError` 那条告警也随之不再出现。

## 机器人侧已就绪（2026-12-11）

板子用 `microduck_build/radxa/deploy` 的 `./deploy.sh --app` 重装过，现在：

| 项 | 状态 |
|---|---|
| 8443 视频 + 控制 + datachannel | ✅ `mediad` active |
| `hello` / `robot.health` / `system.info` / `robot.mode` | ✅ 全部通过 |
| BLE | ✅ `btd` active，**`--require-pairing` 生效**：未配对的电脑连 GATT 就被拒 |
| 广播里的 IPv4 | ✅ `192.168.3.182`（不再是 `0.0.0.0`） |
| `net.scan` / `net.connect` | ✅ wifi 已交给 NetworkManager（`robot-wifi`） |
| 交接信息 | `/etc/robot/app.txt`：name / serial / address / webrtc / ble / pin |

App 需要的四样东西都在，**驾驶与技能仍未接入**（这是 App 侧故意留着的）。

## 在模拟器上能测什么

- Compose UI、连接状态、`/frame` 测试图；
- WebRTC 8443 的信令/视频/datachannel（模拟器网络能到 `192.168.3.182` 时）；
- **不能测 BLE**：Android 模拟器没有真实 GATT，`BluetoothLeScanner` 不可用。
  因此 BLE 端到端必须用一台 Android 真机；本机现在只有 HarmonyOS 真机，
  这一项暂时用 Windows + `bleak` 的实测结果作为协议基线。

Windows BLE 基线（2026-12-10）：

- 扫描到 `duck-4feb`，RSSI −55，service `6f5d2a10-…`；
- 连接、`system.authenticate`、`robot.health`、`system.info` 成功；
- `hello` 因 `updaterd` stopped 返回 `Updater is not answering`；
- 广播 IPv4 = `0.0.0.0`，因为 configd / NetworkManager 缺失。

## 连接事实

| 项 | 值 |
|---|---|
| 机器人 | `duck-4feb` / `192.168.3.182` |
| WebRTC 信令 | `ws://192.168.3.182:8443`（明文，manifest 里 `usesCleartextTraffic="true"`） |
| 视频 | H.264（当前测试图，5 fps） |
| 控制通道 | 机器人创建 datachannel，客户端只接收 |
| API | 41（`RobotSession.API_VERSION`，`hello` 里回传） |
| 8080 | 页面 + `/frame` 快照，不是视频流 |
| BLE | `btd` **active 且要求配对**（部署包 `--app` 落的 drop-in）；广播里带真实 IPv4 |
| wifi | NetworkManager 接管 `wlan0`（`robot-wifi`），`net.scan/connect` 可用 |
| 交接信息 | `/etc/robot/app.txt`（0640 root:robot，含 PIN） |

## 下一步

1. 拿到 Android 真机后在设备上跑一遍：`adb install -r app-debug.apk`，确认 8443 视频 + `robot.health`；
   模拟器只能测 UI/WebRTC，测不了 BLE；
2. 接 BLE 客户端（扫描/连接/authenticate/health），需要 Android 真机；现在机器人要求配对，
   未配对的电脑连 GATT 就会被拒——`Common/probe/duck_ble_probe.py` 会以 exit=4 明确报告这一点；
3. 经确认后再接摇杆与 `robot.move`，STOP 永远保持可见；
4. 驾驶页横屏 + 视频满屏，按 `ui-spec.md` 的尺寸落地；
5. 板子现在 `hello` 已通过，`helloError` 那条告警可以留着不显示（或只在非 0 时显示）。

# 从一台全新的 Orange Pi Zero 3W 到「手机能配网、能驾驶」

> 目标状态：**BLE 能扫到、能配对、能读广播里的 IP、能认证、能列 SSID**；**WebRTC 能出视频、能收 RPC**。
> 全部步骤在 `192.168.0.9` 这台真机上跑通过（2026-10-28），凡是「期望输出」都是从现场粘下来的。
> 总耗时：**约 2 小时**（其中板上编译 10 分钟、烧卡 20 分钟，其余是等待与验证）。

> ⚠️ **开工前先读两件事**
> 1. **卡**：本板在验证「重启持久化」时 microSD 读超时（`smc 1 p0 err, cmd 18, RD DTO`）起不来。
>    动手前先确认卡是高耐久卡；**不要在系统卡上 `cargo build`**（写 1–2 GB）。见 §8.1、§15.1。
> 2. **重启验收**：装完必须真重启一次（§12.5.2），只 `systemctl restart` 不算验过。

---

## 0. 这份文档对应的「当前状态」

> **完成度（2026-10-28 15:40）**：§2–§14 全部在真机上走通过；**§12.5.2 的真重启验证被硬件打断**
> （microSD 读超时，见 §15.1）。换卡重烧后按本文件重走，并把 §12.5.2 补做一遍即可。

做完 §2–§13，下面每一条都为真：

| 项 | 值 / 判据 |
|---|---|
| 系统 | `Orange Pi 1.0.2 Resolute`（Ubuntu 26.04）、内核 `6.6.98-sun60iw2`、aarch64 |
| 机器人软件 | `0.17.2`，**API v41** |
| 在跑的服务 | `robotd` `mediad` `configd` `updaterd` **`btd`**（前四个镜像自带，`btd` 本文件装） |
| 端口 | `8080`（页面 + `/frame` 快照）、`8443`（WebRTC 信令） |
| BLE | `hci0` UP、广播 `orangepizero3w`、服务 `6f5d2a10-…`、**广播里带 IPv4** |
| 配对 | `--require-pairing` 开；Huawei Mate 80 Pro `Bonded: yes`、链路加密 |
| PIN | `robotctl system pin` → 非 `000000` |
| WebRTC | H.264 256×144 @5fps、datachannel 上 `hello`/`robot.health` 往返 |

**不在这份文档的范围里**：舵机 15 颗改 ID/波特率、IMU 接线、站立与走路策略、热点（AP）模式。
舵机与 IMU 见 [`../../../microduck/doc-cerik/orangepi-zero3w-adaptation.md`](../../../microduck/doc-cerik/orangepi-zero3w-adaptation.md)；
AP 模式见 [`ble-provisioning.md`](ble-provisioning.md) §3.3（本期不做）。

---

## 1. 物料与前置

| 类别 | 需要什么 | 说明 |
|---|---|---|
| 主控 | Orange Pi Zero 3W（4 GB） | 本文件的目标板 |
| 存储 | 高耐久 microSD 32/64 GB | 普通卡会出 `smc ... RD DTO` 读超时 |
| 供电 | Type-C 5 V/3 A 或 40 pin 的 5 V | 板子单独一路 |
| 网络 | 能上外网的 Wi-Fi（或网线） | `apt`、`cargo`、`pip` 都要 |
| 调试 | USB-TTL 串口线（3.3 V）**可选** | 没有就全靠 SSH；首启不确定 IP 时很有用 |
| 本机 | Windows + `ssh` + `python3` + `pip` | 本文件用 Windows 做客户端 |
| 机器人软件产物 | `robotd/robotctl/sounds/configd/mediad/updaterd` | **镜像里已带**（本机实测），不需要自己编 |

> 判断镜像是否已带这六个：`ls /opt/robot/daemon/current/bin/`。本机是
> `configd mediad robotctl robotd sounds updaterd` —— **只缺 `btd`**。

---

## 2. 烧系统、首次上电

- [ ] 用 **balenaEtcher**（Windows）把官方镜像写到卡上；**必须高耐久卡**。
- [ ] 插卡上电。首启会扩根分区并重启一次，耐心等。
- [ ] 默认用户 `orangepi`，默认密码 `orangepi`（本机实测）。
- [ ] 串口（可选）：USB-TTL 接板子调试串口，`115200 8N1`，能看到 `console=ttyS0,115200`。

✅ 期望：能登录，`uname -a` 里有 `sun60iw2`。

> **卡出问题的样子**（实测遇到过）：所有命令 `Input/output error`、SSH 空 banner、
> `smc 1 p0 err, cmd 18, RD DTO`。换卡重烧，别在坏卡上折腾。

---

## 3. 联网、换源、装基础工具

```bash
# 有线最省事；无线：
sudo nmcli device wifi connect "<SSID>" password "<密码>"
ip -4 addr show | grep inet          # 记下板子的 IP，例如 192.168.0.9/24
```

换国内源（Ubuntu 26.04 的源文件在 `/etc/apt/sources.list.d/`，按镜像实际情况改）：

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install curl git build-essential pkg-config rsync
```

✅ 期望：`apt update` 无 `Temporary failure resolving`。

从这台机器登一次，确认免密或记下密码（本文件后面全用 SSH）：

```powershell
ssh orangepi@192.168.0.9      # 密码 orangepi
```

---

## 4. 开 UART2 / I2C0（要接舵机与 IMU 才需要）

> 只做「BLE + WebRTC」可以**跳过本节**。本机的 UART2 与 I2C0 已经开好
> （`/dev/ttyS2`、`/dev/i2c-0` 存在，IMU 在 `0x6a`）。

```bash
grep overlays /boot/orangepiEnv.txt      # 期望一行，含 i2c0 uart2
ls -l /dev/ttyS2 /dev/i2c-0
```

不对就按主文档 §3.12 加 overlay 再重启。**overlay 只能写一行**，写两行会静默失效。

---

## 5. 确认「六件套」在线

```bash
systemctl is-active robotd mediad configd updaterd
ss -ltnp | grep -E ':8080|:8443'
curl -s -o /tmp/f.png -w 'http=%{http_code} type=%{content_type} bytes=%{size_download}\n' \
     http://127.0.0.1:8080/frame
robotctl health | head -5
```

✅ 期望（本机实测）：

```text
active
active
active
active
LISTEN 0 128 0.0.0.0:8443 0.0.0.0:*
LISTEN 0 128 0.0.0.0:8080 0.0.0.0:*
http=200 type=image/png bytes=10492
robot degraded: no robot on the motor bus after N attempts; is servo power on and the bus wired?
  imu  ready, …
```

> **`degraded` 是正常的**（没接舵机时）。它不影响 BLE，也不影响 WebRTC。

---

## 6. WebRTC 基线验收（不用装 App）

在任意能访问板子的电脑上：

```powershell
start "E:\Respository\Microduck\mobile_app\Common\probe\probe.html"
```

填板子 IP → 点「运行探针」。

✅ 期望（实测 2.2 秒）：

```text
✓ 信令已连上 ws://192.168.0.9:8443
✓ producer … {"api_version":"41","name":"orangepizero3w","release":"0.17.2 …"}
✓ offer 视频编码：a=rtpmap:96 H264/90000
✓ ICE/DTLS connected（约 255 ms）
✓ 控制通道已打开（control）
✓ 视频已解码（约 151 ms 后出帧）
✓ hello → api v41
✓ system.authenticate 被拒（预期）：not available over WebRTC
✓ robot.move 零速 → {"accepted":true}
判定：视频 通 · 控制 通
```

到这一步，**Wi-Fi 侧就绪**。下面开始 BLE。

---

## 7. BLE 第一步：确认硬件与 BlueZ 就绪

```bash
systemctl is-active bluetooth                  # active
hciconfig hci0 | head -2                       # UP RUNNING
bluetoothctl --version                         # 5.85 左右
dpkg -l bluez | tail -1                        # ii  bluez 5.85-…
```

顺便确认两个「让 btd 能用」的授权已存在（镜像自带）：

```bash
systemctl cat configd.service | grep ExecStart
# 期望：ExecStart=/opt/robot/daemon/current/bin/configd --allow-user btd,nfcd
grep allow_users /etc/robot/updater.toml
# 期望：allow_users = ["btd", "mediad"]
```

> 若 `hciconfig` 没有 `hci0`：AIC8800 的蓝牙挂在 UART 上，上电后要等十几秒才出现。

---

## 8. BLE 第二步：编译 `btd`（在板上编）

### 8.1 为什么在板上编（以及为什么不建议在系统卡上编）

- 板上自带 `rustc 1.93.1` / `cargo` / `gcc`，8 核、3.8 GB、25 GB 空闲，**技术上够用**；
- 交叉编译要 cargo-zigbuild + sysroot，本机（Windows）不具备；
- **注意**：完整 workspace 会拉 `pollen-robotics/bmi088-rs`（`tof` 的依赖）走 github.com，
  而这块板子的网络 **github.com 超时**（`codeload.github.com` 却正常），`cargo` 会永远停在
  `Updating crates.io index`。所以要**裁剪 workspace**。

> ⚠️ **风险（实测付出过代价）**：一次 release 构建会在 `target/` 下写 **1–2 GB**。本板原先那张
> microSD 已经报过 `EIO`，被这轮写入 + 一次重启彻底拖垮（`smc … RD DTO`，见 §15.1）。
> 所以：
> 1. **先确认卡是高耐久卡**，否则别在板上编；
> 2. 或把 build 目录指到 U 盘：`export CARGO_TARGET_DIR=/mnt/usb/duck-target`；
> 3. 有条件就用一台 Linux x86 机器按 `microduck` 主文档 §4 的方式**交叉编译**（本文件 §8 只是
>    「手上只有这台板子」时的可行路径，不是首选）。

### 8.2 传源码

在开发机（有仓库的机器）上：

```bash
git -C <repo> archive --format=tar.gz -o microduck-src.tar.gz HEAD
scp microduck-src.tar.gz orangepi@192.168.0.9:~
```

### 8.3 板上：裁剪 + 换源 + 编译

```bash
mkdir -p ~/duckbuild && tar -xzf ~/microduck-src.tar.gz -C ~/duckbuild
cd ~/duckbuild && cp Cargo.toml Cargo.toml.full

cat > Cargo.toml <<'EOF'
[workspace]
members = ["btd", "duck-ble", "duck-ipc-proto"]
default-members = ["btd"]
resolver = "2"

[workspace.package]
version = "0.17.2"
edition = "2024"
rust-version = "1.89"
license = "Apache-2.0"

[workspace.dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
semver = { version = "1", features = ["serde"] }
thiserror = "2"
tokio = "1"
clap = { version = "4", features = ["derive"] }
tracing = "0.1"
tracing-subscriber = { version = "0.3", features = ["env-filter"] }
EOF

mkdir -p ~/.cargo
cat > ~/.cargo/config.toml <<'EOF'
[source.crates-io]
replace-with = "tuna"

[source.tuna]
registry = "sparse+https://mirrors.tuna.tsinghua.edu.cn/crates.io-index/"
EOF

cargo build --release -p btd
./target/release/btd --version
```

✅ 期望：日志末尾是 `Finished` … `target(s) in 9m 24s`；`./target/release/btd --version` 输出 `btd 0.17.2`；产物约 7.3 MB。

> 换源的理由：不换的话 `Updating crates.io index` 会卡住（本机实测 2 分钟无进展）。
> 换完立刻出现 `Downloaded anstream v1.0.0 (registry tuna)` 这类行。

---

## 9. BLE 第三步：安装 `btd`

> ⚠️ **不要用 `install`**：这块板的 `/usr/bin/install` 是 cargo coreutils 的 Rust 版
> （`/usr/bin/install -> ../lib/cargo/bin/coreutils/install`），在 `sudo bash -lc` 下报
> `install: No such file or directory`。用 `cp` + `chmod`。

```bash
# 1) 系统用户与组
sudo cp ~/duckbuild/btd/systemd/sysusers.d/btd.conf /usr/lib/sysusers.d/btd.conf
sudo systemd-sysusers /usr/lib/sysusers.d/btd.conf
getent passwd btd
# 期望：btd:x:980:980:Robot BLE transport adapter:/:/usr/sbin/nologin

# 2) 二进制 —— 放在「更新不会覆盖」的位置（关键）
sudo mkdir -p /opt/robot/local/bin
sudo cp ~/duckbuild/target/release/btd /opt/robot/local/bin/btd
sudo chown root:root /opt/robot/local/bin/btd
sudo chmod 0755      /opt/robot/local/bin/btd
/opt/robot/local/bin/btd --version        # 期望：btd 0.17.2

# 3) systemd 单元（仓库原样）
sudo cp ~/duckbuild/btd/systemd/btd.service /etc/systemd/system/btd.service
sudo chmod 0644 /etc/systemd/system/btd.service
```

### 9.1 为什么不是 `/opt/robot/daemon/current/bin/`

`current` 是**更新会整体替换**的目录（`robotctl update apply` 把链接/目录指向新版本）。
把手工编的二进制放进去，一次更新就没了——这是本仓库自己踩过的坑
（`docs/project/install-path-gap.md` 记的 `btd.service` 203/EXEC）。

所以：**二进制放 `/opt/robot/local/bin/`，由 drop-in 指定 ExecStart**（见 §11）。
更新之后 `btd` 仍在，只有当你决定把 `btd` 打进 release 的 `staged/` 时再改回 `current/bin`。

> 原来的 `/opt/robot/daemon/current/bin/btd` 副本可以删掉，避免出现两份不同版本：
> `sudo rm -f /opt/robot/daemon/current/bin/btd`

---

## 10. BLE 第四步：打「自动确认」补丁（**配对必需**）

### 10.1 不打会怎样

HarmonyOS / iOS 配对时声明 **MITM**，机器人声明 `NoInputNoOutput`，LE Secure Connections 下
这对 IO 能力对应 **Numeric Comparison**：双方各显示同一个 6 位数、**双方都要确认**。
机器人无屏、agent 又没有 `request_confirmation` 处理 ⇒ BlueZ 自动回否决：

```text
< SMP: Pairing Request    IO capability: KeyboardDisplay, Bonding MITM SC
> SMP: Pairing Response   IO capability: NoInputNoOutput, Bonding MITM SC
@ MGMT: User Confirmation Negative Reply
> SMP: Pairing Failed     Reason: Numeric comparison failed (0x0c)
```

手机侧表现：**不要求输密码**，直接「配对码或要配对的设备配置错误」。
完整证据：[`evidence/btmon-huawei-numeric-comparison.md`](evidence/btmon-huawei-numeric-comparison.md)。

### 10.2 打补丁

```bash
cd ~/duckbuild
git apply /path/to/mobile_app/Common/patches/btd-auto-confirm.patch
# 没有 git 就按 patches/README.md §3 手改 8 行（⚠️ 该源码是 CRLF，手改注意）
cargo build --release -p btd        # 增量，实测 55 s
sudo cp -f target/release/btd /opt/robot/local/bin/btd
sudo chown root:root /opt/robot/local/bin/btd && sudo chmod 0755 /opt/robot/local/bin/btd
sudo systemctl restart btd
```

补丁做什么：注册 `request_confirmation` → 总是 `Ok(())`，并把确认码写进 journal：

```rust
let confirmation: bluer::agent::RequestConfirmationFn = Box::new(|request| {
    Box::pin(async move {
        tracing::warn!(passkey = %format_args!("{:06}", request.passkey), device = %request.device,
            "numeric comparison auto-confirmed: no display on this robot …");
        Ok(())
    })
});
```

**代价必须知道**：没人核对那 6 位数，bond 的 **MITM 标志是名义的**。加密是真的（防窃听），
防中间人不成立；真正的 MITM 防护需要机器人上一个确认键或小屏。API 的门仍是应用层 PIN。

---

## 11. BLE 第五步：BlueZ 两处调整 + 启动

```bash
sudo cp /etc/bluetooth/main.conf /etc/bluetooth/main.conf.bak-$(date +%s)
sudo sed -i 's/^#ControllerMode = dual/ControllerMode = le/'              /etc/bluetooth/main.conf
sudo sed -i 's/^#JustWorksRepairing = never/JustWorksRepairing = always/' /etc/bluetooth/main.conf
grep -nE '^ControllerMode|^JustWorksRepairing' /etc/bluetooth/main.conf
# 期望：53:ControllerMode = le   104:JustWorksRepairing = always

# 打开配对（drop-in，不动 unit 本体）
sudo mkdir -p /etc/systemd/system/btd.service.d
sudo tee /etc/systemd/system/btd.service.d/10-require-pairing.conf >/dev/null <<'EOF'
[Service]
ExecStart=
ExecStart=/opt/robot/local/bin/btd --require-pairing
EOF

sudo systemctl restart bluetooth
sudo systemctl daemon-reload
sudo systemctl enable --now btd
sleep 3
systemctl is-active btd
sudo journalctl -u btd -n 5 --no-pager
```

✅ 期望日志：

```text
btd: starting service="btd" build=0.17.2 …
btd::bluez: serving BLE adapter="hci0" bd_addr=10:11:12:13:14:15
            service=6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019 pairing=true max_adv_len=251
btd::bluez: GATT application registered; waiting for a central
```

再确认 BR/EDR 真的关了（否则手机可能先试经典通道）：

```bash
btmgmt info | grep 'current settings'
# 期望含 le、不含 br/edr
```

> **改 BD 地址这条路是死的**：`btmgmt public-addr 88:E9:8B:41:D1:A9` → `status 0x0b (Rejected)`。
> 这颗控制器不允许运行时改公共地址，所以「全批 `10:11:12:13:14:15`」只能靠
> LE static random / 出厂写入解决（见 [`ble-provisioning.md`](ble-provisioning.md) §6）。

---

## 12. BLE 第六步：设 PIN 与现场留痕

```bash
sudo robotctl system set-pin 123456       # 六位；出货前换随机值并贴机身
robotctl system pin
# 期望：pairing PIN  123456
```

在机器人上留一份状态说明，避免几个月后没人知道这台的配置：

```bash
sudo tee /etc/robot/BLE-PAIRING-STATE.txt >/dev/null <<'EOF'
BLE PAIRING STATE
  btd:        active, --require-pairing（drop-in: /etc/systemd/system/btd.service.d/）
  patch:      自动确认 Numeric Comparison（见 mobile_app/Common/patches/）
  PIN:        123456  ← 出货前必须换随机值
  BD addr:    10:11:12:13:14:15（BSP 占位，非唯一）
  main.conf:  ControllerMode=le, JustWorksRepairing=always（备份 main.conf.bak-*）
EOF
```

### 12.1 出货前必须做（PIN）

| # | 做什么 | 为什么 |
|---|---|---|
| 1 | `sudo robotctl system set-pin <随机六位>` | 出厂 `000000` 是公开的；本文件示例里的 `123456` 也一样弱 |
| 2 | 把 PIN 写进装配台账 + 贴在机身（或随机装箱卡） | 丢了只能通过 SSH 用 `robotctl system set-pin` 重设 |
| 3 | 改完复核：`robotctl system pin` | 这一条是**唯一**能从机器人侧读回来的确认 |
| 4 | 同一批的多台，**PIN 各不相同** | 一台泄漏不牵连整批 |

> PIN 目前只是「弱口令 + 三次失败关会话」。它挡得住凑巧，挡不住特意。
> 真正的升级路径在 [`ble-provisioning.md`](ble-provisioning.md) §6（逐台随机 + 机身标签 + 唯一 BD 地址）。

---

## 12.5 重启与更新后的持久化（本文件的关键交付）

「装好能用」和「重启后还能用」是两件事。`btd` 这套东西要活下来，靠的是下面**四个位置**同时正确：

| # | 位置 | 应该是什么 | 丢了会怎样 |
|---|---|---|---|
| 1 | `/opt/robot/local/bin/btd` | 二进制（root:root 0755） | 起不来，`203/EXEC` |
| 2 | `/etc/systemd/system/btd.service` | 仓库原样的 unit | `Unit btd.service could not be found` |
| 3 | `/etc/systemd/system/btd.service.d/10-require-pairing.conf` | `ExecStart=/opt/robot/local/bin/btd --require-pairing` | 用了 unit 里的默认路径（`current/bin`），更新后失效 |
| 4 | `/etc/bluetooth/main.conf` | `ControllerMode = le`、`JustWorksRepairing = always` | 手机可能先试 BR/EDR，配对报「配置错误」 |

**为什么第 1 项不是 `current/bin`**：`current` 会被 `robotctl update apply` 整体替换，
手工放进去的二进制必丢（见 §9.1）。放在 `/opt/robot/local/` 才不会被更新波及。

### 12.5.1 一次性确认（两分钟）

```bash
systemctl is-enabled btd                 # enabled      ← 开机自启
systemctl show btd -p ExecStart --value  # path=/opt/robot/local/bin/btd …
systemctl is-active btd                  # active
ls -l /opt/robot/local/bin/btd           # 存在且 0755
cat /etc/systemd/system/btd.service.d/10-require-pairing.conf
grep -nE '^ControllerMode|^JustWorksRepairing' /etc/bluetooth/main.conf
bluetoothctl show | grep -E 'Pairable|UUID: Vendor'
# 期望：Pairable: yes；UUID: Vendor specific (6f5d2a10-…)
```

### 12.5.2 真重启验证（**必做一次**，不是可选项）

```bash
sudo systemctl reboot
# 等板子回来（SSH 或串口）
uptime -p
systemctl is-active robotd mediad configd updaterd btd
systemctl show btd -p ExecStart --value
bluetoothctl devices            # 手机那条 bond 应该还在（/var/lib/bluetooth 持久化）
bluetoothctl show | grep -E 'Pairable|UUID: Vendor'
robotctl system pin             # PIN 不应变
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/frame
```

通过标准（5 条全绿）：

1. 五个服务 `active`；
2. `ExecStart` 指向 `/opt/robot/local/bin/btd`；
3. `Pairable: yes` 且广告里带 `6f5d2a10-…`；
4. 手机重新连接/配对仍然成功（bond 在 `/var/lib/bluetooth` 里，重启不丢）；
5. 8080/8443 都还在。

> ⚠️ **本文件在 2026-10-28 的那次重启验证没跑完**：板子重启时 microSD 读超时
> （`smc 1 p0 err, cmd 18, RD DTO`），起不来。这不是 `btd` 的问题，是卡的问题 ——
> 恢复与原因见 §15.1。等换了卡，**这一节必须重跑一遍**再算完成。

### 12.5.3 更新之后的自检（`robotctl update apply` 之后）

```bash
systemctl is-active btd || sudo systemctl restart btd
systemctl show btd -p ExecStart --value   # 仍应是 /opt/robot/local/bin/btd
```

只要第 1–4 项没被人改过，更新后 `btd` 会自动继续工作。**唯一会被更新带走的是
`/opt/robot/daemon/current/bin/` 里的东西** —— 我们已经不往那里放东西了。

---

## 13. 验收 A：电脑侧（扫描 + 广播 IP + RPC）

```powershell
cd E:\Respository\Microduck\mobile_app
pip install bleak
$env:DUCK_PIN = "123456"
python Common\probe\duck_ble_probe.py
```

✅ 期望（实测 16.5 秒）：

```text
found 1 candidate(s):
  'orangepizero3w'  10:11:12:13:14:15  rssi=-46  service=True
    adv IPv4 = 192.168.0.9  (extended twin)      ← 不连接就拿到 IP
  rpc char: 6f5d2a11-… props=['write','write-without-response','notify','read']
  read without bonding: refused (BleakGATTProtocolError)   ← --require-pairing 生效
  hello -> {"result":{"api_version":41,…}}
  authenticate(pin=…) -> {"result":{"attempts_remaining":3,"authenticated":true}}
  net.status -> {"result":{"ssid":…,"ip4":"192.168.0.9",…}}
  net.scan -> 17 networks
```

> **Windows 能验证的东西到「读加密特征」为止**：WinRT 的 `PairAsync` 三种保护级别都 FAILED，
> 桌面也不会主动发 SMP。所以 `pair()` 失败**不是机器人的问题**，配对必须用手机验。
> 这时脚本里的 `read without bonding: refused` 已经是好消息。

---

## 14. 验收 B：手机配对（HarmonyOS / iOS）

| 平台 | 怎么做 | 期望 |
|---|---|---|
| HarmonyOS | 设置 → 蓝牙 → 点 `orangepizero3w` | **弹出 6 位配对码** → 点配对 → 成功（机器人自动确认） |
| iOS | 跑 [`../../iOS/probe/bond/`](../../iOS/probe/bond/)（读加密特征触发） | 弹出配对框 → 允许 → `读成功 → 链路已加密` |

机器人侧同步看：

```bash
sudo journalctl -u btd -f
# 期望：WARN numeric comparison auto-confirmed … passkey=206121 device=5D:CC:9A:…
bluetoothctl devices
bluetoothctl info
# 期望：Paired: yes · Bonded: yes · Connected: yes · LegacyPairing: no
```

**失败时抓包定位**（这套命令救过我们一次）：

```bash
sudo systemd-run --unit=btmon-cap --collect \
     --property=StandardOutput=file:/tmp/btmon.log /usr/bin/btmon -t
# 手机上再配一次，然后：
grep -nE 'SMP|User Confirmation|Encryption Change|Long Term Key' /tmp/btmon.log
sudo systemctl stop btmon-cap
```

> ⚠️ `pkill -f btmon` 会把**执行它的那个 shell** 也杀掉（命令行里含 `btmon`）。用 `pkill -x btmon`。

---

## 15. 故障排查总表（全部为本机实测踩过）

| 现象 | 原因 | 处理 |
|---|---|---|
| `cargo` 停在 `Updating crates.io index` | 完整 workspace 拉 github.com 的 `bmi088-rs`，该域名超时 | 裁剪 workspace（§8.3）+ TUNA 镜像 |
| `install: No such file or directory` | `/usr/bin/install` 是 Rust 版 coreutils | 用 `cp` + `chmod`（§9） |
| `Unit btd.service could not be found` | `btd` 从来没装过（镜像只带六个二进制） | 走 §8–§11 |
| 手机配对报「配对码或要配对的设备配置错误」，且不给输密码 | Numeric Comparison 被 agent 否决 | 打补丁（§10） |
| `bluetoothd: No matching connection for device` | 手机可能先试 BR/EDR | `ControllerMode = le`（§11） |
| 配对失败但机器人日志全静默 | 失败在 BlueZ agent 层，没到 GATT | 用 `btmon` 看 SMP 帧（§14） |
| 扫不到设备 | `btd` 没起 / `hci0` 没上电 | `systemctl is-active btd`；`hciconfig hci0` |
| 广播里 IP 是 `0.0.0.0` | 机器人没联网 | 先让它上网；字段为 `0xFFFF` 后 4 字节全 0 是「未联网」 |
| 广播里**没有** IP 字段 | 老版本 `btd` | 本文件装的是 0.17.2，正常应有 |
| `read without bonding` 成功 | `--require-pairing` 没生效 | 检查 drop-in；`journalctl -u btd \| head` 里应是 `pairing=true` |
| `robotctl update apply` 之后遥控/蓝牙全没 | 手装的 `btd`/`mediad` 被新版本目录替换掉 | 二进制放 `/opt/robot/local/bin/`（§9.1、§12.5）；`mediad` 打进 `staged/` |
| 用 PowerShell `Get-Content -Raw` 改 UTF-8 中文文件后变乱码 | 5.1 默认按 ANSI 读 | 用编辑器改，或 `[IO.File]::ReadAllText/WriteAllText` 指定 UTF-8 |

---

## 15.1 卡坏了：`smc 1 p0 err, cmd 18, RD DTO`

这是本板最常见的**硬件级**故障，仓库主文档也记过（§11.2「实测遇到过」）。症状三连：

```text
[    9.9] sunxi:sunxi_mmc_host-4020000.sdmmc:[ERR]: smc 1 p0 err, cmd 18, RD DTO !!
[    9.9] sunxi:sunxi_mmc_host-4020000.sdmmc:[ERR]: retry:stop if
[   10.2] …（每 ~350 ms 重复一次，永远起不来）
```

同时 SSH/8080/8443 全无响应（系统根本到不了用户态的网络服务）。

### 15.1.1 先按「不换卡」的顺序试（从轻到重）

| # | 动作 | 说明 |
|---|---|---|
| 1 | **断电，重插 microSD**（拔电等 10 s，卡拔出吹一下触点再插回，确认到底） | 接触不良占了这一类故障的大半 |
| 2 | 串口发 **BREAK 250 ms，再发 `b`** | SysRq 复位；日志里应出现 `sysrq: Resetting` |
| 3 | 断电 → 换一路供电/换线 | 5 V 掉压也会让 SD 读失败 |
| 4 | 把卡插到读卡器，`fsck`/`chkdsk` 检查 | 有坏块就别指望它再当系统盘 |

### 15.1.2 换卡重烧（推荐直接做，别恋战）

```bash
# Linux 上
sudo dd if=<镜像>.img of=/dev/sdX bs=4M status=progress conv=fsync && sudo sync
# Windows 上
#   balenaEtcher → 选镜像 → 选卡 → Flash
```

**必须用高耐久卡**（SanDisk High Endurance / 海康 PLUS 之类）。本板原先那张是 `SU32G`、
出厂 2013-09 —— 这类卡已经写了很多年，再被 `cargo build` 连续写 1–2 GB 就可能彻底罢工。

### 15.1.3 重烧之后怎么快速回到「当前状态」

按本文件的 §3–§12 重走一遍即可，**但有两条能省大量时间**：

1. **不要在板上编 `btd`**。在一台 Ubuntu 机器上交叉编译（或干脆用本文件 §8 的裁剪 workspace
   在一台 x86 机器上 `cargo build --release -p btd` 是不行的——不同架构），
   推荐做法见 §8.1 的「替代方案」；
2. 源码树（`~/duckbuild`）**不要放系统盘**。插一个 U 盘，`CARGO_TARGET_DIR=/mnt/usb/target`，
   这样编译的写放大不落在系统卡上。

```bash
# 例：把 target 指到 U 盘
export CARGO_TARGET_DIR=/mnt/usb/duck-target
cd ~/duckbuild && cargo build --release -p btd
```

### 15.1.4 这次事故的复盘（写给自己看）

| 项 | 事实 |
|---|---|
| 触发动作 | 为验证「重启后 `btd` 还在」，执行了 `systemctl reboot` |
| 结果 | 重启时 `smc … RD DTO` 连续报错，系统起不来 |
| 之前的可疑加重因素 | 在这块卡上 `cargo build -p btd`（首次 9m24s + 增量 55s，写入约 1–2 GB） |
| 卡的历史 | 主文档 §11.2 已记录本板出现过 `EIO` / 空 banner，是**已知脆弱**的卡 |
| 结论 | 重启只是扣了扳机；**真正的问题是这张卡本来就该换了**。以后：先换卡，再谈「重启验收」 |

> 教训已写进 §8.1 与本文件顶部的规则：**不要在系统卡上编译**，**重启验收要放在换卡之后**。

---

## 16. 还没做的（诚实清单）

| 项 | 状态 | 说明 |
|---|---|---|
| `net.connect` 真切一次网络 | ⬜ | 会把机器人从当前 Wi-Fi 切走，等 App 联调时做 |
| 手机在 App 里走完 GATT 流程 | ⬜ | bond 已通，探针可直接跑（[鸿蒙](../../HarmonyOS/probe/bond/) / [iOS](../../iOS/probe/bond/)） |
| BLE static random 地址 / 唯一 BD 地址 | ⬜ | 多台机器人同房间时 iOS 会串号 |
| 机器人自开热点（AP） | ❌ 无 API | 本期不做；契约见 [`ble-provisioning.md`](ble-provisioning.md) §3.3 |
| 15 颗舵机改 ID/500 kbps、IMU 接线 | 另见主文档 | [`orangepi-zero3w-adaptation.md`](../../../microduck/doc-cerik/orangepi-zero3w-adaptation.md) |
| 把 `btd` 与补丁打进 release | ⬜ | 否则每次更新都要重装 |

---

## 17. 一页速查（假定已在板上、源码已在 `~/duckbuild`）

```bash
# ── 编译并装 btd（补丁已应用）──
cd ~/duckbuild && cargo build --release -p btd
sudo mkdir -p /opt/robot/local/bin
sudo cp -f target/release/btd /opt/robot/local/bin/btd
sudo chown root:root /opt/robot/local/bin/btd && sudo chmod 0755 /opt/robot/local/bin/btd

# ── 系统用户、单元、配对开关 ──
sudo cp btd/systemd/sysusers.d/btd.conf /usr/lib/sysusers.d/btd.conf && sudo systemd-sysusers /usr/lib/sysusers.d/btd.conf
sudo cp btd/systemd/btd.service /etc/systemd/system/btd.service
sudo mkdir -p /etc/systemd/system/btd.service.d
sudo cp /path/mobile_app/Common/deploy/btd-require-pairing.conf \
        /etc/systemd/system/btd.service.d/10-require-pairing.conf

# ── BlueZ ──
sudo sed -i 's/^#ControllerMode = dual/ControllerMode = le/'              /etc/bluetooth/main.conf
sudo sed -i 's/^#JustWorksRepairing = never/JustWorksRepairing = always/' /etc/bluetooth/main.conf
sudo systemctl restart bluetooth && sudo systemctl daemon-reload && sudo systemctl enable --now btd

# ── PIN ──
sudo robotctl system set-pin 123456 && robotctl system pin

# ── 自检 ──
systemctl is-active btd
sudo journalctl -u btd -n 3 --no-pager
btmgmt info | grep 'current settings'
```

```powershell
# ── 客户端自检 ──
cd E:\Respository\Microduck\mobile_app
$env:DUCK_PIN = "123456"
python Common\probe\duck_ble_probe.py
start Common\probe\probe.html     # WebRTC 基线
```

---

## 18. 相关文件

| 文件 | 用途 |
|---|---|
| [`../deploy/README.md`](../deploy/README.md) | 只讲 `btd` 安装（本文件 §7–§12 的展开版） |
| [`ble-provisioning.md`](ble-provisioning.md) | 能力边界、三个配网流程、安全、机器人端待办 |
| [`m0.5-ble-report.md`](m0.5-ble-report.md) | 本轮实测结论与证据索引 |
| [`evidence/btmon-huawei-numeric-comparison.md`](evidence/btmon-huawei-numeric-comparison.md) | 配对失败的 HCI 级证据 |
| [`../patches/btd-auto-confirm.patch`](../patches/btd-auto-confirm.patch) | 配对补丁（含上游建议） |
| [`m0-report.md`](m0-report.md) | WebRTC 基线与机器人事实 |
| [`../../HarmonyOS/probe/bond/`](../../HarmonyOS/probe/bond/) · [`../../iOS/probe/bond/`](../../iOS/probe/bond/) | 手机端配对/GATT 探针 |

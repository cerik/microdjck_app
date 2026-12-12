# 在机器人上安装 `btd`（M0.5，实测走通的步骤）

> **2026-12-11 起，这一整套已经不用手做了。** 部署包 `microduck_build/radxa/deploy` 的
> `./deploy.sh --app` 会把 `btd` 装好、启用，并落一个 `--require-pairing` 的 drop-in；
> `microduck/scripts/app-support.sh` 是那条路径的实现。下面保留的是**当时怎么查出来的**，
> 在板子上手工复现或排障时仍然有用。

> 2026-10-28 在一台 Orange Pi Zero 3W（`192.168.0.9`，`0.17.2`）上跑通。
> 结论与证据见 [`../docs/m0.5-ble-report.md`](../docs/m0.5-ble-report.md)。
>
> **如果你要的是「从一台全新板子开始」**，看
> [`../docs/bring-up-from-scratch.md`](../docs/bring-up-from-scratch.md) —— 那份从烧卡讲到手机配对；
> 本文只讲 `btd` 这一段。

## 0. 为什么是「板上编译」

- 板子上已有 `rustc 1.93.1` / `cargo` / `gcc`，8 核 3.8 GB，25 GB 空闲 —— 够。
- 完整 workspace 会拉 `pollen-robotics/bmi088-rs`（`tof` 的依赖）走 **github.com**；
  这台板子的网络 **github.com 超时**（`codeload.github.com` 却正常），`cargo` 会永远停在
  `Updating crates.io index`。
- 所以**用一个只含 `btd` / `duck-ble` / `duck-ipc-proto` 的裁剪 workspace**（这三个都不需要那个 git 依赖），
  并把 crates.io 换成国内镜像。

## 1. 准备源码（在开发机上）

```bash
git -C <repo> archive --format=tar.gz -o microduck-src.tar.gz HEAD
scp microduck-src.tar.gz orangepi@<robot>:~
```

> ⚠️ Windows 上 `git archive` 若受 `core.autocrlf` 影响，出来的源码是 **CRLF**。这不影响编译，
> 但打补丁时要注意（用 `git apply` 它自己会处理；手写字符串替换则要带 `\r\n`）。

## 2. 板上：裁剪 workspace + 换源

```bash
mkdir -p ~/duckbuild && tar -xzf ~/microduck-src.tar.gz -C ~/duckbuild
cd ~/duckbuild
cp Cargo.toml Cargo.toml.full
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

cargo build --release -p btd          # 实测 9 分 24 秒，产物 7.3 MB
./target/release/btd --version        # btd 0.17.2
```

## 3. 板上：安装（**不要用 `install`**）

这块板子的 `/usr/bin/install` 是 **cargo coreutils 的 Rust 版**（`/usr/bin/install -> …/coreutils/install`），
在 `sudo bash -lc` 里会报 `install: No such file or directory`。用 `cp` + `chmod`。

```bash
sudo cp ~/duckbuild/btd/systemd/sysusers.d/btd.conf /usr/lib/sysusers.d/btd.conf
sudo systemd-sysusers /usr/lib/sysusers.d/btd.conf     # 建 btd 用户/组
getent passwd btd                                      # 期望 btd:x:980:980:…

# 关键：二进制放在「更新不会覆盖」的位置
sudo mkdir -p /opt/robot/local/bin
sudo cp ~/duckbuild/target/release/btd /opt/robot/local/bin/btd
sudo chown root:root /opt/robot/local/bin/btd
sudo chmod 0755      /opt/robot/local/bin/btd
/opt/robot/local/bin/btd --version                     # btd 0.17.2

sudo cp ~/duckbuild/btd/systemd/btd.service /etc/systemd/system/btd.service
sudo chmod 0644 /etc/systemd/system/btd.service
```

> 不要放进 `/opt/robot/daemon/current/bin/`：`current` 会被 `robotctl update apply` 整体替换，
> 手放的二进制必丢。持久化检查清单见
> [`../docs/bring-up-from-scratch.md`](../docs/bring-up-from-scratch.md) §12.5。

## 4. 打补丁（配对必需）

没有它，HarmonyOS / iOS 会在 **Numeric Comparison** 上失败（现象：手机不要求输密码、
报「配对码或要配对的设备配置错误」）。根因与证据见
[`../docs/evidence/btmon-huawei-numeric-comparison.md`](../docs/evidence/btmon-huawei-numeric-comparison.md)。

```bash
cd ~/duckbuild
git apply /path/to/btd-auto-confirm.patch     # 或按 patches/README.md §3 手改 8 行
cargo build --release -p btd                  # 增量，实测 55 s
sudo cp -f target/release/btd /opt/robot/local/bin/btd
sudo chown root:root /opt/robot/local/bin/btd && sudo chmod 0755 /opt/robot/local/bin/btd
sudo systemctl restart btd
```

## 5. 打开配对（改一个 drop-in，不动 unit）

> **⚠️ 现在不要开。** 开了以后手机只要带着旧 bond 连进来就会用 RPA，`btd` 的
> `watch_session_peer` 认不出它，18–40 秒后自杀式断链（现象：`state=0 reason=2`、
> `getServices` 0 / `2900099`、「读取错误」）。配网目前走 §12 的明文链路 + PIN 门。
> 这一节留着，是给 §12 说的那个轮询修好之后用的。

```bash
sudo mkdir -p /etc/systemd/system/btd.service.d
sudo tee /etc/systemd/system/btd.service.d/10-require-pairing.conf >/dev/null <<'EOF'
[Service]
ExecStart=
ExecStart=/opt/robot/local/bin/btd --require-pairing
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now btd
sudo systemctl is-active btd
sudo journalctl -u btd -n 5 --no-pager
```

✅ 期望：

```text
serving BLE adapter="hci0" bd_addr=10:11:12:13:14:15
  service=6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019 pairing=true max_adv_len=251
GATT application registered; waiting for a central
```

**台架兜底**（明文链路，别出货）：用 [`btd-no-pairing.conf`](btd-no-pairing.conf) 覆盖同一个 drop-in 再 restart。

## 6. BlueZ 两处调整（实测有效）

```bash
sudo cp /etc/bluetooth/main.conf /etc/bluetooth/main.conf.bak-$(date +%s)
sudo sed -i 's/^#ControllerMode = dual/ControllerMode = le/'            /etc/bluetooth/main.conf
sudo sed -i 's/^#JustWorksRepairing = never/JustWorksRepairing = always/' /etc/bluetooth/main.conf
sudo systemctl restart bluetooth && sudo systemctl restart btd
```

| 项 | 为什么 |
|---|---|
| `ControllerMode = le` | AIC8800 是双模；手机在「设置 → 蓝牙」里点配对时可能先试 BR/EDR，而本机只做 LE 外设 → `bluetoothd: No matching connection for device` |
| `JustWorksRepairing = always` | 同一地址上残留旧配对记录时，BlueZ 默认拒绝重新配对 |

> **`systemctl restart bluetooth` 前必须先 `systemctl stop btd`。** btd 活着的时候重启
> bluetoothd，内核里那条广播数据没人回收，之后 btd 永远 `Failed to register advertisement`
> （`Opcode 0x2036 failed: -16`，EBUSY），而 `bluetoothctl show` 还是 `ActiveInstances: 0x00`。
> 只有控制器断电重上电（`bluetoothctl power off` / `power on`）或重启整机才清得掉。

> **改 BD 地址不可行**：`btmgmt public-addr 88:E9:8B:41:D1:A9` 返回 `status 0x0b (Rejected)`，
> 这颗控制器不允许运行时改公共地址。要让每台唯一，只能用 LE static random 地址/隐私，
> 或出厂写入 —— 见 [`../docs/ble-provisioning.md`](../docs/ble-provisioning.md) §6。

## 7. 设 PIN（出厂 `000000` 形同虚设）

```bash
sudo robotctl system set-pin 123456      # 六位；出货前换随机值并贴机身
robotctl system pin
```

## 8. 前置检查（都应为真）

| 检查 | 期望 |
|---|---|
| `systemctl is-active bluetooth` | `active` |
| `hciconfig hci0` | `UP RUNNING` |
| `systemctl cat configd.service \| grep ExecStart` | 含 `--allow-user btd` |
| `grep allow_users /etc/robot/updater.toml` | 含 `"btd"` |
| `systemctl cat btd.service \| grep -A2 Drop-In` | `10-require-pairing.conf` |
| `btmgmt info \| grep 'current settings'` | 含 `le`、**不含** `br/edr` |

## 9. 客户端验证

```powershell
cd mobile_app
pip install bleak
$env:DUCK_PIN = "123456"
$env:DUCK_SKIP_PAIR = "1"     # 仅当 btd 以 --insecure-no-pairing 起时
python Common\probe\duck_ble_probe.py
```

期望输出（实测）：

```text
'orangepizero3w'  10:11:12:13:14:15  rssi=-46  service=True
  adv IPv4 = 192.168.0.9  (extended twin)
  hello -> {"result": {"api_version": 41, …}}
  authenticate(pin=…) -> {"result": {"attempts_remaining": 3, "authenticated": true}}
  net.status -> {"result": {"ip4": "192.168.0.9", "ssid": "ZTE_DFF9A8", …}}
  net.scan -> 17 networks
```

> Windows **不能**替代手机做配对验证（`PairAsync` 三种保护级别全 FAILED，且桌面不主动发 SMP）。
> 配对用手机：见 [`../../HarmonyOS/probe/bond/`](../../HarmonyOS/probe/bond/) 与
> [`../../iOS/probe/bond/`](../../iOS/probe/bond/)。

## 10. 持久化与升级

| 项 | 状态 | 靠什么活下来 |
|---|---|---|
| 开机自启 | ✅ | `systemctl enable btd`（`multi-user.target.wants` 里的链接） |
| 二进制 | ✅ | 在 `/opt/robot/local/bin/`，**不在**更新会替换的 `current/` |
| 启动参数 | ✅ | drop-in `10-require-pairing.conf`（`/etc/systemd/system/`） |
| BlueZ 调整 | ✅ | `/etc/bluetooth/main.conf`（有 `main.conf.bak-*`） |
| 手机 bond | ✅ | `/var/lib/bluetooth/`（重启不丢） |
| PIN | ✅ | `/var/lib/robot/config/config.json`（`robotctl system pin` 可查） |

- **重启 / 更新后自检**（两分钟）：`systemctl is-enabled btd`、`systemctl show btd -p ExecStart --value`、
  `systemctl is-active btd`、`bluetoothctl show | grep Pairable`。
  完整清单与「真重启验收」在
  [`../docs/bring-up-from-scratch.md`](../docs/bring-up-from-scratch.md) §12.5。
- 板上编译产物不随仓库走：`~/duckbuild/` 可以随时删，二进制已在 `/opt/robot/local/bin/`。
- ⚠️ **不要在这块板子的系统卡上编**：一次 release 构建写 1–2 GB，老卡会被拖垮
  （本机实测：重启时 `smc … RD DTO` 起不来，见 bring-up §15.1）。用 U 盘做 `CARGO_TARGET_DIR`。

## 11. `mediad` 的 LAN 监听（0.24.1 起要显式打开）

App 的驾驶页走的是 `ws://<板子>:8443`，而 0.24.1 起 `mediad --host` 默认是 `127.0.0.1`：

| 现象 | 说明 |
|---|---|
| App 报「信令端口 8443 未响应」，但 `curl 127.0.0.1:8443` 在板子上是通的 | 只听了回环 |
| `sudo ss -lntp \| grep 8443` 显示 `127.0.0.1:8443` | 同上 |

```bash
# 装包时带上 --app 就会自动做好（scripts/app-support.sh 的 enable_mediad）。
# 已经装好的板子单独打开：
sudo install -D -m644 mediad-lan-signalling.conf \
     /etc/systemd/system/mediad.service.d/10-lan-signalling.conf
sudo systemctl daemon-reload && sudo systemctl restart mediad
```

代价要清楚：8080 的网页控制台和 8443 的信令都没有认证，**同一网段里谁都能驱动这只鸭子**。
上游的设计是有认证网关之后再开 LAN（`mediad --help` 自己这么说），台架/家里可以接受，别在
不可信网络里这么用。回退就是删掉那个 drop-in 再 restart。

## 12. 配对现在**不开**：明文链路 + PIN 门（`--insecure-no-pairing`）

这一节替掉了两个错误结论：**配对不是谈不成**，`btd` 的 `PhoneAgent` 也没有问题。2026-12-12 在
真机上抓到的完整过程是 Just Works 成立、链路 AES-CCM 加密、`Paired: yes`：

```
Error: Insufficient Encryption (0x0f)      ← 读加密特征被拒，配对由此触发
SMP: Pairing Request / Pairing Response
MGMT Command: User Confirmation Reply      ← 正面应答（来自 btd 的 PhoneAgent）
Encryption Change: Enabled with AES-CCM, size 16
```

前提是三条同时成立：`JustWorksRepairing = always`、**板子上没有孤儿 bond**、`btd` 用默认参数起。
之前谈不成，是因为板子跑在 `--insecure-no-pairing` 下 —— 那个模式**故意不注册 agent、也不设
`Pairable`**，适配器的 IO capability 就落回内核默认 `DisplayYesNo`，配对请求带 MITM，SMP 选
numeric comparison，BlueZ 向 agent 要确认却无人可问，1 ms 后回 NEGATIVE（`0x0c`）。**我们在
「配对必然失败」的模式里测配对。**

**那为什么现在还不开？** 因为手机只要留着它那半配对记录，连接时就改用**可解析私有地址（RPA）**，
而 `btd` 的 `watch_session_peer` 每 500 ms 拿这个地址去问 `Device1.Connected`，BlueZ 却按解析后
的身份地址存对象 —— 查空两次就判定「手机走了」，销毁会话，BlueZ 随即断链。手机侧看到的是
`state=0 reason=2`，连上 18–40 秒后必掉；App 表现为 `getServices` 回 0 / `2900099` /「读取错误」。
根因与代码位置见 [`microduck/docs/design/app-path-design.md` §8.8](../../../microduck/docs/design/app-path-design.md)。

在那个轮询修掉之前，板子这样跑：

```bash
# /etc/systemd/system/btd.service.d/10-lan-provisioning.conf
[Service]
ExecStart=
ExecStart=/opt/robot/daemon/current/bin/btd --insecure-no-pairing
```

- 特征不带加密标志 → 手机不必配对，系统框一次都不弹，也就不会拿到 RPA；
- **PIN 门仍然在**：`session` 在 `system.authenticate` 通过前只服务 `hello`；
- 代价：配网那几十秒里 WiFi 密码在 BLE 上明文（几米范围）。要堵这个只能走方案 B
  （setup code + Noise，`btd --secure-psk-file` 已实现）。

**三条会让人以为「又坏了」的规则**：

| 症状 | 真因 | 做法 |
|---|---|---|
| 连上 20–40 秒后掉线 +「读取错误」 | 手机有 bond、板子上也有 → 手机用 RPA | `sudo bluetoothctl remove <手机地址>`（手机侧那份留着无害） |
| `Failed to register advertisement`，`ActiveInstances: 0x00` | `systemctl restart bluetooth` 时 btd 还活着，内核广播槽 EBUSY（`Opcode 0x2036 failed: -16`） | `bluetoothctl power off` → `power on`，或重启整机 |
| 手机连上了、`getServices` 空、btd 日志里没有 `central` | 适配器断电重上电后 bluetoothd 的 GATT 注册成了僵尸：日志说「registered」，控制器里没这个服务 | **重启整机**；`systemctl restart btd` 不够 |

端到端证据（2026-12-12，同一块板子）：BLE 扫描 → 连接 → **空转 55 秒**（只发心跳）→
`authenticated default_pin=true` → `net.scan` 回 15 个网络。


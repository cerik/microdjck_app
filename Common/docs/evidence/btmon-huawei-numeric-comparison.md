# 证据：Huawei Mate 80 Pro 的配对失败与修复（btmon）

> 采集：2026-10-28，机器人 `192.168.0.9`，`btmon -t`（`systemd-run` 起，只抓 HCI）
> 手机：Huawei Mate 80 Pro（HarmonyOS），BD `64:A2:8A:93:BE:13`，连接时用 RPA `5D:CC:9A:20:02:7D`

## 1. 失败时：Numeric Comparison 被否决

```text
< SMP: Pairing Request (0x01) len 6
    IO capability: KeyboardDisplay (0x04)
    OOB data: Authentication data not present (0x00)
    Authentication requirement: Bonding, MITM, SC, No Keypresses, CT2 (0x2d)
    Max encryption key size: 16
    Initiator key distribution: EncKey IdKey Sign LinkKey (0x0f)
    Responder key distribution: EncKey IdKey Sign LinkKey (0x0f)

> SMP: Pairing Response (0x02) len 6
    IO capability: NoInputNoOutput (0x03)
    Authentication requirement: Bonding, MITM, SC, No Keypresses, CT2 (0x2d)
    Max encryption key size: 16
    Responder key distribution: EncKey Sign (0x05)

  … Pairing Public Key / Confirm / Random（LE Secure Connections）…

@ MGMT Event: Command Compl.. (0x0001) plen 10
    User Confirmation Negative Reply (0x001d) plen 7
      Status: Success (0x00)

> SMP: Pairing Failed (0x05) len 1
    Reason: Numeric comparison failed (0x0c)
```

**读法**：

1. 手机声明 `KeyboardDisplay` + **MITM**；机器人（`btd` 的 just-works agent，所有 handler 为 `None`）
   声明 `NoInputNoOutput`，但把手机的 MITM 位原样回显。
2. 双方都支持 LE Secure Connections 时，`KeyboardDisplay`（发起方）+ `NoInputNoOutput`（响应方）
   对应的关联模型是 **Numeric Comparison**，不是 Just Works。
3. BlueZ 于是向 agent 要「确认这个 6 位数」；没有 `request_confirmation` handler ⇒ **Negative Reply**。
4. SMP 回 `Pairing Failed / Numeric comparison failed (0x0c)`，手机侧显示
   「配对码或要配对的设备配置错误」，而且**不会让人输密码**（本来就不是 passkey 流程）。

## 2. 修复后：自动确认

`btd` 注册 `request_confirmation` 并总是返回 `Ok(())`（补丁见
[`../../patches/btd-auto-confirm.patch`](../../patches/btd-auto-confirm.patch)）。

```text
@ MGMT Event: User Confirma.. (0x000f) plen 12  {0x0001} [hci0]
    LE Address: 5D:CC:9A:20:02:7D (Resolvable)
    Confirm hint: 0x00
    Value: 0x00032529                      ← 十进制 206121，手机屏上显示的就是它

@ MGMT Event: Command Compl.. (0x0001) plen 10
    User Confirmation Reply (0x001c) plen 7
      Status: Success (0x00)               ← 机器人确认

> HCI Event: LE Long Term Key Request (0x05) …
< HCI Event: LE Long Term Key Request Reply (0x08|0x001a)
> HCI Event: Encryption Change (0x08)      ← 链路加密完成
```

机器人侧同时留下：

```text
btd[14157]: WARN btd::bluez: numeric comparison auto-confirmed: no display on this robot,
    so nothing checked the code — the bond is encrypted, its MITM flag is nominal
    passkey=206121 device=5D:CC:9A:20:02:7D
```

`bluetoothctl info`：

```text
Device 64:A2:8A:93:BE:13 Cui-Mate 80 Pro
    Paired: yes
    Bonded: yes
    Trusted: no
    Connected: yes
    LegacyPairing: no
```

## 3. 结论

| 问题 | 答案 |
|---|---|
| 为什么手机不要求输 PIN | 关联模型是 Numeric Comparison（双方比对同一个码），不是 Passkey Entry |
| 为什么报「配对码或设备配置错误」 | SMP `Pairing Failed`, reason `0x0c` |
| 为什么机器人日志里没有痕迹 | 失败发生在 BlueZ 的 agent 层，没到 GATT/session |
| 修好了吗 | 是：自动确认后 `Bonded: yes`、`Encryption Change`、应用层 PIN 仍然独立把关 |
| MITM 保护 | **名义上的**。没人核对那 6 位码；这是无屏设备的固有代价，不是本项目的实现缺陷 |

## 4. 复现命令

```bash
# 机器人上
sudo systemd-run --unit=btmon-cap --collect \
     --property=StandardOutput=file:/tmp/btmon.log /usr/bin/btmon -t
# 手机上配对一次，然后
grep -nE 'SMP|User Confirmation|Encryption Change|Long Term Key' /tmp/btmon.log
```

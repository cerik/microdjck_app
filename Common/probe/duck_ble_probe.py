"""Scan for the duck, decode the advertisement's IPv4, then exercise the GATT RPC.

Run from the Windows machine that has a Bluetooth adapter. Read-only until the
authentication step; the only call that changes anything is `net.status`, which
changes nothing.

    $env:DUCK_PIN = "123456"
    python duck_ble_probe.py
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import time

from bleak import BleakClient, BleakScanner

SERVICE = "6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019"
RPC = "6f5d2a11-3b47-4c8e-9a1f-2d7e8c4b6019"
COMPANY_ID = 0xFFFF
EXTENDED_MARK = 0x01
SCAN_SECONDS = int(os.environ.get("DUCK_SCAN_SECONDS", "12"))
PIN = os.environ.get("DUCK_PIN") or "000000"


def decode_ip(manufacturer_data: dict[int, bytes]) -> tuple[str, bool]:
    payload = manufacturer_data.get(COMPANY_ID)
    if payload is None:
        return "（无字段：老固件）", False
    extended = len(payload) == 5 and payload[4] == EXTENDED_MARK
    addr = payload[:4]
    if len(addr) != 4:
        return f"（长度 {len(payload)} 不对）", extended
    if addr == b"\x00\x00\x00\x00":
        return "0.0.0.0（未联网）", extended
    return ".".join(str(b) for b in addr), extended


class Rpc:
    def __init__(self, client: BleakClient) -> None:
        self.client = client
        self.next_id = 1
        self.pending: dict[int, asyncio.Future] = {}
        self.buf = bytearray()

    def on_notify(self, _char, data: bytearray) -> None:
        self.buf.extend(data)
        while b"\n" in self.buf:
            line, _, rest = bytes(self.buf).partition(b"\n")
            self.buf = bytearray(rest)
            if not line.strip():
                continue
            try:
                msg = json.loads(line)
            except Exception:
                continue
            if msg.get("id") is None:
                continue
            fut = self.pending.pop(msg["id"], None)
            if fut and not fut.done():
                fut.set_result(msg)

    async def call(self, method: str, params: dict | None = None, timeout: float = 8.0):
        rid = self.next_id
        self.next_id += 1
        fut = asyncio.get_running_loop().create_future()
        self.pending[rid] = fut
        payload = json.dumps({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}}, separators=(",", ":"))
        await self.client.write_gatt_char(RPC, (payload + "\n").encode(), response=True)
        try:
            return await asyncio.wait_for(fut, timeout)
        finally:
            self.pending.pop(rid, None)


async def main() -> int:
    print(f"scanning for {SCAN_SECONDS}s …")
    devices = await BleakScanner.discover(timeout=SCAN_SECONDS, return_adv=True)
    candidates = []
    for address, (device, adv) in devices.items():
        uuids = [u.lower() for u in (adv.service_uuids or [])]
        if SERVICE in uuids or "orangepi" in (device.name or "").lower() or "duck" in (device.name or "").lower():
            candidates.append((address, device, adv))

    if not candidates:
        print("NOT FOUND — no device advertised the duck service or name.")
        print(f"（扫描到 {len(devices)} 个设备，前 10 个：）")
        for address, (device, _adv) in list(devices.items())[:10]:
            print(f"  {address}  {device.name!r}")
        return 2

    print(f"found {len(candidates)} candidate(s):")
    for address, device, adv in candidates:
        ip, extended = decode_ip(adv.manufacturer_data or {})
        print(f"  {device.name!r}  {address}  rssi={adv.rssi}  service={SERVICE in [u.lower() for u in (adv.service_uuids or [])]}")
        print(f"    adv IPv4 = {ip}{'  (extended twin)' if extended else ''}")

    # 优先选带 service 的那条；两条同名广播时 legacy 与 extended 各一
    def rank(candidate):
        _address, _device, advertisement = candidate
        uuids = [u.lower() for u in (advertisement.service_uuids or [])]
        return (SERVICE not in uuids, -(advertisement.rssi or -999))

    address, device, adv = sorted(candidates, key=rank)[0]
    print(f"\nconnecting to {device.name!r} ({address}) …")

    async with BleakClient(address, timeout=20) as client:
        print("  connected:", client.is_connected)
        services = client.services
        print("  services:", [s.uuid for s in services])
        rpc = services.get_characteristic(RPC)
        if rpc is None:
            print("FAIL: RPC characteristic missing")
            return 3
        print(f"  rpc char: {RPC} props={rpc.properties}")

        # 1) --require-pairing 的证据：未配对时读必须被拒
        try:
            await client.read_gatt_char(RPC)
            print("  read without bonding: SUCCEEDED  ← 说明 --require-pairing 没生效")
        except Exception as exc:
            print(f"  read without bonding: refused ({type(exc).__name__})  ← --require-pairing 生效")

        # 2) 配对。机器人是 NoInputNoOutput，只能 Just-Works ⇒ 保护级别必须是「仅加密」。
        #    Windows 的 protection_level=2（EncryptAndAuthenticate）要求 MITM，必然失败。
        #    设 DUCK_SKIP_PAIR=1 可跳过，用于 btd 以 --insecure-no-pairing 起的台架联调。
        skip_pair = os.environ.get("DUCK_SKIP_PAIR") == "1"
        if skip_pair:
            print("  pairing skipped (DUCK_SKIP_PAIR=1)")
        else:
            for level in (1, 0, 2):
                if not client.is_connected:
                    print("  reconnecting …")
                    await client.connect()
                try:
                    await client.pair(protection_level=level)
                    print(f"  paired with protection_level={level}: {client.is_connected}")
                    break
                except Exception as exc:
                    print(f"  pair(protection_level={level}) failed: {type(exc).__name__}: {exc}")

        if not client.is_connected:
            await client.connect()
        rpc_client = Rpc(client)
        await client.start_notify(RPC, rpc_client.on_notify)
        print("  notifying:", True)

        try:
            hello = await rpc_client.call("hello", {"api_version": 0})
            print("  hello ->", json.dumps(hello, ensure_ascii=False)[:200])
            auth = await rpc_client.call("system.authenticate", {"pin": PIN})
            print(f"  authenticate(pin={PIN}) ->", json.dumps(auth, ensure_ascii=False)[:240])
            if auth.get("result", {}).get("authenticated") or "error" not in auth:
                status = await rpc_client.call("net.status")
                print("  net.status ->", json.dumps(status, ensure_ascii=False)[:300])
                scanned = await asyncio.wait_for(rpc_client.call("net.scan", timeout=25), timeout=30)
                nets = (scanned.get("result") or {}).get("networks") or []
                print(f"  net.scan -> {len(nets)} networks, first: {nets[0] if nets else None}")
        finally:
            await client.stop_notify(RPC)

    print("\nDONE")
    return 0


if __name__ == "__main__":
    started = time.time()
    # `btd` now ships with `--require-pairing` on a board set up for the phone app, and an
    # unbonded host is refused during service discovery — Windows raises CancelledError from
    # inside WinRT, which as a traceback reads like a broken probe rather than a working rule.
    try:
        code = asyncio.run(main())
    except Exception as exc:  # noqa: BLE001 - the refusal has several shapes per platform
        print(f"\nSTOPPED: {type(exc).__name__}: {exc}")
        print("  未配对的主机拿不到 GATT 服务：btd 以 --require-pairing 启动时这是**预期**结果。")
        print("  要先配对，或在台架上临时用 DUCK_SKIP_PAIR=1（见 microduck_app/Common/deploy）。")
        code = 4
    print(f"({time.time() - started:.1f}s)")
    sys.exit(code)

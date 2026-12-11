"""Drive the 8443 WebRTC handshake the way the phone app does, then read three facts.

Read-only. It sends `hello`, `robot.health`, `system.info` and `robot.mode` — never
`robot.move`, `robot.stop` or `robot.do` — so it is the probe to reach for while the
app's drive and skill pages are still switched off.

The sequence is the one in `Android/app/.../WebRtcTransport.kt` and in
`microduck/mediad/webclient/index.html`, so a pass here means the app's signalling code
has the right shape even when no Android device is at hand:

    welcome -> list -> startSession(peerId) -> sessionStarted
    -> peer(offer) -> peer(answer) -> peer(ice) -> datachannel "control"

    pip install aiortc
    python duck_webrtc_probe.py 192.168.3.182

Exit code 0 when the control channel opened and `robot.health` answered, 1 otherwise.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys

import websockets
from aioice import Candidate
from aiortc import RTCPeerConnection, RTCSessionDescription
from aiortc.rtcicetransport import candidate_from_aioice

# `duck-ipc-proto::API_VERSION` the app is written against; `hello` echoes its own.
API_VERSION = 41
GATHER_TIMEOUT = 10.0
RPC_TIMEOUT = 10.0
SESSION_TIMEOUT = 40.0


class Probe:
    def __init__(self, ws) -> None:
        self.ws = ws
        self.pc: RTCPeerConnection | None = None
        self.channel = None
        self.session_id: str | None = None
        self.starting = False
        self.pending: dict[int, asyncio.Future] = {}
        self.next_id = 1
        self.done = asyncio.Event()
        self.healthy = False

    async def send(self, payload: dict) -> None:
        await self.ws.send(json.dumps(payload))

    async def call(self, method: str, params: dict | None = None) -> dict:
        request_id = self.next_id
        self.next_id += 1
        future = asyncio.get_running_loop().create_future()
        self.pending[request_id] = future
        request = {"jsonrpc": "2.0", "id": request_id, "method": method}
        if params:
            request["params"] = params
        self.channel.send(json.dumps(request) + "\n")
        return await asyncio.wait_for(future, RPC_TIMEOUT)

    # ---- signalling ----

    async def listen(self) -> None:
        async for text in self.ws:
            await self.on_signalling(json.loads(text))

    async def on_signalling(self, message: dict) -> None:
        kind = message.get("type")
        print(f"<- {kind}")
        if kind == "welcome":
            await self.send({"type": "list"})
        elif kind == "list":
            await self.on_producers(message.get("producers") or [])
        elif kind == "sessionStarted":
            self.starting = False
            self.session_id = message.get("sessionId")
            self.new_peer_connection()
        elif kind == "peer":
            await self.on_peer(message)
        elif kind in ("endSession", "sessionRejected", "error"):
            print(f"   {json.dumps(message)[:300]}")
            self.done.set()

    async def on_producers(self, producers: list[dict]) -> None:
        if not producers:
            print("   8443 has no producer: mediad is not at PLAYING")
            self.done.set()
            return
        producer = producers[0]
        print(f"   producer {producer.get('id')} meta={producer.get('meta')}")
        if self.session_id is None and not self.starting:
            self.starting = True
            await self.send({"type": "startSession", "peerId": producer["id"]})

    def new_peer_connection(self) -> None:
        self.pc = RTCPeerConnection()
        self.pc.on("datachannel", self.on_datachannel)
        self.pc.on("connectionstatechange", lambda: print(f"   pc={self.pc.connectionState}"))

    async def on_peer(self, message: dict) -> None:
        if self.pc is None:
            print("   a peer message arrived before sessionStarted")
            return
        try:
            if message.get("sdp"):
                await self.on_offer(message["sdp"])
            elif message.get("ice"):
                await self.on_ice(message["ice"])
        except Exception as exc:  # noqa: BLE001 - a probe reports and carries on
            print(f"   peer handling failed: {type(exc).__name__}: {exc}")

    async def on_offer(self, sdp: dict) -> None:
        await self.pc.setRemoteDescription(RTCSessionDescription(sdp=sdp["sdp"], type=sdp["type"]))
        answer = await self.pc.createAnswer()
        await self.pc.setLocalDescription(answer)
        # aiortc does not trickle: wait for gathering, then the answer carries the candidates.
        for _ in range(int(GATHER_TIMEOUT / 0.1)):
            if self.pc.iceGatheringState == "complete":
                break
            await asyncio.sleep(0.1)
        answer = self.pc.localDescription
        carried = sum("candidate:" in line for line in answer.sdp.splitlines())
        await self.send(
            {"type": "peer", "sessionId": self.session_id, "sdp": {"type": "answer", "sdp": answer.sdp}}
        )
        print(f"-> answer with {carried} candidate lines")

    async def on_ice(self, ice: dict) -> None:
        if not ice.get("candidate"):
            return
        candidate = candidate_from_aioice(Candidate.from_sdp(ice["candidate"]))
        candidate.sdpMid = "0"
        candidate.sdpMLineIndex = ice.get("sdpMLineIndex", 0)
        await self.pc.addIceCandidate(candidate)

    # ---- control channel ----

    def on_datachannel(self, channel) -> None:
        self.channel = channel
        channel.on("message", self.on_rpc)
        channel.on("open", self.on_open)
        if channel.readyState == "open":
            self.on_open()

    def on_open(self) -> None:
        print(f"<- datachannel {self.channel.label} open")
        asyncio.ensure_future(self.exercise())

    def on_rpc(self, raw: str) -> None:
        for line in raw.splitlines():
            if not line.strip():
                continue
            message = json.loads(line)
            future = self.pending.pop(message.get("id", -1), None)
            if future and not future.done():
                future.set_result(message)

    async def exercise(self) -> None:
        try:
            hello = await self.call("hello", {"api_version": API_VERSION})
            print(f"   hello        -> {json.dumps(hello.get('result') or hello.get('error'))[:200]}")
            health = await self.call("robot.health")
            result = health.get("result") or {}
            self.healthy = bool(result)
            print(f"   robot.health -> {json.dumps(result)[:400]}")
            info = await self.call("system.info")
            print(f"   system.info  -> {json.dumps(info.get('result') or info.get('error'))[:200]}")
            mode = await self.call("robot.mode")
            print(f"   robot.mode   -> {json.dumps(mode.get('result') or mode.get('error'))[:200]}")
        except Exception as exc:  # noqa: BLE001
            print(f"   rpc failed: {type(exc).__name__}: {exc}")
        finally:
            self.done.set()


async def run(host: str) -> bool:
    async with websockets.connect(f"ws://{host}:8443", ping_interval=20, open_timeout=10) as ws:
        probe = Probe(ws)
        reader = asyncio.ensure_future(probe.listen())
        try:
            await asyncio.wait_for(probe.done.wait(), SESSION_TIMEOUT)
        except asyncio.TimeoutError:
            print("timed out")
        finally:
            if probe.session_id:
                await ws.send(json.dumps({"type": "endSession", "sessionId": probe.session_id}))
            if probe.pc:
                await probe.pc.close()
            reader.cancel()
            await asyncio.sleep(0.3)
        return probe.healthy


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("host", nargs="?", default="192.168.3.182")
    args = parser.parse_args()

    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())
    try:
        return 0 if asyncio.run(run(args.host)) else 1
    except (OSError, asyncio.TimeoutError) as exc:
        print(f"could not reach ws://{args.host}:8443 — {type(exc).__name__}: {exc}")
        return 1


if __name__ == "__main__":
    raise SystemExit(main())

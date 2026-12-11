#!/usr/bin/env python3
"""在真机上驱动 Microduck 的 ArkWeb 页面（Chrome DevTools Protocol）。

为什么要它：鸿蒙这台机器只能通过 `hdc` 连，`uitest uiInput` 注入的点击进不到 ArkWeb 里，
所以「自己测」需要另一条路。ArkWeb 自带 DevTools，只要应用里调过
`webview.WebviewController.setWebDebuggingAccess(true)`，就可以把它的调试端口转发到本机：

    hdc shell "cat /proc/net/unix | grep webview_devtools_remote"     # @webview_devtools_remote_<pid>
    hdc fport tcp:9222 localabstract:webview_devtools_remote_<pid>
    python tools/duck_cdp.py --seq "shot:screen.png|eval:document.title"

`--seq` 是用 `|` 分隔的一串动作，一次连接跑完，避免每一步都重连：

    eval:<js 表达式>            结果按 JSON 打出来
    click:<CSS 选择器>          走 CDP Input.dispatchMouseEvent，等价于真点一下
    fill:<CSS 选择器>=<值>      先聚焦，再 Input.insertText
    wait:<毫秒>
    shot:<文件路径>             只截 ArkWeb 视口

依赖：`pip install websocket-client`。
"""

from __future__ import annotations

import base64
import json
import re
import subprocess
import sys
import time
import urllib.request

try:
    import websocket  # type: ignore
except ImportError:  # pragma: no cover
    sys.exit("需要 websocket-client：python -m pip install websocket-client")

HDC = r"D:\ProgramFiles\Huawei\DevEco Studio\sdk\default\openharmony\toolchains\hdc.exe"


def repair_forward(port: int = 9222) -> str:
    """把 ArkWeb 的调试 socket 转发到本机端口。

    重启应用后 socket 名里的进程号会变，而旧的转发规则还留着两条抢同一个本地端口，
    表现就是 `ConnectionResetError`。所以每次先按实际 socket 名重建一条。
    """
    try:
        found = subprocess.run([HDC, "shell", "cat /proc/net/unix | grep webview_devtools_remote"],
                               capture_output=True, text=True, timeout=30).stdout
        match = re.search(r"@webview_devtools_remote_(\d+)", found)
        if not match:
            return "没找到调试 socket（setWebDebuggingAccess 关了吗？）"
        name = "webview_devtools_remote_" + match.group(1)
        listing = subprocess.run([HDC, "fport", "ls"], capture_output=True, text=True, timeout=30).stdout
        for line in listing.splitlines():
            if ("tcp:%d" % port) not in line:
                continue
            for part in line.split():
                if part.startswith("localabstract:"):
                    subprocess.run([HDC, "fport", "rm", "tcp:%d" % port, part],
                                   capture_output=True, text=True, timeout=30)
        subprocess.run([HDC, "fport", "tcp:%d" % port, "localabstract:" + name],
                       capture_output=True, text=True, timeout=30)
        return name
    except Exception as exc:  # noqa: BLE001 - 只是尽力而为
        return "转发失败：%s" % exc


class Devtools:
    def __init__(self, endpoint: str = "http://127.0.0.1:9222", repair: bool = True) -> None:
        if repair:
            try:
                print("forward: " + repair_forward(int(endpoint.rsplit(":", 1)[1])))
            except Exception:  # noqa: BLE001 - 端口里没有数字就算了
                pass
        targets = json.load(urllib.request.urlopen(endpoint + "/json/list", timeout=10))
        pages = [t for t in targets if t.get("type") == "page"]
        if not pages:
            raise RuntimeError("没有 page 目标；应用起来了吗？调试端口转发了吗？")
        self.target = pages[0]
        self.ws = websocket.create_connection(self.target["webSocketDebuggerUrl"],
                                              timeout=30, max_size=32 * 1024 * 1024)
        self.next_id = 1
    def send(self, method: str, **params):
        msg_id = self.next_id
        self.next_id += 1
        self.ws.send(json.dumps({"id": msg_id, "method": method, "params": params}))
        while True:
            frame = json.loads(self.ws.recv())
            if frame.get("id") == msg_id:
                if "error" in frame:
                    raise RuntimeError(f"{method}: {frame['error']}")
                return frame.get("result", {})

    def eval(self, expr: str):
        result = self.send("Runtime.evaluate", expression=expr, returnByValue=True,
                           awaitPromise=True, userGesture=True)
        if "exceptionDetails" in result:
            detail = result["exceptionDetails"]
            raise RuntimeError(detail.get("text", "evaluate failed") + " · " +
                               json.dumps(detail.get("exception", {}), ensure_ascii=False)[:400])
        return result.get("result", {}).get("value")

    def box(self, selector: str):
        js = ("(() => { const el = document.querySelector(%s); if (!el) return null;"
              " const r = el.getBoundingClientRect();"
              " return {x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height}; })()"
              % json.dumps(selector))
        found = self.eval(js)
        if not found:
            raise RuntimeError(f"找不到元素：{selector}")
        return found

    def click(self, selector: str):
        spot = self.box(selector)
        for kind in ("mousePressed", "mouseReleased"):
            self.send("Input.dispatchMouseEvent", type=kind, x=spot["x"], y=spot["y"],
                      button="left", clickCount=1, pointerType="mouse")
        time.sleep(0.15)

    def fill(self, selector: str, value: str):
        self.click(selector)
        self.eval(f"document.querySelector({json.dumps(selector)}).value = ''")
        self.send("Input.insertText", text=value)
        self.eval("(() => { const el = document.activeElement;"
                  " if (el) el.dispatchEvent(new Event('input', {bubbles: true})); })()")
        time.sleep(0.1)

    def shot(self, path: str):
        data = self.send("Page.captureScreenshot", format="png")
        with open(path, "wb") as handle:
            handle.write(base64.b64decode(data["data"]))
        return path


def run_seq(dev: Devtools, seq: str) -> int:
    for raw in seq.split("|"):
        step = raw.strip()
        if not step:
            continue
        name, _, arg = step.partition(":")
        if name == "eval":
            value = dev.eval(arg)
            print(json.dumps(value, ensure_ascii=False) if value is not None else "null")
        elif name == "click":
            dev.click(arg)
            print(f"click {arg}")
        elif name == "fill":
            target, _, value = arg.partition("=")
            dev.fill(target, value)
            print(f"fill {target}")
        elif name == "wait":
            time.sleep(int(arg) / 1000.0)
        elif name == "shot":
            print("shot " + dev.shot(arg))
        else:
            print(f"未知动作：{step}", file=sys.stderr)
            return 2
    return 0


def main(argv: list[str]) -> int:
    if "--seq" not in argv:
        print(__doc__)
        return 2
    seq = argv[argv.index("--seq") + 1]
    endpoint = "http://127.0.0.1:9222"
    if "--endpoint" in argv:
        endpoint = argv[argv.index("--endpoint") + 1]
    if "--no-repair" not in argv:
        print("forward: " + repair_forward())
    dev = Devtools(endpoint, repair=False)
    try:
        return run_seq(dev, seq)
    finally:
        dev.ws.close()


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

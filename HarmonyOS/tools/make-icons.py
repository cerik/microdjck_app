#!/usr/bin/env python3
"""生成 Microduck 的应用图标（`AppScope/.../app_icon.png` 与 `entry/.../icon.png`）。

**图形不是在这里设计的，是照抄 Android 那份**：
`Android/app/src/main/res/drawable/ic_launcher.xml` 的 vector（108×108 viewport），
一个鸭头圆 + 圆角喙 + 一颗眼睛。两端必须长得一样，所以这里只做「按矢量坐标重绘 + 缩放」，
不另画一只鸭子 —— 之前自己拼椭圆的那几版（肥鸭、橡皮鸭）都已弃用。

矢量原始几何（单位 108）：
- 底      `M0,0h108v108h-108z`                              #0B0F14
- 鸭头    圆心 (54, 49)，半径 25                              #FFC53D
- 喙      `M73,42 h17 c5,0 8,3 8,7 c0,4 -3,7 -8,7 h-17 z`    #F0A400
          → 矩形 x 73..98、y 42..56，右侧圆角半径 7
- 眼睛    圆心 (62, 41.2)，半径 3.2                            #191307

用法（在 `HarmonyOS/` 目录下）：

    python tools/make-icons.py

依赖 Pillow。1024 给应用图标，512 给启动窗口与模块图标。
不在图里画圆角：桌面会按系统形状裁切，画两层圆角会露馅。
"""

from __future__ import annotations

import os

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# 与 Android 的 ic_launcher.xml、以及 ui-tokens.json 的 accent 同源
BG = (0x0B, 0x0F, 0x14)
HEAD = (0xFF, 0xC5, 0x3D)
BEAK = (0xF0, 0xA4, 0x00)
EYE = (0x19, 0x13, 0x07)

VIEWPORT = 108.0


def draw(size: int) -> Image.Image:
    """按 108 单位矢量坐标重绘，边长映射到 size。"""
    s = size / VIEWPORT
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)

    def box(x0: float, y0: float, x1: float, y1: float) -> list[float]:
        return [x0 * s, y0 * s, x1 * s, y1 * s]

    # 喙先画，让鸭头压住它的左端，接缝是一条干净的圆弧
    d.rounded_rectangle(box(73, 42, 98, 56), radius=7 * s, fill=BEAK)
    # 鸭头
    d.ellipse(box(29, 24, 79, 74), fill=HEAD)
    # 眼睛
    d.ellipse(box(62 - 3.2, 41.2 - 3.2, 62 + 3.2, 41.2 + 3.2), fill=EYE)
    return img


def main() -> None:
    targets = [
        (1024, os.path.join(ROOT, "AppScope", "resources", "base", "media", "app_icon.png")),
        (512, os.path.join(ROOT, "entry", "src", "main", "resources", "base", "media", "icon.png")),
    ]
    for size, path in targets:
        draw(size).save(path, "PNG", optimize=True)
        print(f"{path}  {size}x{size}  {os.path.getsize(path)} bytes")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""生成 Microduck 的应用图标（`AppScope/.../app_icon.png` 与 `entry/.../icon.png`）。

为什么要有脚本而不是一张图：图标的颜色必须和 App 里那枚 `#i-duck` 对得上
（`app.css` 的渐变、`ui-tokens.json` 的 `accent`），改主题时这两处不能各飘一份。

画法：
- **不自己画圆角**。桌面会按系统形状裁切图标，图里再画一层圆角就成了双层圆角；
  所以铺满画布，只把内容收在中心 ~66% 的安全区里。
- **先画再居中**：鸭子在 1024 设计坐标里画成遮罩，按实际包围盒缩放到安全区并居中，
  这样调任何一笔都不会再出现「偏右下」。
- 立体感靠**光影**而不是描线：左上暖光、右下压暗、背后一圈微弱琥珀辉光。
  上一版用 `arc` 画翅膀和头顶，看起来像笑脸和发箍，已弃用。

用法（在 `HarmonyOS/` 目录下）：

    python tools/make-icons.py

依赖 Pillow。1024 给应用图标（桌面/应用市场），512 给启动窗口与模块图标。
"""

from __future__ import annotations

import os

from PIL import Image, ImageChops, ImageDraw, ImageFilter

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)

# 与 ui-tokens.json / app.css 同源
ACCENT = (255, 197, 61)
ACCENT_LIGHT = (255, 226, 122)
ACCENT_DARK = (226, 150, 8)
BEAK_DARK = (232, 132, 0)
BEAK_LIGHT = (250, 166, 30)
EYE = (26, 19, 5)
BG_TOP = (52, 42, 20)
BG_MID = (26, 31, 38)
BG_BOTTOM = (16, 20, 25)

DESIGN = 1024  # 设计坐标，最后再缩放
SAFE = 0.66    # 内容占画布的比例


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vertical_gradient(size, stops):
    """stops = [(pos, rgb), …]，pos 从 0 到 1。"""
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        t = y / max(1, size - 1)
        row = None
        for i in range(len(stops) - 1):
            p0, c0 = stops[i]
            p1, c1 = stops[i + 1]
            if p0 <= t <= p1:
                row = lerp(c0, c1, 0 if p1 == p0 else (t - p0) / (p1 - p0))
                break
        if row is None:
            row = stops[-1][1]
        for x in range(size):
            px[x, y] = row
    return img


def radial_mask(size, cx, cy, rx, ry, strength):
    """一个椭圆形的软遮罩，用来当光或影。"""
    layer = Image.new("L", (size, size), 0)
    ImageDraw.Draw(layer).ellipse([cx - rx, cy - ry, cx + rx, cy + ry], fill=strength)
    return layer.filter(ImageFilter.GaussianBlur(min(rx, ry) * 0.55))


def duck_masks(size=DESIGN):
    """返回 (身体, 喙, 眼睛, 眼睛高光)。都画在 1024 设计坐标里，调用方负责整体缩放和居中。"""
    body = Image.new("L", (size, size), 0)
    db = ImageDraw.Draw(body)

    # 身体
    db.ellipse([232, 498, 716, 808], fill=255)
    # 尾巴：三角 + 一个小圆把根部接圆，否则身体左上会留一个凹角
    db.polygon([(300, 600), (168, 560), (286, 730)], fill=255)
    db.ellipse([248, 566, 372, 700], fill=255)
    # 胸/颈：一个大圆把头和身体连成一条平滑的线
    db.ellipse([448, 404, 700, 690], fill=255)
    # 头
    db.ellipse([500, 286, 700, 486], fill=255)
    # 脚：两只扁圆的蹼，压在身体下沿
    db.ellipse([318, 758, 452, 822], fill=255)
    db.ellipse([492, 758, 626, 822], fill=255)

    beak = Image.new("L", (size, size), 0)
    # 喙：扁椭圆，左半被头挡住，露出来的天然是圆头。
    # 早先用「三角 + 顶端小圆」，两者高度对不上，接缝处有缺口；再版又画太长，像一块板。
    ImageDraw.Draw(beak).ellipse([656, 368, 782, 428], fill=255)

    eye = Image.new("L", (size, size), 0)
    ImageDraw.Draw(eye).ellipse([569, 351, 603, 385], fill=255)          # 瞳孔
    spark = Image.new("L", (size, size), 0)
    ImageDraw.Draw(spark).ellipse([576, 357, 588, 369], fill=255)        # 高光

    return body, beak, eye, spark


def place_all(layers, target, scale):
    """把同一套设计坐标里的若干遮罩，按**同一个**缩放系数居中到 target 画布。

    这里必须共用系数：早先按「每层各自放大到占满安全区」写，结果眼睛那张 42px 的小遮罩
    被放大成 676px 的实心圆，整张图标变成一坨黑块 —— 三层是同一幅画的不同部分，
    只能整体缩放，不能各自撑满。
    """
    ref = layers[0].getbbox()
    if ref is None:
        return [Image.new("L", (target, target), 0) for _ in layers]
    factor = (target * scale) / max(ref[2] - ref[0], ref[3] - ref[1])
    ox = int(round((target - (ref[2] - ref[0]) * factor) / 2 - ref[0] * factor))
    oy = int(round((target - (ref[3] - ref[1]) * factor) / 2 - ref[1] * factor))

    out = []
    for layer in layers:
        w = max(1, int(round(layer.width * factor)))
        h = max(1, int(round(layer.height * factor)))
        scaled = layer.resize((w, h), Image.LANCZOS)
        canvas = Image.new("L", (target, target), 0)
        canvas.paste(scaled, (ox, oy))
        out.append(canvas)
    return out


def build(size):
    # 背景：竖向深色渐变 + 左上角暖光 + 右下压暗
    base = vertical_gradient(size, [(0.0, BG_TOP), (0.55, BG_MID), (1.0, BG_BOTTOM)])
    warm = radial_mask(size, size * 0.18, size * 0.12, size * 0.55, size * 0.45, 110)
    base = Image.composite(Image.new("RGB", (size, size), ACCENT), base,
                           warm.point(lambda v: int(v * 0.30)))
    shade = radial_mask(size, size * 0.86, size * 0.94, size * 0.5, size * 0.42, 120)
    base = Image.composite(Image.new("RGB", (size, size), (6, 8, 10)), base,
                           shade.point(lambda v: int(v * 0.45)))

    body, beak, eye, spark = place_all(duck_masks(), size, SAFE)

    # 背光：鸭子后面一圈很弱的琥珀，深底上不至于糊成一团
    halo = body.filter(ImageFilter.GaussianBlur(size * 0.045)).point(lambda v: int(v * 0.5))
    base = Image.composite(Image.new("RGB", (size, size), ACCENT), base, halo)

    # 鸭身：琥珀渐变（左上亮 → 右下暗）
    fill = vertical_gradient(size, [(0.0, ACCENT_LIGHT), (0.45, ACCENT), (1.0, ACCENT_DARK)])
    duck_area = Image.composite(fill, base, body)

    # 左上受光
    light = ImageChops.multiply(
        radial_mask(size, size * 0.38, size * 0.32, size * 0.32, size * 0.26, 150), body)
    duck_area = Image.composite(Image.new("RGB", (size, size), (255, 246, 210)),
                                duck_area, light.point(lambda v: int(v * 0.35)))
    # 右下自身阴影，给一点体积
    self_shade = ImageChops.multiply(
        radial_mask(size, size * 0.64, size * 0.76, size * 0.28, size * 0.20, 160), body)
    duck_area = Image.composite(Image.new("RGB", (size, size), (198, 122, 0)),
                                duck_area, self_shade.point(lambda v: int(v * 0.40)))
    base = Image.composite(duck_area, base, body)

    # 喙：比鸭身更橙
    beak_fill = vertical_gradient(size, [(0.0, BEAK_LIGHT), (1.0, BEAK_DARK)])
    base = Image.composite(beak_fill, base, beak)

    # 眼睛：暗点 + 高光
    base = Image.composite(Image.new("RGB", (size, size), EYE), base, eye)
    base = Image.composite(Image.new("RGB", (size, size), (255, 250, 232)), base, spark)
    return base


def main():
    targets = [
        (1024, os.path.join(ROOT, "AppScope", "resources", "base", "media", "app_icon.png")),
        (512, os.path.join(ROOT, "entry", "src", "main", "resources", "base", "media", "icon.png")),
    ]
    for size, path in targets:
        build(size).save(path, "PNG", optimize=True)
        print(f"{path}  {size}x{size}  {os.path.getsize(path)} bytes")


if __name__ == "__main__":
    main()

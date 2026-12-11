# UI 原型

[`microduck-drive-prototype.html`](microduck-drive-prototype.html) —— 单文件、零依赖、离线可开。

> 只看视觉方向：先看 [`../../mockups/microduck-app-mockup.png`](../../mockups/microduck-app-mockup.png)。
> 本原型负责「可点的交互与协议标注」，视觉稿负责「七块屏放在一起长什么样」。

```powershell
start "E:\Respository\Microduck\mobile_app\Common\prototype\microduck-drive-prototype.html"
```

## 左栏是“仿真台”，不属于 App

| 控件 | 作用 |
|---|---|
| iPhone 15 / HarmonyOS | 切换设备外框（只影响圆角与状态栏留白） |
| 横屏 / 竖屏 | 检查横屏驾驶布局（视频满屏、摇杆分落两角） |
| 协议标注 | 显示编号 pin + 图例：`robot.move · 10 Hz`、`robot.init / relax`、`robot.stop`… |
| 正常 / 8443 不通 / 有摄像头 / 缺 2 颗舵机 / 运行中掉线 | 一键重放该场景 |
| 回到首页 | 重置 |

## 要看的五个点

1. **≤3 次点击到能开**：选机器人 → 自动连接 → 「站起来」。
2. **失败要说原因**：8443 不通时讲清「8080 通 ≠ 能控制」，并提供快照降级。
3. **三类状态永远可见**：通道胶囊、视频统计、健康胶囊 + 黄条。
4. **横屏单手可操作**：前进 + 转向 + STOP 能在拇指范围内完成。
5. **无摄像头不当故障**：`[media] source="test"` 显示测试图，摇杆照常。

## 注意

- 这是**交互与视觉契约**，不是 App 代码：原生实现（Swift / ArkTS）按
  [`../docs/design.md`](../docs/design.md) §3 §5 §6 落地。
- 原型里的数值是仿真的（50 Hz 控制环、`rtt 10–30 ms`、`bus 15/15`），改文案时一并改
  [`../docs/design.md`](../docs/design.md)，避免两份口径。

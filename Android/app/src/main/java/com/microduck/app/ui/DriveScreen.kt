package com.microduck.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotHealth
import com.microduck.app.data.RobotSession
import com.microduck.app.transport.SessionState
import com.microduck.app.transport.WebRtcRuntime
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import org.webrtc.RendererCommon
import org.webrtc.SurfaceViewRenderer
import java.util.Locale
import kotlin.math.roundToInt

/** A twist in the robot's trunk frame; see `MoveParams` in `duck-ipc-proto`. */
private data class Twist(val vx: Float = 0f, val vy: Float = 0f, val vyaw: Float = 0f)

// Ceilings, not suggestions: the duck is a kilo on small servos, and a phone that can ask for
// 2 m/s is a phone that can put it on its side. `robotd` clamps further; the intent should be
// sane before it reaches the wire.
private const val MAX_VX = 0.25f
private const val MAX_VY = 0.20f
private const val MAX_VYAW = 1.2f
private const val INTENT_HZ = 10L

@Composable
fun DriveScreen(
    session: RobotSession,
    state: SessionState,
    health: RobotHealth?,
    onBack: () -> Unit,
) {
    val context = LocalContext.current
    val renderer = remember { SurfaceViewRenderer(context) }
    val live = state is SessionState.Live

    var armed by remember { mutableStateOf(false) }
    var sending by remember { mutableStateOf(false) }
    var twist by remember { mutableStateOf(Twist()) }
    var lastSent by remember { mutableStateOf("idle") }

    DisposableEffect(renderer) {
        renderer.init(WebRtcRuntime.eglBase.eglBaseContext, null)
        renderer.setScalingType(RendererCommon.ScalingType.SCALE_ASPECT_FIT)
        renderer.setEnableHardwareScaler(true)
        renderer.setMirror(false)
        session.attachRenderer(renderer)
        onDispose {
            // Leaving the screen is a release, not a pause: an intent stream that stops arriving
            // is not the same instruction as zero, and a duck must not inherit the last one.
            session.stopNow()
            session.detachRenderer(renderer)
            renderer.release()
        }
    }

    // Lost the channel mid-drive? Zero it. Nothing else in the app knows we were moving.
    LaunchedEffect(live) {
        if (!live) {
            armed = false
            sending = false
            twist = Twist()
        }
    }

    // The intent stream itself: 10 Hz while a pad is held, exactly like the web console.
    LaunchedEffect(sending) {
        if (!sending) return@LaunchedEffect
        while (isActive) {
            val t = twist
            session.drive(t.vx.toDouble(), t.vy.toDouble(), t.vyaw.toDouble())
            lastSent = "vx ${fmt(t.vx)} · vy ${fmt(t.vy)} · vyaw ${fmt(t.vyaw)}"
            delay(1000 / INTENT_HZ)
        }
    }

    fun release() {
        sending = false
        twist = Twist()
        session.drive(0.0, 0.0, 0.0)
        lastSent = "zero"
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            TextButton(onClick = onBack, modifier = Modifier.size(width = 38.dp, height = 38.dp)) {
                Text("‹", color = DesignTokens.Palette.text, fontSize = 26.sp)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    health?.name?.ifBlank { null } ?: "Duck",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    if (armed) "WebRTC 8443 · 可驾驶" else "WebRTC 8443 · 已锁定",
                    color = if (armed) DesignTokens.Palette.ok else DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                )
            }
            StatusPill(
                if (live) "channel ok" else state.shortLabel(),
                if (live) StatusTone.OK else if (state is SessionState.Failed) StatusTone.BAD else StatusTone.WARN,
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(232.dp)
                .clip(RoundedCornerShape(DesignTokens.Radius.card))
                .background(Color.Black)
                .border(1.dp, DesignTokens.Palette.stroke, RoundedCornerShape(DesignTokens.Radius.card)),
            contentAlignment = Alignment.Center,
        ) {
            AndroidView(
                factory = { renderer },
                modifier = Modifier.fillMaxSize(),
            )
            if (!live) {
                Text(
                    if (state is SessionState.Failed) "8443 未建立控制通道" else "等待视频…",
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                )
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
            StatusPill(
                if ((health?.busErrors ?: 0) == 0) "bus ok" else "bus ${health?.busErrors}",
                if ((health?.busErrors ?: 0) == 0) StatusTone.OK else StatusTone.BAD,
            )
            StatusPill(if (health == null) "—" else "${fmt(health.loopHz)} Hz", StatusTone.NEUTRAL)
            StatusPill(if (health == null) "—" else "${fmt(health.batteryPercent)}%", StatusTone.NEUTRAL)
            StatusPill(if (health == null) "—" else "${fmt(health.cpuTempC)}°C", StatusTone.NEUTRAL)
        }

        MicroduckCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        if (armed) "驾驶已启用" else "驾驶已锁定",
                        color = if (armed) DesignTokens.Palette.ok else DesignTokens.Palette.text,
                        fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "松手即停；离开本页、断线、点 STOP 都发零速。" +
                            "视频现在是测试图，看不到轮子——第一次试请把鸭子架空。",
                        color = DesignTokens.Palette.textFaint,
                        fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                        lineHeight = 15.sp,
                    )
                }
                Switch(
                    checked = armed,
                    enabled = live,
                    onCheckedChange = {
                        armed = it
                        if (!it) release()
                    },
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                "最近一次意图：$lastSent",
                color = DesignTokens.Palette.textFaint,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceEvenly,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            JoyPad(
                label = "移动",
                hint = "前/后 · 左右平移",
                enabled = live && armed,
                onVector = { dx, dy ->
                    twist = twist.copy(vx = -dy * MAX_VX, vy = -dx * MAX_VY)
                    sending = true
                },
                onRelease = { release() },
            )
            JoyPad(
                label = "自转",
                hint = "左转 / 右转",
                enabled = live && armed,
                onVector = { dx, _ ->
                    twist = twist.copy(vyaw = -dx * MAX_VYAW)
                    sending = true
                },
                onRelease = { release() },
            )
        }

        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(58.dp)
                .clip(RoundedCornerShape(DesignTokens.Radius.button))
                .background(DesignTokens.Palette.bad)
                .clickable {
                    release()
                    armed = false
                    session.stopNow()
                    lastSent = "STOP"
                },
            contentAlignment = Alignment.Center,
        ) {
            Text("STOP", color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.Bold)
        }

        TextButton(
            onClick = {
                release()
                session.close()
                onBack()
            },
            modifier = Modifier.align(Alignment.CenterHorizontally),
        ) {
            Text("断开连接", color = DesignTokens.Palette.textDim, fontSize = 11.sp)
        }
    }
}

/**
 * One thumb pad. Absolute, not a spring: a stick that returned to centre by itself would keep
 * commanding the last vector until it got there, and the duck would keep turning after the thumb
 * lifted. Offsets are normalised by the radius, so a pad is -1..1 in both axes.
 */
@Composable
private fun JoyPad(
    label: String,
    hint: String,
    enabled: Boolean,
    onVector: (Float, Float) -> Unit,
    onRelease: () -> Unit,
) {
    val radius = 96f
    var knob by remember { mutableStateOf(Offset.Zero) }
    val tint = if (enabled) DesignTokens.Palette.accent else DesignTokens.Palette.textFaint

    Column(horizontalAlignment = Alignment.CenterHorizontally) {
        Box(
            modifier = Modifier
                .size(96.dp)
                .clip(CircleShape)
                .background(DesignTokens.Palette.surfaceRaised)
                .border(
                    1.dp,
                    if (enabled) DesignTokens.Palette.accentSoft else DesignTokens.Palette.stroke,
                    CircleShape,
                )
                .pointerInput(enabled) {
                    if (!enabled) return@pointerInput
                    detectDragGestures(
                        onDragStart = { knob = Offset.Zero },
                        onDragEnd = {
                            knob = Offset.Zero
                            onRelease()
                        },
                        onDragCancel = {
                            knob = Offset.Zero
                            onRelease()
                        },
                    ) { change, drag ->
                        change.consume()
                        val next = knob + drag
                        val length = next.getDistance()
                        knob = if (length > radius) next * (radius / length) else next
                        onVector(knob.x / radius, knob.y / radius)
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(
                modifier = Modifier
                    .offset { IntOffset(knob.x.roundToInt(), knob.y.roundToInt()) }
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(if (enabled) tint else DesignTokens.Palette.surface),
            )
        }
        Spacer(Modifier.height(5.dp))
        Text(
            if (enabled) label else "$label · 已锁定",
            color = DesignTokens.Palette.textDim,
            fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
        )
        Text(
            hint,
            color = DesignTokens.Palette.textFaint,
            fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
        )
    }
}

private fun fmt(value: Double): String = String.format(Locale.US, "%.1f", value)

private fun fmt(value: Float): String = String.format(Locale.US, "%.2f", value)

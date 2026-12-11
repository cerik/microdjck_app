package com.microduck.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotHealth
import com.microduck.app.transport.SessionState
import java.util.Locale

@Composable
fun HealthScreen(
    state: SessionState,
    health: RobotHealth?,
    helloError: String?,
    onRefresh: () -> Unit,
) {
    val live = state is SessionState.Live
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                Text(
                    "健康",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.titleSize.value.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "robot.health · 只读",
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.secondarySize.value.sp,
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                StatusPill(if (live) "1 Hz" else state.shortLabel(), if (live) StatusTone.OK else StatusTone.NEUTRAL)
                TextButton(onClick = onRefresh, enabled = live) {
                    Text("刷新", color = if (live) DesignTokens.Palette.accent else DesignTokens.Palette.textFaint, fontSize = 11.sp)
                }
            }
        }

        if (health == null) {
            MicroduckCard {
                Text(
                    if (live) "等待 robot.health…" else "连接后读取 robot.health",
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    "本轮只做状态查询；不发送 robot.do / robot.move。",
                    color = DesignTokens.Palette.textFaint,
                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                )
            }
        } else {
            MicroduckCard {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(96.dp)
                            .clip(CircleShape)
                            .background(if (health.healthy) DesignTokens.Palette.ok.copy(alpha = 0.12f) else DesignTokens.Palette.warn.copy(alpha = 0.12f))
                            .border(
                                2.dp,
                                if (health.healthy) DesignTokens.Palette.ok else DesignTokens.Palette.warn,
                                CircleShape,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                if (health.healthy) "OK" else "!",
                                color = if (health.healthy) DesignTokens.Palette.ok else DesignTokens.Palette.warn,
                                fontSize = 24.sp,
                                fontWeight = FontWeight.Bold,
                            )
                            Text(
                                "robot.health",
                                color = DesignTokens.Palette.textDim,
                                fontSize = 8.sp,
                            )
                        }
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.weight(1f)) {
                        StatusPill(
                            if (health.busErrors == 0) "bus ok" else "bus ${health.busErrors}",
                            if (health.busErrors == 0) StatusTone.OK else StatusTone.BAD,
                        )
                        StatusPill(
                            if (health.imuReady) "imu ready" else "imu not ready",
                            if (health.imuReady) StatusTone.OK else StatusTone.WARN,
                        )
                        StatusPill(
                            "mode ${health.mode.ifBlank { "walk" }}",
                            StatusTone.NEUTRAL,
                        )
                    }
                }
                Spacer(Modifier.height(12.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Metric("电池", "${fmt(health.batteryPercent)}%", "${fmt(health.batteryVolts)} V")
                    Metric("控制环", "${fmt(health.loopHz)} Hz", "missed ${health.missedTicks}")
                    Metric("CPU", "${fmt(health.cpuTempC)}°C", "机身")
                }
                Spacer(Modifier.height(8.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Metric("电机", "${fmt(health.motorMaxC)}°C", health.hottestMotor.ifBlank { "max" })
                    Metric("IMU 连续 stale", "${health.imuStaleRun}", if (health.imuReady) "ready" else "not ready")
                    Metric("启动错误", "${health.startupFailures}", "bus")
                }
            }

            MicroduckCard {
                SectionLabel("机器人", health.serial.ifBlank { "duck-4feb" })
                Spacer(Modifier.height(8.dp))
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Metric("名称", health.name.ifBlank { "duck-4feb" }, "system.info")
                    Metric("uptime", "${health.uptimeSeconds / 60} min", "since boot")
                    Metric("API", "${com.microduck.app.data.RobotSession.API_VERSION}", "hello")
                }
            }
        }

        if (helloError != null) {
            Text(
                "hello 未通过：$helloError",
                color = DesignTokens.Palette.warn,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )
        }

        Text(
            "本页只读。技能与驾驶都未接入；等机器人状态稳定后再开。",
            color = DesignTokens.Palette.textFaint,
            fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
        )
    }
}

@Composable
private fun RowScope.Metric(label: String, value: String, sub: String) {
    Column(
        modifier = Modifier
            .weight(1f)
            .clip(androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
            .background(DesignTokens.Palette.bg.copy(alpha = 0.55f))
            .border(1.dp, DesignTokens.Palette.stroke, androidx.compose.foundation.shape.RoundedCornerShape(10.dp))
            .padding(8.dp),
    ) {
        Text(label, color = DesignTokens.Palette.textFaint, fontSize = 9.sp)
        Text(
            value,
            color = DesignTokens.Palette.text,
            fontSize = DesignTokens.TypeScale.bodySize.value.sp,
            fontWeight = FontWeight.SemiBold,
            maxLines = 1,
        )
        Text(sub, color = DesignTokens.Palette.textFaint, fontSize = 8.sp, maxLines = 1)
    }
}

private fun fmt(value: Double): String = String.format(Locale.US, "%.1f", value)

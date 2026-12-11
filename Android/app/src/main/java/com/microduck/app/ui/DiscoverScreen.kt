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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotHealth
import com.microduck.app.data.RobotSession
import com.microduck.app.transport.SessionState
import java.util.Locale

@Composable
fun DiscoverScreen(
    session: RobotSession,
    state: SessionState,
    health: RobotHealth?,
    error: String?,
    helloError: String?,
    rpcLog: String,
    onOpenDrive: () -> Unit,
    onOpenBle: () -> Unit,
) {
    var host by rememberSaveable { mutableStateOf(session.host.value) }
    val live = state is SessionState.Live
    val busy = state is SessionState.Connecting ||
        state is SessionState.Signalling ||
        state is SessionState.Negotiating
    val tone = when (state) {
        is SessionState.Live -> StatusTone.OK
        is SessionState.Failed -> StatusTone.BAD
        is SessionState.Connecting, is SessionState.Signalling, is SessionState.Negotiating -> StatusTone.WARN
        else -> StatusTone.NEUTRAL
    }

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
            horizontalArrangement = Arrangement.spacedBy(11.dp),
        ) {
            Box(
                modifier = Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(DesignTokens.Palette.surfaceRaised)
                    .border(1.dp, DesignTokens.Palette.accent.copy(alpha = 0.28f), RoundedCornerShape(14.dp)),
                contentAlignment = Alignment.Center,
            ) {
                Text("🦆", fontSize = 25.sp)
            }
            Column(Modifier.weight(1f)) {
                Text(
                    "Microduck",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.titleSize.value.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "Android 上位机 · 只读状态与视频",
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.secondarySize.value.sp,
                )
            }
            StatusPill(state.shortLabel(), tone)
        }

        SectionLabel("上次连接", "DHCP · 可能变化")
        MicroduckCard {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(13.dp))
                        .background(DesignTokens.Palette.surfaceRaised)
                        .border(1.dp, DesignTokens.Palette.stroke, RoundedCornerShape(13.dp)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("🦆", fontSize = 24.sp)
                }
                Column(Modifier.weight(1f)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            health?.name?.ifBlank { "duck-4feb" } ?: "duck-4feb",
                            color = DesignTokens.Palette.text,
                            fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                        Tag(if (live) "已连接" else "上次在线", if (live) StatusTone.OK else StatusTone.NEUTRAL)
                    }
                    Text(
                        "$host · WebRTC 8443 · API 41",
                        color = DesignTokens.Palette.textDim,
                        fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                    )
                }
                StatusPill(if (live) "channel ok" else "idle", if (live) StatusTone.OK else StatusTone.NEUTRAL)
            }

            Spacer(Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(7.dp)) {
                StatusPill(
                    if ((health?.busErrors ?: 0) == 0) "bus ok" else "bus ${health?.busErrors}",
                    if ((health?.busErrors ?: 0) == 0) StatusTone.OK else StatusTone.BAD,
                )
                StatusPill(
                    if (health == null) "—" else "${fmt(health.batteryPercent)}%",
                    StatusTone.NEUTRAL,
                )
                StatusPill(
                    if (health == null) "—" else "${fmt(health.cpuTempC)}°C",
                    StatusTone.NEUTRAL,
                )
            }

            Spacer(Modifier.height(12.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Stat("控制环", if (health == null) "—" else "${fmt(health.loopHz)} Hz", "target 50")
                Stat(
                    "电池",
                    if (health == null) "—" else "${fmt(health.batteryVolts)} V",
                    if (health == null) "—" else "${fmt(health.batteryPercent)}%",
                )
                Stat("模式", health?.mode?.ifBlank { null } ?: "—", "robot.mode")
            }

            Spacer(Modifier.height(13.dp))
            PrimaryAction(
                text = when {
                    live -> "查看视频"
                    busy -> "连接中…"
                    else -> "连接并查看"
                },
                enabled = !busy,
                onClick = {
                    if (live) onOpenDrive() else session.connect(host)
                },
            )
        }

        if (error != null) {
            MicroduckCard {
                Text(
                    "连接失败",
                    color = DesignTokens.Palette.bad,
                    fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    error,
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.secondarySize.value.sp,
                    lineHeight = 18.sp,
                )
            }
        }

        SectionLabel("连接地址")
        MicroduckCard {
            OutlinedTextField(
                value = host,
                onValueChange = { host = it },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
                label = { Text("机器人 IP") },
                placeholder = { Text("192.168.3.182") },
                shape = RoundedCornerShape(DesignTokens.Radius.button),
            )
            Spacer(Modifier.height(7.dp))
            Text(
                "8080 只做页面/快照；视频与控制通道在 8443。当前机器人是 DHCP，换网后 IP 可能变化。",
                color = DesignTokens.Palette.textFaint,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )
        }

        SectionLabel("附近")
        MicroduckCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                Text("⌁", color = DesignTokens.Palette.accent, fontSize = 22.sp)
                Column(Modifier.weight(1f)) {
                    Text(
                        "蓝牙：找到它、认证、交 WiFi",
                        color = DesignTokens.Palette.text,
                        fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "机器人要求配对（--require-pairing），PIN 出厂 000000。" +
                            "广播里现在带真实 IPv4，所以连上就能直接切 8443。",
                        color = DesignTokens.Palette.textFaint,
                        fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                        lineHeight = 15.sp,
                    )
                }
            }
            Spacer(Modifier.height(10.dp))
            PrimaryAction(text = "打开蓝牙", enabled = true, onClick = onOpenBle)
            Spacer(Modifier.height(7.dp))
            Text(
                "驾驶不在这条链路上：btd 拒绝 robot.move。蓝牙只做认机器、读状态、配网。",
                color = DesignTokens.Palette.textFaint,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )
        }

        if (rpcLog.isNotBlank()) {
            SectionLabel("控制通道往返")
            MicroduckCard {
                Text(
                    rpcLog,
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                    lineHeight = 15.sp,
                )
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

        Spacer(Modifier.height(6.dp))
        Text(
            "本轮只读：不发 robot.move / robot.stop / robot.do。视频与控制通道走 8443。",
            color = DesignTokens.Palette.textFaint,
            fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
            lineHeight = 15.sp,
        )
    }
}

@Composable
private fun Tag(text: String, tone: StatusTone) {
    val color = when (tone) {
        StatusTone.OK -> DesignTokens.Palette.ok
        StatusTone.BAD -> DesignTokens.Palette.bad
        StatusTone.WARN -> DesignTokens.Palette.warn
        StatusTone.ACCENT -> DesignTokens.Palette.accent
        StatusTone.NEUTRAL -> DesignTokens.Palette.textDim
    }
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(6.dp))
            .background(color.copy(alpha = 0.10f))
            .border(1.dp, color.copy(alpha = 0.30f), RoundedCornerShape(6.dp))
            .padding(horizontal = 6.dp, vertical = 2.dp),
    ) {
        Text(text, color = color, fontSize = 9.sp, fontWeight = FontWeight.SemiBold)
    }
}

@Composable
private fun RowScope.Stat(label: String, value: String, sub: String) {
    Column(
        modifier = Modifier
            .weight(1f)
            .clip(RoundedCornerShape(10.dp))
            .background(DesignTokens.Palette.bg.copy(alpha = 0.55f))
            .border(1.dp, DesignTokens.Palette.stroke, RoundedCornerShape(10.dp))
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

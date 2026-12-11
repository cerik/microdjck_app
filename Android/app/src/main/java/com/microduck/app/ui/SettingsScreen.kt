package com.microduck.app.ui

import android.os.Build
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotHealth
import com.microduck.app.transport.SessionState

@Composable
fun SettingsScreen(
    host: String,
    state: SessionState,
    health: RobotHealth?,
) {
    val context = LocalContext.current
    // Read from the system, not from a string in this file: the number in `build.gradle.kts` is
    // the one the installer compares, and a copy of it written into the UI silently goes stale —
    // which is exactly what "1.2.0 built, 1.0.0 on the phone" turned out to be.
    val version = remember {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        val code =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
            else info.versionCode.toLong()
        "${info.versionName ?: "?"} ($code)"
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
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column {
                Text(
                    "设置",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.titleSize.value.sp,
                    fontWeight = FontWeight.Bold,
                )
                Text(
                    "只读会话 · 不接配网/OTA",
                    color = DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.secondarySize.value.sp,
                )
            }
            StatusPill(state.shortLabel(), if (state is SessionState.Live) StatusTone.OK else StatusTone.NEUTRAL)
        }

        MicroduckCard {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("🦆", fontSize = 28.sp)
                Column(Modifier.padding(start = 10.dp)) {
                    Text(
                        "Duck · 客厅",
                        color = DesignTokens.Palette.text,
                        fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        "$host · $version",
                        color = DesignTokens.Palette.textDim,
                        fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                    )
                }
            }
        }

        SectionLabel("连接")
        MicroduckCard {
            LockedRow("更换 Wi-Fi", "首页「打开蓝牙」→ 扫描网络 → 输密码；走的是 net.scan/net.connect")
            Spacer(Modifier.height(10.dp))
            LockedRow("应用更新", "updaterd 离线配置：不轮询官方库，update.check 恒为空")
            Spacer(Modifier.height(10.dp))
            LockedRow("BLE 配网", "btd 已启用并要求配对；广播里带真实 IPv4")
        }

        SectionLabel("会话")
        MicroduckCard {
            Text(
                "驾驶已接入，技能未接入",
                color = DesignTokens.Palette.text,
                fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "驾驶页需先打开「驾驶已启用」，10 Hz 发 robot.move，松手/离开/断线/STOP 都发零速。" +
                    "技能（robot.do）仍未接入。",
                color = DesignTokens.Palette.textDim,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )
        }

        SectionLabel("关于")
        MicroduckCard {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Microduck Android", color = DesignTokens.Palette.textDim, fontSize = 11.sp)
                Text(version, color = DesignTokens.Palette.text, fontSize = 11.sp)
            }
            Spacer(Modifier.height(6.dp))
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("机器人 API", color = DesignTokens.Palette.textDim, fontSize = 11.sp)
                Text(
                    if (health?.apiVersion == 0 || health == null) "— · 未连上"
                    else "${health.apiVersion} · firmware ${health.daemonVersion.ifBlank { "?" }}",
                    color = DesignTokens.Palette.text,
                    fontSize = 11.sp,
                )
            }
        }
    }
}

@Composable
private fun LockedRow(title: String, detail: String) {
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Text("🔒", fontSize = 14.sp)
        Column(Modifier.weight(1f)) {
            Text(
                title,
                color = DesignTokens.Palette.text,
                fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                detail,
                color = DesignTokens.Palette.textFaint,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )
        }
        StatusPill("需要蓝牙", StatusTone.WARN)
    }
}

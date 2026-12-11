package com.microduck.app.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens

@Composable
fun SkillsScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(18.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text("✦", color = DesignTokens.Palette.accent, fontSize = 42.sp)
        Spacer(Modifier.height(12.dp))
        Text(
            "技能暂不启用",
            color = DesignTokens.Palette.text,
            fontSize = DesignTokens.TypeScale.titleSize.value.sp,
            fontWeight = FontWeight.Bold,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            "按你的要求，本轮不接 robot.do，也不发送任何技能/动作。\n先把连接、状态和视频跑稳，再开这一页。",
            color = DesignTokens.Palette.textDim,
            fontSize = DesignTokens.TypeScale.bodySize.value.sp,
            lineHeight = 20.sp,
            textAlign = TextAlign.Center,
        )
        Spacer(Modifier.height(18.dp))
        MicroduckCard {
            Text(
                "已加载技能",
                color = DesignTokens.Palette.textDim,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                "0 · 不发送 robot.do",
                color = DesignTokens.Palette.text,
                fontSize = DesignTokens.TypeScale.bodySize.value.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

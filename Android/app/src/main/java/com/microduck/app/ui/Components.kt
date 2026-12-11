package com.microduck.app.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens

enum class StatusTone {
    NEUTRAL,
    OK,
    WARN,
    BAD,
    ACCENT,
}

private fun StatusTone.color(): Color = when (this) {
    StatusTone.NEUTRAL -> DesignTokens.Palette.textDim
    StatusTone.OK -> DesignTokens.Palette.ok
    StatusTone.WARN -> DesignTokens.Palette.warn
    StatusTone.BAD -> DesignTokens.Palette.bad
    StatusTone.ACCENT -> DesignTokens.Palette.accent
}

@Composable
fun StatusPill(
    text: String,
    tone: StatusTone = StatusTone.NEUTRAL,
    modifier: Modifier = Modifier,
) {
    val tint = tone.color()
    Row(
        modifier = modifier
            .height(DesignTokens.Size.statusPillHeight)
            .clip(RoundedCornerShape(999.dp))
            .background(tint.copy(alpha = 0.10f))
            .border(1.dp, tint.copy(alpha = 0.34f), RoundedCornerShape(999.dp))
            .padding(horizontal = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Box(
            Modifier
                .size(6.dp)
                .clip(CircleShape)
                .background(tint),
        )
        Text(
            text = text,
            color = tint,
            fontSize = DesignTokens.TypeScale.pillSize.value.sp,
            fontWeight = DesignTokens.TypeScale.pillWeight,
            maxLines = 1,
        )
    }
}

@Composable
fun MicroduckCard(
    modifier: Modifier = Modifier,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(DesignTokens.Radius.card))
            .background(DesignTokens.Palette.surface)
            .border(1.dp, DesignTokens.Palette.stroke, RoundedCornerShape(DesignTokens.Radius.card))
            .padding(DesignTokens.Space.cardPadding),
        content = content,
    )
}

@Composable
fun SectionLabel(
    title: String,
    trailing: String? = null,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Text(
            text = title,
            color = DesignTokens.Palette.text,
            fontSize = DesignTokens.TypeScale.secondarySize.value.sp,
            fontWeight = FontWeight.SemiBold,
        )
        if (trailing != null) {
            Text(
                text = trailing,
                color = DesignTokens.Palette.textFaint,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
            )
        }
    }
}

@Composable
fun PrimaryAction(
    text: String,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    androidx.compose.material3.Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier
            .fillMaxWidth()
            .height(48.dp),
        shape = RoundedCornerShape(DesignTokens.Radius.button),
    ) {
        Text(
            text = text,
            fontSize = DesignTokens.TypeScale.bodySize.value.sp,
            fontWeight = FontWeight.Bold,
            color = if (enabled) DesignTokens.Palette.onAccent else DesignTokens.Palette.textFaint,
        )
    }
}

enum class AppTab(val label: String, val glyph: String) {
    ROBOTS("机器人", "◉"),
    SKILLS("技能", "✦"),
    DRIVE("驾驶", "◎"),
    HEALTH("健康", "♥"),
    SETTINGS("设置", "⚙"),
}

@Composable
fun MicroduckBottomBar(
    selected: AppTab,
    onSelect: (AppTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(DesignTokens.Palette.bg)
            .border(1.dp, DesignTokens.Palette.stroke)
            .navigationBarsPadding()
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.SpaceAround,
    ) {
        AppTab.entries.forEach { tab ->
            val active = tab == selected
            val isDrive = tab == AppTab.DRIVE
            Column(
                modifier = Modifier
                    .size(width = 64.dp, height = 56.dp)
                    .offset(y = if (isDrive) (-18).dp else 0.dp)
                    .clickable { onSelect(tab) },
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(3.dp),
            ) {
                Box(
                    modifier = Modifier
                        .then(
                            if (isDrive) {
                                Modifier
                                    .size(54.dp)
                                    .clip(CircleShape)
                                    .background(DesignTokens.Palette.accent)
                            } else {
                                Modifier.size(24.dp)
                            }
                        ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = tab.glyph,
                        color = if (isDrive) DesignTokens.Palette.onAccent else if (active) DesignTokens.Palette.accent else DesignTokens.Palette.textFaint,
                        fontSize = if (isDrive) 24.sp else 18.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Text(
                    text = tab.label,
                    color = if (active) DesignTokens.Palette.text else DesignTokens.Palette.textFaint,
                    fontSize = 9.5f.sp,
                    fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                )
            }
        }
    }
}

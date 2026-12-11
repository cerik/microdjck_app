package com.microduck.app.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import com.microduck.app.common.DesignTokens

private val MicroduckColors = darkColorScheme(
    primary = DesignTokens.Palette.accent,
    onPrimary = DesignTokens.Palette.onAccent,
    primaryContainer = DesignTokens.Palette.accentSoft,
    onPrimaryContainer = DesignTokens.Palette.accent,
    secondary = DesignTokens.Palette.ok,
    onSecondary = DesignTokens.Palette.onAccent,
    background = DesignTokens.Palette.bg,
    onBackground = DesignTokens.Palette.text,
    surface = DesignTokens.Palette.surface,
    onSurface = DesignTokens.Palette.text,
    surfaceVariant = DesignTokens.Palette.surfaceRaised,
    onSurfaceVariant = DesignTokens.Palette.textDim,
    outline = DesignTokens.Palette.stroke,
    error = DesignTokens.Palette.bad,
    onError = DesignTokens.Palette.text,
)

private val MicroduckTypography = Typography(
    headlineSmall = TextStyle(
        fontSize = DesignTokens.TypeScale.titleSize,
        fontWeight = DesignTokens.TypeScale.titleWeight,
        color = DesignTokens.Palette.text,
    ),
    titleMedium = TextStyle(
        fontSize = DesignTokens.TypeScale.itemSize,
        fontWeight = DesignTokens.TypeScale.itemWeight,
        color = DesignTokens.Palette.text,
    ),
    bodyMedium = TextStyle(
        fontSize = DesignTokens.TypeScale.bodySize,
        fontWeight = FontWeight.Normal,
        color = DesignTokens.Palette.text,
    ),
    bodySmall = TextStyle(
        fontSize = DesignTokens.TypeScale.secondarySize,
        fontWeight = FontWeight.Normal,
        color = DesignTokens.Palette.textDim,
    ),
    labelSmall = TextStyle(
        fontSize = DesignTokens.TypeScale.pillSize,
        fontWeight = DesignTokens.TypeScale.pillWeight,
        color = DesignTokens.Palette.textDim,
    ),
)

@Composable
fun MicroduckTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = MicroduckColors,
        typography = MicroduckTypography,
        content = content,
    )
}

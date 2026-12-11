package com.microduck.app.ui

import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Scaffold
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotSession
import com.microduck.app.transport.SessionState

@Composable
fun MicroduckApp(session: RobotSession) {
    var tab by remember { mutableStateOf(AppTab.ROBOTS) }
    var bleOpen by remember { mutableStateOf(false) }
    val state by session.state.collectAsStateWithLifecycle()
    val health by session.health.collectAsStateWithLifecycle()
    val error by session.lastError.collectAsStateWithLifecycle()
    val helloError by session.helloError.collectAsStateWithLifecycle()
    val rpcLog by session.rpcLog.collectAsStateWithLifecycle()
    val host by session.host.collectAsStateWithLifecycle()

    // BLUETOOTH_SCAN and BLUETOOTH_CONNECT are runtime permissions from Android 12 on, and a
    // scan with either missing returns nothing at all rather than an error — the worst possible
    // failure mode to debug from a phone whose runtime is a container.
    val permissions = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { }

    Scaffold(
        containerColor = DesignTokens.Palette.bg,
        bottomBar = {
            MicroduckBottomBar(selected = tab, onSelect = { tab = it })
        },
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(DesignTokens.Palette.bg)
                .padding(padding),
        ) {
            when (tab) {
                AppTab.ROBOTS -> DiscoverScreen(
                    session = session,
                    state = state,
                    health = health,
                    error = error,
                    helloError = helloError,
                    rpcLog = rpcLog,
                    onOpenDrive = { tab = AppTab.DRIVE },
                    onOpenBle = {
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                            permissions.launch(
                                arrayOf(
                                    android.Manifest.permission.BLUETOOTH_SCAN,
                                    android.Manifest.permission.BLUETOOTH_CONNECT,
                                ),
                            )
                        }
                        bleOpen = true
                    },
                )
                AppTab.SKILLS -> SkillsScreen()
                AppTab.DRIVE -> DriveScreen(
                    session = session,
                    state = state,
                    health = health,
                    onBack = { tab = AppTab.ROBOTS },
                )
                AppTab.HEALTH -> HealthScreen(
                    state = state,
                    health = health,
                    helloError = helloError,
                    onRefresh = session::refreshHealth,
                )
                AppTab.SETTINGS -> SettingsScreen(
                    host = host,
                    state = state,
                    health = health,
                )
            }
        }
    }

    if (bleOpen) {
        BleSheet(session = session, onDismiss = { bleOpen = false })
    }
}

fun SessionState.shortLabel(): String = when (this) {
    SessionState.Idle -> "未连接"
    SessionState.Connecting -> "connecting…"
    SessionState.Signalling -> "signalling"
    SessionState.Negotiating -> "negotiating"
    SessionState.Live -> "channel ok"
    is SessionState.Failed -> "failed"
    SessionState.Closed -> "已断开"
}

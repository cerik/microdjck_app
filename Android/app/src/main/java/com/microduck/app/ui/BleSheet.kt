package com.microduck.app.ui

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.microduck.app.common.DesignTokens
import com.microduck.app.data.RobotSession
import com.microduck.app.transport.BleClient
import com.microduck.app.transport.BleRobot
import com.microduck.app.transport.BleState
import com.microduck.app.transport.RpcResult
import org.json.JSONObject

private data class WifiEntry(val ssid: String, val security: String, val signal: Int, val saved: Boolean)

/**
 * The BLE half of the app: find a duck by radio, authenticate with its PIN, then read what the
 * robot knows and — the reason this exists — hand it a wifi network.
 *
 * Everything here is the same JSON-RPC the WebRTC datachannel carries, so the two transports
 * answer with the same shapes; only the framing differs (see [BleClient]). Motion is not on this
 * screen and never goes over this link: `btd` refuses `robot.move` by design.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BleSheet(session: RobotSession, onDismiss: () -> Unit) {
    val context = LocalContext.current
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var state by remember { mutableStateOf<BleState>(BleState.Idle) }
    var robots by remember { mutableStateOf<List<BleRobot>>(emptyList()) }
    var selected by remember { mutableStateOf<BleRobot?>(null) }
    var pin by remember { mutableStateOf("000000") }
    var message by remember { mutableStateOf<String?>(null) }
    var identity by remember { mutableStateOf<String?>(null) }
    var network by remember { mutableStateOf<String?>(null) }
    var wifi by remember { mutableStateOf<List<WifiEntry>>(emptyList()) }
    var chosen by remember { mutableStateOf<WifiEntry?>(null) }
    var password by remember { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }

    val client = remember {
        BleClient(context, object : BleClient.Listener {
            override fun onState(next: BleState) {
                state = next
            }

            override fun onRobots(next: List<BleRobot>) {
                robots = next
            }
        })
    }

    DisposableEffect(client) {
        onDispose { client.disconnect() }
    }

    fun refreshNetwork() {
        client.call("net.status") { result ->
            busy = false
            network = when (result) {
                is RpcResult.Ok -> {
                    val r = result.json.optJSONObject("result") ?: JSONObject()
                    val ssid = r.optString("ssid").ifBlank { "—" }
                    val ip = r.optString("ip4").ifBlank { "无地址" }
                    "${r.optString("state", "?")} · $ssid · $ip"
                }
                is RpcResult.Err -> "net.status 失败：${result.message}"
            }
        }
    }

    fun authenticate() {
        busy = true
        message = null
        client.authenticate(pin) { result ->
            busy = false
            when (result) {
                is RpcResult.Ok -> {
                    message = "已认证"
                    client.call("system.info") { info ->
                        identity = when (info) {
                            is RpcResult.Ok -> {
                                val r = info.json.optJSONObject("result") ?: JSONObject()
                                "${r.optString("name")} · ${r.optString("serial")}"
                            }
                            is RpcResult.Err -> "system.info 失败"
                        }
                    }
                    refreshNetwork()
                }
                is RpcResult.Err -> message = "认证失败：${result.message}（PIN 六位数字）"
            }
        }
    }

    fun scanWifi() {
        busy = true
        message = "扫描 WiFi…"
        client.call("net.scan") { result ->
            busy = false
            when (result) {
                is RpcResult.Ok -> {
                    val list = result.json.optJSONObject("result")?.optJSONArray("networks")
                    val entries = buildList {
                        for (i in 0 until (list?.length() ?: 0)) {
                            val item = list?.optJSONObject(i) ?: continue
                            add(
                                WifiEntry(
                                    ssid = item.optString("ssid"),
                                    security = item.optString("security", "unknown"),
                                    signal = item.optInt("signal", 0),
                                    saved = item.optBoolean("saved"),
                                ),
                            )
                        }
                    }
                    wifi = entries
                    message = if (entries.isEmpty()) "没有扫到网络" else "扫到 ${entries.size} 个"
                }
                is RpcResult.Err -> message = "net.scan 失败：${result.message}"
            }
        }
    }

    fun connectWifi() {
        val target = chosen ?: return
        busy = true
        message = "正在连接 ${target.ssid}…"
        val params = JSONObject().put("ssid", target.ssid)
        if (target.security != "open" && password.isNotBlank()) params.put("psk", password)
        client.call("net.connect", params) { result ->
            busy = false
            when (result) {
                is RpcResult.Ok -> {
                    message = "已连接 ${target.ssid}"
                    password = ""
                    refreshNetwork()
                }
                // The distinction that made NetworkManager worth choosing: a wrong key and a
                // missing network need different words, and the robot says which.
                is RpcResult.Err -> message = "连接失败：${result.message}"
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = DesignTokens.Palette.surface,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp)
                .padding(bottom = 26.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(
                    "蓝牙 · 附近与配网",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                StatusPill(
                    when (val s = state) {
                        BleState.Idle -> "未连接"
                        BleState.Unsupported -> "无蓝牙"
                        BleState.Scanning -> "扫描中"
                        is BleState.Connecting -> "连接中"
                        is BleState.Bonding -> "配对中"
                        is BleState.Connected -> if (s.authenticated) "已认证" else "待认证"
                        is BleState.Failed -> "失败"
                    },
                    when (state) {
                        is BleState.Connected -> StatusTone.OK
                        is BleState.Failed -> StatusTone.BAD
                        BleState.Idle -> StatusTone.NEUTRAL
                        else -> StatusTone.WARN
                    },
                )
            }

            Text(
                "BLE 只做三件事：认机器、读状态、交 WiFi。驾驶永远走 8443，不在这条链路上。",
                color = DesignTokens.Palette.textDim,
                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                lineHeight = 15.sp,
            )

            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                TextButton(onClick = { client.startScan() }, enabled = !busy) { Text("扫描机器人") }
                TextButton(onClick = { client.stopScan() }) { Text("停止") }
                TextButton(
                    onClick = {
                        selected = null
                        identity = null
                        network = null
                        wifi = emptyList()
                        chosen = null
                        client.disconnect()
                    },
                ) { Text("断开") }
            }

            val current = selected
            if (current == null) {
                if (robots.isEmpty()) {
                    Text(
                        if (state is BleState.Scanning) "正在扫描…" else "点「扫描机器人」；机器人需在 10 米内",
                        color = DesignTokens.Palette.textFaint,
                        fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                    )
                }
                robots.forEach { robot ->
                    Card(
                        colors = CardDefaults.cardColors(containerColor = DesignTokens.Palette.bg),
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { selected = robot; message = null },
                    ) {
                        Column(Modifier.padding(12.dp)) {
                            Text(
                                robot.name,
                                color = DesignTokens.Palette.text,
                                fontWeight = FontWeight.SemiBold,
                                fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                            )
                            Text(
                                buildString {
                                    append(robot.address)
                                    append("  ")
                                    append(robot.rssi)
                                    append(" dBm")
                                    if (robot.ipv4 != null) append("  · IP ${robot.ipv4}")
                                },
                                color = DesignTokens.Palette.textDim,
                                fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                            )
                        }
                    }
                }
            } else {
                Text(
                    "选中 ${current.name}（${current.address}）",
                    color = DesignTokens.Palette.text,
                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                )
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                    OutlinedTextField(
                        value = pin,
                        onValueChange = { pin = it.filter(Char::isDigit).take(6) },
                        label = { Text("PIN（六位）") },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                        modifier = Modifier.weight(1f),
                    )
                    TextButton(
                        onClick = {
                            if (state is BleState.Connected) authenticate()
                            else client.connect(current, pin)
                        },
                        enabled = !busy,
                    ) { Text(if (state is BleState.Connected) "认证" else "连接") }
                }

                if (identity != null) {
                    Text("机器人：$identity", color = DesignTokens.Palette.textDim, fontSize = DesignTokens.TypeScale.badgeSize.value.sp)
                }
                if (network != null) {
                    Text("网络：$network", color = DesignTokens.Palette.textDim, fontSize = DesignTokens.TypeScale.badgeSize.value.sp)
                }

                if (state is BleState.Connected && (state as BleState.Connected).authenticated) {
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "把 WiFi 交给机器人",
                        color = DesignTokens.Palette.text,
                        fontWeight = FontWeight.SemiBold,
                        fontSize = DesignTokens.TypeScale.itemSize.value.sp,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TextButton(onClick = { scanWifi() }, enabled = !busy) { Text("扫描 WiFi") }
                        if (chosen != null) {
                            TextButton(onClick = { connectWifi() }, enabled = !busy) {
                                Text("连接 ${chosen?.ssid}")
                            }
                        }
                    }
                    wifi.forEach { entry ->
                        val isChosen = chosen?.ssid == entry.ssid
                        Card(
                            colors = CardDefaults.cardColors(
                                containerColor = if (isChosen) DesignTokens.Palette.bg else DesignTokens.Palette.surface,
                            ),
                            modifier = Modifier
                                .fillMaxWidth()
                                .clickable { chosen = entry; password = "" },
                        ) {
                            Column(Modifier.padding(10.dp)) {
                                Text(
                                    entry.ssid.ifBlank { "(隐藏网络)" },
                                    color = DesignTokens.Palette.text,
                                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                                )
                                Text(
                                    "${entry.signal}% · ${entry.security}${if (entry.saved) " · 已保存" else ""}",
                                    color = DesignTokens.Palette.textFaint,
                                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                                )
                            }
                        }
                    }
                    val target = chosen
                    if (target != null && target.security != "open") {
                        OutlinedTextField(
                            value = password,
                            onValueChange = { password = it },
                            label = { Text("密码（${target.security}）") },
                            singleLine = true,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }

            message?.let {
                Text(
                    it,
                    color = if (it.contains("失败") || it.contains("错误")) DesignTokens.Palette.bad else DesignTokens.Palette.textDim,
                    fontSize = DesignTokens.TypeScale.badgeSize.value.sp,
                )
            }
        }
    }
}

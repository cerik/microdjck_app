package com.microduck.app.transport

import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.BluetoothStatusCodes
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONObject
import java.util.ArrayDeque
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

/** One robot as the advertisement describes it. */
data class BleRobot(
    val name: String,
    val address: String,
    val rssi: Int,
    val ipv4: String?,
    val extended: Boolean,
    val hasService: Boolean,
    val serial: String? = null,
)

sealed interface BleState {
    data object Idle : BleState
    data object Unsupported : BleState
    data object Scanning : BleState
    data class Connecting(val name: String) : BleState
    /** GATT link up, waiting for the bond `btd --require-pairing` requires before any write. */
    data class Bonding(val name: String) : BleState
    /** Connected at GATT level; `system.authenticate` has not been answered yet. */
    data class Connected(val name: String, val authenticated: Boolean) : BleState
    data class Failed(val reason: String) : BleState
}

/**
 * The BLE half of the app: `btd` in front of the same JSON-RPC the WebRTC datachannel carries.
 *
 * Two things about this link shape everything below:
 *
 * - **One characteristic**, notify + write. Replies are NDJSON chunks whose size is
 *   `clamp(mtu - 3, 20, 512)` — `20` because a phone that never renegotiates gets an MTU of 23,
 *   and `512` because that is the largest a GATT value may be whatever the MTU says. Writing
 *   bigger than the negotiated payload truncates the line, and the robot answers nothing.
 * - **`btd` ships pairing-off on a bench and pairing-on for a phone** (`--require-pairing`), and
 *   the PIN is still checked per session by `system.authenticate`. So "connected" is not
 *   "authorised": every call except `hello` is refused until the PIN has been accepted.
 *
 * This client never sends `robot.move`, `robot.stop` or `robot.do`: motion is the WebRTC
 * transport's job and this milestone keeps it there.
 */
class BleClient(
    context: Context,
    private val listener: Listener,
) {
    interface Listener {
        fun onState(state: BleState)
        fun onRobots(robots: List<BleRobot>)
    }

    private val appContext = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    private val adapter: BluetoothAdapter? =
        (appContext.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter

    private val nextId = AtomicInteger(1)
    private val pending = ConcurrentHashMap<Int, (RpcResult) -> Unit>()
    private val inbound = StringBuilder()
    private val queue = ArrayDeque<ByteArray>()
    private var writing = false
    private var payload = 20
    private var ready = false
    private var bonded = false
    private var name = ""
    private var authenticated = false

    private var gatt: BluetoothGatt? = null
    private var rpc: BluetoothGattCharacteristic? = null
    private val found = LinkedHashMap<String, BleRobot>()

    fun hasPermission(): Boolean {
        val bluetooth = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            PackageManager.PERMISSION_GRANTED == appContext.checkSelfPermission(
                android.Manifest.permission.BLUETOOTH_SCAN,
            )
        } else {
            true
        }
        return bluetooth && adapter != null && adapter.isEnabled
    }

    // ── scanning ───────────────────────────────────────────────────────────────────────

    private val scanCallback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val record = result.scanRecord ?: return
            val manufacturer = record.getManufacturerSpecificData(COMPANY_ID)
            val (ipv4, extended) = decodeAddress(manufacturer)
            val service = record.serviceUuids?.any { it.uuid == SERVICE }
            val label = result.device.name?.takeIf { it.isNotBlank() }
                ?: record.deviceName?.takeIf { it.isNotBlank() }
                ?: result.device.address
            val robot = BleRobot(
                name = label,
                address = result.device.address,
                rssi = result.rssi,
                ipv4 = ipv4,
                extended = extended,
                hasService = service == true,
            )
            // Keep the strongest sighting: a robot is heard many times per scan window and the
            // list is read by a person deciding which duck is nearest.
            val existing = found[robot.address]
            if (existing == null || robot.rssi > existing.rssi) {
                found[robot.address] = robot
                val snapshot = found.values.sortedWith(
                    compareByDescending<BleRobot> { it.hasService }.thenByDescending { it.rssi },
                )
                main.post { listener.onRobots(snapshot) }
            }
        }

        override fun onScanFailed(errorCode: Int) {
            main.post { listener.onState(BleState.Failed("BLE 扫描失败（error $errorCode）")) }
        }
    }

    /** The advertisement's IPv4, 4 bytes little-endian in company `0xFFFF`, +0x01 when extended. */
    private fun decodeAddress(raw: ByteArray?): Pair<String?, Boolean> {
        if (raw == null || raw.size < 4) return null to false
        val extended = raw.size >= 5 && raw[4] == EXTENDED_MARK.toByte()
        // 0.0.0.0 is the honest answer from a robot with no address; showing it as an IP would
        // send somebody to a host that cannot answer, so it is reported as absent instead.
        if (raw[0].toInt() == 0 && raw[1].toInt() == 0 && raw[2].toInt() == 0 && raw[3].toInt() == 0) {
            return null to extended
        }
        val ipv4 = (0..3).joinToString(".") { (raw[it].toInt() and 0xFF).toString() }
        return ipv4 to extended
    }

    fun startScan() {
        if (!hasPermission()) {
            listener.onState(if (adapter == null) BleState.Unsupported else BleState.Failed("没有蓝牙权限"))
            return
        }
        found.clear()
        listener.onRobots(emptyList())
        listener.onState(BleState.Scanning)
        val settings = ScanSettings.Builder()
            .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)
            .build()
        adapter?.bluetoothLeScanner?.startScan(null, settings, scanCallback)
    }

    fun stopScan() {
        val scanner = adapter?.bluetoothLeScanner ?: return
        runCatching { scanner.stopScan(scanCallback) }
    }

    // ── connecting ────────────────────────────────────────────────────────────────────

    fun connect(robot: BleRobot, pin: String) {
        stopScan()
        if (!hasPermission()) {
            listener.onState(BleState.Failed("没有蓝牙权限"))
            return
        }
        val device = runCatching { adapter?.getRemoteDevice(robot.address) }.getOrNull()
        if (device == null) {
            listener.onState(BleState.Failed("找不到这台设备，先扫描一次"))
            return
        }
        name = robot.name
        authenticated = false
        ready = false
        bonded = false
        inbound.setLength(0)
        payload = 20
        queue.clear()
        writing = false
        listener.onState(BleState.Connecting(robot.name))
        gatt = device.connectGatt(appContext, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
        this.pin = pin
    }

    private var pin: String = ""

    fun disconnect() {
        ready = false
        authenticated = false
        pending.clear()
        runCatching { gatt?.disconnect() }
        runCatching { gatt?.close() }
        gatt = null
        rpc = null
        listener.onState(BleState.Idle)
    }

    private val gattCallback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (newState != BluetoothProfile.STATE_CONNECTED) {
                g.close()
                gatt = null
                ready = false
                pending.clear()
                main.post {
                    listener.onState(
                        if (status == BluetoothGatt.GATT_SUCCESS) BleState.Idle
                        else BleState.Failed("BLE 断开（$status）"),
                    )
                }
                return
            }
            val device = g.device
            if (device.bondState == BluetoothDevice.BOND_BONDED) {
                bonded = true
                g.discoverServices()
                return
            }
            // **Bond before anything else.** `btd --require-pairing` sets
            // `encrypt_write: require_pairing` on the RPC characteristic, so BlueZ refuses a
            // write from an unbonded central — the request never reaches `btd`, no call is
            // logged, no PIN attempt is spent, and a client that only waits sees a timeout that
            // reads exactly like a wrong PIN. That is what this whole path exists to avoid.
            //
            // The bond is Just Works on both sides: `btd` registers a NoInputNoOutput agent, and
            // the PIN is a *session* secret checked by `system.authenticate`, not a link secret.
            if (device.createBond()) {
                bonded = false
                main.post { listener.onState(BleState.Bonding(name)) }
                waitForBond(g, device, 0)
            } else {
                main.post {
                    listener.onState(BleState.Failed("系统拒绝发起配对（createBond 返回 false）"))
                }
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            val characteristic = g.getService(SERVICE)?.getCharacteristic(RPC_UUID)
            if (status != BluetoothGatt.GATT_SUCCESS || characteristic == null) {
                main.post { listener.onState(BleState.Failed("这台机器人的 BLE 服务不完整")) }
                return
            }
            rpc = characteristic
            if (!g.requestMtu(517)) armNotifications(g)
        }

        override fun onMtuChanged(g: BluetoothGatt, mtu: Int, status: Int) {
            payload = notificationPayload(mtu)
            armNotifications(g)
        }

        override fun onCharacteristicChanged(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            value: ByteArray,
        ) = consume(value)

        @Deprecated("Required on API 26-32; the newer overload is called when it exists.")
        override fun onCharacteristicChanged(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
        ) {
            characteristic.value?.let { consume(it) }
        }

        override fun onCharacteristicWrite(
            g: BluetoothGatt,
            characteristic: BluetoothGattCharacteristic,
            status: Int,
        ) {
            writing = false
            if (status != BluetoothGatt.GATT_SUCCESS) {
                // 0x05 = insufficient authentication, 0x0F = insufficient encryption: both mean
                // the bond is not there, which is worth saying in those words rather than
                // letting the caller time out against a robot that never heard it.
                val reason = when (status) {
                    0x05, 0x0F -> "写入被拒（$status）：链路未加密，先完成配对"
                    else -> "写入被拒（GATT $status）"
                }
                pending.clear()
                main.post { listener.onState(BleState.Failed(reason)) }
                return
            }
            pump()
        }
    }

    /** Wait for the bond, but never *fail* on the bond state alone.
     *
     * `bondState` is a hint, not a prerequisite. HarmonyOS reports `BOND_NONE` for several
     * seconds after the SMP exchange has already succeeded on the robot, and a client that
     * treats the first `BOND_NONE` as failure gives up on a link that is in fact encrypted —
     * which is exactly the "connecting… then failed" the phone showed. So: poll for up to 10 s,
     * then go on to service discovery regardless. If the link really is unencrypted, the first
     * write is refused with 0x05/0x0F and the message says so, which is a truthful answer
     * rather than a guess.
     */
    private fun waitForBond(g: BluetoothGatt, device: BluetoothDevice, attempt: Int) {
        main.postDelayed({
            if (device.bondState == BluetoothDevice.BOND_BONDED) bonded = true
            if (bonded || attempt >= 20) {
                g.discoverServices()
            } else {
                waitForBond(g, device, attempt + 1)
            }
        }, 500)
    }

    private fun armNotifications(g: BluetoothGatt) {
        val characteristic = rpc ?: return
        if (!g.setCharacteristicNotification(characteristic, true)) {
            main.post { listener.onState(BleState.Failed("无法订阅 BLE 通知")) }
            return
        }
        val cccd = characteristic.getDescriptor(CCCD) ?: return
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            g.writeDescriptor(cccd, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        } else {
            @Suppress("DEPRECATION")
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            @Suppress("DEPRECATION")
            g.writeDescriptor(cccd)
        }
        ready = true
        main.post { listener.onState(BleState.Connected(name, authenticated = false)) }
        if (pin.isNotBlank() && bonded) authenticate(pin) { }
    }

    // ── NDJSON over the one characteristic ────────────────────────────────────────────

    private fun consume(bytes: ByteArray) {
        inbound.append(String(bytes, Charsets.UTF_8))
        while (true) {
            val newline = inbound.indexOf('\n')
            if (newline < 0) break
            val line = inbound.substring(0, newline).trim()
            inbound.delete(0, newline + 1)
            if (line.isEmpty()) continue
            val json = runCatching { JSONObject(line) }.getOrNull()
            if (json == null) {
                Log.w("MicroduckBle", "unparseable line: ${line.take(120)}")
                continue
            }
            val id = json.optInt("id", -1)
            val callback = pending.remove(id) ?: continue
            val error = json.optJSONObject("error")
            main.post {
                if (error != null) {
                    callback(RpcResult.Err(error.optString("message", "rpc error")))
                } else {
                    callback(RpcResult.Ok(json))
                }
            }
        }
    }

    private fun pump() {
        if (writing) return
        val g = gatt ?: return
        val characteristic = rpc ?: return
        val next = queue.pollFirst() ?: return
        writing = true

        // A characteristic advertises `PROPERTY_WRITE`, `PROPERTY_WRITE_NO_RESPONSE`, or both,
        // and asking for the wrong one is refused *without* an error callback — the write simply
        // never happens and the queue stops. That is a silent 12-second timeout that reads
        // exactly like a wrong PIN, which is how it presented: bond fine, notifications fine,
        // `btd` logging "mtu is the floor until the first write".
        //
        // So: try the acknowledged write, fall back to the unacknowledged one, and only then
        // give up — with a sentence rather than a timeout.
        // `writeCharacteristic(char, bytes, type)` returns an int from API 33 and a boolean
        // before it, so both are normalised here.
        fun write(type: Int): Boolean =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                g.writeCharacteristic(characteristic, next, type) == BluetoothStatusCodes.SUCCESS
            } else {
                @Suppress("DEPRECATION")
                characteristic.writeType = type
                @Suppress("DEPRECATION")
                characteristic.value = next
                @Suppress("DEPRECATION")
                g.writeCharacteristic(characteristic)
            }

        if (write(BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT)) return

        if (!write(BluetoothGattCharacteristic.WRITE_TYPE_NO_RESPONSE)) {
            writing = false
            pending.clear()
            main.post {
                listener.onState(BleState.Failed("这台机器人不接受写入：特征不支持 WRITE"))
            }
            return
        }
        // No callback arrives for a write-without-response, so the queue is advanced by hand.
        writing = false
        main.postDelayed({ pump() }, 30)
    }

    fun call(method: String, params: JSONObject = JSONObject(), callback: (RpcResult) -> Unit) {
        if (!ready || gatt == null) {
            callback(RpcResult.Err("BLE 未连接"))
            return
        }
        val id = nextId.getAndIncrement()
        pending[id] = callback
        val request = JSONObject()
            .put("jsonrpc", "2.0")
            .put("id", id)
            .put("method", method)
        if (params.length() > 0) request.put("params", params)
        val bytes = (request.toString() + "\n").toByteArray()
        // `payload` is the negotiated ATT payload, not the MTU: a 517 MTU is 514 bytes of value
        // and one byte of them is the newline we just added.
        var offset = 0
        while (offset < bytes.size) {
            val end = minOf(offset + payload, bytes.size)
            queue.addLast(bytes.copyOfRange(offset, end))
            offset = end
        }
        main.postDelayed({
            if (pending.remove(id) != null) callback(RpcResult.Err("BLE 超时：$method"))
        }, 12_000)
        pump()
    }

    fun authenticate(pin: String, callback: (RpcResult) -> Unit) {
        this.pin = pin
        call("system.authenticate", JSONObject().put("pin", pin)) { result ->
            authenticated = result is RpcResult.Ok
            if (authenticated) {
                main.post { listener.onState(BleState.Connected(name, authenticated = true)) }
            }
            callback(result)
        }
    }

    companion object {
        val SERVICE: UUID = UUID.fromString("6f5d2a10-3b47-4c8e-9a1f-2d7e8c4b6019")
        val RPC_UUID: UUID = UUID.fromString("6f5d2a11-3b47-4c8e-9a1f-2d7e8c4b6019")
        private val CCCD: UUID = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb")
        private const val COMPANY_ID = 0xFFFF
        private const val EXTENDED_MARK = 0x01

        /** `clamp(mtu - 3, 20, 512)` — the robot's own arithmetic, see `duck-ble/src/framing.rs`. */
        fun notificationPayload(mtu: Int): Int = (mtu - 3).coerceIn(20, 512)
    }
}

package com.microduck.app.data

import android.content.Context
import android.os.Handler
import android.os.Looper
import com.microduck.app.transport.RpcClient
import com.microduck.app.transport.RpcResult
import com.microduck.app.transport.SessionState
import com.microduck.app.transport.WebRtcRuntime
import com.microduck.app.transport.WebRtcTransport
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import org.json.JSONObject
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/**
 * The app-side session. It exposes only read-only calls for now:
 * hello, robot.health, system.info and robot.mode. There is no
 * `robot.move` and no `robot.do` in this milestone.
 */
class RobotSession(context: Context) {

    private val appContext = context.applicationContext
    private var transport: WebRtcTransport? = null
    private val main = Handler(Looper.getMainLooper())
    private var polling = false
    private var helloPending = true

    private val pollTick = object : Runnable {
        override fun run() {
            if (!polling) return
            val t = transport ?: return
            pollHealth(t, full = helloPending)
            helloPending = false
            main.postDelayed(this, 2000)
        }
    }

    private fun startPolling() {
        if (polling) return
        polling = true
        main.post(pollTick)
    }

    private fun stopPolling() {
        polling = false
        main.removeCallbacks(pollTick)
    }

    /** Kept here so a renderer attached before [connect] still gets the track when it arrives. */
    private var renderer: SurfaceViewRenderer? = null

    init {
        WebRtcRuntime.init(appContext)
    }

    private val _state = MutableStateFlow<SessionState>(SessionState.Idle)
    val state: StateFlow<SessionState> = _state

    private val _health = MutableStateFlow<RobotHealth?>(null)
    val health: StateFlow<RobotHealth?> = _health

    private val _lastError = MutableStateFlow<String?>(null)
    val lastError: StateFlow<String?> = _lastError

    private val _helloError = MutableStateFlow<String?>(null)
    val helloError: StateFlow<String?> = _helloError

    /**
     * The last few RPC round trips, one line each, for the screen to show verbatim.
     *
     * Added because "connected, video works, but every number reads zero" has three very
     * different causes — the call never left, the reply never came back, or the reply came back
     * in a shape the parser did not expect — and there is no `logcat` to read on a phone whose
     * Android runtime is a container. Showing the wire is cheaper than guessing at it.
     */
    private val _rpcLog = MutableStateFlow("")
    val rpcLog: StateFlow<String> = _rpcLog

    private fun note(line: String) {
        _rpcLog.value = (_rpcLog.value + line + "\n").lines().takeLast(4).joinToString("\n").trim()
    }

    private val _host = MutableStateFlow("192.168.3.182")
    val host: StateFlow<String> = _host

    fun connect(host: String) {
        val cleanHost = host.trim().removePrefix("http://").removePrefix("https://").substringBefore("/")
        if (cleanHost.isBlank()) {
            _lastError.value = "机器人 IP 不能为空"
            return
        }
        transport?.close()
        _host.value = cleanHost
        _health.value = null
        _helloError.value = null
        _lastError.value = null
        _state.value = SessionState.Connecting
        val next = WebRtcTransport(
            appContext,
            cleanHost,
            object : WebRtcTransport.Listener {
                override fun onState(state: SessionState) {
                    _state.value = state
                    if (state is SessionState.Failed) _lastError.value = state.reason
                }

                override fun onRpcReady(rpc: RpcClient) {
                    helloPending = true
                    startPolling()
                }

                override fun onVideoTrack(track: VideoTrack?) = Unit

                override fun onError(message: String) {
                    _lastError.value = message
                }
            },
        )
        transport = next
        renderer?.let { next.attachRenderer(it) }
        next.start()
    }

    fun refreshHealth() {
        val t = transport ?: return
        pollHealth(t, full = helloPending)
        helloPending = false
    }

    /**
     * `robot.health` and `robot.mode` on a 2 s timer, exactly like the web console's `poll`.
     *
     * The first attempt used to happen once, when the control channel opened, and nothing
     * retried it — so a reply lost to the opening handshake left every number on the screen at
     * its default for as long as the session lasted, which reads as a robot with a flat battery.
     */
    private fun pollHealth(t: WebRtcTransport, full: Boolean) {
        if (full) {
            t.call("hello", JSONObject().put("api_version", API_VERSION)) { result ->
                note("hello -> " + when (result) {
                    is RpcResult.Ok -> "ok api " + result.json.optJSONObject("result")?.optInt("api_version")
                    is RpcResult.Err -> "err " + result.message
                })
                _helloError.value = when (result) {
                    is RpcResult.Ok -> null
                    is RpcResult.Err -> result.message
                }
                if (result is RpcResult.Ok) {
                    _health.value = _health.value?.let { RobotHealth.withHello(it, result.json) }
                }
            }
            t.call("system.info") { info ->
                if (info is RpcResult.Ok) {
                    _health.value = _health.value?.let { RobotHealth.withInfo(it, info.json) }
                }
            }
        }
        t.call("robot.health") { result ->
            when (result) {
                is RpcResult.Ok -> {
                    val parsed = RobotHealth.fromHealth(result.json)
                    // A reply with no `result` object parses to every default — which the screen
                    // used to render as `0.0 V` and `walk`, i.e. as a working robot with a flat
                    // battery. Say what actually arrived instead.
                    val hasResult = result.json.optJSONObject("result") != null
                    note(
                        "robot.health -> " + if (!hasResult) {
                            "no result: " + result.json.toString().take(90)
                        } else {
                            "ok ${parsed.batteryPercent}% ${parsed.batteryVolts}V ${parsed.loopHz}Hz"
                        },
                    )
                    _health.value = parsed
                    if (!hasResult) _lastError.value = "robot.health 回复里没有 result 字段"
                }
                is RpcResult.Err -> {
                    note("robot.health -> err " + result.message)
                    _lastError.value = "robot.health: ${result.message}"
                }
            }
        }
        t.call("robot.mode") { mode ->
            if (mode is RpcResult.Ok) {
                _health.value = _health.value?.let { RobotHealth.withMode(it, mode.json) }
            }
        }
    }

    // ── driving ───────────────────────────────────────────────────────────────────────
    //
    // `robot.move` is a twist in the robot's trunk frame: metres per second forward (`vx`),
    // metres per second left (`vy`), radians per second counter-clockwise (`vyaw`). The web
    // console streams it at INTENT_HZ and sends an explicit zero on release, because "the phone
    // stopped sending" is not the same thing as "stop" — a dropped packet must not leave the
    // duck walking into a wall.
    fun drive(vx: Double, vy: Double, vyaw: Double) {
        transport?.tell(
            "robot.move",
            JSONObject().put("vx", vx).put("vy", vy).put("vyaw", vyaw),
        )
    }

    /** Zero the twist *and* say `robot.stop`, which is what the STOP button means. */
    fun stopNow() {
        drive(0.0, 0.0, 0.0)
        transport?.tell("robot.stop")
    }

    fun attachRenderer(renderer: SurfaceViewRenderer) {
        this.renderer = renderer
        transport?.attachRenderer(renderer)
    }

    fun detachRenderer(renderer: SurfaceViewRenderer) {
        if (this.renderer === renderer) this.renderer = null
        transport?.detachRenderer(renderer)
    }

    fun close() {
        stopPolling()
        drive(0.0, 0.0, 0.0)
        transport?.close()
        transport = null
        _state.value = SessionState.Closed
    }

    companion object {
        /**
         * `duck-ipc-proto::API_VERSION` the app is written against. `hello` reports the same
         * number back, so the robot can log a skew instead of guessing why a call is missing.
         */
        const val API_VERSION = 41
    }
}

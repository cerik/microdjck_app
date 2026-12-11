package com.microduck.app.transport

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.util.Log
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.RtpReceiver
import org.webrtc.RtpTransceiver
import org.webrtc.SessionDescription
import org.webrtc.SurfaceViewRenderer
import org.webrtc.VideoTrack

/**
 * WiFi/WebRTC transport for 8443.
 *
 * The robot is the offerer and creates the control datachannel. This client only
 * answers the offer and receives the video track; it never creates a datachannel.
 * `robot.move` is deliberately not exposed here: the first milestone only reads
 * `hello`, `robot.health`, `system.info` and `robot.mode`.
 */
class WebRtcTransport(
    private val context: Context,
    private val host: String,
    private val listener: Listener,
) : SignallingClient.Listener, PeerConnection.Observer {

    interface Listener {
        fun onState(state: SessionState)
        fun onRpcReady(rpc: RpcClient)
        fun onVideoTrack(track: VideoTrack?)
        fun onError(message: String)
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private var signalling: SignallingClient? = null
    private var pc: PeerConnection? = null
    private var rpc: RpcClient? = null
    private var videoTrack: VideoTrack? = null
    private var renderer: SurfaceViewRenderer? = null
    private var sessionId: String? = null
    private var starting = false
    private var live = false
    private var failed = false

    private val timeout = Runnable {
        if (!live && !failed) {
            fail("连接超时：8443 没有建立 session")
        }
    }

    fun start() {
        WebRtcRuntime.init(context)
        listener.onState(SessionState.Connecting)
        mainHandler.postDelayed(timeout, 15_000)
        signalling = SignallingClient(host, this).also { it.connect() }
    }

    fun call(method: String, params: JSONObject = JSONObject(), callback: (RpcResult) -> Unit) {
        val client = rpc
        if (client == null) {
            callback(RpcResult.Err("control channel is not ready"))
        } else {
            client.call(method, params, callback)
        }
    }

    /** Fire-and-forget, for the 10 Hz `robot.move` stream. Never blocks the caller. */
    fun tell(method: String, params: JSONObject = JSONObject()) {
        rpc?.tell(method, params)
    }

    fun attachRenderer(renderer: SurfaceViewRenderer) {
        if (this.renderer !== renderer) {
            this.renderer?.let { previous -> videoTrack?.removeSink(previous) }
        }
        this.renderer = renderer
        videoTrack?.addSink(renderer)
    }

    fun detachRenderer(renderer: SurfaceViewRenderer) {
        videoTrack?.removeSink(renderer)
        if (this.renderer === renderer) this.renderer = null
    }

    fun close() {
        if (failed) return
        failed = true
        mainHandler.removeCallbacks(timeout)
        sessionId?.let { id ->
            signalling?.send(JSONObject().put("type", "endSession").put("sessionId", id))
        }
        teardown()
        listener.onState(SessionState.Closed)
    }

    private fun teardown() {
        rpc?.close()
        rpc = null
        videoTrack?.let { track -> renderer?.let { track.removeSink(it) } }
        videoTrack = null
        pc?.close()
        pc?.dispose()
        pc = null
        signalling?.close()
        signalling = null
        live = false
    }

    private fun fail(reason: String) {
        if (failed) return
        failed = true
        Log.w(TAG, reason)
        mainHandler.removeCallbacks(timeout)
        teardown()
        listener.onError(reason)
        listener.onState(SessionState.Failed(reason))
    }

    private fun markLive() {
        if (failed) return
        live = true
        mainHandler.removeCallbacks(timeout)
        listener.onState(SessionState.Live)
    }

    // ---- SignallingClient.Listener ----

    override fun onSignallingOpen() {
        if (failed) return
        listener.onState(SessionState.Signalling)
    }

    override fun onSignallingMessage(json: JSONObject) {
        if (failed) return
        when (json.optString("type")) {
            "welcome" -> signalling?.send(JSONObject().put("type", "list"))
            "list" -> onProducerList(json.optJSONArray("producers"))
            "sessionStarted" -> {
                starting = false
                sessionId = json.optString("sessionId")
                listener.onState(SessionState.Negotiating)
                createPeerConnection()
            }
            "peer" -> onPeerMessage(json)
            "endSession" -> fail(
                "机器人结束了 WebRTC session" +
                    (json.optString("reason").takeIf { it.isNotBlank() }?.let { "（$it）" } ?: ""),
            )
            "error" -> fail(
                json.optString("details").ifBlank { json.optString("message", "signalling error") },
            )
            else -> Unit
        }
    }

    override fun onSignallingFailure(reason: String) = fail(reason)

    override fun onSignallingClosed() {
        if (!failed) fail("信令连接已关闭")
    }

    private fun onProducerList(producers: JSONArray?) {
        if (sessionId != null || starting) return
        if (producers == null || producers.length() == 0) {
            fail("8443 没有 producer（mediad 管线可能没到 PLAYING）")
            return
        }
        val producer = producers.optJSONObject(0) ?: run {
            fail("producer 列表格式不对")
            return
        }
        val producerId = producer.optString("id")
        if (producerId.isBlank()) {
            fail("producer 缺少 id")
            return
        }
        starting = true
        signalling?.send(
            JSONObject()
                .put("type", "startSession")
                .put("peerId", producerId),
        )
    }

    private fun createPeerConnection() {
        val config = PeerConnection.RTCConfiguration(emptyList()).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
        }
        pc = WebRtcRuntime.factory.createPeerConnection(config, this)
        if (pc == null) fail("无法创建 PeerConnection")
    }

    private fun onPeerMessage(json: JSONObject) {
        if (pc == null) {
            fail("收到 peer 消息但 PeerConnection 尚未建立")
            return
        }
        val sdp = json.optJSONObject("sdp")
        val ice = json.optJSONObject("ice")
        if (sdp != null) {
            if (sdp.optString("type") != "offer") return
            val remote = SessionDescription(SessionDescription.Type.OFFER, sdp.optString("sdp"))
            pc?.setRemoteDescription(object : SdpAdapter() {
                override fun onSetSuccess() = createAnswer()
                override fun onSetFailure(error: String?) = fail(error ?: "setRemoteDescription failed")
            }, remote)
        } else if (ice != null) {
            val candidate = IceCandidate(
                "",
                ice.optInt("sdpMLineIndex", 0),
                ice.optString("candidate"),
            )
            if (pc?.addIceCandidate(candidate) != true) {
                Log.w(TAG, "addIceCandidate rejected")
            }
        }
    }

    private fun createAnswer() {
        pc?.createAnswer(object : SdpAdapter() {
            override fun onCreateSuccess(answer: SessionDescription?) {
                val localAnswer = answer ?: run {
                    fail("createAnswer returned an empty SDP")
                    return
                }
                pc?.setLocalDescription(object : SdpAdapter() {
                    override fun onSetSuccess() {
                        signalling?.send(
                            JSONObject()
                                .put("type", "peer")
                                .put("sessionId", sessionId)
                                .put("sdp", JSONObject().put("type", "answer").put("sdp", localAnswer.description)),
                        )
                    }

                    override fun onSetFailure(error: String?) = fail(error ?: "setLocalDescription failed")
                }, localAnswer)
            }

            override fun onCreateFailure(error: String?) = fail(error ?: "createAnswer failed")
        }, MediaConstraints())
    }

    // ---- PeerConnection.Observer ----

    override fun onIceCandidate(candidate: IceCandidate) {
        signalling?.send(
            JSONObject()
                .put("type", "peer")
                .put("sessionId", sessionId)
                .put("ice", JSONObject()
                    .put("candidate", candidate.sdp)
                    .put("sdpMLineIndex", candidate.sdpMLineIndex)),
        )
    }

    override fun onDataChannel(channel: DataChannel) {
        val holder = arrayOfNulls<RpcClient>(1)
        fun reportOpen(client: RpcClient) {
            if (live || failed) return
            rpc = client
            markLive()
            listener.onRpcReady(client)
        }
        val client = RpcClient(
            channel,
            onOpen = { holder[0]?.let { reportOpen(it) } },
            onClosed = { if (!failed) fail("控制通道已关闭") },
        )
        holder[0] = client
        rpc = client
        if (client.isOpen()) reportOpen(client)
    }

    override fun onTrack(transceiver: RtpTransceiver) {
        val track = transceiver.receiver.track()
        if (track is VideoTrack && videoTrack == null) {
            videoTrack = track
            renderer?.let { track.addSink(it) }
            listener.onVideoTrack(track)
        }
    }

    override fun onConnectionChange(state: PeerConnection.PeerConnectionState) {
        if (state == PeerConnection.PeerConnectionState.FAILED) {
            fail("WebRTC 连接失败")
        }
    }

    override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
        if (state == PeerConnection.IceConnectionState.FAILED) {
            fail("ICE 连接失败")
        }
    }

    override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
    override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
    override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) = Unit
    override fun onAddStream(stream: MediaStream) = Unit
    override fun onRemoveStream(stream: MediaStream) = Unit
    override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) = Unit
    override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
    override fun onSelectedCandidatePairChanged(event: org.webrtc.CandidatePairChangeEvent) = Unit
    override fun onStandardizedIceConnectionChange(newState: PeerConnection.IceConnectionState) = Unit
    override fun onRenegotiationNeeded() = Unit

    private open class SdpAdapter : org.webrtc.SdpObserver {
        override fun onCreateSuccess(sdp: SessionDescription?) = Unit
        override fun onSetSuccess() = Unit
        override fun onCreateFailure(error: String?) = Unit
        override fun onSetFailure(error: String?) = Unit
    }

    companion object {
        private const val TAG = "MicroduckWebRtc"
    }
}

package com.microduck.app.transport

import android.util.Log
import org.json.JSONObject
import org.webrtc.DataChannel
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

sealed interface RpcResult {
    data class Ok(val json: JSONObject) : RpcResult
    data class Err(val message: String) : RpcResult
}

class RpcClient(
    private val channel: DataChannel,
    private val onOpen: () -> Unit,
    private val onClosed: () -> Unit,
) : DataChannel.Observer {

    private val nextId = AtomicInteger(1)
    private val pending = ConcurrentHashMap<Int, (RpcResult) -> Unit>()
    private val buffer = StringBuilder()
    private var opened = false

    init {
        channel.registerObserver(this)
        if (channel.state() == DataChannel.State.OPEN) {
            opened = true
            onOpen()
        }
    }

    fun call(method: String, params: JSONObject = JSONObject(), callback: (RpcResult) -> Unit) {
        if (channel.state() != DataChannel.State.OPEN) {
            callback(RpcResult.Err("control channel is not open"))
            return
        }
        val id = nextId.getAndIncrement()
        pending[id] = callback
        val request = JSONObject()
            .put("jsonrpc", "2.0")
            .put("id", id)
            .put("method", method)
        // The web console omits `params` entirely for calls that take none, and so does this.
        if (params.length() > 0) request.put("params", params)
        val ok = channel.send(DataChannel.Buffer(ByteBuffer.wrap((request.toString() + "\n").toByteArray()), false))
        if (!ok) {
            pending.remove(id)
            callback(RpcResult.Err("control channel send failed"))
        }
    }

    fun isOpen(): Boolean = channel.state() == DataChannel.State.OPEN

    /**
     * Send and do not wait for the answer.
     *
     * `robot.move` is a 10 Hz intent stream: the client sends a twist and the robot replies when
     * it feels like it. Waiting on each one would queue the drive loop behind the radio, and
     * *not* registering anything would leak the reply — so the id is still allocated and dropped
     * on a timer, which is what the web console's `tell()` does.
     */
    fun tell(method: String, params: JSONObject = JSONObject()) {
        if (channel.state() != DataChannel.State.OPEN) return
        val id = nextId.getAndIncrement()
        val request = JSONObject()
            .put("jsonrpc", "2.0")
            .put("id", id)
            .put("method", method)
        if (params.length() > 0) request.put("params", params)
        channel.send(DataChannel.Buffer(ByteBuffer.wrap((request.toString() + "\n").toByteArray()), false))
        // Dropped by the same callback path as a real call, so an answer never accumulates here.
        pending[id] = { }
        // A method that never answers must not leave an entry behind for the life of the session.
        android.os.Handler(android.os.Looper.getMainLooper())
            .postDelayed({ pending.remove(id) }, 10_000)
    }

    fun close() {
        pending.clear()
        runCatching { channel.unregisterObserver() }
        runCatching { channel.close() }
    }

    override fun onBufferedAmountChange(previousAmount: Long) = Unit

    override fun onStateChange() {
        when (channel.state()) {
            DataChannel.State.OPEN -> if (!opened) {
                opened = true
                onOpen()
            }
            DataChannel.State.CLOSED, DataChannel.State.CLOSING -> if (opened) {
                opened = false
                onClosed()
            }
            else -> Unit
        }
    }

    override fun onMessage(buffer: DataChannel.Buffer) {
        val bytes = ByteArray(buffer.data.remaining())
        buffer.data.get(bytes)
        this.buffer.append(String(bytes, Charsets.UTF_8))
        while (true) {
            val newline = this.buffer.indexOf('\n')
            if (newline < 0) break
            val line = this.buffer.substring(0, newline).trim()
            this.buffer.delete(0, newline + 1)
            if (line.isEmpty()) continue
            dispatch(line)
        }
    }

    private fun dispatch(line: String) {
        val json = runCatching { JSONObject(line) }.getOrElse {
            Log.w("MicroduckRpc", "unparseable line: ${line.take(160)}")
            return
        }
        val id = json.optInt("id", -1)
        if (id < 0) return
        val callback = pending.remove(id) ?: return
        val error = json.optJSONObject("error")
        if (error != null) {
            callback(RpcResult.Err(error.optString("message", "rpc error")))
        } else {
            callback(RpcResult.Ok(json))
        }
    }
}

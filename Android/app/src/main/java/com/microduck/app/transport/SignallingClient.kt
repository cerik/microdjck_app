package com.microduck.app.transport

import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class SignallingClient(
    private val host: String,
    private val listener: Listener,
) {
    interface Listener {
        fun onSignallingOpen()
        fun onSignallingMessage(json: JSONObject)
        fun onSignallingFailure(reason: String)
        fun onSignallingClosed()
    }

    private val http = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .build()
    private var socket: WebSocket? = null
    private var closedByUs = false

    fun connect() {
        val request = Request.Builder()
            .url("ws://$host:8443")
            .build()
        socket = http.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                listener.onSignallingOpen()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                val json = runCatching { JSONObject(text) }.getOrElse {
                    listener.onSignallingFailure("signalling sent a non-JSON message")
                    return
                }
                listener.onSignallingMessage(json)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (!closedByUs) {
                    listener.onSignallingFailure(t.message ?: "signalling connection failed")
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (!closedByUs) listener.onSignallingClosed()
            }
        })
    }

    fun send(json: JSONObject) {
        socket?.send(json.toString())
    }

    fun close() {
        closedByUs = true
        runCatching { socket?.close(1000, "leaving") }
        socket = null
        http.dispatcher.executorService.shutdown()
    }
}

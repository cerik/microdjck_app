package com.microduck.app.transport

sealed interface SessionState {
    data object Idle : SessionState
    data object Connecting : SessionState
    data object Signalling : SessionState
    data object Negotiating : SessionState
    data object Live : SessionState
    data class Failed(val reason: String) : SessionState
    data object Closed : SessionState
}

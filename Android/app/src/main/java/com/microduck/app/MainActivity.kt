package com.microduck.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import com.microduck.app.data.RobotSession
import com.microduck.app.ui.MicroduckApp
import com.microduck.app.ui.theme.MicroduckTheme

class MainActivity : ComponentActivity() {
    private val session by lazy { RobotSession(applicationContext) }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            MicroduckTheme {
                MicroduckApp(session)
            }
        }
    }

    override fun onDestroy() {
        if (isFinishing) session.close()
        super.onDestroy()
    }
}

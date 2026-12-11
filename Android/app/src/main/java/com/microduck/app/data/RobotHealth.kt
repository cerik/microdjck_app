package com.microduck.app.data

import org.json.JSONObject

data class RobotHealth(
    val healthy: Boolean = false,
    val batteryPercent: Double = 0.0,
    val batteryVolts: Double = 0.0,
    val loopHz: Double = 0.0,
    val missedTicks: Int = 0,
    val busErrors: Int = 0,
    val startupFailures: Int = 0,
    val cpuTempC: Double = 0.0,
    val imuReady: Boolean = false,
    val imuStaleRun: Long = 0,
    val motorMaxC: Double = 0.0,
    val motorMeanC: Double = 0.0,
    val hottestMotor: String = "",
    val name: String = "",
    val serial: String = "",
    val uptimeSeconds: Long = 0,
    val mode: String = "",
    /** From `hello`: the robot's own API level and daemon version, not this app's. */
    val apiVersion: Int = 0,
    val daemonVersion: String = "",
    val helloError: String? = null,
) {
    companion object {
        fun fromHealth(json: JSONObject): RobotHealth {
            val result = json.optJSONObject("result") ?: JSONObject()
            val battery = result.optJSONObject("battery") ?: JSONObject()
            val bus = result.optJSONObject("bus") ?: JSONObject()
            val loop = result.optJSONObject("control_loop") ?: JSONObject()
            val imu = result.optJSONObject("imu") ?: JSONObject()
            val motors = result.optJSONObject("motors") ?: JSONObject()
            return RobotHealth(
                healthy = result.optBoolean("healthy", false),
                batteryPercent = battery.optDouble("percent", 0.0),
                batteryVolts = battery.optDouble("volts", 0.0),
                loopHz = loop.optDouble("achieved_hz", 0.0),
                missedTicks = loop.optInt("missed", 0),
                busErrors = bus.optInt("consecutive_errors", 0),
                startupFailures = bus.optInt("startup_failures", 0),
                cpuTempC = result.optDouble("cpu_temp_c", 0.0),
                imuReady = imu.optBoolean("ready", false),
                imuStaleRun = imu.optLong("consecutive_stale_blocks", 0),
                motorMaxC = motors.optDouble("max_c", 0.0),
                motorMeanC = motors.optDouble("mean_c", 0.0),
                hottestMotor = motors.optString("hottest", ""),
            )
        }

        fun withInfo(health: RobotHealth, info: JSONObject): RobotHealth {
            val result = info.optJSONObject("result") ?: JSONObject()
            fun text(key: String): String =
                if (result.isNull(key)) "" else result.optString(key, "")
            return health.copy(
                name = text("name"),
                serial = text("serial"),
                uptimeSeconds = result.optLong("uptime_seconds", 0),
            )
        }

        fun withMode(health: RobotHealth, mode: JSONObject): RobotHealth {
            val result = mode.optJSONObject("result")
            val value = result?.optString("mode").orEmpty().ifBlank { mode.optString("result", "") }
            return health.copy(mode = value)
        }

        /** `hello` is the only place the robot states its own API level and version. */
        fun withHello(health: RobotHealth, hello: JSONObject): RobotHealth {
            val result = hello.optJSONObject("result") ?: return health
            return health.copy(
                apiVersion = result.optInt("api_version", 0),
                daemonVersion = if (result.isNull("daemon_version")) "" else result.optString("daemon_version"),
            )
        }
    }
}

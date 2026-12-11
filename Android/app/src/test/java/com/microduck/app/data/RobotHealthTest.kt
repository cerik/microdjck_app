package com.microduck.app.data

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Payloads are verbatim `robot.health`, `system.info` and `robot.mode` answers from duck-4feb. */
class RobotHealthTest {

    private fun health(json: String) = RobotHealth.fromHealth(JSONObject(json))

    @Test
    fun liveHealthPayloadIsRead() {
        val health = health(
            """{"jsonrpc":"2.0","id":2,"result":{
                "healthy":true,
                "battery":{"percent":100.0,"volts":8.278120451607663},
                "control_loop":{"target_hz":50.0,"achieved_hz":50.03456534934819,"ticks":16898,"missed":1,"last_tick_age_ms":12},
                "bus":{"consecutive_errors":0,"startup_failures":0},
                "imu":{"ready":true,"stale_blocks":2053,"consecutive_stale_blocks":0},
                "motors":{"hottest":"left_ankle","max_c":20.0,"mean_c":18.533333333333335},
                "cpu_temp_c":40.0}}""",
        )

        assertTrue(health.healthy)
        assertEquals(100.0, health.batteryPercent, 0.001)
        assertEquals(8.278, health.batteryVolts, 0.001)
        assertEquals(50.034, health.loopHz, 0.001)
        assertEquals(1, health.missedTicks)
        assertTrue(health.imuReady)
        assertEquals(0L, health.imuStaleRun)
        assertEquals(20.0, health.motorMaxC, 0.001)
        assertEquals("left_ankle", health.hottestMotor)
        assertEquals(40.0, health.cpuTempC, 0.001)
    }

    @Test
    fun aBoardWithoutBatteryOrMotorsReadsAsUnknownNotFlat() {
        val health = health("""{"result":{"healthy":false,"reason":"no servo power"}}""")

        assertFalse(health.healthy)
        assertEquals(0.0, health.batteryPercent, 0.0)
        assertEquals(0.0, health.motorMaxC, 0.0)
        assertEquals(0L, health.imuStaleRun)
    }

    @Test
    fun infoAndModeFillTheIdentityRows() {
        val info = RobotHealth.withInfo(
            RobotHealth(),
            JSONObject("""{"result":{"name":"duck-4feb","serial":"80785dacabe2a820","uptime_seconds":354}}"""),
        )
        assertEquals("duck-4feb", info.name)
        assertEquals("80785dacabe2a820", info.serial)
        assertEquals(354L, info.uptimeSeconds)

        val mode = RobotHealth.withMode(info, JSONObject("""{"result":{"mode":"walk"}}"""))
        assertEquals("walk", mode.mode)
    }

    @Test
    fun aSimulatedRobotWithNoSerialDoesNotRenderTheStringNull() {
        val info = RobotHealth.withInfo(
            RobotHealth(),
            JSONObject("""{"result":{"name":"sim-duck","serial":null,"uptime_seconds":1}}"""),
        )
        assertEquals("", info.serial)
        assertEquals("sim-duck", info.name)
    }
}

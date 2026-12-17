package app.forge.wear

import org.junit.Assert.*
import org.junit.Test

class RunTrackerTest {
    @Test fun pauseExcludesTimeLocationAndPulse() {
        val run = RunTracker(10000, 100, 60, 0)
        run.point(1.0, 2.0, 100, 0.0)
        run.heart(100)
        run.pause(2100)
        run.point(1.1, 2.1, 3000, 1000.0)
        run.heart(200)
        run.resume(7100)
        run.point(1.0, 2.01, 8100, 4.0)
        run.heart(120)
        val data = run.export(10100)
        assertEquals(5, data.getInt("durationSec"))
        assertEquals(20000, data.getInt("endedAt"))
        assertEquals(4.0, data.getDouble("distanceM"), 0.0)
        assertEquals(110, data.getInt("avgHeartRate"))
        assertEquals(2, data.getJSONArray("points").length())
        assertEquals(1, data.getJSONArray("intervals").length())
        assertEquals(run.id, run.export(10100).getString("id"))
    }

    @Test fun cuesUseActiveClockAndPreservePartialLap() {
        val run = RunTracker(10000, 0, 60, 30)
        run.pause(10000)
        assertFalse(run.advance(70000))
        run.resume(70000)
        assertFalse(run.advance(119999))
        assertTrue(run.advance(120000))
        assertTrue(run.walking)
        assertEquals(30, run.remaining(120000))
        assertTrue(run.advance(150000))
        assertFalse(run.walking)
        val data = run.export(155000)
        val laps = data.getJSONArray("intervals")
        assertEquals(3, laps.length())
        assertEquals("walk", laps.getJSONObject(1).getString("kind"))
        assertEquals(5, laps.getJSONObject(2).getInt("durationSec"))
        assertTrue(data.isNull("avgHeartRate"))
    }

    @Test fun longRunBoundsPayloadAndPreservesTiming() {
        val run = RunTracker(10000, 0, 30, 30)
        for (i in 0L..36000L) run.point(1.0, 2.0, i * 1000, 3.0)
        val data = run.export(36000000)
        val points = data.getJSONArray("points")
        val laps = data.getJSONArray("intervals")
        assertTrue(points.length() <= 10000)
        assertEquals(36010000, points.getJSONObject(points.length()-1).getInt("at"))
        assertEquals(1000, laps.length())
        assertEquals(36000, (0 until laps.length()).sumOf { laps.getJSONObject(it).getInt("durationSec") })
    }
}

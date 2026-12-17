package app.forge.wear

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import kotlin.math.roundToInt

/** All elapsed values use the monotonic clock. Only exported timestamps use wall time. */
class RunTracker(
    private val startedAt: Long, private val startTick: Long,
    private val runSec: Int, private val walkSec: Int
) {
    val id = UUID.randomUUID().toString()
    private var pausedAt: Long? = null
    val paused get() = pausedAt != null
    private var pausedMs = 0L
    private var lapStart = 0
    private var lapMeters = 0.0
    private val laps = JSONArray()
    private val points = JSONArray()
    private var pointStride = 1
    private var samples = 0
    private var totalBpm = 0L
    var bpm: Int? = null
        private set
    var meters = 0.0
        private set
    val walking get() = laps.length() % 2 == 1
    private val lapLength get() = if (walking) walkSec else runSec

    fun seconds(now: Long) = (((pausedAt ?: now) - startTick - pausedMs) / 1000).toInt()
    fun remaining(now: Long): Int? = if (walkSec > 0 && laps.length() < 999)
        (lapStart + lapLength - seconds(now)).coerceAtLeast(0) else null

    fun pause(now: Long) {
        if (paused) return
        advance(now)
        pausedAt = now
        bpm = null
    }

    fun resume(now: Long) {
        pausedMs += now - (pausedAt ?: return)
        pausedAt = null
    }

    fun heart(value: Int) {
        if (paused || value !in 25..240) return
        bpm = value
        samples++
        totalBpm += value
    }

    fun point(lat: Double, lon: Double, tick: Long, delta: Double) {
        if (paused || tick < startTick || delta < 0 || !delta.isFinite()) return
        meters += delta
        if (points.length() == 10000) {
            // Thin the entire route evenly instead of losing the finish.
            for (i in 0 until 5000) points.put(i, points.get(i * 2))
            repeat(5000) { points.remove(points.length() - 1) }
            pointStride *= 2
        }
        val at = startedAt + (tick - startTick)
        if (points.length() == 0 || at - points.getJSONObject(points.length()-1).getLong("at") >= pointStride * 1000) {
            points.put(JSONObject().put("lat", lat).put("lon", lon).put("at", at))
        }
    }

    private fun lap(duration: Int) = JSONObject().put("kind", if (walking) "walk" else "run")
        .put("durationSec", duration).put("distanceM", meters - lapMeters)

    fun advance(now: Long): Boolean {
        if (paused) return false
        val before = laps.length()
        while (remaining(now) == 0) {
            val length = lapLength
            laps.put(lap(length))
            lapStart += length
            lapMeters = meters
        }
        return laps.length() != before
    }

    fun export(now: Long): JSONObject {
        advance(now)
        val duration = seconds(now)
        require(duration > 0)
        val intervals = JSONArray()
        for (i in 0 until laps.length()) intervals.put(laps.get(i))
        if (duration > lapStart) intervals.put(lap(duration - lapStart))
        else if (meters > lapMeters) {
            val last = JSONObject(intervals.getJSONObject(intervals.length()-1).toString())
            last.put("distanceM", last.getDouble("distanceM") + meters - lapMeters)
            intervals.put(intervals.length()-1, last)
        }
        return JSONObject().put("id", id).put("startedAt", startedAt)
            .put("endedAt", startedAt + (now - startTick)).put("durationSec", duration)
            .put("distanceM", meters).put("points", points).put("intervals", intervals)
            .put("avgHeartRate", if (samples == 0) JSONObject.NULL else (totalBpm.toDouble() / samples).roundToInt())
    }
}

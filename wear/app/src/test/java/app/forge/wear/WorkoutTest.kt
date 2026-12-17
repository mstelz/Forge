package app.forge.wear

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WorkoutTest {
    private val response = """{"sessionId":"abc","deadline":null,"message":null,
        "set":{"id":"key","exercise":"Press","index":2,"total":3,
        "weight":17.5,"unit":"lb","reps":8,"restSec":90}}"""
    private val workout = Workout.from(JSONObject(response))

    @Test fun logBindsEditsToDisplayedSet() {
        assertEquals("Press", workout.next?.exercise)
        assertEquals(17.5, workout.next?.weight)
        val change = workout.log("9", "20,25")
        assertEquals("log", change.path)
        assertEquals("abc", change.body.getString("sessionId"))
        assertEquals("key", change.body.getString("id"))
        assertEquals(9, change.body.getInt("reps"))
        assertEquals(20.25, change.body.getDouble("weight"), 0.001)
        assertEquals("lb", change.body.getString("unit"))
    }

    @Test fun nullWeightIsExplicitAndInvalidMetricsFail() {
        assertSame(JSONObject.NULL, workout.log("1", "").body.get("weight"))
        for (invalid in listOf("0", "-1", "1.2", "", "1000")) {
            assertThrows(IllegalArgumentException::class.java) { workout.log(invalid, "1") }
        }
        for (invalid in listOf("-1", "10000", "NaN", "abc")) {
            assertThrows(IllegalArgumentException::class.java) { workout.log("1", invalid) }
        }
    }

    @Test fun mirroredRestRequiresExactObservedDeadline() {
        val afterLog = Workout.from(JSONObject(response).put("deadline", 1800000000000L).put("set", JSONObject.NULL))
        val end = afterLog.deadline!!
        assertNull(afterLog.next)
        assertEquals(end, Timer().sync(end, end - 90000).end)
        assertEquals("extend", afterLog.rest(end, true).body.getString("action"))
        assertEquals("skip", afterLog.rest(end, false).body.getString("action"))
        assertEquals(end, afterLog.rest(end, true).body.getLong("deadline"))
        assertThrows(IllegalArgumentException::class.java) { afterLog.rest(end - 1, true) }
    }
}

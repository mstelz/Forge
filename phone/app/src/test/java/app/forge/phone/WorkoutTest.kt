package app.forge.phone

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

class WorkoutTest {
    private val id = "162d341f-2d8b-48fa-b861-242b79b10190"
    private val json = """{"kind":"run","id":"$id","version":42,
        "startedAt":1700000000000,"endedAt":1700000400000,"durationSec":320,"distanceM":950.25}"""

    @Test fun preservesManualImportKeysAcrossVersions() {
        val run = Workout.parse(JSONObject(json))
        assertEquals("forge-run-$id", run.sessionKey)
        assertEquals("forge-distance-$id", run.distanceKey)
        assertEquals(42L, run.version)
        assertEquals(320L, run.seconds)
        assertEquals(run.sessionKey, Workout.parse(JSONObject(json).put("version", 43)).sessionKey)
    }

    @Test fun strengthHasNoDistance() {
        val strength = Workout.parse(JSONObject(json).put("kind", "strength").put("distanceM", JSONObject.NULL))
        assertEquals("forge-strength-$id", strength.sessionKey)
        assertNull(strength.meters)
    }

    @Test fun rejectsInvalidSummary() {
        for (bad in listOf(json.replace("run","swim"),json.replace("320","450"),
            json.replace("950.25","-1"),json.replace("320","3.2"),json.replace("162d341f","x"))) {
            assertThrows(Exception::class.java) { Workout.parse(JSONObject(bad)) }
        }
    }

    @Test fun advancesOnlyAfterSuccessfulWrite() {
        var saved = 0L
        assertThrows(IllegalStateException::class.java) {
            syncPages(saved, { JSONObject("""{"workouts":[$json],"next":${it+1},"more":true}""") },
                { check(saved == 0L) }, { saved = it })
        }
        assertEquals(1L, saved)
        syncPages(saved, { JSONObject("""{"workouts":[],"next":$it,"more":false}""") },
            { fail() }, { saved = it })
        assertEquals(1L, saved)
    }

    @Test fun rejectsLoops() {
        assertThrows(IllegalArgumentException::class.java) {
            syncPages(1, { JSONObject("""{"workouts":[],"next":1,"more":true}""") }, {}, {})
        }
    }

    @Test fun acceptsOnlyHttpsOrigins() {
        assertEquals("https://example.test:8443", serverOrigin(" example.test:8443/ "))
        assertEquals("https://example.test", serverOrigin("HTTPS://Example.Test:443/"))
        for (bad in listOf("host:0","http://host", "host/path", "user@host", "host?q", "host#frag"))
            assertThrows(Exception::class.java) { serverOrigin(bad) }
    }
}

package app.forge.phone

import android.health.connect.datatypes.ExerciseSessionType.*
import org.junit.Assert.*
import org.junit.Test

class HealthImportTest {
    @Test fun supportedWorkoutsOnly() {
        assertEquals("run", exerciseKind(EXERCISE_SESSION_TYPE_RUNNING))
        assertEquals("run", exerciseKind(EXERCISE_SESSION_TYPE_RUNNING_TREADMILL))
        assertEquals("walk", exerciseKind(EXERCISE_SESSION_TYPE_WALKING))
        assertEquals("cycle", exerciseKind(EXERCISE_SESSION_TYPE_BIKING))
        assertEquals("cycle", exerciseKind(EXERCISE_SESSION_TYPE_BIKING_STATIONARY))
        assertEquals("strength", exerciseKind(EXERCISE_SESSION_TYPE_STRENGTH_TRAINING))
        assertEquals("strength", exerciseKind(EXERCISE_SESSION_TYPE_WEIGHTLIFTING))
        assertNull(exerciseKind(EXERCISE_SESSION_TYPE_OTHER_WORKOUT))
    }

    @Test fun metricsMatchSourceAndTime() {
        val run = HealthImport("other.app", "id", 20, "run", 10, 20)
        assertFalse(run.eligible("other.app", 20))
        assertFalse(run.eligible("forge", 19))
        assertTrue(run.eligible("forge", 20))
        assertTrue(run.json().isNull("distanceM"))
        assertTrue(run.json().isNull("avgHeartRate"))
        run.addDistance("other.app", 9, 15, 150.0, 99)
        run.addDistance("other.app", 10, 15, 100.5, 21)
        run.addDistance("other.app", 15, 20, 130.0, 22)
        run.addDistance("wrong.app", 10, 20, 900.0, 99)
        run.addPulse("wrong.app", 15, 99, 99)
        run.addPulse("other.app", 9, 80, 99)
        run.addPulse("other.app", 10, 120, 24)
        run.addPulse("other.app", 19, 131, 23)
        run.addPulse("other.app", 20, 200, 99)
        val data = run.json()
        assertEquals(230.5, data.getDouble("distanceM"), 0.0)
        assertEquals(126, data.getInt("avgHeartRate"))
        assertEquals(24L, data.getLong("modifiedAt"))
        assertEquals("id", data.getString("externalId"))
        assertFalse(data.has("date"))
        assertTrue(data.isNull("weightKg"))
    }

    @Test fun weightIsAnInstantWithLocalDate() {
        val weight = HealthImport("scale", "x", 10, "weight", 10, 10, 77.4, "1970-01-01")
        assertTrue(weight.eligible("forge", 11))
        assertFalse(weight.eligible("scale", 11))
        assertEquals(77.4, weight.json().getDouble("weightKg"), 0.0)
        assertEquals("1970-01-01", weight.json().getString("date"))
        assertFalse(HealthImport("scale", "y", 10, "weight", 10, 10, 0.0).eligible("forge", 11))
    }

    @Test fun readsAcrossEmptyPagesAndStopsAtEndToken() {
        val rows = healthPages { token ->
            when (token) {
                null -> listOf(1, 2) to 0L
                0L -> emptyList<Int>() to 37L
                37L -> listOf(3) to -1L
                else -> error("Unexpected token")
            }
        }
        assertEquals(listOf(1, 2, 3), rows.toList())
    }
}

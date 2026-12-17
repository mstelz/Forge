package app.forge.phone

import org.junit.Assert.*
import org.junit.Test

class HealthOptionsTest {
    @Test fun oldLinksOnlyExportEvenWithAllPermissions() {
        val old = mapOf("enabled" to true)
        assertTrue(HealthOption.EXPORT.selected(old))
        assertFalse(ImportPlan.create(old) { true }.active)
    }

    @Test fun permissionLossOnlyDisablesAffectedData() {
        val all = HealthOption.entries.associate { it.name to true }
        val weightOnly = ImportPlan.create(all) { it.endsWith("READ_WEIGHT") || it.endsWith("READ_HEART_RATE") }
        assertEquals(ImportPlan(false, false, true, false, false), weightOnly)
        val noHeart = ImportPlan.create(all + ("HEART" to false)) { true }
        assertEquals(ImportPlan(true, false, true, true, true), noHeart)
    }

    @Test fun backgroundAccessDoesNotChangeBackfillScope() {
        val plan = ImportPlan(true, false, false, true, false)
        assertEquals(plan.scope, plan.copy(background = true).scope)
        assertNotEquals(plan.scope, plan.copy(heartRate = true).scope)
    }

    @Test fun recentReplayAndHistoryStayWithinConsent() {
        val day = 86_400_000L
        val now = day * 100
        val recent = ImportPlan(true, false, false, false, false)
        val full = recent.copy(history = true)
        assertEquals(0L, full.from(now, 0, 0))
        assertEquals(70 * day, recent.from(now, 0, 0))
        assertEquals(70 * day, recent.from(now, day, day))
        assertEquals(97 * day, recent.from(now, 99 * day, now))
        assertEquals(70 * day, recent.from(now, 99 * day, 98 * day))
    }
}

package app.forge.wear

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.IOException
import java.util.UUID

class RunSyncTest {
    @get:Rule val folder = TemporaryFolder()
    private fun runData() = JSONObject().put("id", UUID.randomUUID().toString()).put("distanceM", 1200)
    private fun queue(server: String = "https://first") = RunQueue(folder.root, server)

    @Test fun delayedRetryPreservesUuidAcrossRestartAndOnlyDeletesAcknowledgedRuns() {
        val failed = runData()
        queue().save(failed)
        queue().save(runData())
        assertTrue(queue().drain { data ->
            if (data.getString("id") == failed.getString("id")) throw IOException()
        })
        assertEquals(1, queue().count())
        val sent = mutableListOf<String>()
        assertFalse(queue().drain { sent.add(it.getString("id")) })
        assertEquals(listOf(failed.getString("id")), sent)
        assertEquals(0, queue().count())
    }

    @Test fun pendingRunsNeverChangeServersAfterConsent() {
        queue("").save(runData())
        assertTrue(queue().pending().isEmpty())
        queue().claim()
        queue().save(runData())
        val other = queue("https://second")
        other.claim()
        assertEquals(0, other.count())
        assertEquals(2, queue().count())
    }

    @Test fun revokedCredentialsWaitForRepairWithoutLosingRuns() {
        queue().save(runData())
        assertFalse(queue().drain { throw WatchLink.Unauthorized() })
        assertEquals(1, queue().count())
    }
}

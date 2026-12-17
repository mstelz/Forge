package app.forge.wear

import org.junit.Assert.assertEquals
import org.junit.Test

class TimerTest {
    @Test fun followsRemoteChanges() {
        val active = Timer().sync(1000, 100)
        assertEquals(Timer(1000, 1000, true), active)
        assertEquals(2000L, active.sync(2000, 110).end)
        assertEquals(Timer(), active.sync(null, 120))
        assertEquals(Timer(), Timer().sync(100, 200))
    }

    @Test fun localTimerTakesPrecedence() {
        val local = Timer().start(2000)
        assertEquals(2000L, local.sync(1000, 100).end)
        assertEquals(2000L, local.sync(null, 110).end)
    }

    @Test fun dismissAndExtendSurvivePolling() {
        val timer = Timer().sync(1000, 100)
        assertEquals(0L, timer.start(0).sync(1000, 200).end)
        assertEquals(31000L, timer.start(31000).sync(1000, 200).end)
        assertEquals(2000L, timer.start(0).sync(2000, 200).end)
    }
}

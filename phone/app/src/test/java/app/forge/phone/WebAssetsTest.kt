package app.forge.phone

import org.junit.Assert.*
import org.junit.Test

class WebAssetsTest {
    private val origin = "https://forge.test:8443"
    @Test fun servesOfflinePagesAndStaticFiles() {
        assertEquals("index.html", bundledFile(origin, "$origin/", true))
        assertEquals("index.html", bundledFile(origin, "$origin/workout/active?session=1", true))
        assertEquals("assets/a.js", bundledFile(origin, "$origin/assets/a.js?v=3", false))
    }
    @Test fun leavesNetworkRequestsAndOtherOriginsAlone() {
        assertNull(bundledFile(origin, "$origin/api/v1/sync", false))
        assertNull(bundledFile(origin, "https://forge.test/", true))
        assertNull(bundledFile(origin, "https://forge.test:8443@other.test/", true))
        assertEquals("missing", bundledFile(origin, "$origin/assets/../secret", false))
        assertEquals("missing", bundledFile(origin, "$origin/%2e%2e/secret", false))
    }
}

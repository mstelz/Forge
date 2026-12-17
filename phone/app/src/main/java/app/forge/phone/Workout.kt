package app.forge.phone

import org.json.JSONObject
import java.net.URI
import java.util.UUID

fun serverOrigin(raw: String): String {
    val host = raw.trim().lowercase().removeSuffix("/").removePrefix("https://")
    val origin = URI("https://$host")
    require(origin.host != null && origin.rawPath.isEmpty() && origin.userInfo == null &&
        origin.query == null && origin.fragment == null && (origin.port == -1 || origin.port in 1..65535))
    return if (origin.port == 443) "https://${origin.host}" else origin.toString()
}

data class Workout(
    val id: UUID, val kind: String, val start: Long, val end: Long,
    val seconds: Long, val meters: Double?, val version: Long
) {
    // Preserve the identifiers used by the original file importer.
    val sessionKey get() = "forge-$kind-$id"
    val distanceKey get() = "forge-distance-$id"

    companion object {
        fun parse(data: JSONObject): Workout {
            val id = UUID.fromString(data.getString("id"))
            require(id.toString().equals(data.getString("id"), ignoreCase = true))
            val kind = data.getString("kind")
            require(kind == "run" || kind == "strength")
            fun integer(key: String) = (data.get(key) as Number).toString().toLong()
            val start = integer("startedAt")
            val end = integer("endedAt")
            val seconds = integer("durationSec")
            val version = integer("version")
            val meters = if (data.isNull("distanceM")) null else (data.get("distanceM") as Number).toDouble()
            require(start >= 0 && end > start && end <= 8640000000000000L && version > 0)
            require(seconds in 1..((end - start) / 1000 + 1))
            require(meters == null || (kind == "run" && meters in 0.0..1000000.0))
            return Workout(id, kind, start, end, seconds, meters, version)
        }
    }
}

// Advance only after the full batch is accepted. Replaying a page reuses record IDs and versions.
fun syncPages(
    after: Long, fetch: (Long) -> JSONObject, write: (List<Workout>) -> Unit, checkpoint: (Long) -> Unit
) {
    var cursor = after
    do {
        val page = fetch(cursor)
        val rows = page.getJSONArray("workouts")
        val next = page.getLong("next")
        val more = page.getBoolean("more")
        require(next > cursor || (!more && rows.length() == 0 && next == cursor))
        if (rows.length() > 0) write(List(rows.length()) { Workout.parse(rows.getJSONObject(it)) })
        checkpoint(next)
        cursor = next
    } while (more)
}

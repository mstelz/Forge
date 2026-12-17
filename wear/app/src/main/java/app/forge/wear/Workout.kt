package app.forge.wear

import org.json.JSONObject

data class StrengthSet(
    val id: String, val exercise: String, val index: Int, val total: Int,
    val reps: Int?, val weight: Double?, val unit: String, val restSec: Int
)

data class Workout(
    val sessionId: String?, val deadline: Long?, val next: StrengthSet?, val message: String?
) {
    companion object {
        fun from(data: JSONObject): Workout {
            val next = data.optJSONObject("set")?.let {
                StrengthSet(
                    it.getString("id"), it.getString("exercise"), it.getInt("index"), it.getInt("total"),
                    if (it.isNull("reps")) null else it.getInt("reps"),
                    if (it.isNull("weight")) null else it.getDouble("weight"),
                    it.getString("unit"), it.getInt("restSec")
                )
            }
            return Workout(
                if (data.isNull("sessionId")) null else data.getString("sessionId"),
                if (data.get("deadline") == JSONObject.NULL) null else data.getLong("deadline"),
                next, if (data.isNull("message")) null else data.getString("message")
            )
        }
    }

    fun log(reps: String, weight: String): Change {
        val set = requireNotNull(next)
        val count = reps.trim().toIntOrNull()
        require(count != null && count in 1..999) { "Enter 1–999 reps" }
        val load = weight.trim().replace(',', '.').toDoubleOrNull()
        require(weight.isBlank() || (load != null && load in 0.0..9999.99)) { "Check weight" }
        return Change("log", JSONObject().put("sessionId", requireNotNull(sessionId))
            .put("id", set.id).put("unit", set.unit).put("reps", count)
            .put("weight", load ?: JSONObject.NULL))
    }

    fun rest(expected: Long, extend: Boolean): Change {
        require(deadline == expected)
        return Change("rest", JSONObject().put("sessionId", requireNotNull(sessionId))
            .put("deadline", expected).put("action", if (extend) "extend" else "skip"))
    }
}

data class Change(val path: String, val body: JSONObject)

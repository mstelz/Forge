package app.forge.phone

enum class HealthOption(val title: String, vararg permissions: String) {
    EXPORT("Send Forge workouts", "WRITE_EXERCISE", "WRITE_DISTANCE"),
    WORKOUTS("Import workouts and distance", "READ_EXERCISE", "READ_DISTANCE"),
    HEART("Include average heart rate", "READ_HEART_RATE"),
    WEIGHT("Import body weight", "READ_WEIGHT"),
    HISTORY("Include records older than 30 days", "READ_HEALTH_DATA_HISTORY"),
    BACKGROUND("Allow imports in the background", "READ_HEALTH_DATA_IN_BACKGROUND");

    val permissions = permissions.map { "android.permission.health.$it" }
    fun selected(settings: Map<String, *>) = settings[name] as? Boolean ?: (this == EXPORT)
}

internal const val DAY = 86_400_000L

data class ImportPlan(val workouts: Boolean, val heartRate: Boolean, val weight: Boolean,
                      val history: Boolean, val background: Boolean) {
    val active get() = workouts || weight
    val scope get() = listOf(workouts, heartRate, weight, history).joinToString(",")

    // Replay recent sessions for late distance/heart samples. Recheck a month daily
    // for devices that upload older sessions after reconnecting.
    fun from(now: Long, last: Long, refreshed: Long): Long {
        val floor = if (history) 0L else now - 30 * DAY
        if (last !in 1..now) return floor
        val overlap = if (now - refreshed >= DAY) 30 else 2
        return maxOf(floor, last - overlap * DAY)
    }

    companion object {
        fun create(settings: Map<String, *>, granted: (String) -> Boolean): ImportPlan {
            fun allowed(option: HealthOption) = option.selected(settings) && option.permissions.all(granted)
            val workouts = allowed(HealthOption.WORKOUTS)
            return ImportPlan(workouts, workouts && allowed(HealthOption.HEART), allowed(HealthOption.WEIGHT),
                allowed(HealthOption.HISTORY), allowed(HealthOption.BACKGROUND))
        }
    }
}

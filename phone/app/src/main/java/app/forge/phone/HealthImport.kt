package app.forge.phone

import android.content.Context
import android.health.connect.HealthConnectException
import android.health.connect.HealthConnectManager
import android.health.connect.ReadRecordsRequestUsingFilters
import android.health.connect.ReadRecordsResponse
import android.health.connect.TimeInstantRangeFilter
import android.health.connect.datatypes.*
import android.health.connect.datatypes.ExerciseSessionType.*
import android.health.connect.datatypes.Record
import android.os.OutcomeReceiver
import java.time.Instant
import java.time.ZoneId
import java.util.concurrent.CompletableFuture
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt
import org.json.JSONArray
import org.json.JSONObject

internal fun exerciseKind(type: Int) = when (type) {
    EXERCISE_SESSION_TYPE_RUNNING, EXERCISE_SESSION_TYPE_RUNNING_TREADMILL -> "run"
    EXERCISE_SESSION_TYPE_WALKING -> "walk"
    EXERCISE_SESSION_TYPE_BIKING, EXERCISE_SESSION_TYPE_BIKING_STATIONARY -> "cycle"
    EXERCISE_SESSION_TYPE_STRENGTH_TRAINING, EXERCISE_SESSION_TYPE_WEIGHTLIFTING -> "strength"
    else -> null
}

internal class HealthImport(
    val source: String, private val id: String, private var modified: Long,
    val kind: String, val start: Long, val end: Long,
    private val kg: Double? = null, private val date: String? = null
) {
    private var distance: Double? = null
    private var beats = 0L
    private var samples = 0L

    fun eligible(ownPackage: String, until: Long): Boolean =
        source != ownPackage && source.isNotBlank() && source.length <= 255 && id.isNotBlank() &&
            start >= 0 && end <= until && modified >= 0 &&
            if (kind == "weight") kg != null && kg > 0 && kg <= 1000 else end > start

    // A distance covering time outside the workout cannot be attributed to it reliably.
    fun addDistance(origin: String, from: Long, until: Long, metres: Double, updated: Long) {
        if (origin != source || from < start || until > end || metres !in 0.0..1_000_000.0) return
        distance = (distance ?: 0.0) + metres
        modified = maxOf(modified, updated)
    }

    fun addPulse(origin: String, time: Long, bpm: Long, updated: Long) {
        if (origin != source || time !in start until end || bpm !in 1..300) return
        beats += bpm
        samples++
        modified = maxOf(modified, updated)
    }

    fun json(): JSONObject = JSONObject()
        .put("source", source).put("externalId", id).put("modifiedAt", modified)
        .put("kind", kind).put("startedAt", start).put("endedAt", end)
        .put("distanceM", distance?.takeIf { it <= 1_000_000 } ?: JSONObject.NULL)
        .put("avgHeartRate", if (samples == 0L) JSONObject.NULL else (beats.toDouble() / samples).roundToInt())
        .put("weightKg", kg ?: JSONObject.NULL).put("date", date)
}

internal fun <T> healthPages(fetch: (Long?) -> Pair<List<T>, Long>): Sequence<T> = sequence {
    var token: Long? = null
    do {
        val (rows, next) = fetch(token)
        yieldAll(rows)
        check(next != token)
        token = next
    } while (next != -1L)
}

private fun <T : Record> Context.records(
    type: Class<T>, from: Long, until: Long, origin: DataOrigin? = null
): Sequence<T> {
    val manager = getSystemService(HealthConnectManager::class.java)
    val range = TimeInstantRangeFilter.Builder().setStartTime(Instant.ofEpochMilli(from))
        .setEndTime(Instant.ofEpochMilli(until)).build()
    return healthPages { token ->
        val request = ReadRecordsRequestUsingFilters.Builder(type).setTimeRangeFilter(range)
        origin?.let { request.addDataOrigins(it) }
        token?.let { request.setPageToken(it) }
        val result = CompletableFuture<ReadRecordsResponse<T>>()
        manager.readRecords(request.build(), mainExecutor,
            object : OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException> {
                override fun onResult(response: ReadRecordsResponse<T>) { result.complete(response) }
                override fun onError(error: HealthConnectException) { result.completeExceptionally(error) }
            })
        val response = result.get(45, TimeUnit.SECONDS)
        response.records to response.nextPageToken
    }
}

private fun Metadata.entry(kind: String, start: Instant, end: Instant, kg: Double? = null, date: String? = null) =
    HealthImport(dataOrigin.packageName, id, lastModifiedTime.toEpochMilli(), kind,
        start.toEpochMilli(), end.toEpochMilli(), kg, date)

// Called on the sync worker. Group sessions by source to avoid a read per workout during backfill.
fun Context.readHealthImports(
    workouts: Boolean, heartRate: Boolean, weight: Boolean, from: Long, until: Long, emit: (JSONArray) -> Unit
) {
    if (from >= until) return
    if (workouts) records(ExerciseSessionRecord::class.java, from, until).mapNotNull { session ->
        val kind = exerciseKind(session.exerciseType) ?: return@mapNotNull null
        session.metadata.entry(kind, session.startTime, session.endTime)
            .takeIf { it.eligible(packageName, until) }
    }.chunked(100).forEach { batch ->
        for ((source, sessions) in batch.groupBy { it.source }) {
            val origin = DataOrigin.Builder().setPackageName(source).build()
            val first = sessions.minOf { it.start }
            val last = sessions.maxOf { it.end }
            val cardio = sessions.filter { it.kind != "strength" }
            if (cardio.isNotEmpty()) records(DistanceRecord::class.java, first, last, origin).forEach { row ->
                val start = row.startTime.toEpochMilli()
                val end = row.endTime.toEpochMilli()
                val modified = row.metadata.lastModifiedTime.toEpochMilli()
                cardio.forEach { it.addDistance(row.metadata.dataOrigin.packageName, start, end, row.distance.inMeters, modified) }
            }
            if (heartRate) records(HeartRateRecord::class.java, first, last, origin).forEach { row ->
                val start = row.startTime.toEpochMilli()
                val end = row.endTime.toEpochMilli()
                val modified = row.metadata.lastModifiedTime.toEpochMilli()
                for (session in sessions) {
                    if (end < session.start || start >= session.end) continue
                    row.samples.forEach {
                        session.addPulse(row.metadata.dataOrigin.packageName, it.time.toEpochMilli(), it.beatsPerMinute, modified)
                    }
                }
            }
        }
        emit(JSONArray(batch.map { it.json() }))
    }
    if (weight) records(WeightRecord::class.java, from, until).map { row ->
        val date = row.time.atZone(row.zoneOffset ?: ZoneId.systemDefault()).toLocalDate()
        row.metadata.entry("weight", row.time, row.time, row.weight.inGrams / 1000, date.toString())
    }.filter { it.eligible(packageName, until) }.chunked(100).forEach { batch ->
        emit(JSONArray(batch.map { it.json() }))
    }
}

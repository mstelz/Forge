package app.forge.phone

import android.app.job.*
import android.content.ComponentName
import android.content.Context
import android.content.pm.PackageManager
import android.health.connect.HealthConnectManager
import android.health.connect.HealthConnectException
import android.health.connect.InsertRecordsResponse
import android.health.connect.datatypes.*
import android.health.connect.datatypes.units.Length
import android.os.OutcomeReceiver
import java.io.IOException
import java.net.URL
import java.time.Instant
import java.util.concurrent.*
import javax.net.ssl.HttpsURLConnection
import org.json.JSONObject

private const val PERIODIC = 1
private const val IMMEDIATE = 2
fun Context.granted(permission: String) = checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED
fun Context.importPlan() = ImportPlan.create(link.all, ::granted)
val Context.link get() = getSharedPreferences("health", Context.MODE_PRIVATE)
private val Context.jobs get() = getSystemService(JobScheduler::class.java)

private class Revoked(val status: Int) : IOException()

private fun request(url: String, body: JSONObject? = null, token: String? = null): JSONObject {
    val connection = URL(url).openConnection() as HttpsURLConnection
    try {
        connection.instanceFollowRedirects = false
        connection.useCaches = false
        connection.connectTimeout = 10000
        connection.readTimeout = 20000
        if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
            connection.doOutput = true
            connection.requestMethod = "POST"
            connection.setRequestProperty("Content-Type", "application/json")
            connection.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        when (connection.responseCode) {
            401, 403 -> throw Revoked(connection.responseCode)
            in 200..299 -> return connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
            else -> throw IOException()
        }
    } finally {
        connection.disconnect()
    }
}

fun checkServer(address: String) {
    require(request("$address/api/v1/health").getString("status") == "ok")
}

fun linkPhone(address: String, bearer: String): String {
    val code = request("$address/api/v1/health-connect/code", JSONObject(), bearer.ifBlank { null }).getString("code")
    require(code.matches(Regex("[0-9]{6}")))
    return request("$address/api/v1/health-connect/pair", JSONObject().put("code", code)).getString("token")
        .also { require(it.matches(Regex("[0-9a-f]{64}"))) }
}

fun Context.scheduleSync(immediate: Boolean): Boolean {
    val id = if (immediate) IMMEDIATE else PERIODIC
    if (jobs.getPendingJob(id) != null) return true
    val builder = JobInfo.Builder(id, ComponentName(this, HealthSync::class.java))
        .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
        .setPersisted(true)
    if (!immediate) builder.setPeriodic(15 * 60 * 1000L)
    return jobs.schedule(builder.build()) == JobScheduler.RESULT_SUCCESS
}

fun Context.pauseSync(disconnect: Boolean = false) {
    val edit = link.edit().putBoolean("enabled", false).remove("status").remove("importStatus")
    if (disconnect) edit.clear()
    edit.apply()
    jobs.cancel(IMMEDIATE)
    jobs.cancel(PERIODIC)
}

// Serialize foreground reads with scheduled work so checkpoints never race.
private val executor = Executors.newSingleThreadExecutor()
@Volatile private var foreground = false

fun Context.resumeSync() {
    foreground = true
    if (!link.getBoolean("enabled", false)) return
    scheduleSync(false)
    val app = applicationContext
    val plan = importPlan()
    if (plan.active && !plan.background) executor.execute { app.syncImports() }
    scheduleSync(true)
}

fun leaveForeground() { foreground = false }

private fun Context.syncImports(): Boolean {
    val settings = link.all
    val token = settings["token"] as? String ?: return false
    val server = settings["server"] as? String ?: return false
    if (settings["importLinked"] != true) return false
    val plan = importPlan()
    fun current() = !Thread.currentThread().isInterrupted && link.getBoolean("enabled", false)
        && link.getString("token", null) == token && plan == importPlan()
    if (!plan.active || !current()) return false
    if (!foreground && !plan.background) return false
    val now = System.currentTimeMillis()
    val last = if (settings["plan"] == plan.scope) settings["importLast"] as? Long ?: 0L else 0L
    val refreshed = settings["refreshed"] as? Long ?: 0L
    val from = plan.from(now, last, refreshed)
    link.edit().putString("importStatus", "Importing…").apply()
    return try {
        readHealthImports(plan.workouts, plan.heartRate, plan.weight, from, now) { records ->
            check(current() && (foreground || plan.background))
            val result = request("$server/api/v1/health-connect/import", JSONObject().put("records", records), token)
            require(result.getInt("accepted") in 0..records.length())
        }
        if (current()) {
            val edit = link.edit().putLong("importLast", now).putString("plan", plan.scope).remove("importStatus")
            if (from <= now - 30 * DAY) edit.putLong("refreshed", now)
            edit.apply()
        }
        false
    } catch (error: Revoked) {
        if (current()) {
            if (error.status == 403) link.edit().putBoolean("importLinked", false)
                .putString("importStatus", "Link this phone again to authorize imports.").apply()
            else {
                pauseSync(disconnect = true)
                link.edit().putString("status", "Phone access expired. Pair again.").apply()
            }
        }
        false
    } catch (_: Exception) {
        if (current()) link.edit().putString("importStatus",
            if (plan.background) "Import interrupted. Forge will retry." else "Open Forge to retry the import.").apply()
        plan.background
    }
}

class HealthSync : JobService() {
    private val tasks = mutableMapOf<Int, Pair<JobParameters, Future<*>>>()

    override fun onStartJob(params: JobParameters): Boolean {
        tasks[params.jobId] = params to executor.submit {
            val retryExport = runSync()
            val retryImport = importPlan().background || (foreground && link.contains("importStatus"))
            val retry = (retryImport && syncImports()) || retryExport
            mainExecutor.execute {
                if (tasks[params.jobId]?.first === params) {
                    tasks.remove(params.jobId)
                    jobFinished(params, retry && params.jobId == IMMEDIATE)
                }
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        tasks.remove(params.jobId)?.second?.cancel(true)
        return link.getBoolean("enabled", false)
    }

    override fun onDestroy() {
        tasks.values.forEach { it.second.cancel(true) }
        super.onDestroy()
    }

    private fun runSync(): Boolean {
        val snapshot = link.all
        val token = snapshot["token"] as? String ?: return false
        val server = snapshot["server"] as? String ?: return false
        fun current() = !Thread.currentThread().isInterrupted && link.getBoolean("enabled", false)
            && link.getString("token", null) == token && HealthOption.EXPORT.selected(link.all)
        if (!current()) return false
        if (!HealthOption.EXPORT.permissions.all(::granted)) {
            link.edit().putString("status", "Grant Health Connect access to resume.").apply()
            return false
        }
        link.edit().putString("status", "Syncing workouts…").apply()
        return try {
            syncPages(snapshot["cursor"] as? Long ?: 0L, { after ->
                check(current())
                request("$server/api/v1/health-connect/workouts?after=$after", token = token)
            }, { workouts ->
                check(current())
                write(workouts)
            }, { cursor ->
                check(current())
                check(link.edit().putLong("cursor", cursor).commit())
            })
            if (current()) link.edit().putLong("last", System.currentTimeMillis()).remove("status").apply()
            false
        } catch (_: Revoked) {
            if (current()) {
                link.edit().clear().putString("status", "Phone access expired. Pair again.").apply()
                jobs.cancel(PERIODIC)
            }
            false
        } catch (_: Exception) {
            if (current()) link.edit().putString("status", "Sync interrupted. Forge will retry automatically.").apply()
            true
        }
    }

    private fun write(workouts: List<Workout>) {
        val records = mutableListOf<android.health.connect.datatypes.Record>()
        for (item in workouts) {
            fun metadata(key: String) = Metadata.Builder().setClientRecordId(key).setClientRecordVersion(item.version)
                .setRecordingMethod(Metadata.RECORDING_METHOD_ACTIVELY_RECORDED).build()
            val start = Instant.ofEpochMilli(item.start)
            val end = Instant.ofEpochMilli(item.end)
            val run = item.kind == "run"
            val type = if (run) ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING
                else ExerciseSessionType.EXERCISE_SESSION_TYPE_STRENGTH_TRAINING
            records.add(ExerciseSessionRecord.Builder(metadata(item.sessionKey), start, end, type)
                .setTitle(if (run) "Forge outdoor run" else "Forge strength training")
                .setNotes("Active time ${item.seconds} seconds").build())
            item.meters?.let {
                records.add(DistanceRecord.Builder(metadata(item.distanceKey), start, end, Length.fromMeters(it)).build())
            }
        }
        val result = CompletableFuture<Unit>()
        getSystemService(HealthConnectManager::class.java).insertRecords(records, mainExecutor,
            object : OutcomeReceiver<InsertRecordsResponse, HealthConnectException> {
                override fun onResult(response: InsertRecordsResponse) { result.complete(Unit) }
                override fun onError(error: HealthConnectException) { result.completeExceptionally(error) }
            })
        result.get(45, TimeUnit.SECONDS)
    }
}

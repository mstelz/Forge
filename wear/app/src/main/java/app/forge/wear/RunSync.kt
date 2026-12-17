package app.forge.wear

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import java.io.File
import java.security.MessageDigest
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONObject

/** The root holds pre-upgrade and never-paired runs. Claim them only after explicit consent. */
internal class RunQueue(private val root: File, server: String) {
    private val directory = if (server.isEmpty()) root else {
        val key = MessageDigest.getInstance("SHA-256").digest(server.toByteArray())
        File(root, "runs-" + key.joinToString("") { "%02x".format(it) })
    }

    private fun runs(folder: File) = folder.listFiles { file -> file.extension == "run" }.orEmpty()
    fun pending() = runs(directory)
    fun count() = pending().size + if (root == directory) 0 else runs(root).size

    fun save(run: JSONObject) {
        val id = UUID.fromString(run.getString("id"))
        directory.mkdirs()
        val file = File(directory, "$id.pending")
        file.writeText(run.toString())
        check(file.renameTo(File(directory, "$id.run")))
    }

    fun claim() {
        if (directory == root) return
        directory.mkdirs()
        for (file in runs(root)) {
            val target = File(directory, file.name)
            if (!target.exists()) file.renameTo(target)
        }
    }

    // A lost acknowledgement is retried with the original UUID. A failed run never blocks later ones.
    fun drain(send: (JSONObject) -> Unit): Boolean {
        var retry = false
        for (file in pending()) {
            if (Thread.currentThread().isInterrupted) return true
            try {
                send(JSONObject(file.readText()))
                check(file.delete())
            } catch (_: WatchLink.Unauthorized) {
                return false // A new pairing schedules the job again.
            } catch (_: Exception) {
                retry = true
            }
        }
        return retry
    }
}

object RunSync {
    private const val JOB_ID = 3001
    private fun prefs(context: Context) = context.getSharedPreferences("watch_link", Context.MODE_PRIVATE)
    private fun queue(context: Context) = RunQueue(context.filesDir, WatchLink.server(context))

    fun enabled(context: Context): Boolean {
        val snapshot = prefs(context).all
        return snapshot.containsKey("token") && snapshot["server"] != null &&
            snapshot["runSyncServer"] == snapshot["server"]
    }

    fun status(context: Context): String {
        val count = queue(context).count()
        return when {
            !WatchLink.isPaired(context) -> "$count saved · Pair to sync"
            !enabled(context) -> "$count saved on watch"
            count > 0 -> "$count pending · Auto-sync on"
            else -> "Auto-sync on · Up to date"
        }
    }

    fun setEnabled(context: Context, server: String, enabled: Boolean) = synchronized(WatchLink) {
        if (WatchLink.isPaired(context) && server == WatchLink.server(context)) {
            prefs(context).edit().putString("runSyncServer", if (enabled) server else null).apply()
            recover(context)
        }
    }

    fun save(context: Context, server: String, run: JSONObject) {
        RunQueue(context.filesDir, server).save(run)
        recover(context)
    }

    fun recover(context: Context) = synchronized(WatchLink) {
        val scheduler = context.getSystemService(JobScheduler::class.java)
        if (!enabled(context)) {
            scheduler.cancel(JOB_ID)
        } else {
            val queue = queue(context)
            queue.claim()
            if (queue.count() > 0) {
                val job = JobInfo.Builder(JOB_ID, ComponentName(context, RunUploadJob::class.java))
                    .setPersisted(true)
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                    .build()
                // Scheduling can be refused (for example, system quota). The run is
                // already durable, and launching Forge will attempt scheduling again.
                try {
                    scheduler.schedule(job)
                } catch (_: IllegalStateException) {
                    // Never turn a scheduler failure into a failed workout save.
                }
            }
        }
        Unit
    }
}

class RunUploadJob : JobService() {
    private val main = Handler(Looper.getMainLooper())
    private var worker: Thread? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (!RunSync.enabled(this)) return false
        val server = WatchLink.server(this)
        worker = thread {
            val current = Thread.currentThread()
            val network = params.network
            val retry = network == null || RunQueue(filesDir, server).drain { data ->
                WatchLink.upload(this, server, data, network)
            }
            main.post {
                if (worker === current) {
                    worker = null
                    jobFinished(params, retry && RunSync.enabled(this))
                }
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        worker?.interrupt()
        worker = null
        return RunSync.enabled(this)
    }
}

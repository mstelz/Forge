package app.forge.wear

import android.Manifest.permission.*
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.location.LocationManager
import android.os.*
import android.view.Gravity
import android.widget.*

class RunActivity : Activity() {
    private val clock = Handler(Looper.getMainLooper())
    private lateinit var body: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var dial: ForgeFace
    private lateinit var pace: TextView
    private lateinit var title: TextView
    private lateinit var totals: TextView
    private lateinit var heart: TextView
    private var state = ""
    private var run = 120
    private var walk = 0
    private var beginning = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        body = watchBody()
        scroll = ScrollView(this).apply {
            setBackgroundColor(Color.BLACK)
            isFillViewport = true
            addView(body)
        }
        setContentView(scroll)
        run = getPreferences(0).getInt("run", 120)
        walk = getPreferences(0).getInt("walk", 0)
    }

    override fun onResume() {
        super.onResume()
        state = ""
        tick()
    }

    override fun onPause() {
        clock.removeCallbacksAndMessages(null)
        super.onPause()
    }

    private fun tick() {
        val service = RunService.active
        val tracker = service?.tracker
        val mode = when {
            service == null -> "ready"
            service.saving -> "saving"
            tracker!!.paused -> "paused"
            else -> "running"
        }
        if (mode != state) {
            state = mode
            body.removeAllViews()
            body.setPadding(0, 0, 0, 0)
            scroll.scrollTo(0, 0)
            if (service == null) setup()
            else {
                beginning = false
                dial = body.face()
                title = dial.label("", 12f, AMBER, true).apply { letterSpacing = 0.06f }
                pace = dial.label("", 46f, Color.WHITE, true).apply {
                    letterSpacing = -0.04f
                    fit(22, 46)
                }
                totals = dial.label("", 15f, Color.WHITE, true)
                heart = dial.label("", 15f, 0xffff737a.toInt(), true)
                when (mode) {
                    "saving" -> dial.label("Saving…")
                    "paused" -> {
                        dial.row().apply {
                            button("Resume", 65) { service.resume() }
                            button("Save", 52, false) { service.save() }.contentDescription = "Finish & save"
                        }
                    }
                    else -> dial.button("Ⅱ  Pause", 88, false) {
                        if (service.tracker.seconds(SystemClock.elapsedRealtime()) > 0) service.pause()
                    }
                }
            }
        }
        if (service != null && tracker != null) {
            val now = SystemClock.elapsedRealtime()
            val seconds = tracker.seconds(now)
            val km = tracker.meters / 1000
            val interval = tracker.remaining(now)
            val length = if (tracker.walking) walk else run
            dial.progress = if (interval != null && length > 0) interval.toFloat() / length else (km % 1).toFloat()
            title.text = when {
                tracker.paused -> "PAUSED"
                !service.gpsReady -> "FINDING GPS"
                interval != null -> (if (tracker.walking) "WALK " else "RUN ") + time(interval)
                else -> "PACE /KM"
            }
            pace.text = if (km >= 0.01) time((seconds / km).toInt()) else "—"
            totals.text = "${"%.2f".format(km)} km  ·  ${time(seconds)}"
            heart.text = "♥  ${tracker.bpm ?: "—"}"
        }
        clock.postDelayed(::tick, 300)
    }

    private fun time(seconds: Int) = "%d:%02d".format(seconds / 60, seconds % 60)

    private fun setup() {
        body.setPadding(0, dp(27), 0, dp(40))
        body.label("OUTDOOR RUN", 13f, AMBER, true).letterSpacing = 0.08f
        body.button("Start", 116) {
            if (beginning) return@button
            if (checkSelfPermission(ACCESS_FINE_LOCATION) != PERMISSION_GRANTED || checkSelfPermission(BODY_SENSORS) != PERMISSION_GRANTED) {
                requestPermissions(arrayOf(ACCESS_COARSE_LOCATION, ACCESS_FINE_LOCATION, BODY_SENSORS), 2)
            } else begin()
        }
        val options = listOf(30, 60, 90, 120, 180, 300, 600)
        val walks = listOf(0) + options
        fun walkText() = if (walk == 0) "Walk off" else "Walk ${time(walk)}"
        body.button(walkText(), 116, false) {
            walk = walks[(walks.indexOf(walk) + 1) % walks.size]
            text = walkText()
            getPreferences(0).edit().putInt("walk", walk).apply()
        }
        body.button("Run ${time(run)}", 116, false) {
            run = options[(options.indexOf(run) + 1) % options.size]
            text = "Run ${time(run)}"
            getPreferences(0).edit().putInt("run", run).apply()
        }
        body.label("Tap times to cycle. Turn walk on for intervals.", 13f, GRAY)
        body.label("RUN SYNC", 12f, AMBER, true).setPadding(0, dp(18), 0, dp(6))
        val syncStatus = body.label(RunSync.status(this), 13f)
        if (!WatchLink.isPaired(this)) {
            body.button("Pair watch") { startActivity(Intent(this@RunActivity, PairingActivity::class.java)) }
            return
        }
        val server = WatchLink.server(this)
        body.label("Auto-sync sends saved and future runs, GPS routes and heart rate to $server.", 13f, GRAY)
            .setPadding(0, dp(6), 0, dp(6))
        fun syncLabel() = if (RunSync.enabled(this)) "Turn off sync" else "Enable sync"
        body.button(syncLabel(), 128) {
            RunSync.setEnabled(context, server, !RunSync.enabled(context))
            text = syncLabel()
            syncStatus.text = RunSync.status(context)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 2) begin()
    }

    private fun begin() {
        if (checkSelfPermission(ACCESS_FINE_LOCATION) != PERMISSION_GRANTED ||
            !getSystemService(LocationManager::class.java).isProviderEnabled(LocationManager.GPS_PROVIDER)) {
            Toast.makeText(this, "Enable GPS and precise location", Toast.LENGTH_LONG).show()
            return
        }
        beginning = true
        startForegroundService(Intent(this, RunService::class.java).putExtra("walk", walk).putExtra("run", run))
        clock.postDelayed({ beginning = false }, 3000)
    }

}

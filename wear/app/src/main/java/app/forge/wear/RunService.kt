package app.forge.wear

import android.Manifest.permission.*
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.annotation.SuppressLint
import android.app.*
import android.content.Intent
import android.content.pm.ServiceInfo
import android.hardware.*
import android.location.*
import android.os.*
import android.widget.Toast
import kotlin.concurrent.thread

class RunService : Service(), LocationListener, SensorEventListener {
    companion object {
        // The service and activity both access this reference on the main thread.
        var active: RunService? = null
            private set
    }

    lateinit var tracker: RunTracker
        private set
    var saving = false
        private set
    private val handler = Handler(Looper.getMainLooper())
    private val locations by lazy { getSystemService(LocationManager::class.java) }
    private val sensors by lazy { getSystemService(SensorManager::class.java) }
    private var lock: PowerManager.WakeLock? = null
    private var previous: Location? = null
    private var lastFix = 0L
    val gpsReady get() = lastFix > 0L && SystemClock.elapsedRealtime() - lastFix < 15000
    private lateinit var recordingServer: String
    private var resumedAt = 0L
    override fun onBind(intent: Intent?) = null

    @SuppressLint("MissingPermission")
    override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
        if (active != null) return START_NOT_STICKY
        val notificationManager = getSystemService(NotificationManager::class.java)
        notificationManager.createNotificationChannel(NotificationChannel("run", "Run tracker", NotificationManager.IMPORTANCE_LOW))
        val open = PendingIntent.getActivity(this, 1, Intent(this, RunActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = Notification.Builder(this, "run").setSmallIcon(R.drawable.forge)
            .setContentTitle("Forge run").setContentText("Tap to view or finish")
            .setContentIntent(open).setOngoing(true).build()
        val heart = checkSelfPermission(BODY_SENSORS) == PERMISSION_GRANTED
        var type = ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
        if (Build.VERSION.SDK_INT >= 34 && heart) type = type or ServiceInfo.FOREGROUND_SERVICE_TYPE_HEALTH
        try {
            startForeground(2, notification, type)
            resumedAt = SystemClock.elapsedRealtime()
            recordingServer = WatchLink.server(this)
            tracker = RunTracker(System.currentTimeMillis(), resumedAt,
                intent.getIntExtra("run", 60), intent.getIntExtra("walk", 0))
            locations.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0f, this)
            if (heart) sensors.getDefaultSensor(Sensor.TYPE_HEART_RATE)?.let {
                sensors.registerListener(this, it, SensorManager.SENSOR_DELAY_NORMAL)
            }
            active = this
            tick()
        } catch (_: RuntimeException) {
            Toast.makeText(this, "Check location and sensor permissions", Toast.LENGTH_LONG).show()
            stopSelf()
        }
        return START_NOT_STICKY
    }

    @Suppress("DEPRECATION")
    private fun tick() {
        val now = SystemClock.elapsedRealtime()
        if (tracker.advance(now)) {
            val pattern = if (tracker.walking) longArrayOf(0, 500) else longArrayOf(0, 200, 120, 200)
            getSystemService(Vibrator::class.java).vibrate(VibrationEffect.createWaveform(pattern, -1))
        }
        // Keep cues punctual with the display off. Release during pauses and at finish.
        if (!tracker.paused && tracker.remaining(now) != null && lock?.isHeld != true) {
            lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "forge:intervals")
                .apply { acquire(30 * 60 * 1000L) }
        }
        handler.postDelayed(::tick, 500)
    }

    override fun onLocationChanged(location: Location) {
        val tick = location.elapsedRealtimeNanos / 1000000
        if (tracker.paused || tick < resumedAt || !location.hasAccuracy() || location.accuracy > 25f) return
        lastFix = tick
        val last = previous
        val meters = last?.distanceTo(location)?.toDouble() ?: 0.0
        if (last != null) {
            val elapsed = tick - last.elapsedRealtimeNanos / 1000000
            if (elapsed <= 0 || meters < 3 || meters > elapsed * 0.012) return
        }
        tracker.point(location.latitude, location.longitude, tick, meters)
        previous = location
    }

    override fun onSensorChanged(event: SensorEvent) {
        if (event.accuracy > SensorManager.SENSOR_STATUS_UNRELIABLE) tracker.heart(event.values[0].toInt())
    }
    override fun onAccuracyChanged(sensor: Sensor, accuracy: Int) = Unit

    fun pause() {
        tracker.pause(SystemClock.elapsedRealtime())
        previous = null
        lastFix = 0L
        releaseLock()
    }

    fun resume() {
        resumedAt = SystemClock.elapsedRealtime()
        tracker.resume(resumedAt)
    }

    fun save() {
        if (saving || !tracker.paused || tracker.seconds(SystemClock.elapsedRealtime()) < 1) return
        saving = true
        val data = tracker.export(SystemClock.elapsedRealtime())
        thread {
            val saved = runCatching {
                RunSync.save(this, recordingServer, data)
            }.isSuccess
            handler.post {
                if (saved) {
                    Toast.makeText(this, "Run saved on watch", Toast.LENGTH_SHORT).show()
                    stopSelf()
                } else {
                    saving = false
                    Toast.makeText(this, "Save failed. Try again", Toast.LENGTH_LONG).show()
                }
            }
        }
    }

    private fun releaseLock() {
        lock?.let { if (it.isHeld) it.release() }
        lock = null
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        locations.removeUpdates(this)
        sensors.unregisterListener(this)
        releaseLock()
        active = null
        super.onDestroy()
    }
}

package app.forge.wear

import android.app.*
import android.content.*
import android.media.AudioAttributes
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator

private const val CHANNEL = "rest"
private const val FLAGS = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT

private fun Context.openTimer() = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), FLAGS)
private fun Context.store() = getSharedPreferences("rest", Context.MODE_PRIVATE)

fun Context.timer() = with(store()) {
    Timer(getLong("end", 0), getLong("observed", 0), getBoolean("mirrored", false))
}

fun Context.canSchedule() = Build.VERSION.SDK_INT < 31 ||
    getSystemService(AlarmManager::class.java).canScheduleExactAlarms()

fun Context.saveTimer(next: Timer, restore: Boolean = false) {
    val old = timer()
    if (next == old && !restore) return
    if (restore || next.end != old.end) {
        val alarms = getSystemService(AlarmManager::class.java)
        val fire = PendingIntent.getBroadcast(this, 0, Intent(this, RestAlarm::class.java), FLAGS)
        if (next.end == 0L) {
            alarms.cancel(fire)
        } else {
            // Short rests can occur more often than the idle-mode alarm quota.
            alarms.setAlarmClock(AlarmManager.AlarmClockInfo(next.end, openTimer()), fire)
            getSystemService(NotificationManager::class.java).cancel(1)
        }
    }
    store().edit().putLong("end", next.end).putLong("observed", next.observed)
        .putBoolean("mirrored", next.mirrored).apply()
}

class RestAlarm : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) = with(context) {
        val current = timer()
        if (current.end == 0L || current.end > System.currentTimeMillis()) return
        saveTimer(current.start(0))
        val notifications = getSystemService(NotificationManager::class.java)
        val pattern = longArrayOf(0, 300, 160, 300)
        val channel = NotificationChannel(CHANNEL, "Rest complete", NotificationManager.IMPORTANCE_HIGH).apply {
            vibrationPattern = pattern
            setSound(null, null)
        }
        notifications.createNotificationChannel(channel)
        if (notifications.areNotificationsEnabled()) {
            notifications.notify(1, Notification.Builder(context, CHANNEL)
                .setSmallIcon(R.drawable.forge).setContentTitle("Rest complete")
                .setContentText("Ready for your next set").setContentIntent(openTimer())
                .setCategory(Notification.CATEGORY_ALARM).setAutoCancel(true).build())
        } else {
            @Suppress("DEPRECATION")
            getSystemService(Vibrator::class.java).vibrate(
                VibrationEffect.createWaveform(pattern, -1),
                AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).build()
            )
        }
    }
}

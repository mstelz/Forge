package app.forge.wear

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.net.Uri
import android.os.*
import android.provider.Settings
import android.view.Gravity
import android.text.InputType
import android.widget.*
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val clock = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()
    private var generation = 0
    private var offline = false
    private lateinit var dial: ForgeFace
    private var restLength = 1L
    private lateinit var body: LinearLayout
    private lateinit var time: TextView
    private var screen: Screen? = null
    private var workout: Workout? = null
    private var saving = false
    private var nextWriteAt = 0L
    private var active = false
    private lateinit var scroll: ScrollView

    private data class Screen(val mode: String, val workout: Workout?, val saving: Boolean, val end: Long)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        RunSync.recover(this)
        body = watchBody()
        scroll = ScrollView(this).apply {
            isFillViewport = true
            addView(body)
        }
        setContentView(scroll)
        if (Build.VERSION.SDK_INT >= 33 && state == null &&
            checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED &&
            !getPreferences(MODE_PRIVATE).getBoolean("asked", false)) {
            getPreferences(MODE_PRIVATE).edit().putBoolean("asked", true).apply()
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 1)
        }
    }

    override fun onResume() {
        super.onResume()
        // Reboot clears platform alarms but leaves the persisted timer intact.
        val current = timer()
        if (current.end > System.currentTimeMillis() && canSchedule()) saveTimer(current, restore = true)
        active = true
        tick()
        if (!saving) refresh()
    }

    override fun onPause() {
        active = false
        generation++
        clock.removeCallbacksAndMessages(null)
        super.onPause()
    }

    override fun onDestroy() {
        network.shutdownNow()
        super.onDestroy()
    }

    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_SHORT).show()

    // A new request supersedes any pending poll. Never retry an ambiguous write.
    private fun refresh(change: Change? = null) {
        if (saving || !active || !canSchedule() || !WatchLink.isPaired(this)) return
        if (change != null) {
            // A fast response can replace Log with Skip under the second tap.
            val now = SystemClock.elapsedRealtime()
            if (now < nextWriteAt) return
            nextWriteAt = now + 650
        }
        val id = ++generation
        saving = change != null
        if (saving) render()
        network.execute {
            val result = runCatching { WatchLink.workout(applicationContext, change) }
            runOnUiThread {
                // An accepted log still needs its alarm if the wrist went down mid-request.
                if (change == null && id != generation) return@runOnUiThread
                saving = false
                workout = result.getOrNull()
                offline = result.isFailure
                workout?.let {
                    val current = timer()
                    val now = System.currentTimeMillis()
                    if (canSchedule() && (current.end == 0L || current.end > now || it.deadline != null)) {
                        saveTimer(current.sync(it.deadline, now))
                    }
                }
                if (!active) return@runOnUiThread
                when {
                    result.exceptionOrNull() is WatchLink.Unauthorized -> toast("Pair again in Forge")
                    result.exceptionOrNull() is WatchLink.Conflict -> toast("Workout changed. Refreshing")
                    change != null && offline -> toast("Check Forge before retrying")
                    change?.path == "log" && workout?.deadline == null -> toast("Set logged")
                }
                render()
                val currentId = generation
                clock.postDelayed({ if (currentId == generation) refresh() },
                    if (offline && change != null) 0L else 4000L)
            }
        }
    }

    private fun tick() {
        render()
        clock.postDelayed(::tick, 250)
    }

    private fun render() {
        val current = timer()
        val remaining = current.end - System.currentTimeMillis()
        if (current.end != 0L && remaining < -30000L) saveTimer(current.start(0))
        val mode = when {
            !canSchedule() -> "Allow alarms"
            remaining > 0 -> if (current.mirrored) "Forge rest" else "Watch rest"
            !WatchLink.isPaired(this) -> "Pair watch"
            offline -> "Offline"
            else -> "Paired"
        }
        // Expiry and alarm delivery can straddle a poll. Keep the next set's edits intact.
        val state = if (remaining > 0) Screen(mode, workout, saving, current.end)
            else Screen(mode, workout?.copy(deadline = null), saving, 0L)
        if (screen != state) {
            screen = state
            scroll.scrollTo(0, 0)
            body.removeAllViews()
            val session = state.workout
            val next = session?.next
            if (saving) {
                body.label("Saving…", 17f)
            } else if (mode == "Allow alarms") {
                body.label("Enable timer alerts", 14f)
                body.button(mode, 128) {
                    if (Build.VERSION.SDK_INT >= 31) startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:$packageName")))
                }
            } else if (remaining > 0) {
                val linked = current.mirrored && session?.deadline == current.end && session.sessionId != null
                val prefs = getPreferences(MODE_PRIVATE)
                restLength = if (prefs.getLong("lastEnd", 0) == current.end) prefs.getLong("restLength", remaining)
                    else remaining.also { prefs.edit().putLong("lastEnd", current.end).putLong("restLength", it).apply() }
                dial = body.face().apply {
                    label(if (!linked && current.mirrored) "WATCH ONLY" else "REST", 13f, AMBER, true).letterSpacing = 0.12f
                    time = label("", 54f, Color.WHITE, true).apply {
                        letterSpacing = -0.05f
                        fit(24, 54)
                    }
                    if (next != null) label("Next · ${next.exercise}", 13f, GRAY).fit(11, 13)
                    row().apply {
                        button("+30s", 60, false) { adjust(current, linked, true) }
                        button(if (linked) "Skip" else "Stop", 60, false) { adjust(current, linked, false) }
                    }
                }
            } else {
                if (next != null && session.sessionId != null) showSet(session, next)
                val home = body.face()
                home.label("FORGE", 14f, AMBER, true).letterSpacing = 0.18f
                home.button("Running", 116) {
                    startActivity(Intent(this@MainActivity, RunActivity::class.java))
                }
                home.label("QUICK REST", 11f, GRAY, true).letterSpacing = 0.09f
                home.row().apply {
                    for (seconds in listOf(60, 90, 120)) {
                        button("${seconds}s", 44, false) { saveTimer(timer().start(System.currentTimeMillis() + seconds * 1000)) }
                    }
                }
                home.button(mode, 96, false) {
                    workout = null
                    startActivity(Intent(this@MainActivity, PairingActivity::class.java))
                }
                session?.message?.let {
                    body.label(it, 14f, GRAY).setPadding(0, dp(8), 0, dp(34))
                }
            }
        }
        if (!saving && remaining > 0 && mode != "Allow alarms") {
            dial.progress = remaining.toFloat() / restLength
            val seconds = (remaining + 999) / 1000
            time.text = "%d:%02d".format(seconds / 60, seconds % 60)
        }
    }

    private fun adjust(expected: Timer, linked: Boolean, extend: Boolean) {
        if (saving || timer() != expected || expected.end <= System.currentTimeMillis()) return
        if (linked) refresh((workout ?: return).rest(expected.end, extend))
        else saveTimer(expected.start(if (extend) expected.end + 30000 else 0))
        render()
    }

    private fun showSet(session: Workout, set: StrengthSet) {
        val face = body.face(set.index.toFloat() / set.total)
        face.label("SET ${set.index} / ${set.total}", 12f, AMBER, true).letterSpacing = 0.1f
        face.label(set.exercise, 19f, Color.WHITE, true).apply {
            fit(12, 19)
            setPadding(0, dp(2), 0, dp(5))
        }
        val fields = face.row()
        val weight = fields.input(set.weight?.toString()?.removeSuffix(".0"), set.unit, true)
        val reps = fields.input(set.reps?.toString(), "reps", false)
        face.button("✓  Log set", 106) {
            if (session != workout?.copy(deadline = null) || saving || timer().end > System.currentTimeMillis()) return@button
            try {
                refresh(session.log(reps.text.toString(), weight.text.toString()))
            } catch (error: IllegalArgumentException) {
                toast(error.message ?: "Check set")
            }
        }
    }

    private fun LinearLayout.input(value: String?, unit: String, decimal: Boolean): EditText {
        val column = LinearLayout(context).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
        }
        val tint = if (decimal) AMBER else Color.WHITE
        column.background = context.pill(if (decimal) 0xff352a14.toInt() else SLATE).apply {
            cornerRadius = dp(16).toFloat()
        }
        val width = (resources.displayMetrics.widthPixels * 0.355).toInt()
        addView(column, LinearLayout.LayoutParams(width, dp(58)).apply { setMargins(dp(2), 0, dp(2), dp(5)) })
        val input = EditText(context).apply {
            inputType = InputType.TYPE_CLASS_NUMBER or (if (decimal) InputType.TYPE_NUMBER_FLAG_DECIMAL else 0)
            gravity = Gravity.CENTER
            textSize = 23f
            typeface = Typeface.DEFAULT_BOLD
            background = null
            setPadding(0, 0, 0, 0)
            setTextColor(tint)
            setHintTextColor(tint)
            hint = "—"
            contentDescription = unit
            setText(value)
            setSelectAllOnFocus(true)
            setSingleLine()
            addTextChangedListener(object : android.text.TextWatcher {
                override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) = Unit
                override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) = Unit
                override fun afterTextChanged(s: android.text.Editable?) {
                    textSize = if (length() > 4) 15f else 23f
                }
            })
            if (length() > 4) textSize = 15f
        }
        column.addView(input, width, dp(32))
        column.label(unit, 12f, tint, true)
        column.setOnClickListener { input.requestFocus(); input.performClick() }
        return input
    }
}

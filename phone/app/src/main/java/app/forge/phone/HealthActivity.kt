package app.forge.phone

import android.app.Activity
import android.content.SharedPreferences
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.*
import java.text.DateFormat
import java.util.Date
import kotlin.concurrent.thread

class HealthActivity : Activity(), SharedPreferences.OnSharedPreferenceChangeListener {
    private val amber = 0xffffd167.toInt()
    private lateinit var token: EditText
    private lateinit var pairButton: Button
    private val choices = mutableMapOf<HealthOption, CheckBox>()
    private lateinit var grant: Button
    private lateinit var enable: Button
    private lateinit var refresh: Button
    private lateinit var disconnect: Button
    private lateinit var status: TextView
    private lateinit var details: TextView
    private lateinit var intro: TextView
    private val origin by lazy { forgeOrigin() }
    private fun dp(n: Int) = (resources.displayMetrics.density * n).toInt()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(24), dp(64), dp(24), dp(56))
        }
        fun label(title: String, size: Float = 16f) = TextView(this).apply {
            text = title
            textSize = size
            setTextColor(0xffd3d6db.toInt())
            setPadding(0, dp(8), 0, dp(8))
            column.addView(this)
        }
        fun field(title: String, type: Int) = EditText(this).apply {
            hint = title
            inputType = type
            setSingleLine()
            setTextColor(Color.WHITE)
            column.addView(this, -1, dp(58))
        }
        fun action(title: String, primary: Boolean = false, click: () -> Unit) = Button(this).apply {
            text = title
            isAllCaps = false
            textSize = 16f
            setTextColor(if (primary) Color.BLACK else Color.WHITE)
            background = GradientDrawable().apply {
                cornerRadius = dp(28).toFloat()
                setColor(if (primary) amber else 0xff25292e.toInt())
            }
            setOnClickListener { click() }
            column.addView(this, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(12) })
        }
        action("‹  Back to Forge") { finish() }
        label("HEALTH CONNECT", 14f).setTextColor(amber)
        label("Auto-sync", 36f).setTextColor(Color.WHITE)
        label("Send Forge runs and strength sessions to Health Connect, including times and running distance.")
        label("Imports send selected data from Health Connect to your linked Forge server. This can include runs, walks, cycling and strength workouts from Samsung Health and other connected apps. GPS routes stay private.", 15f)
        label("Imports start with the last 30 days and run while Forge is open unless you allow background access. Pausing or disconnecting keeps existing records in both places.", 14f)
        intro = label("Link this phone to ${origin ?: "your Forge server"} for background sync. This replaces any previously linked phone.")
        token = field("Forge server token (if required)", InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD).apply {
            isSaveEnabled = false
        }
        pairButton = action("Link this phone", true) { connect() }
        details = label("")
        status = label("").apply { setTextColor(amber) }
        HealthOption.entries.forEach { option ->
            if (option in listOf(HealthOption.HISTORY, HealthOption.BACKGROUND) &&
                runCatching { packageManager.getPermissionInfo(option.permissions.single(), 0) }.isFailure)
                return@forEach
            choices[option] = CheckBox(this).apply {
                text = option.title
                textSize = 16f
                setTextColor(Color.WHITE)
                minHeight = dp(48)
                setOnClickListener {
                    val edit = link.edit().putBoolean(option.name, isChecked).remove("status").remove("importStatus")
                    if (option == HealthOption.WORKOUTS && !isChecked) edit.putBoolean(HealthOption.HEART.name, false)
                    edit.apply()
                    if (!selected().any { it in listOf(HealthOption.EXPORT, HealthOption.WORKOUTS, HealthOption.WEIGHT) })
                        pauseSync()
                    if (isChecked && !option.permissions.all(::granted)) requestPermissions(option.permissions.toTypedArray(), 1)
                    else resumeSync()
                }
                column.addView(this)
            }
        }
        grant = action("Allow selected permissions", true) {
            val missing = selected().flatMap { it.permissions }.filterNot(::granted)
            if (missing.isNotEmpty()) requestPermissions(missing.toTypedArray(), 1)
        }
        enable = action("Enable auto-sync", true) {
            if (link.getBoolean("enabled", false)) pauseSync()
            else {
                link.edit().putBoolean("enabled", true).apply()
                if (!scheduleSync(false) || !scheduleSync(true)) {
                    pauseSync()
                    status.text = "Couldn't schedule sync. Try again."
                } else resumeSync()
            }
        }
        refresh = action("Sync now") {
            resumeSync()
        }
        disconnect = action("Disconnect phone") { pauseSync(disconnect = true) }
        setContentView(ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(column) })
    }

    private fun connect() {
        val address = origin ?: return
        val bearer = token.text.toString().trim()
        pairButton.isEnabled = false
        status.text = "Connecting…"
        val app = applicationContext
        val previous = link.getString("token", null)
        thread {
            val success = runCatching {
                val token = linkPhone(address, bearer)
                check(app.forgeOrigin() == address && previous == app.link.getString("token", null))
                val edit = app.link.edit()
                if (previous == null) edit.clear()
                edit.putBoolean("importLinked", true).remove("importStatus").putString("server", address).putString("token", token).apply()
            }.isSuccess
            runOnUiThread {
                if (isDestroyed) return@runOnUiThread
                pairButton.isEnabled = true
                token.text.clear()
                update()
                if (success && hasWindowFocus()) resumeSync()
                if (!success) status.text = "Check the connection and server token."
            }
        }
    }

    override fun onResume() {
        super.onResume()
        link.registerOnSharedPreferenceChangeListener(this)
        resumeSync()
        update()
    }
    override fun onPause() {
        leaveForeground()
        link.unregisterOnSharedPreferenceChangeListener(this)
        super.onPause()
    }

    override fun onSharedPreferenceChanged(prefs: SharedPreferences, key: String?) = update()

    private fun selected(): List<HealthOption> {
        val settings = link.all
        val importing = HealthOption.WORKOUTS.selected(settings) || HealthOption.WEIGHT.selected(settings)
        return choices.keys.filter { option ->
            option.selected(settings) && when (option) {
                HealthOption.HISTORY, HealthOption.BACKGROUND -> importing
                HealthOption.HEART -> HealthOption.WORKOUTS.selected(settings)
                else -> true
            }
        }
    }

    private fun update() {
        fun View.show(visible: Boolean) { visibility = if (visible) View.VISIBLE else View.GONE }
        val paired = link.contains("token")
        val enabled = link.getBoolean("enabled", false)
        val settings = link.all
        val importing = HealthOption.WORKOUTS.selected(settings) || HealthOption.WEIGHT.selected(settings)
        val upgrade = paired && importing && !link.getBoolean("importLinked", false)
        val canSync = importPlan().active || (HealthOption.EXPORT.selected(settings) && HealthOption.EXPORT.permissions.all(::granted))
        intro.show(!paired || upgrade)
        if (origin == null) intro.text = "Open Forge to set up your server first."
        pairButton.text = if (upgrade) "Re-link to authorize imports" else "Link this phone"
        listOf(token, pairButton).forEach { it.show((!paired || upgrade) && origin != null) }
        choices.forEach { (option, box) ->
            box.show(paired && when (option) {
                HealthOption.HISTORY, HealthOption.BACKGROUND -> importing
                HealthOption.HEART -> HealthOption.WORKOUTS.selected(settings)
                else -> true
            })
            box.isChecked = option.selected(settings)
        }
        val missing = selected().any { !it.permissions.all(::granted) }
        grant.show(paired && missing)
        enable.show(paired && (canSync || enabled))
        enable.text = if (enabled) "Pause auto-sync" else "Enable auto-sync"
        refresh.show(paired && enabled && canSync)
        disconnect.show(paired)
        details.show(paired)
        fun checked(key: String): String {
            val last = link.getLong(key, 0)
            return if (last == 0L) "Never" else DateFormat.getDateTimeInstance().format(Date(last))
        }
        details.text = buildString {
            append(link.getString("server",""))
            if (HealthOption.EXPORT.selected(settings)) append("\nExport checked · ${checked("last")}")
            if (importing) append("\nImport checked · ${checked("importLast")}")
        }
        status.text = buildList {
            if (paired) add(if (enabled) "Auto-sync on" else "Auto-sync off")
            if (paired && missing) add("Some permissions are missing. Allow them here or in Health Connect settings.")
            if (upgrade) add("Re-link this phone before sending health data to Forge.")
            else if (importing && !importPlan().background) add("Imports run when you open Forge.")
            link.getString("status", null)?.let { add(it) }
            if (importing && enabled && !upgrade) link.getString("importStatus", null)?.let { add(it) }
        }.joinToString("\n")
    }
}

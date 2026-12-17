package app.forge.wear

import android.app.Activity
import android.net.Network
import android.content.Context
import android.graphics.Color
import android.os.Bundle
import android.text.InputFilter
import android.text.InputType
import android.view.Gravity
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import java.io.IOException
import java.net.URI
import javax.net.ssl.HttpsURLConnection
import kotlin.concurrent.thread
import org.json.JSONObject

object WatchLink {
    private fun prefs(context: Context) = context.getSharedPreferences("watch_link", Context.MODE_PRIVATE)

    fun isPaired(context: Context) = prefs(context).contains("token")
    fun server(context: Context) = prefs(context).getString("server", "")!!

    fun pair(context: Context, address: String, code: String) {
        val origin = URI(address)
        require(origin.scheme == "https" && origin.host != null && origin.userInfo == null &&
            origin.rawPath.isEmpty() && origin.query == null && origin.fragment == null)
        val token = request("$address/api/v1/wear/pair", body = JSONObject().put("code", code)).getString("token")
        check(token.isNotBlank())
        synchronized(this) {
            val edit = prefs(context).edit()
            val oldServer = server(context)
            if (oldServer != address) {
                // Keep legacy unscoped recordings on their original installation.
                if (oldServer.isNotBlank()) RunQueue(context.filesDir, oldServer).claim()
                edit.remove("runSyncServer")
            }
            edit.putString("server", address).putString("token", token).apply()
            RunSync.recover(context)
        }
    }

    fun workout(context: Context, change: Change? = null): Workout {
        return Workout.from(send(context, change?.path ?: "workout", change?.body))
    }

    fun upload(context: Context, server: String, run: JSONObject, network: Network) {
        check(send(context, "runs", run, server, network).getString("id") == run.getString("id"))
    }

    private fun send(context: Context, path: String, body: JSONObject?, expectedServer: String? = null, network: Network? = null): JSONObject {
        val settings = prefs(context)
        // Keep the credential bound to its origin even when another pairing completes.
        val snapshot = settings.all
        val token = snapshot["token"] as? String ?: throw IOException("Pair watch first")
        val address = snapshot["server"] as? String ?: throw IOException("Missing server")
        if (expectedServer != null && (address != expectedServer || snapshot["runSyncServer"] != address)) throw IOException("Server changed")
        return try {
            request("$address/api/v1/wear/$path", body, token, network)
        } catch (e: Unauthorized) {
            synchronized(this) {
                if (settings.getString("token", null) == token) settings.edit().remove("token").apply()
            }
            throw e
        }
    }

    class Unauthorized : IOException()
    class Conflict : IOException()

    private fun request(url: String, body: JSONObject? = null, token: String? = null, network: Network? = null): JSONObject {
        val target = URI(url).toURL()
        val connection = (network?.openConnection(target) ?: target.openConnection()) as HttpsURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.connectTimeout = 5000
            connection.readTimeout = 5000
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            when (connection.responseCode) {
                401, 403 -> throw Unauthorized()
                409 -> throw Conflict()
                in 200..299 -> return connection.inputStream.bufferedReader().use { JSONObject(it.readText()) }
                else -> throw IOException("HTTP ${connection.responseCode}")
            }
        } finally {
            connection.disconnect()
        }
    }
}

class PairingActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val inset = resources.displayMetrics.widthPixels / 7
        val form = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER_HORIZONTAL
            setPadding(inset, inset, inset, inset)
        }
        form.label("PAIR WATCH", 13f, AMBER, true).letterSpacing = 0.12f
        val status = form.label("Get a code in Forge settings", 13f, GRAY)
        val address = EditText(this).apply {
            hint = "Server address"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            setSingleLine()
            setText(WatchLink.server(context))
        }
        val code = EditText(this).apply {
            hint = "6-digit code"
            inputType = InputType.TYPE_CLASS_NUMBER
            filters = arrayOf(InputFilter.LengthFilter(6))
            isSaveEnabled = false
        }
        for (field in listOf(address, code)) {
            field.gravity = Gravity.CENTER
            field.textSize = 14f
            field.setTextColor(Color.WHITE)
            field.setHintTextColor(GRAY)
            field.background = pill(SLATE)
            field.setPadding(dp(8), 0, dp(8), 0)
            form.addView(field, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(42)).apply {
                topMargin = dp(5)
            })
        }
        val submit = form.button("Pair") {}
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.BLACK); addView(form) }
        setContentView(scroll)
        submit.setOnClickListener {
            val host = address.text.toString().trim().removeSuffix("/").removePrefix("https://")
            val pin = code.text.toString()
            if (!pin.matches(Regex("[0-9]{6}"))) {
                code.error = "Enter six digits"
                return@setOnClickListener
            }
            submit.isEnabled = false
            submit.text = "Pairing…"
            thread {
                val error = try {
                    WatchLink.pair(applicationContext, "https://$host", pin)
                    null
                } catch (_: WatchLink.Unauthorized) {
                    "Check code or get a new one"
                } catch (_: Exception) {
                    "Check HTTPS address and code"
                }
                runOnUiThread {
                    if (isDestroyed || isFinishing) return@runOnUiThread
                    if (error == null) finish() else {
                        status.text = error
                        scroll.smoothScrollTo(0, 0)
                        submit.text = "Pair"
                        submit.isEnabled = true
                    }
                }
            }
        }
    }
}

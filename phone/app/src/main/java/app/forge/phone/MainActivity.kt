package app.forge.phone

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.content.Intent
import android.graphics.Color
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Bundle
import android.text.InputType
import android.view.WindowInsets
import android.webkit.*
import android.widget.*
import java.io.ByteArrayInputStream
import kotlin.concurrent.thread

// A Health Connect disconnect must not orphan the offline workout database.
fun Context.forgeOrigin(): String? {
    val app = getSharedPreferences("forge", Context.MODE_PRIVATE)
    return app.getString("origin", null) ?: link.getString("server", null)?.let(::serverOrigin)?.also {
        app.edit().putString("origin", it).apply()
    }
}

class MainActivity : Activity() {
    private var web: WebView? = null
    private var port: WebMessagePort? = null
    private var picker: ValueCallback<Array<Uri>>? = null
    private var export: String? = null
    private lateinit var frame: FrameLayout
    private fun dp(n: Int) = (resources.displayMetrics.density * n).toInt()

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        frame = FrameLayout(this).apply {
            setBackgroundColor(Color.rgb(11, 11, 12))
            setOnApplyWindowInsetsListener { view, insets ->
                val safe = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
                view.setPadding(safe.left, safe.top, safe.right, safe.bottom)
                WindowInsets.CONSUMED
            }
        }
        window.setDecorFitsSystemWindows(false)
        setContentView(frame)
        onBackInvokedDispatcher.registerOnBackInvokedCallback(0) {
            val browser = web
            when {
                browser != null && browser.visibility != android.view.View.VISIBLE -> cancelSetup()
                browser != null && browser.canGoBack() -> browser.goBack()
                else -> moveTaskToBack(true)
            }
        }
        val origin = forgeOrigin()
        if (origin == null) setup() else showForge(origin)
    }

    private fun cancelSetup() {
        frame.removeViewAt(frame.childCount - 1)
        web?.visibility = android.view.View.VISIBLE
    }

    private fun setup() {
        val previous = forgeOrigin()
        web?.visibility = android.view.View.GONE
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(26), dp(68), dp(26), dp(28))
        }
        val amber = 0xffffd167.toInt()
        fun label(value: String, size: Float, ink: Int) = TextView(this).apply {
            text = value
            textSize = size
            setTextColor(ink)
            setPadding(0, dp(6), 0, dp(10))
            column.addView(this)
        }
        label("F O R G E", 15f, amber)
        label(if (previous == null) "Connect to Forge" else "Change server", 30f, Color.WHITE)
        label(if (previous == null) "Enter your Forge server address. Once connected, you can log workouts offline."
            else "Sync before switching. Local workouts stay with their server. Switching disconnects Health Connect.", 16f, Color.LTGRAY)
        val address = EditText(this).apply {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
            hint = "https://forge.example.com"
            setText(previous.orEmpty())
            setSingleLine()
            setTextColor(Color.WHITE)
            column.addView(this, -1, dp(64))
        }
        val submit = Button(this).apply {
            text = "Connect"
            isAllCaps = false
            setTextColor(Color.BLACK)
            background = GradientDrawable().apply { cornerRadius = dp(28).toFloat(); setColor(amber) }
            column.addView(this, LinearLayout.LayoutParams(-1, dp(56)).apply { topMargin = dp(20) })
        }
        val status = label("", 15f, amber)
        if (previous != null) column.addView(Button(this).apply {
            text = "Cancel"
            setOnClickListener { cancelSetup() }
        })
        frame.addView(ScrollView(this).apply { addView(column) })
        submit.setOnClickListener {
            val input = address.text.toString()
            submit.isEnabled = false
            status.text = "Checking connection…"
            thread {
                val origin = runCatching { serverOrigin(input).also(::checkServer) }.getOrNull()
                runOnUiThread {
                    if (isDestroyed || !submit.isAttachedToWindow) return@runOnUiThread
                    submit.isEnabled = true
                    if (origin == null) {
                        status.text = "Couldn’t reach Forge. Check the HTTPS address and connection."
                    } else {
                        if (previous != null && previous != origin) pauseSync(disconnect = true)
                        getSharedPreferences("forge", Context.MODE_PRIVATE).edit().putString("origin", origin).apply()
                        showForge(origin)
                    }
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun showForge(origin: String) {
        port?.close()
        frame.removeAllViews()
        web?.destroy()
        val browser = WebView(this)
        web = browser
        frame.addView(browser)
        browser.setBackgroundColor(Color.rgb(11, 11, 12))
        browser.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        browser.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, req: WebResourceRequest): Boolean {
                if (!req.isForMainFrame) return true
                if (req.url.toString().startsWith("$origin/") && !req.url.path.orEmpty().startsWith("/api/")) return false
                if (req.hasGesture() && req.url.scheme in listOf("https","http")) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, req.url)) }
                }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, req: WebResourceRequest): WebResourceResponse? {
                val url = req.url.toString()
                val file = bundledFile(origin, url, req.isForMainFrame)
                if (file == null) return null
                val stream = runCatching { assets.open(file) }.getOrNull()
                    ?: return WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(byteArrayOf()))
                val type = when (file.substringAfterLast('.')) {
                    "html" -> "text/html"
                    "js" -> "text/javascript"
                    "css" -> "text/css"
                    "woff2" -> "font/woff2"
                    "svg" -> "image/svg+xml"
                    "png" -> "image/png"
                    else -> "application/octet-stream"
                }
                val headers = mapOf("Cache-Control" to "no-store", "Content-Security-Policy" to
                    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' blob: data: https:; connect-src 'self'; media-src 'self' blob: data:; base-uri 'none'; form-action 'none'")
                return WebResourceResponse(type, null, 200, "OK", headers, stream)
            }

            override fun onPageFinished(view: WebView, url: String) {
                if (view !== web || !url.startsWith("$origin/")) return
                port?.close()
                val channel = view.createWebMessageChannel()
                port = channel[0]
                channel[0].setWebMessageCallback(object : WebMessagePort.WebMessageCallback() {
                    override fun onMessage(source: WebMessagePort, message: WebMessage) {
                        if (source !== port || view !== web) return
                        val data = message.data ?: return
                        when {
                            data == "health" -> startActivity(Intent(this@MainActivity, HealthActivity::class.java))
                            data == "server" && view.isShown -> setup()
                            data.startsWith("export:") && export == null -> {
                                export = data.removePrefix("export:")
                                startActivityForResult(Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                                    type = "application/json"
                                    addCategory(Intent.CATEGORY_OPENABLE)
                                    putExtra(Intent.EXTRA_TITLE, "forge-export.json")
                                }, 2)
                            }
                        }
                    }
                })
                view.postWebMessage(WebMessage("forge-native", arrayOf(channel[1])), Uri.parse(origin))
            }
        }
        browser.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
                picker?.onReceiveValue(null)
                picker = callback
                startActivityForResult(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = if (params.acceptTypes.any { it.startsWith("image/") }) "image/*" else "application/json"
                }, 1)
                return true
            }
        }
        browser.loadUrl("$origin/")
    }

    @Deprecated("Platform activity result callback")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        val uri = data?.data?.takeIf { resultCode == RESULT_OK && it.scheme == "content" }
        if (requestCode == 1) {
            picker?.onReceiveValue(uri?.let { arrayOf(it) })
            picker = null
        } else if (requestCode == 2) {
            val json = export ?: return
            export = null
            if (uri == null) return
            thread {
                val ok = runCatching { checkNotNull(contentResolver.openOutputStream(uri)).use { it.write(json.toByteArray()) } }.isSuccess
                runOnUiThread { Toast.makeText(this, if (ok) "Export saved" else "Export failed", Toast.LENGTH_SHORT).show() }
            }
        }
    }

    private val syncListener = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "importLast") port?.postMessage(WebMessage("health-imported"))
    }

    override fun onResume() {
        super.onResume()
        web?.onResume()
        link.registerOnSharedPreferenceChangeListener(syncListener)
        resumeSync()
    }
    override fun onPause() { leaveForeground(); web?.onPause(); super.onPause() }
    override fun onDestroy() {
        link.unregisterOnSharedPreferenceChangeListener(syncListener)
        port?.close()
        frame.removeAllViews()
        web?.destroy()
        web = null
        super.onDestroy()
    }
}

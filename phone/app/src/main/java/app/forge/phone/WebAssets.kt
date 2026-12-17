package app.forge.phone

// WebView loads React from the APK at the chosen HTTPS origin. Relative API calls
// then use normal HTTPS, and IndexedDB stays isolated per server.
fun bundledFile(origin: String, url: String, mainFrame: Boolean): String? {
    if (!url.startsWith("$origin/")) return null
    if (mainFrame) return "index.html"
    val path = url.removePrefix("$origin/").substringBefore('?').substringBefore('#')
    if (path.startsWith("api/")) return null
    if (path.contains("..") || path.contains('%') || path.contains('\\')) return "missing"
    return path
}

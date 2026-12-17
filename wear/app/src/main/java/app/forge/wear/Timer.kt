package app.forge.wear

/** Keep the last observed server deadline so a poll cannot undo a local edit. */
data class Timer(val end: Long = 0, val observed: Long = 0, val mirrored: Boolean = false) {
    fun start(deadline: Long) = copy(end = deadline, mirrored = false)

    fun sync(deadline: Long?, now: Long): Timer {
        val incoming = deadline?.takeIf { it > now } ?: 0L
        if (incoming == observed) return this
        if (end > now && !mirrored) return copy(observed = incoming)
        return Timer(incoming, incoming, incoming != 0L)
    }
}

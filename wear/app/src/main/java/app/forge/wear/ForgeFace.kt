package app.forge.wear

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.text.TextUtils
import android.util.TypedValue
import android.view.Gravity
import android.widget.*

const val AMBER = 0xffffd167.toInt()
const val SLATE = 0xff25292e.toInt()
const val GRAY = 0xffadb3ba.toInt()

fun Context.dp(value: Int) = (value * resources.displayMetrics.density).toInt()

fun Context.watchBody() = LinearLayout(this).apply {
    orientation = LinearLayout.VERTICAL
    gravity = Gravity.CENTER
    setBackgroundColor(Color.BLACK)
    isFocusableInTouchMode = true
}

// Keep the active face in the first viewport. More actions scroll below the dial.
class ForgeFace(context: Context) : LinearLayout(context) {
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE
        strokeCap = Paint.Cap.ROUND
        strokeWidth = context.dp(5).toFloat()
    }

    var progress = 0f
        set(value) {
            field = value.coerceIn(0f, 1f)
            invalidate()
        }

    init {
        orientation = VERTICAL
        gravity = Gravity.CENTER
        minimumHeight = context.resources.displayMetrics.heightPixels
        setWillNotDraw(false)
    }

    override fun onDraw(canvas: Canvas) {
        super.onDraw(canvas)
        val radius = minOf(width, height) / 2f - context.dp(6)
        canvas.save()
        canvas.translate(width / 2f, height / 2f)
        stroke.color = 0xff33383d.toInt()
        canvas.drawCircle(0f, 0f, radius, stroke)
        stroke.color = AMBER
        canvas.drawArc(-radius, -radius, radius, radius, -90f, progress * 360, false, stroke)
        canvas.restore()
    }
}

fun LinearLayout.face(fraction: Float = 0f) = ForgeFace(context).also {
    it.progress = fraction
    addView(it, LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
}

fun LinearLayout.label(title: String, size: Float = 13f, color: Int = Color.WHITE, bold: Boolean = false) =
    TextView(context).also {
        it.text = title
        it.gravity = Gravity.CENTER
        it.setTextColor(color)
        it.textSize = size
        it.includeFontPadding = false
        it.maxWidth = resources.displayMetrics.widthPixels * 4 / 5
        if (bold) it.typeface = Typeface.DEFAULT_BOLD
        addView(it)
    }

fun TextView.fit(min: Int, max: Int) {
    maxLines = 1
    ellipsize = TextUtils.TruncateAt.END
    setAutoSizeTextTypeUniformWithConfiguration(min, max, 1, TypedValue.COMPLEX_UNIT_SP)
}

fun LinearLayout.row() = LinearLayout(context).also {
    it.gravity = Gravity.CENTER
    addView(it)
}

fun Context.pill(color: Int) = GradientDrawable().apply {
    cornerRadius = dp(24).toFloat()
    setColor(color)
}

fun LinearLayout.button(title: String, width: Int = 114, primary: Boolean = true, action: Button.() -> Unit) =
    Button(context).also {
        it.text = title
        it.isAllCaps = false
        it.typeface = Typeface.DEFAULT_BOLD
        it.textSize = 14f
        it.setPadding(0, 0, 0, 0)
        it.setTextColor(if (primary) Color.BLACK else Color.WHITE)
        it.background = RippleDrawable(ColorStateList.valueOf(0x44ffffff), context.pill(if (primary) AMBER else SLATE), null)
        it.setOnClickListener { _ -> it.action() }
        addView(it, LinearLayout.LayoutParams(context.dp(width), context.dp(40)).apply {
            setMargins(context.dp(2), context.dp(2), context.dp(2), context.dp(2))
        })
    }

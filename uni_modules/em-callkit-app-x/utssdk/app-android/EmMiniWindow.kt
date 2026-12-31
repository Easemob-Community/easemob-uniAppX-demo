package uts.sdk.modules.emCallkitAppX

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.BitmapFactory
import android.util.Base64
import android.widget.ImageView
import android.widget.LinearLayout
import android.graphics.Color
import android.graphics.SurfaceTexture
import android.graphics.PixelFormat
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.provider.Settings
import android.view.*
import android.widget.FrameLayout
import android.widget.TextView
import org.json.JSONObject
import kotlin.math.abs

/** Main thread only. The session owns the engine. This window only leases a remote canvas. */
internal object EmMiniWindow {
    private var current: Card? = null

    fun command(context: Context, raw: String, canvas: (View?, String) -> Boolean, emit: (String) -> Unit) {
        val data = runCatching { JSONObject(raw) }.getOrNull() ?: return
        val id = data.getString("surface")
        val op = data.getString("op")
        val seq = data.getInt("seq")
        fun reply(type: String) = emit(JSONObject().put("surface", id).put("seq", seq).put("type", type).toString())
        val previous = current
        if (op == "close") {
            if (previous?.id == id && seq > previous.sequence) reset()
            return
        }
        if (op == "settings") {
            try {
                context.startActivity(Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + context.packageName)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
            } catch (_: Exception) { reply("failed") }
            return
        }
        if (op == "prepare") {
            try {
                if (Build.VERSION.SDK_INT < 26) return reply("unsupported")
                val permissions = context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PERMISSIONS).requestedPermissions
                if (permissions?.contains("android.permission.SYSTEM_ALERT_WINDOW") != true) return reply("unsupported")
                if (!Settings.canDrawOverlays(context)) return reply("permission")
                if (previous != null) return reply("failed")
                val card = Card(context.applicationContext, id, canvas, emit)
                current = card
                card.attach(data)
                reply("ready")
            } catch (_: Exception) {
                if (current?.id == id) reset()
                reply("failed")
            }
            return
        }
        if (previous == null || previous.id != id || seq <= previous.sequence) return
        previous.sequence = seq
        if (op == "release") {
            reply(if (previous.bind(0)) "released" else "release-failed")
        } else if (op == "update") {
            try { previous.update(data) } catch (_: Exception) { previous.fail() }
        }
    }

    fun reset() {
        val old = current
        current = null
        old?.dispose()
    }

    // Keep Agora's SurfaceTexture listener intact. Observe only the first buffer
    // posted to this particular TextureView, never a channel-wide decode event.
    private class Film(context: Context, val first: (Film) -> Unit) : TextureView(context) {
        private var delegate: SurfaceTextureListener? = null
        private var pending = true
        init {
            isOpaque = false
            alpha = 0.01f
            super.setSurfaceTextureListener(object : SurfaceTextureListener {
                override fun onSurfaceTextureAvailable(s: SurfaceTexture, w: Int, h: Int) {
                    delegate?.onSurfaceTextureAvailable(s, w, h)
                }
                override fun onSurfaceTextureSizeChanged(s: SurfaceTexture, w: Int, h: Int) {
                    delegate?.onSurfaceTextureSizeChanged(s, w, h)
                }
                override fun onSurfaceTextureDestroyed(s: SurfaceTexture) =
                    delegate?.onSurfaceTextureDestroyed(s) ?: true
                override fun onSurfaceTextureUpdated(s: SurfaceTexture) {
                    delegate?.onSurfaceTextureUpdated(s)
                    if (pending) {
                        pending = false
                        first(this@Film)
                    }
                }
            })
        }
        override fun setSurfaceTextureListener(listener: SurfaceTextureListener?) {
            delegate = listener
        }
        override fun getSurfaceTextureListener() = delegate
    }

    private class Card(val context: Context, val id: String, val canvas: (View?, String) -> Boolean,
                       val emit: (String) -> Unit) : Runnable {
        private val wm = context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
        private val density = context.resources.displayMetrics.density
        private fun dp(value: Int) = (density * value).toInt()
        private val root = FrameLayout(context)
        private val label = TextView(context)
        private var icon: View = label
        private var video: Film? = null
        private val details = LinearLayout(context)
        private val status = TextView(context)
        private val mic = ImageView(context)
        private val camera = ImageView(context)
        private val cameraOff = ImageView(context)
        private val clock = TextView(context)
        private val params = WindowManager.LayoutParams(dp(100), dp(140),
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL or
                WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
            PixelFormat.TRANSLUCENT).apply { gravity = Gravity.TOP or Gravity.LEFT }
        var uid = 0
            private set
        private var drag = true
        private var snap = true
        private var start = 0L
        private var hint = ""
        private var downX = 0f
        private var downY = 0f
        private var left = 0
        private var top = 0
        private var moved = false
        var sequence = 0
        private fun event(type: String) {
            emit(JSONObject().put("type", type).put("surface", id).put("seq", sequence)
                .put("x", params.x / density).put("y", params.y / density).toString())
        }

        fun attach(data: JSONObject) {
            sequence = data.getInt("seq")
            root.background = GradientDrawable().apply { setColor(Color.rgb(32,38,52)); cornerRadius = dp(16).toFloat() }
            root.clipToOutline = true
            val icons = data.optJSONObject("miniIcons")
            val isVideo = data.optBoolean("video")
            fun decode(value: String) = runCatching {
                val bytes = Base64.decode(value, Base64.DEFAULT)
                val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
                val size = maxOf(options.outWidth, options.outHeight)
                if (size <= 0) return@runCatching null
                options.inJustDecodeBounds = false
                options.inSampleSize = 1
                while (size / options.inSampleSize > dp(80)) options.inSampleSize *= 2
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            }.getOrNull()
            val custom = data.optString("customIcon").takeIf { it.isNotEmpty() }?.let { decode(it) }
            if (isVideo && custom == null) {
                root.addView(label)
                label.gravity = Gravity.CENTER
                label.textSize = 26f
                label.setTextColor(Color.WHITE)
            } else {
                icon = ImageView(context).apply {
                    setImageBitmap(custom ?: decode(icons?.optString("voice").orEmpty()))
                    scaleType = ImageView.ScaleType.FIT_CENTER
                }
                val gravity = if (isVideo) Gravity.CENTER else Gravity.TOP or Gravity.CENTER_HORIZONTAL
                root.addView(icon, FrameLayout.LayoutParams(dp(40), dp(40), gravity).apply {
                    if (!isVideo) topMargin = dp(18)
                })
            }
            clock.gravity = Gravity.CENTER
            clock.textSize = 12f
            clock.setTextColor(Color.WHITE)
            clock.setBackgroundColor(0x88000000.toInt())
            root.addView(clock, FrameLayout.LayoutParams(-1, dp(23), Gravity.BOTTOM))
            details.gravity = Gravity.CENTER_VERTICAL
            details.background = GradientDrawable().apply {
                setColor(Color.argb(173, 20, 25, 36))
                cornerRadius = dp(6).toFloat()
            }
            status.setTextColor(Color.WHITE)
            status.setTextSize(android.util.TypedValue.COMPLEX_UNIT_DIP, 11f)
            status.includeFontPadding = false
            status.setSingleLine()
            status.setPadding(dp(3), 0, dp(3), 0)
            details.addView(status, LinearLayout.LayoutParams(-2, -2))
            for ((name, image) in listOf("microphone-off" to mic, "video" to camera, "video-off" to cameraOff)) {
                if (!isVideo && image !== mic) continue
                val bytes = Base64.decode(icons?.optString(name).orEmpty(), Base64.DEFAULT)
                image.setImageBitmap(BitmapFactory.decodeByteArray(bytes, 0, bytes.size))
                image.scaleType = ImageView.ScaleType.FIT_CENTER
                details.addView(image, LinearLayout.LayoutParams(dp(15), dp(15)))
            }
            root.addView(details, FrameLayout.LayoutParams(-2, dp(15), Gravity.TOP or Gravity.RIGHT).apply {
                topMargin = dp(3)
                rightMargin = dp(4)
            })
            root.setOnClickListener { event("restore") }
            root.setOnTouchListener { _, e ->
                when (e.actionMasked) {
                    MotionEvent.ACTION_DOWN -> {
                        downX = e.rawX; downY = e.rawY; left = params.x; top = params.y; moved = false
                    }
                    MotionEvent.ACTION_MOVE -> {
                        val dx = (e.rawX - downX).toInt()
                        val dy = (e.rawY - downY).toInt()
                        if (abs(dx) + abs(dy) > dp(6)) moved = true
                        if (drag && moved) place(left + dx, top + dy, false)
                    }
                    MotionEvent.ACTION_UP -> if (!moved) root.performClick() else if (drag) {
                        place(params.x, params.y, snap)
                        event("move")
                    }
                }
                true
            }
            size(data)
            val pos = data.optJSONObject("position")
            place(pos?.optInt("x")?.let { dp(it) } ?: if (data.optBoolean("left")) 0 else 100000,
                pos?.optInt("y")?.let { dp(it) } ?: dp(32), false)
            update(data)
            wm.addView(root, params)
            root.post(this)
        }

        private fun size(data: JSONObject) {
            params.width = dp(if (data.optBoolean("video")) 100 else 84)
            params.height = dp(if (data.optBoolean("video")) 140 else 88)
        }

        private fun place(x: Int, y: Int, edge: Boolean) {
            val metrics = context.resources.displayMetrics
            val right = (metrics.widthPixels - params.width - dp(12)).coerceAtLeast(dp(12))
            val bottom = (metrics.heightPixels - params.height - dp(72)).coerceAtLeast(dp(8))
            val nx = if (edge) (if (x < right / 2) dp(12) else right) else x.coerceIn(dp(12), right)
            val ny = y.coerceIn(dp(8), bottom)
            if (params.x == nx && params.y == ny) return
            params.x = nx; params.y = ny
            if (root.parent != null) try { wm.updateViewLayout(root, params) } catch (_: Exception) { fail() }
        }

        fun bind(next: Int): Boolean {
            if (next == uid) { video?.visibility = View.VISIBLE; return true }
            if (uid != 0 && !runCatching { canvas(null, uid.toString()) }.getOrDefault(false)) return false
            uid = 0
            icon.visibility = View.VISIBLE
            video?.let { root.removeView(it) }
            video = null
            if (next > 0) {
                val film = Film(context) { source ->
                    if (video === source && current === this) {
                        source.alpha = 1f
                        icon.visibility = View.INVISIBLE
                        event("firstFrame")
                    }
                }
                video = film
                root.addView(film, 1)
                if (!runCatching { canvas(film, next.toString()) }.getOrDefault(false)) {
                    root.removeView(film)
                    video = null
                    return false
                }
                uid = next
            }
            return true
        }

        fun update(data: JSONObject) {
            drag = data.optBoolean("draggable", true)
            snap = data.optBoolean("snap", true)
            root.contentDescription = data.optString("restore")
            val bg = runCatching { Color.parseColor(data.getString("background")) }.getOrDefault(Color.DKGRAY)
            (root.background as GradientDrawable).setColor(bg)
            label.setTextColor(if (data.optBoolean("light")) Color.DKGRAY else Color.WHITE)
            label.text = data.optString("icon")
            status.text = data.optString("status")
            status.visibility = if (status.text.isEmpty()) View.GONE else View.VISIBLE
            val videoCall = data.optBoolean("video")
            val disabled = data.optBoolean("cameraOff")
            mic.visibility = if (data.optBoolean("muted")) View.VISIBLE else View.GONE
            camera.visibility = if (videoCall && !disabled) View.VISIBLE else View.GONE
            cameraOff.visibility = if (videoCall && disabled) View.VISIBLE else View.GONE
            details.visibility = if (status.text.isEmpty() && mic.visibility == View.GONE && !videoCall) View.GONE else View.VISIBLE
            start = data.optLong("startedAt")
            hint = data.optString("hint")
            tick()
            if (!bind(data.optInt("uid"))) {
                video?.visibility = View.INVISIBLE
                icon.visibility = View.VISIBLE
                event("video-error")
            }
        }

        private fun tick() {
            val t = ((System.currentTimeMillis() - start) / 1000).coerceAtLeast(0)
            clock.text = if (hint.isNotEmpty()) hint else "%02d:%02d".format(t / 60, t % 60)
        }

        override fun run() {
            if (current !== this) return
            if (!root.isAttachedToWindow || !Settings.canDrawOverlays(context)) return fail()
            tick()
            place(params.x, params.y, false)
            if (current === this) root.postDelayed(this, 500)
        }

        fun fail() {
            if (current !== this) return
            reset()
            event("failed")
        }

        fun dispose() {
            root.removeCallbacks(this)
            // Finish cleanup before a successor can bind the same UID.
            if (!bind(0) && !bind(0)) android.util.Log.w("EmMiniWindow", "Canvas detach failed on close")
            root.visibility = View.GONE
            runCatching { wm.removeViewImmediate(root) }
        }
    }
}

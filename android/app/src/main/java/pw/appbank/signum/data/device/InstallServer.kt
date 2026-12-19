package pw.appbank.signum.data.device

import android.graphics.Bitmap
import android.graphics.Color
import pw.appbank.signum.data.api.DiagEvent
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.apple.Plist
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.net.InetAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicReference

/**
 * Wi-Fi сервер установки: Signum поднимает локальный HTTP-сервер и раздаёт
 * страницу, OTA-manifest и IPA. Сам факт скачивания не подтверждает установку.
 */
class InstallServer {
    data class Serving(
        val ipa: File,
        val title: String,
        val bundleId: String,
        val version: String,
        val port: Int,
        val url: String,
        val startedAt: Long = System.currentTimeMillis(),
    ) {
        val manifestUrl: String get() = "$url/manifest.plist"
        val installUrl: String
            get() = "itms-services://?action=install-manifest&url=" +
                URLEncoder.encode(manifestUrl, "UTF-8")
    }

    private val serving = AtomicReference<Serving?>(null)
    private var serverSocket: ServerSocket? = null
    private val connections = java.util.concurrent.ConcurrentHashMap.newKeySet<Socket>()

    val current: Serving? get() = serving.get()

    @Synchronized
    fun start(ipa: File, title: String, bundleId: String, version: String): Serving {
        check(current == null) { "Сначала завершите предыдущую передачу по Wi-Fi, затем повторите задачу." }
        check(ipa.isFile && ipa.length() > 0) { "Файл IPA недоступен. Выберите его заново." }
        check(bundleId.isNotBlank()) { "Не удалось определить приложение в IPA. Выберите другой файл." }
        val ip = bestLanIp()
            ?: error("Android не подключён к Wi-Fi (локальный IP не найден). Подключитесь к одной сети с iPhone.")
        val ss = ServerSocket(0, 8, InetAddress.getByName(ip))
        val s = Serving(ipa, title.ifBlank { "Приложение" }, bundleId, version, ss.localPort,
            "http://$ip:${ss.localPort}/${java.util.UUID.randomUUID()}")
        serverSocket = ss
        serving.set(s)
        DiagLog.event(DiagEvent.WIFI_READY)
        Thread({ acceptLoop(ss, s) }, "signum-install-server").start()
        return s
    }

    @Synchronized
    fun stop() {
        if (serving.getAndSet(null) != null) DiagLog.event(DiagEvent.WIFI_STOPPED)
        runCatching { serverSocket?.close() }
        serverSocket = null
        connections.forEach { socket -> runCatching { socket.close() } }
    }

    private fun acceptLoop(ss: ServerSocket, session: Serving) {
        val slots = java.util.concurrent.Semaphore(6)
        while (true) {
            val client = try {
                ss.accept()
            } catch (e: java.io.IOException) {
                return // сервер остановлен
            }
            if (!slots.tryAcquire()) {
                runCatching { client.close() }
                continue
            }
            connections.add(client)
            Thread({
                try {
                    if (serving.get() === session) handle(client, session)
                    else runCatching { client.close() }
                } finally {
                    connections.remove(client)
                    slots.release()
                }
            }, "signum-install-conn").start()
        }
    }

    private fun handle(socket: Socket, session: Serving) {
        try {
            socket.soTimeout = 15_000
            val out = socket.getOutputStream().buffered()
            serve(socket.getInputStream().buffered(), out, session) { serving.get() === session }
            out.flush()
        } catch (e: java.io.IOException) {
            if (serving.get() === session) DiagLog.event(DiagEvent.WIFI_INTERRUPTED)
        } finally {
            runCatching { socket.close() }
        }
    }

    internal fun serve(input: InputStream, out: OutputStream, s: Serving, active: () -> Boolean = { true }) {
        var remaining = 16_384
        fun line(): String? {
            val text = StringBuilder()
            while (remaining-- > 0) {
                val b = input.read()
                if (b < 0) return null
                if (b == 10) return text.toString().trimEnd('\r')
                text.append(b.toChar())
            }
            return null
        }
        val request = line()?.split(' ', limit = 3) ?: return
        if (request.size != 3 || request[0] !in listOf("GET", "HEAD") || !request[2].startsWith("HTTP/")) return
        val headOnly = request[0] == "HEAD"
        var range: String? = null
        while (true) {
            val header = line() ?: return
            if (header.isEmpty()) break
            if (header.substringBefore(':').equals("Range", true)) range = header.substringAfter(':').trim()
        }
        if (!active()) return
        val uri = java.net.URI(s.url)
        val prefix = uri.rawPath
        val origin = "${uri.scheme}://${uri.rawAuthority}"
        val path = request[1].substringBefore('?')
        val target = if (path.startsWith("$origin/")) path.removePrefix(origin) else path
        when (target) {
            prefix, "$prefix/", "$prefix/index.html" -> {
                DiagLog.event(DiagEvent.WIFI_PAGE)
                servePage(out, s, headOnly)
            }
            "$prefix/manifest.plist" -> {
                DiagLog.event(DiagEvent.WIFI_MANIFEST)
                serveManifest(out, s, headOnly)
            }
            "$prefix/qr.png" -> respond(out, 200, "image/png", qrPngBytes(s.url), headOnly)
            "$prefix/app.ipa" -> serveIpa(out, s, range, headOnly, active)
            "/favicon.ico" -> respond(out, 204, "image/x-icon", ByteArray(0), headOnly)
            else -> {
                // Never reveal a valid session URL to somebody who only has the port.
                DiagLog.event(DiagEvent.WIFI_WRONG_LINK)
                val help = """<!doctype html><html lang="ru"><meta charset="utf-8">
                    <meta name="viewport" content="width=device-width, initial-scale=1">
                    <title>Signum · Откройте QR-код</title>
                    <body style="background:#090d17;color:#eef1f8;font:17px/1.5 system-ui;max-width:28em;margin:12vh auto;padding:24px">
                    <b style="color:#a4caff">Signum</b><h2>Откройте ссылку целиком</h2>
                    <p>Адрес неполный или сеанс закончился. На Android откройте «Передача IPA по Wi-Fi» и отсканируйте новый QR-код камерой iPhone.</p>
                    <p>Если копируете ссылку вручную, сохраните всё после номера порта. Оба устройства должны быть в одной сети Wi-Fi.</p></body></html>""".trimIndent()
                respond(out, if (target == "/" || target == "/index.html") 200 else 404,
                    "text/html; charset=utf-8", help.toByteArray(), headOnly)
            }
        }
    }

    private fun servePage(out: OutputStream, s: Serving, headOnly: Boolean) {
        val bytes = s.ipa.length()
        val size = when {
            bytes < 1024 -> "$bytes Б"
            bytes < 1_048_576 -> "${bytes / 1024} КБ"
            else -> String.format(java.util.Locale.forLanguageTag("ru"), "%.1f МБ", bytes / 1_048_576.0)
        }
        val html = landingPage(
            title = escapeHtml(s.title),
            version = escapeHtml(s.version),
            size = size,
            qrDataUri = qrPngDataUri(s.url),
            installUrl = escapeHtml(s.installUrl),
            pageUrl = s.url,
        )
        respond(out, 200, "text/html; charset=utf-8", html.toByteArray(Charsets.UTF_8), headOnly)
    }

    private fun serveManifest(out: OutputStream, s: Serving, headOnly: Boolean) {
        val root = Plist.dict(
            "items" to listOf(
                mapOf(
                    "assets" to listOf(
                        mapOf(
                            "kind" to "software-package",
                            "url" to "${s.url}/app.ipa",
                        ),
                    ),
                    "metadata" to mapOf(
                        "bundle-identifier" to s.bundleId,
                        "bundle-version" to s.version,
                        "kind" to "software",
                        "title" to s.title,
                    ),
                ),
            ),
        )
        respond(out, 200, "application/xml", Plist.xml(root), headOnly)
    }

    private fun serveIpa(out: OutputStream, s: Serving, rangeHeader: String?, headOnly: Boolean, active: () -> Boolean) {
        val len = s.ipa.length()
        val partial = rangeHeader != null && !headOnly
        val range = if (rangeHeader == null || headOnly) 0L until len else {
            val match = Regex("bytes=([0-9]*)-([0-9]*)", RegexOption.IGNORE_CASE).matchEntire(rangeHeader)
            val start = match?.groupValues?.get(1)
            val end = match?.groupValues?.get(2)
            when {
                start == null || end == null -> LongRange.EMPTY
                start.isEmpty() -> (len - (end.toLongOrNull() ?: 0)).coerceAtLeast(0) until len
                else -> (start.toLongOrNull() ?: len)..minOf(len - 1, if (end.isEmpty()) len - 1 else end.toLongOrNull() ?: -1)
            }
        }
        if (range.isEmpty()) {
            respond(out, 416, "text/plain", ByteArray(0), headOnly, "Content-Range: bytes */$len\r\n")
            return
        }
        val bodyLen = range.last - range.first + 1
        val head = buildString {
            append("HTTP/1.1 ${if (partial) "206 Partial Content" else "200 OK"}\r\n")
            append("Content-Type: application/octet-stream\r\n")
            append("Content-Length: $bodyLen\r\n")
            if (partial) append("Content-Range: bytes ${range.first}-${range.last}/$len\r\n")
            append("Accept-Ranges: bytes\r\n")
            append("Cache-Control: no-store\r\n")
            append("Connection: close\r\n\r\n")
        }
        out.write(head.toByteArray(Charsets.ISO_8859_1))
        if (headOnly) return
        DiagLog.event(if (partial) DiagEvent.WIFI_IPA_RANGE else DiagEvent.WIFI_IPA_GET)
        s.ipa.inputStream().use { fs ->
            fs.channel.position(range.first)
            val buf = ByteArray(64 * 1024)
            var left = bodyLen
            while (left > 0 && active()) {
                val want = minOf(buf.size.toLong(), left).toInt()
                val n = fs.read(buf, 0, want)
                if (n <= 0) throw java.io.EOFException("Файл IPA изменился при передаче")
                out.write(buf, 0, n)
                left -= n
            }
            if (left == 0L) {
                out.flush()
                DiagLog.event(DiagEvent.WIFI_IPA_SENT)
            }
        }
    }

    private fun respond(out: OutputStream, status: Int, contentType: String, body: ByteArray, headOnly: Boolean, extra: String = "") {
        val reason = when (status) {
            200 -> "OK"
            204 -> "No Content"
            206 -> "Partial Content"
            404 -> "Not Found"
            416 -> "Range Not Satisfiable"
            503 -> "Service Unavailable"
            else -> "Status"
        }
        val head = buildString {
            append("HTTP/1.1 $status $reason\r\n")
            append("Content-Type: $contentType\r\n")
            append("Content-Length: ${body.size}\r\n")
            append("Cache-Control: no-store\r\n")
            if (extra.isNotEmpty()) append(extra)
            append("Connection: close\r\n\r\n")
        }
        out.write(head.toByteArray(Charsets.ISO_8859_1))
        if (!headOnly) out.write(body)
    }

    private fun qrPngBytes(text: String): ByteArray {
        val hints = mapOf(EncodeHintType.MARGIN to 1, EncodeHintType.CHARACTER_SET to "UTF-8")
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, 512, 512, hints)
        val pixels = IntArray(matrix.width * matrix.height) { p ->
            if (matrix[p % matrix.width, p / matrix.width]) Color.BLACK else Color.WHITE
        }
        val bmp = Bitmap.createBitmap(pixels, matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
        val bos = ByteArrayOutputStream()
        try { bmp.compress(Bitmap.CompressFormat.PNG, 100, bos) } finally { bmp.recycle() }
        return bos.toByteArray()
    }

    private fun qrPngDataUri(text: String): String {
        val png = qrPngBytes(text)
        return "data:image/png;base64," + android.util.Base64.encodeToString(png, android.util.Base64.NO_WRAP)
    }

    private fun escapeHtml(s: String): String =
        s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;")

    private fun bestLanIp(): String? {
        val candidates = mutableListOf<String>()
        runCatching {
            NetworkInterface.getNetworkInterfaces().toList().sortedByDescending { it.name.startsWith("wlan") }.forEach { ni ->
                if (!ni.isUp || ni.isLoopback) return@forEach
                ni.inetAddresses.toList().forEach { addr ->
                    if (addr is java.net.Inet4Address && addr.isSiteLocalAddress) {
                        candidates += addr.hostAddress ?: return@forEach
                    }
                }
            }
        }
        return candidates.firstOrNull()
    }

    private fun landingPage(
        title: String,
        version: String,
        size: String,
        qrDataUri: String,
        installUrl: String,
        pageUrl: String,
    ): String = """
<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Signum · Установка</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif;
    min-height: 100vh;
    background: #0a0d14;
    background-image:
      radial-gradient(60% 50% at 15% 0%, rgba(64,120,255,.22), transparent 70%),
      radial-gradient(50% 40% at 90% 100%, rgba(120,64,255,.18), transparent 70%);
    color: #eef1f8;
    display: flex; align-items: center; justify-content: center;
    padding: 28px 18px;
  }
  .card {
    width: 100%; max-width: 420px;
    background: rgba(20, 25, 38, .82);
    border: 1px solid rgba(255,255,255,.09);
    border-radius: 26px;
    padding: 30px 26px 26px;
    box-shadow: 0 24px 80px rgba(0,0,0,.55);
    backdrop-filter: blur(14px);
  }
  .brand { display: flex; align-items: center; gap: 8px; justify-content: center; margin-bottom: 22px; }
  .brand .dot {
    width: 10px; height: 10px; border-radius: 50%;
    background: linear-gradient(135deg, #4f8cff, #9a6bff);
    box-shadow: 0 0 12px rgba(79,140,255,.8);
  }
  .brand span { font-size: 13px; letter-spacing: .3em; text-transform: uppercase; color: #8b93a7; }
  .app-icon {
    width: 84px; height: 84px; margin: 0 auto 16px;
    border-radius: 22px;
    background: linear-gradient(135deg, #4f8cff 0%, #9a6bff 100%);
    display: flex; align-items: center; justify-content: center;
    font-size: 34px; font-weight: 700; color: #fff;
    box-shadow: 0 10px 34px rgba(79,140,255,.45);
  }
  h1 { font-size: 22px; text-align: center; font-weight: 700; }
  .meta { text-align: center; color: #8b93a7; font-size: 14px; margin-top: 6px; }
  .meta b { color: #c6cdde; font-weight: 500; }
  .install {
    display: block; width: 100%; margin: 24px 0 10px;
    padding: 17px 0; border: 0; border-radius: 16px;
    font-size: 17px; font-weight: 600; text-decoration: none; text-align: center;
    color: #fff;
    background: linear-gradient(135deg, #3d7bff, #8b5bff);
    box-shadow: 0 12px 34px rgba(61,123,255,.38);
    transition: transform .12s ease, box-shadow .12s ease;
  }
  .install:active { transform: scale(.975); box-shadow: 0 6px 18px rgba(61,123,255,.30); }
  .qr-wrap { text-align: center; margin: 22px 0 8px; }
  .qr-wrap img {
    width: 190px; height: 190px;
    border-radius: 18px;
    background: #fff; padding: 9px;
    box-shadow: 0 8px 28px rgba(0,0,0,.4);
  }
  .qr-hint { text-align: center; font-size: 12.5px; color: #737b90; line-height: 1.55; }
  .link {
    margin-top: 16px; padding: 12px 14px;
    background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.07);
    border-radius: 12px; font-size: 13px; color: #aab3c8;
    text-align: center; word-break: break-all;
  }
  .save { display: block; text-align: center; color: #a4caff; padding: 12px; font-size: 15px; }
  .foot { margin-top: 18px; text-align: center; font-size: 13px; color: #aab3c8; line-height: 1.6; }
</style>
</head>
<body>
  <div class="card">
    <div class="brand"><div class="dot"></div><span>Signum</span></div>
    <div class="app-icon">${title.take(1).uppercase()}</div>
    <h1>$title</h1>
    <div class="meta">версия <b>$version</b> · <b>$size</b></div>
    <a class="install" href="$installUrl">Установить на iPhone</a>
    <a class="save" href="$pageUrl/app.ipa" download="app.ipa">Скачать файл IPA</a>
    <p class="foot">Если iOS требует HTTPS или отклоняет установку по ссылке, подключите iPhone к Signum по USB.</p>
    <div class="qr-wrap"><img src="$qrDataUri" alt="QR"></div>
    <div class="qr-hint">Наведите камеру iPhone на код,<br>или откройте ссылку в Safari на этом телефоне</div>
    <div class="link">$pageUrl</div>
    <div class="foot">Телефон и устройство с Signum должны быть<br>в одной Wi-Fi сети. Не закрывайте Signum до конца установки.</div>
  </div>
</body>
</html>
"""
}

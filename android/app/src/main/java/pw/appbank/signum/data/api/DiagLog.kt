package pw.appbank.signum.data.api

import android.content.Context
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import pw.appbank.signum.data.models.API_BASES
import pw.appbank.signum.data.models.APP_BUILD
import pw.appbank.signum.data.models.APP_VERSION
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.util.concurrent.Executors
import java.util.concurrent.FutureTask
import java.util.concurrent.TimeUnit

/** Из произвольного текста в журнал можно перенести только заранее известное событие. */
internal enum class DiagEvent {
    SESSION_START, CRASH, ENGINE_START, CACHE_WRITE_FAILED, UPDATE_RETRY, UPDATE_DOWNLOADED,
    OPEN_APP, OPEN_RESULT, DOWNLOAD_SELECTED, DEVICE_TRUST, DEVICE_APPS, ACCOUNT_SWITCH, SIGN_OUT,
    STORE_AUTH, STORE_SEARCH, STORE_PURCHASE, STORE_PURCHASES, STORE_VERSIONS, STORE_METADATA, STORE_DOWNLOAD,
    HTTP_OK, HTTP_REDIRECT, HTTP_UNAUTHORIZED, HTTP_FORBIDDEN, HTTP_NOT_FOUND, HTTP_RATE_LIMITED,
    HTTP_CLIENT_ERROR, HTTP_SERVER_ERROR, HTTP_FAILED, HTTP_SLOW, HTTP_RETRY,
    KEYRING_ITEM_MISSING, KEYRING_DECRYPT_FAILED, NOT_LOGGED_IN, PASSWORD_TOKEN_EXPIRED,
    SAP_SIGNER_FAILED, ANISETTE_UNAVAILABLE, BAD_PASSWORD, NOT_PURCHASED, STOREFRONT_MISMATCH,
    DEVICE_NOT_FOUND, DEVICE_TRUST_FAILED, APP_VERIFICATION_FAILED, NETWORK_TIMEOUT,
    NETWORK_UNREACHABLE, SEARCH_FAILED, PLIST_INVALID, UNCLASSIFIED,
    INSTALL_API_INTERNAL, INSTALL_DEVICE_FULL, INSTALL_INCOMPATIBLE, INSTALL_PACKAGE_INVALID,
    INSTALL_SUBMITTED, INSTALL_CONFIRMED, INSTALL_IX46_APP_STORE, INSTALL_IX46_AIRTRAFFIC, INSTALL_IX46,
    INSTALL_STORE_SIGN_IN, STORE_NO_FILE, STORE_LOGIN_NEEDED, OFFER_NO_ID, OFFER_INSTALL, OFFER_EXPORT,
    DELIVERY_PICKER, DELIVERY_USB, DELIVERY_WIFI, DELIVERY_CANCELLED, WIFI_READY, WIFI_PAGE, WIFI_MANIFEST,
    WIFI_WRONG_LINK, WIFI_IPA_GET, WIFI_IPA_RANGE, WIFI_IPA_SENT, WIFI_INTERRUPTED, WIFI_STOPPED,
    WIFI_DEVICE_ENABLED, WIFI_DEVICE_CONNECT, WIFI_DEVICE_VERIFIED, WIFI_DEVICE_LOST, WIFI_TO_DEVICE,
    LOCAL_STORAGE_FULL, INSTALL_UNCONFIRMED, STORE_RATE_LIMITED, STORE_UNAVAILABLE,
    PAIR_VALIDATED, PAIR_TLS_ALERT, USB_PERMISSION_FAILED, USB_HANDSHAKE;

    companion object {
        fun http(code: Int): DiagEvent = when (code) {
            in 200..299 -> HTTP_OK
            in 300..399 -> HTTP_REDIRECT
            401 -> HTTP_UNAUTHORIZED
            403 -> HTTP_FORBIDDEN
            404 -> HTTP_NOT_FOUND
            429 -> HTTP_RATE_LIMITED
            in 400..499 -> HTTP_CLIENT_ERROR
            in 500..599 -> HTTP_SERVER_ERROR
            else -> HTTP_FAILED
        }
    }
}

internal object DiagFilter {
    private val codes = DiagEvent.entries.map { it.name }.toSet()
    private const val JOB = "(install|export|sign)"
    private const val PHASE = "(run|auth|download|verify|export|device|sign|install|shared|done)"
    private val phase = Regex("$JOB phase=$PHASE")
    private val elapsed = Regex("[0-9]{1,12}")
    private val failed = Regex("$JOB failed phase=$PHASE cause=" +
        "(IllegalStateException|IllegalArgumentException|IOException|SocketTimeoutException|TimeoutException|UsbResetException|IpatoolException|OutOfMemoryError)")
    private val install = Regex("stage=(Install|CreatingStagingDirectory|ExtractingPackage|InspectingPackage|" +
        "PreflightingApplication|VerifyingApplication|CreatingContainer|InstallingEmbeddedProfile|InstallingApplication|" +
        "PostflightingApplication|SandboxingApplication|GeneratingApplicationMap|Complete) " +
        "error=(APIInternalError|NotEnoughSpace|InsufficientStorage|DeviceOSVersionTooLow|IncompatibleOSVersion|" +
        "MissingDeviceCapabilities|IncorrectArchitecture|PackageExtractionFailed|PackageInspectionFailed|" +
        "MissingBundleExecutable|InvalidInfoPlist|ApplicationVerificationFailed|InvalidSignature|DeviceLocked|" +
        "InstallProhibited|InstallDenied|ApplicationAlreadyInstalled|BundleIDConflict|MismatchedApplicationIdentifierEntitlement)")

    // Проверяем и при восстановлении: в старых версиях файл содержал URL и произвольный текст.
    fun allowed(event: String): Boolean = event.length <= 128 && (event in codes || phase.matches(event) ||
        failed.matches(event) || install.matches(event))

    fun note(tag: String, message: String): String? {
        if (tag == "queue") {
            if (failed.matches(message)) return message
            if (!elapsed.matches(message.substringAfter(" elapsedMs=", ""))) return null
            return message.substringBefore(" elapsedMs=").takeIf(phase::matches)
        }
        if (tag == "install") return message.takeIf(install::matches)
        return when (tag) {
            "ipatool" -> when (message) {
                "запуск: auth" -> DiagEvent.STORE_AUTH
                "запуск: search" -> DiagEvent.STORE_SEARCH
                "запуск: purchase" -> DiagEvent.STORE_PURCHASE
                "запуск: list-purchases" -> DiagEvent.STORE_PURCHASES
                "запуск: list-versions" -> DiagEvent.STORE_VERSIONS
                "запуск: get-version-metadata" -> DiagEvent.STORE_METADATA
                "запуск: download" -> DiagEvent.STORE_DOWNLOAD
                else -> null
            }
            "engine" -> DiagEvent.ENGINE_START.takeIf { message.startsWith("App Store: ipatool-cpp ") }
            "catalog" -> DiagEvent.CACHE_WRITE_FAILED.takeIf { message.startsWith("cache write failed:") }
            "app" -> when {
                message.startsWith("обновление скачано:") -> DiagEvent.UPDATE_DOWNLOADED
                message.startsWith("обновление:") -> DiagEvent.UPDATE_RETRY
                message == "смена Apple ID" -> DiagEvent.ACCOUNT_SWITCH
                else -> null
            }
            "ui" -> when {
                message.startsWith("открыл приложение — ") -> DiagEvent.OPEN_APP
                message.startsWith("открыл результат App Store — ") -> DiagEvent.OPEN_RESULT
                message.startsWith("нажал «Скачать отмеченные» — ") -> DiagEvent.DOWNLOAD_SELECTED
                message == "нажал «Выйти из Apple ID»" -> DiagEvent.SIGN_OUT
                message == "нажал «Доверять»" -> DiagEvent.DEVICE_TRUST
                message == "запросил список приложений на iPhone" -> DiagEvent.DEVICE_APPS
                else -> null
            }
            else -> null
        }?.name
    }

    private val tagPadding = Regex(" {1,16}(?=:)")

    fun logcat(line: String): DiagEvent? = when (line.replaceFirst(tagPadding, "")) {
        "I/SignumPair: ValidatePair ok" -> DiagEvent.PAIR_VALIDATED
        "E/SignumPair: tls alert cause" -> DiagEvent.PAIR_TLS_ALERT
        "E/SignumUsb: requestPermission" -> DiagEvent.USB_PERMISSION_FAILED
        "I/SignumMux: handshake mux-v1", "I/SignumMux: handshake mux-v2" -> DiagEvent.USB_HANDSHAKE
        else -> null
    }
}

/** Две независимые записи в одном файле. Все операции выполняются под DiagLog.lock. */
internal class DiagJournal(private val file: File) {
    private companion object {
        const val MAX_BYTES = 192_000
    }

    private val auto = StringBuilder()
    private val manual = StringBuilder()

    init {
        if (file.isFile) {
            file.forEachLine { line ->
                val target = when {
                    line.startsWith("[auto] ") -> auto
                    line.startsWith("[manual] ") -> manual
                    else -> return@forEachLine
                }
                if (target.length < MAX_BYTES && DiagFilter.allowed(line.substringAfter("] "))) target.appendLine(line)
            }
            // Все допустимые строки — ASCII. Переписываем только старый или оборванный файл.
            if (file.length() != (auto.length + manual.length).toLong()) replace(auto.toString(), manual.toString())
        }
    }

    fun append(automatic: Boolean, event: String) {
        val target = if (automatic) auto else manual
        if (target.length >= MAX_BYTES || !DiagFilter.allowed(event)) return
        val line = if (automatic) "[auto] $event\n" else "[manual] $event\n"
        file.appendText(line)
        target.append(line)
    }

    fun snapshot(automatic: Boolean): String = (if (automatic) auto else manual).toString()

    // HTTP 200 бывает и при ignored=true. Подтверждение относится только к отправленному префиксу.
    fun confirm(automatic: Boolean, sent: String, response: String): Boolean {
        val reply = runCatching { Json.parseToJsonElement(response).jsonObject }.getOrNull() ?: return false
        if (reply["ok"] != JsonPrimitive(true) || reply["delivered"] != JsonPrimitive(true) ||
            reply["ignored"] == JsonPrimitive(true)) return false
        val target = if (automatic) auto else manual
        if (sent.isEmpty() || !target.startsWith(sent)) return false
        val remaining = target.substring(sent.length)
        if (automatic) replace(remaining, manual.toString()) else replace(auto.toString(), remaining)
        target.delete(0, sent.length)
        return true
    }

    fun clear(autoOnly: Boolean) {
        if (auto.isEmpty() && (autoOnly || manual.isEmpty())) return
        replace("", if (autoOnly) manual.toString() else "")
        auto.clear()
        if (!autoOnly) manual.clear()
    }

    private fun replace(first: String, second: String) {
        val temp = File(file.parentFile, "${file.name}.tmp")
        temp.writeText(first + second)
        Files.move(temp.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
    }
}

object DiagLog {
    private const val PREF = "diag_recording"
    private const val PREF_AUTO = "diag_auto"
    private val lock = Any()
    private var app: Context? = null
    private var journal: DiagJournal? = null
    @Volatile private var manual = false
    @Volatile private var automatic: Upload? = null
    private var recording = Upload(false)
    private val worker by lazy {
        Executors.newSingleThreadExecutor { Thread(it, "signum-diag-send").apply { isDaemon = true } }
    }

    // Смена экземпляра отзывает и уже запущенный запрос, и задания, ожидающие отправки.
    private class Upload(val auto: Boolean) {
        var call: Call? = null
        fun current(): Boolean = this === (if (auto) automatic else recording)
    }

    fun init(context: Context) {
        synchronized(lock) {
            if (app != null) return
            app = context.applicationContext
            manual = prefs()?.getBoolean(PREF, false) == true
            journal = runCatching { DiagJournal(File(context.filesDir, "support-session.log")) }.getOrNull()
            if (!autoEnabled()) runCatching { journal?.clear(autoOnly = true) }
            if (!manual && autoEnabled()) {
                automatic = Upload(true)
                val previous = journal?.snapshot(true).orEmpty()
                if (previous.isNotEmpty()) schedule(previous)
            }
            val previous = Thread.getDefaultUncaughtExceptionHandler()
            Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
                try { event(DiagEvent.CRASH) } finally { previous?.uncaughtException(thread, throwable) }
            }
            event(DiagEvent.SESSION_START)
        }
    }

    private fun prefs() = app?.getSharedPreferences("signum", Context.MODE_PRIVATE)
    fun autoEnabled(): Boolean = prefs()?.getBoolean(PREF_AUTO, true) ?: false

    // У экрана настроек отдельный переключатель ручной записи.
    fun isActive(): Boolean = manual
    internal fun isRecording(): Boolean = manual || automatic != null

    fun setAutoEnabled(on: Boolean) {
        synchronized(lock) {
            prefs()?.edit()?.putBoolean(PREF_AUTO, on)?.apply()
            if (!on) {
                automatic?.call?.cancel()
                automatic = null
                runCatching { journal?.clear(autoOnly = true) }
            } else if (!manual && automatic == null) {
                automatic = Upload(true)
                event(DiagEvent.SESSION_START)
            }
        }
    }

    fun start() = synchronized(lock) {
        automatic?.call?.cancel()
        automatic = null
        manual = true
        prefs()?.edit()?.putBoolean(PREF, true)?.apply()
        event(DiagEvent.SESSION_START)
    }

    fun stop() = synchronized(lock) {
        manual = false
        prefs()?.edit()?.putBoolean(PREF, false)?.apply()
        if (autoEnabled()) automatic = Upload(true)
    }

    fun clear() {
        synchronized(lock) {
            automatic?.call?.cancel()
            recording.call?.cancel()
            if (automatic != null) automatic = Upload(true)
            recording = Upload(false)
            runCatching { journal?.clear(autoOnly = false) }
        }
    }

    fun note(tag: String, message: String) {
        if (!isRecording()) return
        DiagFilter.note(tag, message)?.let(::append)
    }

    internal fun event(event: DiagEvent) = append(event.name)

    private fun append(event: String) {
        synchronized(lock) {
            if (!isRecording()) return
            runCatching { journal?.append(!manual, event) }
        }
    }

    fun sendOnExit() = synchronized(lock) { schedule() }

    private fun schedule(previous: String? = null) {
        val upload = automatic ?: return
        worker.execute { runCatching { send(upload, previous) } }
    }

    /** Только явная отправка с экрана настроек, в том числе после остановки записи. */
    fun send(): Boolean {
        check(send(synchronized(lock) { recording }, null)) { "Отправка отменена." }
        return true
    }

    private fun send(upload: Upload, previous: String?): Boolean {
        val log = synchronized(lock) {
            if (!upload.current()) return false
            previous ?: journal?.snapshot(upload.auto).orEmpty()
        }
        if (log.isEmpty()) {
            if (upload.auto) return false
            error("Запись пуста. Включите запись, повторите проблему и отправьте снова.")
        }
        // Logcat нового процесса не относится к восстановленному сеансу.
        val extra = if (previous == null && (upload.auto || manual)) captureLogcat() else ""
        val body = JSONObject()
            .put("kind", "support")
            .put("source", if (upload.auto) "auto-session" else "recording")
            .put("platform", "android")
            .put("version", APP_VERSION)
            .put("build", APP_BUILD)
            .put("log", log + extra)
            .toString()
        val client = Http.api.newBuilder().followRedirects(false).followSslRedirects(false).build()
        for (base in API_BASES) {
            val url = "${base.trimEnd('/')}/logs.php".toHttpUrlOrNull() ?: continue
            if (!url.isHttps || !Hx.isApiHost(url.host) || url.query != null) continue
            val req = Request.Builder()
                .url(url)
                .post(body.toRequestBody("application/json; charset=utf-8".toMediaType()))
                .header("Accept", "application/json")
                .build()
            val call = synchronized(lock) {
                if (!upload.current()) return false
                client.newCall(req).also { upload.call = it }
            }
            val reply = try {
                call.execute().use { resp ->
                    if (resp.isSuccessful) resp.peekBody(4096).string()
                    else if (resp.code >= 500) null
                    else error("Сервер не принял отчёт (${resp.code}).")
                }
            } catch (_: IOException) {
                null
            } finally {
                synchronized(lock) { upload.call = null }
            } ?: continue
            synchronized(lock) {
                if (!upload.current()) return false
                if (journal?.confirm(upload.auto, log, reply) == true) return true
            }
        }
        error("Не удалось отправить отчёт.")
    }

    private fun captureLogcat(): String {
        val process = runCatching {
            ProcessBuilder("logcat", "--pid=${android.os.Process.myPid()}", "-d", "-v", "tag", "-t", "96",
                "SignumPair:I", "SignumUsb:E", "SignumMux:I", "*:S").redirectErrorStream(true).start()
        }.getOrNull() ?: return ""
        // Читаем сразу: ожидание завершения перед чтением блокируется при заполнении pipe.
        val read = FutureTask<String> {
            process.inputStream.bufferedReader().useLines { lines ->
                lines.take(96).mapNotNull(DiagFilter::logcat).distinct().joinToString("") { "[logcat] $it\n" }
            }
        }
        return try {
            Thread(read, "signum-diag-reader").apply { isDaemon = true; start() }
            read.get(1, TimeUnit.SECONDS)
        } catch (_: InterruptedException) {
            Thread.currentThread().interrupt()
            ""
        } catch (_: Exception) {
            ""
        } finally {
            process.destroyForcibly()
            read.cancel(true)
        }
    }
}

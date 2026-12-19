package pw.appbank.signum.data.apple

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import java.net.URLEncoder

/**
 * Разбор вывода нативного движка ipatool-cpp (`libipatool.so`, патчи Signum
 * 0001–0010) и сборка его окружения.
 *
 * Здесь нет ничего от Android — только строки и JSON, чтобы всё проверялось
 * JVM-тестами (IpatoolOutputTest). Запуск процесса — в [IpatoolNativeEngine].
 *
 * Что пишет движок (main.cpp, `--format json`):
 *  - stdout: одна строка JSON на результат команды (`log_output`). У
 *    `purchase` перед ней ещё строка «Purchasing: …».
 *  - stderr: `PROGRESS:<0..100>` при загрузке без терминала, `Warning: …`,
 *    подсказка `Enter 2FA code: ` + перевод строки (IPATOOL_2FA_STDIN=1, патч
 *    0007) и текст ошибки; код выхода 1 при любой ошибке.
 */
object IpatoolOutput {

    private val json = Json

    // ── Ошибки ──────────────────────────────────────────────────────────────

    enum class Kind {
        NOT_LOGGED_IN, AUTH_CODE_REQUIRED, BAD_CREDENTIALS, LOGIN_FAILED, SESSION_EXPIRED,
        LICENSE_REQUIRED, PAID_APP, NETWORK, RATE_LIMITED, SERVER_ERROR, DOWNLOAD_FAILED,
        CRASH, TIMEOUT, NO_OUTPUT, UNAVAILABLE, UNKNOWN,
    }

    class IpatoolException(
        val kind: Kind,
        message: String,
        raw: String = "",
        val exitCode: Int? = null,
    ) : IllegalStateException(message) {
        internal val licenseReported = raw.equals("Purchase error: license already exists", true)
    }

    private val ansi = Regex("""\u001B\[[0-9;]*m""")
    private val status = Regex("""\b(?:http(?:/\d(?:\.\d)?)?(?: error| status(?: code)?)?|status(?: code)?)[ :=]+(429|5\d\d)\b""")

    /** Строки stderr, которые описывают ошибку, без прогресса и предупреждений. */
    fun errorLines(stderr: String): List<String> = stderr.lineSequence()
        .map { it.replace(ansi, "").trim() }
        .filter { it.isNotEmpty() }
        .filterNot { progress(it) != null }
        .filterNot { it.startsWith("Warning:", ignoreCase = true) }
        .filterNot { isTwoFactorPrompt(it) }
        .filterNot { it.startsWith("[DEBUG]") }
        .toList()

    /**
     * Отказ движка по коду выхода и stderr. Exit 1 — штатная ошибка команды;
     * любой другой ненулевой код (на Android 128+N — смерть от сигнала N,
     * например SIGSEGV в эмуляторе unicorn) — падение движка.
     */
    fun classify(exitCode: Int, stderr: String, submittedCode: Boolean = false): IpatoolException {
        val lines = errorLines(stderr)
        // Последняя строка не всегда самая содержательная: после «Error: you must
        // purchase» идут подсказки «Run: ipatool purchase …». Ищем по всем.
        val all = lines.joinToString("\n")
        val lower = all.lowercase()
        val main = lines.firstOrNull { line ->
            val l = line.lowercase()
            l.startsWith("error") || "error:" in l || l.startsWith("not logged in") || "failed" in l
        } ?: lines.lastOrNull().orEmpty()
        val raw = main.removePrefix("Error:").trim()
        fun ex(kind: Kind, text: String) =
            IpatoolException(kind, text, raw, exitCode)

        if (exitCode != 1 && exitCode != 0) {
            return ex(Kind.CRASH, "Нативный движок ipatool аварийно завершился (код $exitCode).")
        }
        val statuses = status.findAll(lower).map { it.groupValues[1] }.toSet()
        return when {
            "429" in statuses || "rate limited by apple" in lower || "too many requests" in lower ->
                ex(Kind.RATE_LIMITED, "Слишком много запросов к Apple. Повторите позже.")
            statuses.isNotEmpty() || "service unavailable" in lower || "bad gateway" in lower ->
                ex(Kind.SERVER_ERROR, "Сервис Apple временно недоступен. Повторите позже.")
            "not logged in" in lower ->
                ex(Kind.NOT_LOGGED_IN, "Войдите в Apple ID.")
            // Тихий перелогин (silent_relogin) просит код у stdin; канал закрыт —
            // «Re-login failed: 2FA code rejected» и затем «session expired».
            "sign in to the itunes store" in lower || "session expired" in lower || "re-login failed" in lower || "please run 'auth login' again" in lower ||
                "account file is" in lower || ("list-purchases failed" in lower && ("http 401" in lower || "http 403" in lower)) ->
                ex(Kind.SESSION_EXPIRED, "Сессия истекла. Войдите в Apple ID заново.")
            // Нет кода или Apple не принял введённый (вторая попытка тоже 2FA).
            "two-factor auth code" in lower || "2fa code" in lower || "verification code" in lower ||
                (submittedCode && "login error" in lower && ("incorrect" in lower || "badlogin" in lower || "status=200" in lower)) ->
                ex(Kind.AUTH_CODE_REQUIRED, "Проверьте шестизначный код Apple.")
            "you must purchase this app first" in lower || "license is required" in lower ->
                ex(Kind.LICENSE_REQUIRED, "Приложение не куплено на этом Apple ID: нужна лицензия.")
            "paid apps is not supported" in lower ->
                ex(Kind.PAID_APP, "Сначала купите приложение в App Store.")
            isNetwork(lower) ->
                ex(Kind.NETWORK, "Нет связи с Apple. Проверьте интернет и прокси.")
            "empty songlist" in lower ->
                ex(Kind.UNKNOWN, "App Store не вернул файл. Проверьте, есть ли приложение в покупках выбранного Apple ID, или выберите другую сборку.")
            "login error" in lower && isBadCredentials(lower) ->
                ex(Kind.BAD_CREDENTIALS, "Apple не принял Apple ID или пароль.")
            "login error" in lower || "login failed" in lower ->
                ex(Kind.LOGIN_FAILED, "Не удалось войти в Apple ID.")
            "no space left" in lower || "disk full" in lower || "not enough space" in lower ->
                ex(Kind.DOWNLOAD_FAILED, "На телефоне недостаточно места для IPA.")
            "download failed" in lower || "download error" in lower ->
                ex(Kind.DOWNLOAD_FAILED, "Не удалось скачать IPA. Проверьте сеть, свободное место и повторите попытку.")
            else ->
                ex(Kind.UNKNOWN, "Ошибка нативного движка ipatool.")
        }
    }

    private fun isNetwork(lower: String): Boolean = listOf(
        "couldn't resolve", "could not resolve", "resolve host", "failed to connect",
        "couldn't connect", "timeout was reached", "timed out", "connection reset",
        "ssl connect error", "ssl peer certificate", "server certificate", "proxy",
        "network is unreachable", "recv failure", "send failure", "bag request failed",
        "curl error",
    ).any { it in lower }

    private fun isBadCredentials(lower: String): Boolean = listOf(
        "password", "incorrect", "invalid apple id", "apple id or password",
        "disabled", "locked", "badlogin",
    ).any { it in lower }

    // ── stdout ──────────────────────────────────────────────────────────────

    fun lastJsonObject(stdout: String): JsonObject? {
        val text = stdout.replace(ansi, "").trim()
        val start = text.indexOf('{')
        if (start < 0) return null
        fun parse(value: String) = try {
            json.parseToJsonElement(value) as? JsonObject
        } catch (_: IllegalArgumentException) {
            null
        }
        return parse(text.substring(start)) ?: if ('\n' in text && text.substringBefore('\n').trimEnd().endsWith('}')) {
            parse(text.substringAfterLast('\n').trim())
        } else null
    }

    /** Результат команды или исключение: нет JSON или `success` не true. */
    fun result(stdout: String, stderr: String = ""): JsonObject {
        val obj = lastJsonObject(stdout)
            ?: throw IpatoolException(
                Kind.NO_OUTPUT,
                "Нативный движок не вернул результат.",
                errorLines(stderr).lastOrNull().orEmpty(),
                0,
            )
        if (obj.bool("success") != true) {
            throw IpatoolException(Kind.UNKNOWN, "Команда ipatool не выполнена.", exitCode = 0)
        }
        return obj
    }

    data class Account(val name: String, val email: String, val storefront: String)

    /** `auth login` и `auth info`: {"email","name","storefront","success"}. */
    fun account(stdout: String): Account {
        val o = result(stdout)
        val email = (o["email"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.trim()?.takeIf { it.isNotEmpty() }
            ?: throw IpatoolException(Kind.NO_OUTPUT, "Не удалось подтвердить Apple ID.")
        return Account(
            name = o.str("name").orEmpty(),
            email = email,
            storefront = o.str("storefront").orEmpty(),
        )
    }

    data class SearchApp(
        val id: String,
        val bundleId: String,
        val name: String,
        val version: String,
        val price: Double?,
    )

    /** `search`: {"count":N,"apps":[{"id","bundleID","name","version","price"}]}. */
    fun search(stdout: String): List<SearchApp> {
        // search и list-purchases в 1.3.8 не печатают success.
        val o = lastJsonObject(stdout) ?: throw IpatoolException(Kind.NO_OUTPUT, "Нет результата поиска.")
        if ("success" in o && o.bool("success") != true) throw IpatoolException(Kind.UNKNOWN, "Ошибка поиска.")
        val apps = o["apps"] as? JsonArray ?: throw IpatoolException(Kind.NO_OUTPUT, "Нет результата поиска.")
        return apps.mapNotNull { el ->
            val a = el as? JsonObject ?: return@mapNotNull null
            val id = a.str("id")?.takeIf { it.isNotEmpty() && it != "0" } ?: return@mapNotNull null
            SearchApp(
                id = id,
                bundleId = a.str("bundleID").orEmpty(),
                name = a.str("name").orEmpty(),
                version = a.str("version").orEmpty(),
                price = (a["price"] as? JsonPrimitive)?.doubleOrNull,
            )
        }
    }

    data class VersionList(val bundleId: String, val ids: List<String>)

    /** `list-versions`: {"bundleID","externalVersionIdentifiers":[…],"success"}. */
    fun versions(stdout: String): VersionList {
        val o = result(stdout)
        val ids = (o["externalVersionIdentifiers"] as? JsonArray).orEmpty()
            .mapNotNull { (it as? JsonPrimitive)?.contentOrNull?.trim()?.takeIf(String::isNotEmpty) }
            .distinct()
        return VersionList(o.str("bundleID").orEmpty(), ids)
    }

    /**
     * Сначала актуальная сборка, затем предыдущие. ipatool выводит только массив softwareVersionExternalIdentifiers
     * (по возрастанию — от старой к новой), отдельно актуальную сборку не печатает,
     * поэтому актуальной считаем последнюю.
     */
    fun latestFirst(ids: List<String>): List<String> =
        ids.asReversed()

    data class VersionMeta(
        val externalVersionId: String,
        val displayVersion: String,
        val releaseDate: String,
        val minimumOSVersion: String?,
        val supportedPlatforms: List<String>,
    )

    /** `get-version-metadata`: externalVersionID, displayVersion, releaseDate[, minimumOSVersion, supportedPlatforms]. */
    fun versionMetadata(stdout: String): VersionMeta {
        val o = result(stdout)
        return VersionMeta(
            externalVersionId = o.str("externalVersionID").orEmpty(),
            displayVersion = o.str("displayVersion").orEmpty(),
            releaseDate = o.str("releaseDate").orEmpty(),
            minimumOSVersion = o.str("minimumOSVersion")?.takeIf { it.isNotBlank() },
            supportedPlatforms = (o["supportedPlatforms"] as? JsonArray).orEmpty()
                .mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
        )
    }

    data class Download(val output: String, val purchased: Boolean)

    /** `download`: {"output","purchased","success"}. */
    fun download(stdout: String): Download {
        val o = result(stdout)
        val out = o.str("output")?.takeIf { it.isNotBlank() }
            ?: throw IpatoolException(Kind.NO_OUTPUT, "Не найден путь к IPA.", exitCode = 0)
        return Download(out, o.bool("purchased") == true)
    }

    // ── stderr ──────────────────────────────────────────────────────────────

    private val progressLine = Regex("""^PROGRESS:(\d{1,3})$""")

    /** `PROGRESS:<n>` → n (0..100), иначе null. */
    fun progress(line: String): Int? =
        progressLine.matchEntire(line.trim())?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(0, 100)

    /** Процент загрузки → шкала задачи Signum (35..69). */
    fun jobPercent(pct: Int): Float = (35f + pct.coerceIn(0, 100) * 34f / 100f).coerceIn(35f, 69f)

    /** Подсказка ввода кода 2FA (`auth login` с IPATOOL_2FA_STDIN=1). */
    fun isTwoFactorPrompt(line: String): Boolean =
        line.replace(ansi, "").trim().startsWith("Enter 2FA code")

    // ── Окружение ───────────────────────────────────────────────────────────

    /**
     * Адрес прокси для libcurl (переменные *_PROXY). SOCKS — с разрешением
     * имён на стороне прокси (socks5h/socks4a), как OkHttp с
     * InetSocketAddress.createUnresolved в ProxyConfig.
     */
    fun proxyUrl(kind: String, host: String, port: Int, user: String, password: String): String? {
        val h = host.trim()
        if (h.isEmpty() || port !in 1..65535) return null
        val scheme = when (kind.trim().lowercase()) {
            "socks4" -> "socks4a"
            "http", "https" -> "http"
            else -> "socks5h"
        }
        val auth = if (user.isNotEmpty()) {
            fun enc(s: String) = URLEncoder.encode(s, "UTF-8").replace("+", "%20")
            "${enc(user)}:${enc(password)}@"
        } else ""
        val hostPart = if (':' in h && !h.startsWith("[")) "[$h]" else h
        return "$scheme://$auth$hostPart:$port"
    }

    /**
     * Окружение процесса движка. HOME — каталог аккаунта (там `.ipatool/account`
     * и `.ipatool/cookies`); IPATOOL_MACHINE_ID — секрет установки для ключа
     * файла аккаунта; IPATOOL_DEVICE_MAC — GUID из store_guid.txt. Пароль сюда не
     * входит: он добавляется только для `auth login` (IPATOOL_PASSWORD).
     */
    fun environment(
        home: String,
        tmpDir: String,
        machineId: String,
        deviceId: String?,
        proxy: String?,
    ): Map<String, String> = buildMap {
        put("HOME", home)
        put("TMPDIR", tmpDir)
        put("IPATOOL_MACHINE_ID", machineId)
        deviceId?.filter { it.isLetterOrDigit() }?.takeIf { it.length == 12 }?.let { put("IPATOOL_DEVICE_MAC", it) }
        if (proxy != null) {
            // libcurl читает http_proxy только строчными, остальные — в обоих видах.
            for (k in listOf("https_proxy", "HTTPS_PROXY", "http_proxy", "all_proxy", "ALL_PROXY")) put(k, proxy)
        }
    }

    /** Переменные, которые движок не должен унаследовать от процесса Signum. */
    val inheritedToDrop = listOf(
        "https_proxy", "HTTPS_PROXY", "http_proxy", "HTTP_PROXY", "all_proxy", "ALL_PROXY",
        "no_proxy", "NO_PROXY", "IPATOOL_PASSWORD", "IPATOOL_2FA_STDIN", "IPATOOL_NO_PIN",
        "IPATOOL_STOP_FILE", "IPATOOL_DEVICE_MAC", "IPATOOL_DOWNLOAD_KIB",
    )

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
}

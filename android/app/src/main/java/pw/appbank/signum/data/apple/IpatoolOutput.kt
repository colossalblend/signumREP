package pw.appbank.signum.data.apple

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import java.net.URLEncoder

/**
 * Разбор вывода нативного движка ipatool-cpp (`libipatool.so`, патчи Signum
 * 0001–0008) и сборка его окружения.
 *
 * Здесь нет ничего от Android — только строки и JSON, чтобы всё проверялось
 * JVM-тестами (IpatoolOutputTest). Запуск процесса — в [IpatoolNativeEngine].
 *
 * Что пишет движок (main.cpp, `--format json`):
 *  - stdout: одна строка JSON на результат команды (`log_output`). У
 *    `purchase` перед ней ещё строка «Purchasing: …», поэтому берём последнюю
 *    строку-объект, а не весь вывод.
 *  - stderr: `PROGRESS:<0..100>` при загрузке без терминала, `Warning: …`,
 *    подсказка `Enter 2FA code: ` + перевод строки (IPATOOL_2FA_STDIN=1, патч
 *    0007) и текст ошибки; код выхода 1 при любой ошибке.
 */
object IpatoolOutput {

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    // ── Ошибки ──────────────────────────────────────────────────────────────

    /**
     * Вид отказа движка. [fallback] — можно ли повторить операцию на
     * Kotlin-клиенте: да, если виноват сам движок, сеть или его собственная
     * сессия; нет, если ответ Apple по существу (неверный пароль, нужна
     * лицензия, платное приложение) — Kotlin получит тот же ответ, а лишний
     * вход с неверным паролем только приблизит блокировку Apple ID.
     */
    enum class Kind(val fallback: Boolean) {
        NOT_LOGGED_IN(true),
        AUTH_CODE_REQUIRED(false),
        BAD_CREDENTIALS(false),
        LOGIN_FAILED(true),
        SESSION_EXPIRED(true),
        LICENSE_REQUIRED(false),
        PAID_APP(false),
        NETWORK(true),
        DOWNLOAD_FAILED(true),
        CRASH(true),
        TIMEOUT(true),
        NO_OUTPUT(true),
        UNAVAILABLE(true),
        UNKNOWN(true),
    }

    class IpatoolException(
        val kind: Kind,
        message: String,
        /** Последняя строка ошибки движка как есть — для журнала. */
        val raw: String = "",
        val exitCode: Int? = null,
    ) : IllegalStateException(message) {
        val fallbackToKotlin: Boolean get() = kind.fallback
    }

    private val ansi = Regex("""\u001B\[[0-9;]*m""")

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
    fun classify(exitCode: Int, stderr: String): IpatoolException {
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
            IpatoolException(kind, if (raw.isEmpty()) text else "$text (ipatool: $raw)", raw, exitCode)

        if (exitCode != 1 && exitCode != 0) {
            return ex(Kind.CRASH, "Нативный движок ipatool аварийно завершился (код $exitCode).")
        }
        return when {
            "not logged in" in lower ->
                ex(Kind.NOT_LOGGED_IN, "Нативный движок не вошёл в этот Apple ID.")
            // Тихий перелогин (silent_relogin) просит код у stdin; канал закрыт —
            // «Re-login failed: 2FA code rejected» и затем «session expired».
            "session expired" in lower || "re-login failed" in lower ->
                ex(Kind.SESSION_EXPIRED, "Сессия App Store нативного движка устарела. Войдите в Apple ID заново.")
            // Нет кода или Apple не принял введённый (вторая попытка тоже 2FA).
            "two-factor auth code required" in lower ->
                ex(Kind.AUTH_CODE_REQUIRED, "Введите 6-значный код 2FA с доверенного устройства Apple.")
            "you must purchase this app first" in lower || "license is required" in lower ->
                ex(Kind.LICENSE_REQUIRED, "Приложение не куплено на этом Apple ID: нужна лицензия.")
            "paid apps is not supported" in lower ->
                ex(Kind.PAID_APP, "Платное приложение нельзя купить из Signum: купите его в App Store на iPhone, затем скачайте здесь.")
            isNetwork(lower) ->
                ex(Kind.NETWORK, "Нативный движок не смог связаться с Apple. Проверьте интернет и прокси.")
            "login error" in lower && isBadCredentials(lower) ->
                ex(Kind.BAD_CREDENTIALS, "Apple не принял Apple ID или пароль.")
            "login error" in lower || "login failed" in lower ->
                ex(Kind.LOGIN_FAILED, "Вход через нативный движок не удался.")
            "download failed" in lower || "download error" in lower ->
                ex(Kind.DOWNLOAD_FAILED, "Нативный движок не смог скачать IPA.")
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

    /** Последняя строка stdout, которая разбирается как JSON-объект. */
    fun lastJsonObject(stdout: String): JsonObject? = stdout.lineSequence()
        .map { it.replace(ansi, "").trim() }
        .filter { it.startsWith("{") && it.endsWith("}") }
        .toList()
        .asReversed()
        .firstNotNullOfOrNull { line -> runCatching { json.parseToJsonElement(line).jsonObject }.getOrNull() }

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
            throw IpatoolException(Kind.UNKNOWN, "Нативный движок сообщил о неудаче.", obj.toString(), 0)
        }
        return obj
    }

    data class Account(val name: String, val email: String, val storefront: String)

    /** `auth login` и `auth info`: {"email","name","storefront","success"}. */
    fun account(stdout: String): Account {
        val o = result(stdout)
        return Account(
            name = o.str("name").orEmpty(),
            email = o.str("email").orEmpty(),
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
        val o = result(stdout)
        val apps = o["apps"] as? JsonArray ?: return emptyList()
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
     * Порядок как у Kotlin-клиента: актуальная сборка первой, затем остальные в
     * порядке Apple. ipatool выводит только массив softwareVersionExternalIdentifiers
     * (по возрастанию — от старой к новой), отдельно актуальную сборку не печатает,
     * поэтому актуальной считаем последнюю.
     */
    fun latestFirst(ids: List<String>): List<String> =
        if (ids.size < 2) ids else listOf(ids.last()) + ids.dropLast(1)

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
            ?: throw IpatoolException(Kind.NO_OUTPUT, "Нативный движок не сообщил, куда сохранил IPA.", o.toString(), 0)
        return Download(out, o.bool("purchased") == true)
    }

    // ── stderr ──────────────────────────────────────────────────────────────

    private val progressLine = Regex("""^PROGRESS:(\d{1,3})$""")

    /** `PROGRESS:<n>` → n (0..100), иначе null. */
    fun progress(line: String): Int? =
        progressLine.matchEntire(line.trim())?.groupValues?.get(1)?.toIntOrNull()?.coerceIn(0, 100)

    /** Процент загрузки → шкала задачи Signum (35..69, как у Kotlin-загрузки). */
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
     * файла аккаунта; IPATOOL_DEVICE_MAC — тот же GUID, что у Kotlin-клиента
     * (store_guid.txt), чтобы Apple видела одно устройство. Пароль сюда не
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
    )

    private fun JsonObject.str(key: String): String? = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.bool(key: String): Boolean? = (this[key] as? JsonPrimitive)?.booleanOrNull
}

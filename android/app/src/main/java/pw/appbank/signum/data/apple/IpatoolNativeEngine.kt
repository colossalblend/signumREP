package pw.appbank.signum.data.apple

import android.util.Log
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.apple.IpatoolOutput.IpatoolException
import pw.appbank.signum.data.apple.IpatoolOutput.Kind
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.data.signing.IpaTweaks
import java.util.zip.ZipFile
import pw.appbank.signum.data.settings.SettingsStore
import pw.appbank.signum.data.models.AppSettings
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.ScheduledThreadPoolExecutor
import java.util.concurrent.atomic.AtomicReference
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** Host-dependent bits of the command runner. Tests use an isolated temporary directory. */
internal interface IpatoolHost {
    fun nativeLibDir(): String
    fun filesDir(): File
    fun cacheDir(): File
    fun load(): AppSettings
    fun knownEmails(): List<String>
    fun ipatoolMachineId(): String
    fun log(message: String)
}

/**
 * Нативный движок App Store: ipatool-cpp 1.3.8 + патчи Signum 0001–0010,
 * собранный NDK (патч 0007) и лежащий в APK как исполняемый файл
 * `lib/<ABI>/libipatool.so`. Запускается через applicationInfo.nativeLibraryDir
 * (useLegacyPackaging → файл распакован
 * и исполним).
 *
 * Каждый Apple ID — свой HOME (filesDir/ipatool/<хэш почты>): в нём
 * `.ipatool/account` (AES-GCM, ключ из IPATOOL_MACHINE_ID) и `.ipatool/cookies`.
 * У ipatool один аккаунт на HOME, а в Signum их несколько.
 *
 * Вход с 2FA идёт в одном процессе: `auth login` с IPATOOL_2FA_STDIN=1 пишет
 * в stderr «Enter 2FA code:» и ждёт код в stdin. Первый вызов [login]
 * возвращает [LoginOutcome.NeedsCode] и оставляет процесс ждать; второй
 * пишет код в его stdin. Если процесс уже завершился (истёк срок, Signum
 * перезапущен), код передаётся вторым процессом через `--auth-code`.
 */
class IpatoolNativeEngine internal constructor(
    private val settings: IpatoolHost,
    /** GUID устройства (store_guid.txt), «AA.BB.CC.DD.EE.FF». */
    private val deviceId: () -> String?,
) {
    constructor(store: SettingsStore, deviceId: () -> String?) : this(object : IpatoolHost {
        override fun nativeLibDir() = store.nativeLibDir()
        override fun filesDir() = store.filesDir()
        override fun cacheDir() = store.cacheDir()
        override fun load() = store.load()
        override fun knownEmails() = store.knownEmails()
        override fun ipatoolMachineId() = store.ipatoolMachineId()
        override fun log(message: String) {
            Log.i(TAG, message)
            DiagLog.note("ipatool", message)
        }
    }, deviceId)

    sealed class LoginOutcome {
        data class Success(val account: IpatoolOutput.Account) : LoginOutcome()
        data object NeedsCode : LoginOutcome()
    }

    private class PendingLogin(val email: String, val run: Running, val passwordDigest: ByteArray) {
        var expiry: ScheduledFuture<*>? = null
    }

    private inline fun <T> locked(checkCancelled: () -> Unit = {}, block: () -> T): T {
        while (!lock.tryLock(200, TimeUnit.MILLISECONDS)) checkCancelled()
        try {
            checkCancelled()
            return block()
        } finally {
            lock.unlock()
        }
    }

    fun binary(): File? = File(settings.nativeLibDir(), BINARY).takeIf { it.isFile && it.length() > 0 }

    /** Есть ли движок в этой сборке (файл в nativeLibraryDir). */
    fun available(): Boolean = binary() != null

    fun homeFor(email: String): File {
        val key = MessageDigest.getInstance("SHA-256")
            .digest(email.trim().lowercase(Locale.US).toByteArray())
            .take(8).joinToString("") { "%02x".format(it) }
        return File(settings.filesDir(), "ipatool/$key")
    }

    /** Сохранён ли у движка вход для этого Apple ID. */
    fun hasSession(email: String?): Boolean =
        !email.isNullOrBlank() && File(homeFor(email), ".ipatool/account").let { it.isFile && it.length() > 0 }

    /** Забыть вход движка (файл аккаунта и куки) — выход и удаление Apple ID. */
    fun forget(email: String) = lock.withLock {
        if (pending.get()?.email.equals(email.trim(), true)) cancelPendingLogin()
        invalidateVersions(email)
        check(homeFor(email).deleteRecursively()) { "Не удалось удалить сессию Apple ID." }
    }

    private fun invalidateVersions(email: String) {
        versionCache.keys.removeAll { it.startsWith("${email.trim().lowercase(Locale.US)}:") }
    }

    // ── Вход ────────────────────────────────────────────────────────────────

    fun login(email: String, password: String, code: String?, checkCancelled: () -> Unit = {}): LoginOutcome = locked(checkCancelled) {
        val em = email.trim().lowercase(Locale.US)
        require(em.isNotEmpty() && !em.startsWith('-') && password.isNotBlank() && '\u0000' !in em && '\u0000' !in password) { "Проверьте Apple ID и пароль." }
        val digits = code?.filterNot(Char::isWhitespace)?.takeIf { it.isNotEmpty() }
        if (digits != null && (digits.length != 6 || digits.any { it !in '0'..'9' })) {
            throw IpatoolException(Kind.AUTH_CODE_REQUIRED, "Введите шестизначный код Apple.")
        }
        val digest = MessageDigest.getInstance("SHA-256").digest(password.toByteArray())
        val waiting = pending.get()?.takeIf {
            it.email == em && it.run.proc.isAlive && MessageDigest.isEqual(digest, it.passwordDigest)
        }
        if (waiting != null && digits == null) return@locked LoginOutcome.NeedsCode
        val run = if (waiting != null && pending.compareAndSet(waiting, null)) {
            waiting.expiry?.cancel(false)
            waiting.run
        } else {
            cancelPendingLogin()
            val args = mutableListOf("auth", "login", "-e", em)
            if (digits != null) args += listOf("--auth-code", digits)
            start(em, args, mapOf("IPATOOL_PASSWORD" to password, "IPATOOL_2FA_STDIN" to "1"))
        }
        var retained = false
        try {
            if (digits != null) {
                if (waiting?.run === run) run.sendLine(digits) else run.closeStdin()
            }
            val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(LOGIN_TIMEOUT_MS)
            while (!run.proc.waitFor(200, TimeUnit.MILLISECONDS)) {
                checkCancelled()
                if (digits == null && run.prompt) {
                    val p = PendingLogin(em, run, digest)
                    p.expiry = expiryTimer.schedule({
                        if (pending.compareAndSet(p, null)) p.run.kill()
                    }, PENDING_LOGIN_MS, TimeUnit.MILLISECONDS)
                    pending.set(p)
                    try {
                        checkCancelled()
                    } catch (t: Throwable) {
                        pending.compareAndSet(p, null)
                        p.expiry?.cancel(false)
                        throw t
                    }
                    retained = true
                    return@locked LoginOutcome.NeedsCode
                }
                if (System.nanoTime() - deadline >= 0) throw IpatoolException(Kind.TIMEOUT, "Время входа истекло.")
            }
            checkCancelled()
            val account = IpatoolOutput.account(run.result(digits != null))
            invalidateVersions(em)
            if (!sameAppleId(em, account.email)) {
                forget(em)
                throw IpatoolException(Kind.LOGIN_FAILED, "Сессия не соответствует Apple ID.")
            }
            val saved = IpatoolOutput.account(exec(em, listOf("auth", "info"), onTick = checkCancelled))
            if (!sameAppleId(account.email, saved.email)) {
                forget(em)
                throw IpatoolException(Kind.LOGIN_FAILED, "Сессия не соответствует Apple ID.")
            }
            LoginOutcome.Success(saved)
        } finally {
            if (!retained) run.kill()
        }
    }

    fun cancelPendingLogin() {
        val p = pending.getAndSet(null) ?: return
        p.expiry?.cancel(false)
        p.run.kill()
    }

    // ── Команды аккаунта ────────────────────────────────────────────────────

    fun accountInfo(email: String): IpatoolOutput.Account =
        checkedAccount(email) {}

    private fun checkedAccount(email: String, onTick: () -> Unit): IpatoolOutput.Account {
        val account = IpatoolOutput.account(exec(email, listOf("auth", "info"), onTick = onTick))
        if (!sameAppleId(email, account.email)) throw IpatoolException(Kind.NOT_LOGGED_IN, "Войдите в этот Apple ID заново.")
        return account
    }

    fun listPurchases(email: String): String =
        exec(email, listOf("list-purchases", "--all"), idleTimeoutMs = PURCHASES_TIMEOUT_MS, verifyOwner = true)

    fun search(email: String, term: String, limit: Int = 5): List<IpatoolOutput.SearchApp> {
        val q = term.trim()
        if (q.isEmpty()) return emptyList()
        require(!q.startsWith('-') && '\u0000' !in q) { "Проверьте поисковый запрос." }
        return IpatoolOutput.search(exec(email, listOf("search", q, "-l", limit.coerceIn(1, 200).toString())))
    }

    private fun verifySession(email: String, onTick: () -> Unit = {}) {
        check(settings.knownEmails().any { it.equals(email.trim(), true) } && hasSession(email)) { "Войдите в этот Apple ID заново" }
        checkedAccount(email, onTick)
    }

    enum class Purchase { ACQUIRED, OWNED }

    fun canReuseDownload(email: String, target: String, file: File, version: String? = null, checkCancelled: () -> Unit): Boolean {
        if (!file.isFile) return false
        locked(checkCancelled) { verifySession(email, checkCancelled) }
        checkCancelled()
        return try {
            matchesStoreIpa(file, email, target, version).also { matches ->
                if (matches) IpaTweaks.verify(file, checkCancelled)
            }
        } catch (_: Exception) {
            checkCancelled()
            // Повреждённую копию в кэше заменит новая загрузка.
            false
        }
    }

    fun purchase(email: String, adamId: String): Purchase = lock.withLock {
        val target = nativeTarget(adamId)
        verifySession(email)
        val result = try {
            IpatoolOutput.result(exec(email, listOf("purchase") + target))
            Purchase.ACQUIRED
        } catch (e: IpatoolException) {
            if (e.exitCode != 1 || !e.licenseReported) throw e
            // Движок также возвращает эту строку при HTTP 500.
            if (!confirmedLicense(exec(email, listOf("list-versions") + target), adamId)) throw e
            Purchase.OWNED
        }
        invalidateVersions(email)
        result
    }

    /** Сборки приложения, актуальная первой. Не куплено — пустой список. */
    fun listVersionIds(email: String, adamId: String, force: Boolean = false): List<String> = locked {
        val target = nativeTarget(adamId.trim())
        val key = "${email.trim().lowercase(Locale.US)}:${adamId.trim()}"
        if (!hasSession(email)) throw IpatoolException(Kind.NOT_LOGGED_IN, "Войдите в Apple ID.")
        if (!force) versionCache[key]?.let { (at, ids) ->
            if (System.nanoTime() - at in 0..TimeUnit.MILLISECONDS.toNanos(VERSION_TTL_MS)) return@locked ids.toList()
        }
        versionCache.remove(key)
        val ids = try {
            val versions = IpatoolOutput.versions(exec(email, listOf("list-versions") + target, verifyOwner = true))
            // Apple возвращает сборки от старой к новой. После актуальной нужна предыдущая, не первая.
            IpatoolOutput.latestFirst(versions.ids.filter { id -> id.all { it in '0'..'9' } && (id.toLongOrNull() ?: 0L) > 0L })
        } catch (e: IpatoolException) {
            if (e.kind != Kind.LICENSE_REQUIRED) throw e
            emptyList()
        }
        if (ids.isNotEmpty()) {
            if (versionCache.size >= 128) versionCache.remove(versionCache.keys.first())
            versionCache[key] = System.nanoTime() to ids.toList()
        }
        ids
    }

    fun versionMetadata(email: String, adamId: String, externalVersionId: String): IpatoolOutput.VersionMeta =
        IpatoolOutput.versionMetadata(
            exec(email, listOf("get-version-metadata") + nativeTarget(adamId.trim()) + versionArgs(externalVersionId)),
        )

    private fun versionArgs(value: String): List<String> {
        val id = value.trim()
        require(id.all { it in '0'..'9' } && (id.toLongOrNull() ?: 0) > 0) { "Проверьте идентификатор версии." }
        return listOf("--external-version-id", id)
    }

    fun revoke(email: String) = lock.withLock {
        try {
            exec(email, listOf("auth", "revoke"))
            Unit
        } finally {
            forget(email)
        }
    }

    /**
     * `download --purchase`: лицензия берётся только если её нет, sinf и
     * iTunesMetadata вшивает сам движок. Частичный файл — `<dest>.tmp` с
     * маркером `<dest>.tmp.resume` (патч 0006): внутри процесса движок сам
     * докачивает после обрыва, а если процесс всё же упал с сетевой ошибкой и
     * файл подрос, запускаем его ещё раз — он продолжит с того же места.
     */
    fun download(
        email: String,
        adamId: String,
        dest: File,
        externalVersionId: String?,
        checkCancelled: () -> Unit = {},
        verifyOwner: Boolean = false,
        allowPurchase: Boolean = true,
        onProgress: (Float, String) -> Unit,
    ): IpatoolOutput.Download {
        dest.parentFile?.mkdirs()
        val partial = File(dest.path + ".tmp")
        val args = mutableListOf("download")
        args += nativeTarget(adamId)
        args += listOf("-o", dest.absolutePath)
        externalVersionId?.trim()?.takeIf { it.isNotEmpty() && it != "latest" }?.let {
            args += versionArgs(it)
        }
        if (allowPurchase) args += "--purchase"
        var attempt = 0
        while (true) {
            val before = partial.length()
            checkCancelled()
            if (before > 0) onProgress(35f, "Докачиваем IPA… ${before / MB} МБ")
            else onProgress(22f, "Запрашиваем IPA…")
            try {
                val meter = DownloadMeter()
                val stdout = exec(email, args, idleTimeoutMs = DOWNLOAD_IDLE_MS, onTick = checkCancelled, verifyOwner = verifyOwner) { line, received, total ->
                    val pct = IpatoolOutput.progress(line) ?: return@exec
                    val have = received ?: partial.length().takeIf { it > 0 } ?: dest.length()
                    onProgress(IpatoolOutput.jobPercent(pct), meter.label(have, total, System.nanoTime()))
                }
                val result = IpatoolOutput.download(stdout)
                val out = File(result.output)
                if (out.absolutePath != dest.absolutePath || !dest.isFile || dest.length() < 1000) {
                    throw IpatoolException(Kind.NO_OUTPUT, "Не удалось сохранить IPA.", exitCode = 0)
                }
                if (verifyOwner) check(matchesStoreIpa(dest, email, adamId, externalVersionId)) {
                    "Скачанный IPA не соответствует выбранному приложению, сборке или Apple ID. Обновите список версий."
                }
                checkCancelled()
                onProgress(70f, "IPA скачан")
                return result
            } catch (e: IpatoolException) {
                // Отменили — не перезапускаем процесс ради докачки.
                checkCancelled()
                val grew = partial.length() > before
                val retriable = e.kind == Kind.NETWORK || e.kind == Kind.DOWNLOAD_FAILED || e.kind == Kind.TIMEOUT
                if (!retriable || !grew || attempt >= RESUME_RUNS) throw e
                attempt++
                note("download: ${e.kind}, частичный файл ${partial.length() / MB} МБ — повторный запуск $attempt/$RESUME_RUNS")
            }
        }
    }

    /** Частичные файлы движка рядом с [dest]. */
    fun dropPartials(dest: File) {
        for (suffix in listOf(".tmp", ".tmp.resume", ".pack")) runCatching { File(dest.path + suffix).delete() }
    }

    // ── Запуск процесса ─────────────────────────────────────────────────────

    private fun environment(email: String): Map<String, String> {
        val home = homeFor(email).apply { mkdirs() }
        val tmp = File(settings.cacheDir(), "ipatool-tmp").apply { mkdirs() }
        val s = settings.load()
        val proxy = if (s.proxyEnabled) {
            IpatoolOutput.proxyUrl(s.proxyKind, s.proxyHost, s.proxyPort, s.proxyUser, s.proxyPassword)
        } else null
        return IpatoolOutput.environment(
            home = home.absolutePath,
            tmpDir = tmp.absolutePath,
            machineId = settings.ipatoolMachineId(),
            deviceId = runCatching { deviceId() }.getOrNull(),
            proxy = proxy,
        )
    }

    private fun start(email: String, args: List<String>, extraEnv: Map<String, String> = emptyMap()): Running {
        val bin = binary()
            ?: throw IpatoolException(Kind.UNAVAILABLE, "В этой сборке Signum нет нативного движка ipatool.")
        if (!bin.canExecute()) throw IpatoolException(Kind.UNAVAILABLE, "Запуск ipatool недоступен.")
        val env = environment(email)
        val pb = ProcessBuilder(listOf(bin.absolutePath, "--format", "json") + args)
            .directory(File(env.getValue("HOME")))
        pb.environment().apply {
            IpatoolOutput.inheritedToDrop.forEach { remove(it) }
            putAll(env)
            putAll(extraEnv)
        }
        note("запуск: ${args.first()}")
        val proc = try {
            pb.start()
        } catch (_: IOException) {
            throw IpatoolException(Kind.UNAVAILABLE, "Не удалось запустить ipatool.")
        }
        return try {
            Running(proc)
        } catch (t: Throwable) {
            proc.destroyForcibly()
            throw t
        }
    }

    /**
     * Выполнить команду и вернуть stdout. stdin закрыт сразу: если сессия
     * устарела, тихий перелогин ipatool попросит код 2FA и получит EOF —
     * команда завершится ошибкой «session expired», а не зависнет.
     * [onLine] вызывается в потоке вызывающего (там может вылететь отмена задачи).
     * [onTick] — каждые ~250 мс, даже когда движок молчит: бросает, если задачу
     * отменили, — тогда процесс убивается сразу, а не после следующей строки.
     */
    private fun exec(
        email: String,
        args: List<String>,
        idleTimeoutMs: Long = COMMAND_TIMEOUT_MS,
        onTick: () -> Unit = {},
        verifyOwner: Boolean = false,
        onLine: ((String, Long?, Long?) -> Unit)? = null,
    ): String = locked(onTick) {
        if (verifyOwner) {
            verifySession(email, onTick)
            onTick()
        }
        val download = args.first() == "download"
        val stop = if (download) File(settings.cacheDir(), "ipatool-stop-${UUID.randomUUID()}") else null
        // Патч 0010: ноль включает IPA_BYTES без ограничения скорости.
        val run = start(email, args, if (stop == null) emptyMap() else mapOf(
            "IPATOOL_STOP_FILE" to stop.absolutePath, "IPATOOL_DOWNLOAD_KIB" to "0",
        ))
        try {
            run.closeStdin()
            while (true) {
                onTick()
                run.progress.getAndSet(null)?.let { onLine?.invoke(it, run.received, run.total) }
                if (run.proc.waitFor(250, TimeUnit.MILLISECONDS)) break
                if (System.nanoTime() - run.lastActivity > TimeUnit.MILLISECONDS.toNanos(idleTimeoutMs)) {
                    throw IpatoolException(Kind.TIMEOUT, "Время ожидания ответа истекло.")
                }
            }
            onTick()
            val stdout = run.result()
            run.progress.getAndSet(null)?.let { onLine?.invoke(it, run.received, run.total) }
            onTick()
            stdout
        } catch (e: IpatoolException) {
            if (e.kind == Kind.SESSION_EXPIRED || e.kind == Kind.NOT_LOGGED_IN) invalidateVersions(email)
            throw e
        } finally {
            if (download) invalidateVersions(email)
            run.kill(stop)
        }
    }

    private class Running(val proc: Process) {
        private val out = StringBuilder()
        private val err = StringBuilder()
        val progress = AtomicReference<String?>()
        @Volatile var received: Long? = null
        @Volatile var total: Long? = null
        @Volatile var prompt = false
        @Volatile private var failed = false
        private var saveFailed = false

        @Volatile
        var lastActivity: Long = System.nanoTime()

        private val outThread = Thread({
            try {
                proc.inputStream.bufferedReader().use { reader ->
                    val buffer = CharArray(8192)
                    while (true) {
                        val n = reader.read(buffer)
                        if (n < 0) break
                        if (out.length + n > OUT_LIMIT) {
                            failed = true
                            proc.destroyForcibly()
                            break
                        }
                        out.append(buffer, 0, n)
                        lastActivity = System.nanoTime()
                    }
                }
            } catch (_: IOException) {
                failed = true
            }
        }, "ipatool-stdout").apply { isDaemon = true; start() }

        private val errThread = Thread({
            try {
                var previousProgress: String? = null
                proc.errorStream.bufferedReader().forEachLine { line ->
                    when {
                        IpatoolOutput.isTwoFactorPrompt(line) -> prompt = true
                        line.startsWith("IPA_BYTES:") -> {
                            val bytes = line.substringAfter(':').substringBefore(':').toLongOrNull() ?: return@forEachLine
                            if (bytes <= (received ?: -1L)) return@forEachLine
                            total = line.substringAfterLast(':').toLongOrNull()?.takeIf { it >= bytes && it > 0 }
                            received = bytes
                            if (total == null) progress.set("PROGRESS:0")
                        }
                        IpatoolOutput.progress(line) != null -> {
                            progress.set(line)
                            if (previousProgress == line) return@forEachLine
                            previousProgress = line
                        }
                        line.startsWith("Warning: could not save account") -> saveFailed = true
                        else -> {
                            err.append(line.take(ERR_LIMIT)).append('\n')
                            if (err.length > ERR_LIMIT) err.delete(0, err.length - ERR_LIMIT)
                        }
                    }
                    lastActivity = System.nanoTime()
                }
            } catch (_: IOException) {
                failed = true
            }
        }, "ipatool-stderr").apply { isDaemon = true; start() }

        fun sendLine(text: String) {
            try {
                proc.outputStream.write("$text\n".toByteArray())
                proc.outputStream.flush()
            } catch (_: IOException) {
                throw IpatoolException(Kind.AUTH_CODE_REQUIRED, "Запрос кода истёк. Запросите новый код.")
            } finally {
                closeStdin()
            }
        }

        fun closeStdin() {
            runCatching { proc.outputStream.close() }
        }

        fun result(submittedCode: Boolean = false): String {
            outThread.join(2_000)
            errThread.join(2_000)
            if (outThread.isAlive || errThread.isAlive || failed) {
                throw IpatoolException(Kind.NO_OUTPUT, "Не удалось прочитать ответ ipatool.")
            }
            val code = proc.exitValue()
            if (code != 0) throw IpatoolOutput.classify(code, err.toString(), submittedCode)
            if (saveFailed) throw IpatoolException(Kind.LOGIN_FAILED, "Не удалось сохранить сессию Apple ID.")
            return out.toString()
        }

        fun kill(stop: File? = null) {
            try {
                if (proc.isAlive && stop != null && runCatching { stop.createNewFile() }.getOrDefault(false)) {
                    proc.waitFor(2, TimeUnit.SECONDS)
                }
                if (proc.isAlive) {
                    proc.destroy()
                    if (!proc.waitFor(500, TimeUnit.MILLISECONDS)) {
                        proc.destroyForcibly()
                        proc.waitFor(1, TimeUnit.SECONDS)
                    }
                }
            } catch (_: InterruptedException) {
                proc.destroyForcibly()
                Thread.currentThread().interrupt()
            } finally {
                closeStdin()
                runCatching { proc.inputStream.close() }
                runCatching { proc.errorStream.close() }
                stop?.delete()
            }
        }
    }

    private fun note(message: String) {
        settings.log(message)
    }

    companion object {
        private val expiryTimer = ScheduledThreadPoolExecutor(1) { task ->
            Thread(task, "ipatool-2fa-expiry").apply { isDaemon = true }
        }.apply { removeOnCancelPolicy = true }
        const val BINARY = "libipatool.so"
        private const val TAG = "SignumIpatool"
        private const val MB = 1024L * 1024L
        private const val ERR_LIMIT = 64 * 1024
        private const val OUT_LIMIT = 32 * 1024 * 1024
        private const val LOGIN_TIMEOUT_MS = 120_000L
        private const val COMMAND_TIMEOUT_MS = 180_000L
        private const val PURCHASES_TIMEOUT_MS = 15 * 60_000L
        private const val DOWNLOAD_IDLE_MS = 300_000L
        private const val PENDING_LOGIN_MS = 10 * 60_000L
        private const val VERSION_TTL_MS = 3_600_000L
        private const val RESUME_RUNS = 2
    }

    private val lock = ReentrantLock(true)
    private val pending = AtomicReference<PendingLogin?>()
    private val versionCache = LinkedHashMap<String, Pair<Long, List<String>>>(128, 0.75f, true)
}

internal class DownloadMeter {
    private var lastBytes = -1L
    private var lastTime = 0L
    private var rate = 0.0

    fun label(bytes: Long, total: Long?, now: Long): String {
        if (lastBytes < 0 || bytes < lastBytes) {
            rate = 0.0
            lastBytes = bytes
            lastTime = now
        } else if (now - lastTime >= 1_000_000_000L) {
            val sample = (bytes - lastBytes) * 1e9 / (now - lastTime)
            rate = if (rate == 0.0 || sample == 0.0) sample else rate * .65 + sample * .35
            lastBytes = bytes
            lastTime = now
        }
        return buildString {
            append("Скачиваем IPA · ${bytes / 1_048_576}")
            if (total != null) append(" из ${(total / 1_048_576).coerceAtLeast(1)}")
            append(" МБ")
            if (rate > 0) {
                if (rate >= 1_048_576) append(String.format(Locale.forLanguageTag("ru"), " · %.1f МБ/с", rate / 1_048_576))
                else append(" · ${(rate / 1024).toInt().coerceAtLeast(1)} КБ/с")
                if (total != null && total > bytes) {
                    val sec = kotlin.math.ceil((total - bytes) / rate).toLong()
                    append(if (sec < 60) " · ≈$sec с" else " · ≈${(sec + 30) / 60} мин")
                }
            }
        }
    }
}

internal fun sameAppleId(expected: String, actual: String): Boolean {
    val a = expected.trim().lowercase(Locale.US)
    val b = actual.trim().lowercase(Locale.US)
    if (a.isEmpty() || b.isEmpty()) return false
    if (a == b) return true
    val aliases = setOf("icloud.com", "me.com", "mac.com")
    return a.substringBefore('@').isNotEmpty() && a.substringBefore('@') == b.substringBefore('@') &&
        a.substringAfter('@', "") in aliases && b.substringAfter('@', "") in aliases
}

internal fun nativeTarget(id: String): List<String> = when {
    StoreSearch.isAdamId(id) && id == id.trim() && id.first() != '0' -> listOf("-i", id)
    StoreSearch.isBundleId(id) -> listOf("-b", id)
    else -> error("Проверьте App Store ID или Bundle ID")
}

internal fun confirmedLicense(stdout: String, target: String): Boolean {
    val versions = IpatoolOutput.versions(stdout)
    return (StoreSearch.isAdamId(target) || versions.bundleId.equals(target, true)) &&
        versions.ids.any { (it.toLongOrNull() ?: 0L) > 0L }
}

internal fun matchesStoreIpa(dest: File, email: String, target: String, version: String? = null): Boolean {
    val bundle = IpaTweaks.metadata(dest).bundleId
    return ZipFile(dest).use { zip ->
        val entry = zip.getEntry("iTunesMetadata.plist") ?: return false
        if (entry.size !in 1L..8_388_608L) return false
        val bytes = ByteArray(entry.size.toInt())
        java.io.DataInputStream(zip.getInputStream(entry)).use { it.readFully(bytes) }
        val meta = Plist.parse(bytes)
        val owner = meta.str("appleId") ?: meta.str("apple-id")
            ?: meta.dict("com.apple.iTunesStore.downloadInfo")?.dict("accountInfo")?.str("AppleID")
        val wanted = version?.trim()?.takeUnless { it.isBlank() || it == "latest" }
        if (wanted != null && wanted != (meta.str("softwareVersionExternalIdentifier")
                ?: meta.str("software-version-external-identifier") ?: meta.str("externalVersionId"))) return false
        sameAppleId(email, owner.orEmpty()) && if (StoreSearch.isAdamId(target)) {
            meta.objectForKey("itemId")?.toString() == target
        } else bundle.equals(target, true)
    }
}

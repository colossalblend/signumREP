package pw.appbank.signum.data.apple

import android.util.Log
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.apple.IpatoolOutput.IpatoolException
import pw.appbank.signum.data.apple.IpatoolOutput.Kind
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.data.signing.IpaTweaks
import java.util.zip.ZipFile
import pw.appbank.signum.data.settings.SettingsStore
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/**
 * Нативный движок App Store: ipatool-cpp 1.3.8 + патчи Signum 0001–0009,
 * собранный NDK (патч 0007) и лежащий в APK как исполняемый файл
 * `lib/arm64-v8a/libipatool.so`. Запускается из nativeLibraryDir тем же
 * способом, что и libsapsigner.so (useLegacyPackaging → файл распакован и
 * исполним).
 *
 * Те же операции, что у [AppStoreClient]: вход с 2FA, auth info, поиск,
 * покупка, list-versions, get-version-metadata, загрузка с прогрессом и
 * докачкой. Выбирается в настройках («Движок»), по умолчанию — Kotlin;
 * при отказе движка SignumEngine повторяет операцию на Kotlin.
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
class IpatoolNativeEngine(
    private val settings: SettingsStore,
    /** GUID устройства Kotlin-клиента (store_guid.txt), «AA.BB.CC.DD.EE.FF». */
    private val deviceId: () -> String?,
) {
    sealed class LoginOutcome {
        data class Success(val account: IpatoolOutput.Account) : LoginOutcome()
        data object NeedsCode : LoginOutcome()
    }

    private val lock = ReentrantLock()

    private class PendingLogin(val email: String, val run: Running, val startedAt: Long)

    @Volatile
    private var pending: PendingLogin? = null

    private val versionCache = ConcurrentHashMap<String, Pair<Long, List<String>>>()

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
        !email.isNullOrBlank() && File(homeFor(email), ".ipatool/account").isFile

    /** Забыть вход движка (файл аккаунта и куки) — выход и удаление Apple ID. */
    fun forget(email: String) {
        cancelPendingLogin()
        versionCache.keys.removeAll { it.startsWith("${email.lowercase(Locale.US)}:") }
        runCatching { homeFor(email).deleteRecursively() }
    }

    // ── Вход ────────────────────────────────────────────────────────────────

    fun login(email: String, password: String, code: String?): LoginOutcome {
        val em = email.trim().lowercase(Locale.US)
        val digits = code?.filter(Char::isDigit)?.takeIf { it.isNotEmpty() }
        val waiting = pending
        if (digits != null && waiting != null && waiting.email == em && waiting.run.proc.isAlive) {
            pending = null
            note("auth login: код 2FA передан в тот же процесс")
            return lock.withLock { finishLogin(waiting.run.also { it.sendLine(digits) }, em) }
        }
        cancelPendingLogin()
        return lock.withLock {
            val args = mutableListOf("auth", "login", "-e", em)
            // Процесса, который ждёт код, уже нет — запасной путь: код аргументом.
            if (digits != null) args += listOf("--auth-code", digits)
            val run = start(
                em, args,
                mapOf("IPATOOL_PASSWORD" to password, "IPATOOL_2FA_STDIN" to "1"),
            )
            if (digits != null) {
                note("auth login: код 2FA вторым процессом (--auth-code)")
                run.closeStdin()
                return@withLock finishLogin(run, em)
            }
            // Ждём либо конца процесса, либо подсказки ввода кода.
            val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(LOGIN_TIMEOUT_MS)
            try {
                while (true) {
                    var prompt = false
                    run.drain { if (IpatoolOutput.isTwoFactorPrompt(it)) prompt = true }
                    if (prompt) {
                        val p = PendingLogin(em, run, System.currentTimeMillis())
                        pending = p
                        expireLater(p)
                        note("auth login: Apple ждёт код 2FA, процесс ждёт ввода")
                        return@withLock LoginOutcome.NeedsCode
                    }
                    if (run.proc.waitFor(200, TimeUnit.MILLISECONDS)) break
                    if (System.nanoTime() > deadline) {
                        run.kill()
                        throw IpatoolException(Kind.TIMEOUT, "Нативный движок не ответил на вход за ${LOGIN_TIMEOUT_MS / 1000} с.")
                    }
                }
            } catch (t: Throwable) {
                run.kill()
                throw t
            }
            finishLogin(run, em)
        }
    }

    private fun finishLogin(run: Running, email: String): LoginOutcome {
        val stdout = run.await(LOGIN_TIMEOUT_MS)
        val account = IpatoolOutput.account(stdout)
        versionCache.keys.removeAll { it.startsWith("$email:") }
        note("auth login: успешно, витрина ${account.storefront}")
        return LoginOutcome.Success(account)
    }

    fun cancelPendingLogin() {
        val p = pending ?: return
        pending = null
        p.run.kill()
    }

    private fun expireLater(p: PendingLogin) {
        Thread({
            runCatching { Thread.sleep(PENDING_LOGIN_MS) }
            if (pending === p) {
                pending = null
                p.run.kill()
                note("auth login: код 2FA не введён за ${PENDING_LOGIN_MS / 60000} мин — процесс остановлен")
            }
        }, "ipatool-2fa-expiry").apply { isDaemon = true }.start()
    }

    // ── Команды аккаунта ────────────────────────────────────────────────────

    fun accountInfo(email: String): IpatoolOutput.Account =
        IpatoolOutput.account(exec(email, listOf("auth", "info")))

    fun search(email: String, term: String, limit: Int = 5): List<IpatoolOutput.SearchApp> {
        val q = term.trim()
        if (q.isEmpty()) return emptyList()
        return IpatoolOutput.search(exec(email, listOf("search", q, "-l", limit.coerceIn(1, 200).toString())))
    }

    private fun verifySession(email: String) {
        check(email in settings.knownEmails() && hasSession(email) &&
            accountInfo(email).email.trim().equals(email, ignoreCase = true)) { "Войдите в этот Apple ID заново" }
    }

    enum class Purchase { ACQUIRED, OWNED }

    fun purchase(email: String, adamId: String): Purchase = lock.withLock {
        val target = nativeTarget(adamId)
        verifySession(email)
        val result = try {
            IpatoolOutput.result(exec(email, listOf("purchase") + target))
            Purchase.ACQUIRED
        } catch (e: IpatoolException) {
            if (e.exitCode != 1 || !e.raw.equals("Purchase error: license already exists", ignoreCase = true)) throw e
            // Движок также возвращает эту строку при HTTP 500.
            if (!confirmedLicense(exec(email, listOf("list-versions") + target), adamId)) throw e
            Purchase.OWNED
        }
        versionCache.remove("${email.lowercase(Locale.US)}:${adamId.trim()}")
        result
    }

    /** Сборки приложения, актуальная первой. Не куплено — пустой список, как у Kotlin. */
    fun listVersionIds(email: String, adamId: String, force: Boolean = false): List<String> {
        val key = "${email.lowercase(Locale.US)}:${adamId.trim()}"
        if (!force) versionCache[key]?.let { (at, ids) ->
            if (System.currentTimeMillis() - at in 0..VERSION_TTL_MS) return ids
        }
        val ids = try {
            IpatoolOutput.latestFirst(IpatoolOutput.versions(exec(email, listOf("list-versions", "-i", adamId.trim()))).ids)
        } catch (e: IpatoolException) {
            if (e.kind != Kind.LICENSE_REQUIRED) throw e
            emptyList()
        }
        versionCache[key] = System.currentTimeMillis() to ids
        return ids
    }

    fun versionMetadata(email: String, adamId: String, externalVersionId: String): IpatoolOutput.VersionMeta =
        IpatoolOutput.versionMetadata(
            exec(email, listOf("get-version-metadata", "-i", adamId.trim(), "--external-version-id", externalVersionId.trim())),
        )

    fun revoke(email: String) {
        runCatching { exec(email, listOf("auth", "revoke")) }
        forget(email)
    }

    /**
     * `download --purchase`: лицензия берётся только если её нет (как
     * `download --purchase` в ipatool и purchaseAndDownload в Kotlin), sinf и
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
        onProgress: (Float, String) -> Unit,
    ): IpatoolOutput.Download {
        dest.parentFile?.mkdirs()
        val partial = File(dest.path + ".tmp")
        val args = mutableListOf("download")
        args += nativeTarget(adamId)
        args += listOf("-o", dest.absolutePath)
        externalVersionId?.trim()?.takeIf { it.isNotEmpty() && it != "latest" }?.let {
            args += listOf("--external-version-id", it)
        }
        args += "--purchase"
        var attempt = 0
        while (true) {
            val before = partial.length()
            if (before > 0) onProgress(35f, "Докачиваем IPA (ipatool)… ${before / MB} МБ")
            else onProgress(22f, "Запрашиваем IPA (ipatool)…")
            try {
                val stdout = exec(email, args, idleTimeoutMs = DOWNLOAD_IDLE_MS, onTick = checkCancelled, verifyOwner = verifyOwner) { line ->
                    val pct = IpatoolOutput.progress(line) ?: return@exec
                    val have = partial.length().takeIf { it > 0 } ?: dest.length()
                    onProgress(IpatoolOutput.jobPercent(pct), "Скачиваем IPA (ipatool)… $pct% · ${have / MB} МБ")
                }
                val result = IpatoolOutput.download(stdout)
                val out = File(result.output)
                if (out.absolutePath != dest.absolutePath || !dest.isFile || dest.length() < 1000) {
                    throw IpatoolException(Kind.NO_OUTPUT, "Нативный движок не сохранил IPA.", result.output, 0)
                }
                if (verifyOwner) check(matchesStoreIpa(dest, email, adamId)) { "Не удалось подтвердить приложение или Apple ID" }
                versionCache.remove("${email.lowercase(Locale.US)}:${adamId.trim()}")
                onProgress(70f, "IPA скачан (ipatool)")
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

    /** Частичные файлы движка рядом с [dest] — убрать перед загрузкой Kotlin-клиентом. */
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
        if (!bin.canExecute()) bin.setExecutable(true, false)
        val env = environment(email)
        val pb = ProcessBuilder(listOf(bin.absolutePath, "--format", "json") + args)
            .directory(File(env.getValue("HOME")))
        pb.environment().apply {
            IpatoolOutput.inheritedToDrop.forEach { remove(it) }
            putAll(env)
            putAll(extraEnv)
        }
        note("запуск: ${args.firstOrNull()} ${args.getOrNull(1)?.takeIf { args.first() == "auth" }.orEmpty()}".trim())
        val proc = try {
            pb.start()
        } catch (e: IOException) {
            throw IpatoolException(Kind.UNAVAILABLE, "Не удалось запустить нативный движок: ${e.message}", e.message.orEmpty())
        }
        return Running(proc)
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
        onLine: ((String) -> Unit)? = null,
    ): String = lock.withLock {
        if (verifyOwner) {
            verifySession(email)
            onTick()
        }
        val started = System.currentTimeMillis()
        val run = start(email, args)
        run.closeStdin()
        try {
            while (true) {
                onTick()
                run.drain { onLine?.invoke(it) }
                if (run.proc.waitFor(250, TimeUnit.MILLISECONDS)) break
                if (System.currentTimeMillis() - run.lastActivity > idleTimeoutMs) {
                    run.kill()
                    throw IpatoolException(Kind.TIMEOUT, "Нативный движок не отвечает ${idleTimeoutMs / 1000} с (${args.first()}).")
                }
            }
            val stdout = run.await(5_000)
            run.drain { onLine?.invoke(it) }
            note("${args.first()}: готово за ${(System.currentTimeMillis() - started) / 1000} с")
            stdout
        } catch (t: Throwable) {
            run.kill()
            throw t
        }
    }

    private inner class Running(val proc: Process) {
        private val out = StringBuffer()
        private val err = StringBuffer()
        private val lines = LinkedBlockingQueue<String>()

        @Volatile
        var lastActivity: Long = System.currentTimeMillis()

        private val outThread = Thread({
            runCatching {
                proc.inputStream.bufferedReader().forEachLine {
                    out.append(it).append('\n')
                    lastActivity = System.currentTimeMillis()
                }
            }
        }, "ipatool-stdout").apply { isDaemon = true; start() }

        private val errThread = Thread({
            runCatching {
                proc.errorStream.bufferedReader().forEachLine {
                    if (err.length < ERR_LIMIT) err.append(it).append('\n')
                    lines.put(it)
                    lastActivity = System.currentTimeMillis()
                }
            }
        }, "ipatool-stderr").apply { isDaemon = true; start() }

        fun drain(each: (String) -> Unit) {
            while (true) each(lines.poll() ?: return)
        }

        fun sendLine(text: String) {
            runCatching {
                proc.outputStream.write("$text\n".toByteArray())
                proc.outputStream.flush()
            }
            closeStdin()
        }

        fun closeStdin() {
            runCatching { proc.outputStream.close() }
        }

        /** Дождаться конца; ненулевой код → [IpatoolOutput.classify]. */
        fun await(timeoutMs: Long): String {
            if (!proc.waitFor(timeoutMs, TimeUnit.MILLISECONDS)) {
                kill()
                throw IpatoolException(Kind.TIMEOUT, "Нативный движок не завершился за ${timeoutMs / 1000} с.")
            }
            outThread.join(2_000)
            errThread.join(2_000)
            val code = proc.exitValue()
            if (code != 0) {
                val e = IpatoolOutput.classify(code, err.toString())
                note("ошибка: код $code, ${e.kind}: ${e.raw.take(300)}")
                throw e
            }
            return out.toString()
        }

        fun kill() {
            if (!proc.isAlive) return
            proc.destroy()
            if (!runCatching { proc.waitFor(2, TimeUnit.SECONDS) }.getOrDefault(false)) proc.destroyForcibly()
        }
    }

    private fun note(message: String) {
        Log.i(TAG, message)
        DiagLog.note("ipatool", message)
    }

    companion object {
        const val BINARY = "libipatool.so"
        private const val TAG = "SignumIpatool"
        private const val MB = 1024L * 1024L
        private const val ERR_LIMIT = 64 * 1024
        private const val LOGIN_TIMEOUT_MS = 120_000L
        private const val COMMAND_TIMEOUT_MS = 180_000L
        /** ipatool повторяет PROGRESS раз в секунду и во время пауз докачки. */
        private const val DOWNLOAD_IDLE_MS = 300_000L
        private const val PENDING_LOGIN_MS = 10 * 60_000L
        private const val VERSION_TTL_MS = 3_600_000L
        private const val RESUME_RUNS = 2
    }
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

internal fun matchesStoreIpa(dest: File, email: String, target: String): Boolean {
    val bundle = IpaTweaks.metadata(dest).bundleId
    return ZipFile(dest).use { zip ->
        val entry = zip.getEntry("iTunesMetadata.plist") ?: return false
        if (entry.size !in 1L..8_388_608L) return false
        val meta = zip.getInputStream(entry).use { Plist.parse(it.readBytes()) }
        val owner = meta.objectForKey("appleId")?.toString()
        owner.equals(email, true) && if (StoreSearch.isAdamId(target)) {
            meta.objectForKey("itemId")?.toString() == target
        } else bundle.equals(target, true)
    }
}

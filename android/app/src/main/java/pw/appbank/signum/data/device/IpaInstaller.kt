package pw.appbank.signum.data.device

import pw.appbank.signum.data.apple.str
import pw.appbank.signum.data.apple.Plist
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.api.DiagEvent
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.models.DeviceInfo
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.TimeoutException
import java.util.UUID
import java.util.zip.ZipFile

private const val DEVICE_FULL = "На iPhone недостаточно места. Освободите место в «Настройки» → «Основные» → «Хранилище iPhone» и повторите установку."
private val noSpaceCode = Regex("""\b(?:nsposixerrordomain\s+code\s*=\s*28|nscocoaerrordomain\s+code\s*=\s*640)\b""")

private val coordinator46 = Regex("""\bixerrordomain\s+code\s*=\s*46\b""")
private const val STORE_SIGN_IN = "Проверьте вход в App Store на iPhone: «Настройки» → ваше имя → «Медиаматериалы и покупки». Если входа нет, войдите и повторите установку."

internal fun installFailure(code: String, description: String, storeIpa: Boolean = false): String {
    val detail = "$code $description".lowercase()
    return when {
        coordinator46.containsMatchIn(detail) || "coordinated app install already exists" in detail ||
            "a coordinated install exists but its process scoping differs" in detail -> {
            val owner = when {
                "creator app store" in detail -> " через App Store"
                "creator airtraffic" in detail -> " при синхронизации (AirTraffic)"
                else -> ""
            }
            "На iPhone уже начата установка этого приложения$owner (IXErrorDomain 46). Дождитесь её завершения. Если загрузка зависла, отмените только её, не удаляя приложение."
        }
        "no space left on device" in detail || noSpaceCode.containsMatchIn(detail) ||
            "нехватки места" in detail || "notenoughspace" in detail || "enospc" in detail ||
            "insufficientstorage" in detail || "insufficient space" in detail || "not enough disk space" in detail -> DEVICE_FULL
        "password protected" in detail || "passwordprotected" in detail || "devicelocked" in detail ->
            "Разблокируйте iPhone и повторите установку."
        "installprohibited" in detail || "installdenied" in detail || "installation is prohibited" in detail ->
            "На iPhone запрещена установка приложений. Проверьте «Экранное время» и ограничения профиля управления."
        "minimumosversion" in detail || "deviceosversiontoolow" in detail || "incompatibleosversion" in detail ||
            "requires ios " in detail || "requires a newer version of ios" in detail ->
            "Нужна более новая iOS. Выберите совместимую версию приложения или обновите iPhone."
        "devicefamily" in detail || "missingdevicecapabilities" in detail || "incorrectarchitecture" in detail ->
            "Эта сборка несовместима с моделью iPhone. Выберите другую версию."
        "mismatchedapplicationidentifierentitlement" in detail || "bundleidconflict" in detail ||
            "application-identifier entitlement" in detail ->
            "Подпись не совпадает с установленной версией. Выберите IPA от того же разработчика. Не удаляйте приложение без копии данных."
        "0xe8008015" in detail -> "Профиль подписи недействителен для этого iPhone. Проверьте профиль и срок его действия."
        "0xe8008016" in detail -> "Права приложения не совпадают с профилем подписи. Выберите другую подписанную сборку."
        "0xe8008018" in detail -> "Сертификат приложения больше не действует. Выберите сборку с действующей подписью."
        "applicationverificationfailed" in detail || "0xe8008017" in detail || "invalidsignature" in detail ||
            "provisioning profile" in detail || "code signature" in detail ->
            "iPhone не подтвердил подпись приложения. Проверьте источник IPA и срок действия подписи."
        "packageextractionfailed" in detail || "packageinspectionfailed" in detail || "missingbundleexecutable" in detail ||
            "invalidinfoplist" in detail || "zipmetadata" in detail || "invalid archive" in detail ->
            "iPhone не смог прочитать пакет приложения. Скачайте IPA заново или выберите другую сборку."
        "applicationalreadyinstalled" in detail -> "Приложение уже установлено. Проверьте версию на iPhone."
        "fairplay keybag" in detail || "matching key in the fairplay" in detail ->
            "iPhone не принял ключ 3u (FairPlay keybag). Повторите установку — Signum заново авторизует устройство."
        "no active app store account" in detail || "no active itunes account" in detail ||
            "not signed in to the app store" in detail || "sign in to the itunes store" in detail -> STORE_SIGN_IN
        "apiinternalerror" in detail -> "iOS не указала точную причину отказа (APIInternalError). " +
            if (storeIpa) STORE_SIGN_IN else "Проверьте свободное место и совместимость версии."
        else -> "iPhone отклонил установку: $code"
    }
}

internal fun installResponseError(reply: com.dd.plist.NSDictionary, stage: String, storeIpa: Boolean = false): String? {
    val detailKeys = listOf("ErrorDescription", "ErrorDetail", "DetailedError", "UnderlyingError", "NSUnderlyingError",
        "NSLocalizedFailureReason", "NSLocalizedDescription", "ErrorChain", "LegacyErrorString")
    val number = reply.str("ErrorCode")
    val code = reply.str("Error") ?: reply.str("ErrorName") ?: when {
        reply.str("Status") in setOf("Error", "Failed") || detailKeys.any { reply.str(it) != null } ||
            (number != null && number !in setOf("0", "0x00000000")) -> "APIInternalError"
        else -> return null
    }
    fun detailOf(value: com.dd.plist.NSObject?, depth: Int): String {
        if (depth > 4) return ""
        return when (value) {
            is com.dd.plist.NSDictionary -> {
                val domain = value.str("Domain") ?: value.str("ErrorDomain")
                val number = value.str("Code") ?: value.str("ErrorCode")
                val prefix = if (domain != null && number != null) "$domain Code=$number " else ""
                prefix + value.allKeys().take(24).joinToString(" ") { key ->
                    "$key=${detailOf(value.objectForKey(key), depth + 1)}"
                }
            }
            is com.dd.plist.NSArray -> value.array.take(12).joinToString(" ") { detailOf(it, depth + 1) }
            is com.dd.plist.NSString, is com.dd.plist.NSNumber -> value.toString().take(2048)
            else -> ""
        }
    }
    val detail = detailOf(reply, 0)
    val safeCode = code.takeIf { it.matches(Regex("[a-zA-Z]{1,64}")) } ?: "APIInternalError"
    DiagLog.note("install", "stage=$stage error=$safeCode")
    return installFailure(safeCode, "$code $detail", storeIpa)
}

internal data class InstallPackage(val options: Map<String, Any>, val minimumIos: String?, val bytes: Long) {
    fun checkDevice(ios: String?, free: Long?) {
        if (!ios.isNullOrBlank() && !minimumIos.isNullOrBlank() && CatalogResolve.compareIos(ios, minimumIos) < 0) {
            error("На iPhone установлена iOS $ios. Для этой сборки нужна iOS $minimumIos или новее. Выберите более раннюю версию.")
        }
        if (free != null && free < bytes) error(DEVICE_FULL)
    }
}

/** Use the original metadata supplied with this exact IPA, as ideviceinstaller does. */
internal fun readInstallPackage(file: File): InstallPackage = ZipFile(file).use { zip ->
    val entries = zip.entries().asSequence().toList()
    val infoEntry = entries.singleOrNull { it.name.startsWith("Payload/") && it.name.endsWith(".app/Info.plist") && it.name.count { c -> c == '/' } == 2 }
        ?: error("Не удалось определить приложение внутри IPA.")
    fun payload(entry: java.util.zip.ZipEntry): ByteArray {
        check(entry.size in 1L..8_388_608L) { "Повреждены сведения о приложении внутри IPA." }
        val data = ByteArray(entry.size.toInt())
        java.io.DataInputStream(zip.getInputStream(entry)).use { it.readFully(data) }
        return data
    }
    val info = Plist.parse(payload(infoEntry))
    val bundle = info.str("CFBundleIdentifier") ?: error("Не указан идентификатор приложения.")
    val executable = info.str("CFBundleExecutable") ?: error("Не указан исполняемый файл приложения.")
    val base = infoEntry.name.substringBeforeLast('/')
    val options = mutableMapOf<String, Any>("CFBundleIdentifier" to bundle)
    zip.getEntry("iTunesMetadata.plist")?.let { options["iTunesMetadata"] = payload(it) }
    val license = zip.getEntry("$base/SC_Info/$executable.sinf") ?: entries.singleOrNull {
        it.name.startsWith("$base/SC_Info/") && it.name.endsWith(".sinf") && it.name.count { c -> c == '/' } == 3
    }
    if (license != null) options["ApplicationSINF"] = payload(license)
    val payloadBytes = entries.filter { it.name.startsWith("$base/") }.sumOf { it.size }
    InstallPackage(options, info.str("MinimumOSVersion"), maxOf(file.length(), payloadBytes))
}

internal class AfcClient(private val stream: BytePipe) {
    private var packet = 0L

    fun makeDir(path: String) {
        send(AFC_OP_MAKE_DIR, cString(path))
        val (op, data) = recv()
        val status = statusCode(data)
        if (op != AFC_OP_STATUS || (status != 0L && status != AFC_E_OBJECT_EXISTS)) {
            error("Не удалось подготовить папку на iPhone")
        }
    }

    fun upload(local: File, remote: String, onProgress: (Float, String) -> Unit = { _, _ -> }) {
        val handle = fileOpen(remote, AFC_FOPEN_WR)
        val total = local.length().coerceAtLeast(1)
        var lastUpdate = 0L
        fun report(bytes: Long) {
            val now = System.nanoTime()
            if (bytes != 0L && bytes != total && now - lastUpdate < 200_000_000L) return
            lastUpdate = now
            val pct = (bytes.toFloat() / total) * 100f
            val have = bytes / (1024 * 1024)
            val all = total / (1024 * 1024)
            onProgress(pct, "Копируем файл… ${pct.toInt()}% · $have / $all МБ")
        }
        var sent = 0L
        try {
            report(0)
            local.inputStream().use { input ->
                val buf = ByteArray(AFC_WRITE_CHUNK)
                while (true) {
                    val n = input.read(buf)
                    if (n <= 0) break
                    fileWrite(handle, if (n == buf.size) buf else buf.copyOf(n))
                    sent += n
                    report(sent)
                }
            }
            check(sent == total) { "Файл IPA изменился при передаче. Выберите его заново." }
        } catch (e: Exception) {
            runCatching { fileClose(handle) }
            throw e
        }
        fileClose(handle)
    }

    fun remove(remote: String) {
        send(AFC_OP_REMOVE_PATH, cString(remote))
        recv()
    }

    /** Чтение файла целиком (AFC_OP_FILE_OPEN → AFC_OP_READ → FILE_CLOSE). */
    fun readFile(path: String, maxBytes: Int = 16 * 1024 * 1024): ByteArray {
        val handle = fileOpen(path, AFC_FOPEN_RD)
        val out = java.io.ByteArrayOutputStream()
        try {
            while (true) {
                val req = ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN)
                    .putLong(handle)
                    .putLong(1_048_576L)
                    .array()
                send(AFC_OP_READ, req)
                val (op, data) = recv()
                if (op == AFC_OP_DATA) {
                    if (data.isEmpty()) break
                    if (out.size() + data.size > maxBytes) error("Файл на iPhone слишком большой для чтения.")
                    out.write(data)
                } else if (op == AFC_OP_STATUS) {
                    if (statusCode(data) != 0L) error("Не удалось прочитать файл с iPhone")
                    break
                } else {
                    break
                }
            }
        } finally {
            runCatching { fileClose(handle) }
        }
        return out.toByteArray()
    }

    /** Запись файла целиком: создаёт/перезаписывает файл на устройстве. */
    fun writeFile(path: String, data: ByteArray) {
        runCatching { remove(path) }
        val handle = fileOpen(path, AFC_FOPEN_WR)
        try {
            var offset = 0
            while (offset < data.size) {
                val end = minOf(offset + AFC_WRITE_CHUNK, data.size)
                fileWrite(handle, data.copyOfRange(offset, end))
                offset = end
            }
        } catch (e: Exception) {
            runCatching { fileClose(handle) }
            throw e
        }
        fileClose(handle)
    }

    private fun fileOpen(path: String, mode: Long): Long {
        val pathBytes = cString(path)
        val payload = ByteBuffer.allocate(8 + pathBytes.size).order(ByteOrder.LITTLE_ENDIAN)
        payload.putLong(mode)
        payload.put(pathBytes)
        send(AFC_OP_FILE_OPEN, payload.array())
        val (op, data) = recv()
        if (op != AFC_OP_FILE_OPEN_RESULT || data.size < 8) {
            error("Не удалось открыть файл на iPhone")
        }
        return ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).long
    }

    private fun fileWrite(handle: Long, chunk: ByteArray) {
        val handleBuf = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(handle).array()
        send(AFC_OP_WRITE, handleBuf, chunk)
        val (op, data) = recv()
        check(op == AFC_OP_STATUS && statusCode(data) == 0L) { "Не удалось записать файл на iPhone" }
    }

    private fun fileClose(handle: Long) {
        val payload = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN).putLong(handle).array()
        send(AFC_OP_FILE_CLOSE, payload)
        val (op, data) = recv()
        check(op == AFC_OP_STATUS && statusCode(data) == 0L) { "iPhone не подтвердил сохранение файла." }
    }

    private fun send(op: Long, headerPayload: ByteArray, body: ByteArray = ByteArray(0)) {
        packet += 1
        val thisLen = 40L + headerPayload.size
        val entire = thisLen + body.size
        val header = ByteBuffer.allocate(40).order(ByteOrder.LITTLE_ENDIAN)
        header.putLong(AFC_MAGIC)
        header.putLong(entire)
        header.putLong(thisLen)
        header.putLong(packet)
        header.putLong(op)
        stream.write(header.array() + headerPayload + body)
    }

    private fun recv(): Pair<Long, ByteArray> {
        val hdr = stream.readExact(40, 30_000)
        val buf = ByteBuffer.wrap(hdr).order(ByteOrder.LITTLE_ENDIAN)
        val magic = buf.long
        val entireLen = buf.long
        val thisLen = buf.long
        val receivedPacket = buf.long
        val op = buf.long
        if (magic != AFC_MAGIC || entireLen !in 40L..1_048_576L || thisLen !in 40L..entireLen || receivedPacket != packet) {
            throw UsbResetException("повреждён ответ при передаче файла")
        }
        val data = stream.readExact((entireLen - 40).toInt(), 30_000)
        if (op == AFC_OP_STATUS && statusCode(data) == AFC_E_NO_SPACE_LEFT) error(DEVICE_FULL)
        return op to data
    }

    private fun statusCode(data: ByteArray): Long =
        if (data.size >= 8) ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN).long else -1L

    private fun cString(path: String): ByteArray = path.toByteArray() + 0

    companion object {
        const val AFC_MAGIC = 0x4141504C36414643L
        const val AFC_OP_STATUS = 1L
        const val AFC_OP_DATA = 2L
        const val AFC_OP_REMOVE_PATH = 8L
        const val AFC_OP_MAKE_DIR = 9L
        const val AFC_OP_FILE_OPEN = 13L
        const val AFC_OP_FILE_OPEN_RESULT = 14L
        const val AFC_OP_READ = 15L
        const val AFC_OP_WRITE = 16L
        const val AFC_OP_FILE_CLOSE = 20L
        const val AFC_FOPEN_RD = 1L
        const val AFC_FOPEN_WR = 4L
        const val AFC_E_OBJECT_EXISTS = 16L
        const val AFC_E_NO_SPACE_LEFT = 18L
        const val AFC_WRITE_CHUNK = 256 * 1024
    }
}

/** Как ставить приложение на iPhone. */
sealed interface InstallMethod {
    /** Классика: кабель USB + usbmux. */
    data object Usb : InstallMethod

    /** Уже сопряжённый iPhone в локальной сети. */
    data class WifiDevice(val host: String) : InstallMethod
}

class IpaInstaller(
    private val devices: DeviceService,
) {
    fun install(ipa: File, method: InstallMethod = InstallMethod.Usb, expectedUdid: String? = null,
                onIdentified: (String) -> Unit = {},
                threeU: Boolean = false, threeUAuthorizedUdid: String? = null,
                onThreeUAuthorized: (String) -> Unit = {},
                onProgress: (Float, String) -> Unit) {
        if (!ipa.exists() || ipa.length() < 1000) error("Файл приложения не найден")
        val pkg = readInstallPackage(ipa)
        val remote = "PublicStaging/Signum-${UUID.randomUUID()}.ipa"
        var submitted = false
        var target = expectedUdid
        val status: (String) -> Unit = { msg ->
            if (submitted) error("Связь прервалась после отправки IPA. Проверьте приложение на iPhone перед повтором.")
            onProgress(72f, msg)
        }
        fun transfer(lock: LockdownClient, mux: UsbMux?, info: pw.appbank.signum.data.models.DeviceInfo, wifi: WifiSession?) {
            requireTargetDevice(target?.takeUnless { it.startsWith("usb-") }, info.udid)
            target = info.udid
            onIdentified(info.udid)
            onProgress(72f, "Сессия с ${info.deviceName ?: "iPhone"}…")
            if (mux != null) lock.startSession(info.udid, mux)
            pkg.checkDevice(info.productVersion, lock.freeStorage())
            val afc = AfcClient(lock.openService("com.apple.afc", mux, info.udid))
            afc.makeDir("PublicStaging")
            var usedSavedAuth = false
            if (threeU) {
                usedSavedAuth = !threeUAuthorizedUdid.isNullOrBlank() && matchesUdid(threeUAuthorizedUdid, info.udid)
                if (!usedSavedAuth) {
                    onProgress(72f, "3u: авторизуем устройство…")
                    pw.appbank.signum.data.threeu.ThreeUAuth.authorize(lock, mux, info.udid, wifi, afc) { msg ->
                        onProgress(72f, msg)
                    }
                    onThreeUAuthorized(info.udid)
                }
            }
            try {
                afc.upload(ipa, remote) { p, msg ->
                    wifi?.checkAlive()
                    onProgress(72f + p * 0.18f, msg)
                }
                onProgress(92f, "Устанавливаем…")
                val inst = ServicePlist(lock.openService("com.apple.mobile.installation_proxy", mux, info.udid))
                wifi?.checkAlive()
                onProgress(92f, "Отправляем запрос на установку…")
                submitted = true
                try {
                    installPackage(inst, remote, pkg.options, onProgress)
                } catch (e: Exception) {
                    if (!threeU || !usedSavedAuth || !isKeybagMismatch(e.message)) throw e
                    // Сохранённая авторизация 3u устарела — переавторизуем и ставим ещё раз.
                    onProgress(92f, "3u: авторизация устарела, повторяем…")
                    pw.appbank.signum.data.threeu.ThreeUAuth.authorize(lock, mux, info.udid, wifi, afc) { msg ->
                        onProgress(92f, msg)
                    }
                    onThreeUAuthorized(info.udid)
                    installPackage(inst, remote, pkg.options, onProgress)
                }
            } finally {
                runCatching { afc.remove(remote) }
            }
        }
        when (method) {
            InstallMethod.Usb -> devices.withDevice(status, expectedUdid = target, waitForReconnect = true) { lock, mux ->
                transfer(lock, mux, lock.readInfo(), null)
            }
            is InstallMethod.WifiDevice -> try {
                devices.withWifiDevice(method.host, target, status) { lock, info, network ->
                    transfer(lock, null, info, network)
                }
            } catch (e: Exception) {
                if (e !is java.io.IOException && e !is TimeoutException && e !is UsbResetException) throw e
                if (submitted) error("Связь по Wi-Fi прервалась после отправки IPA. Проверьте приложение на iPhone перед повтором.")
                error("Нет связи с выбранным iPhone по Wi-Fi. Разблокируйте его, проверьте IP и синхронизацию по Wi-Fi или используйте USB.")
            }
        }
    }

    private fun isKeybagMismatch(message: String?): Boolean {
        val lower = message.orEmpty().lowercase()
        return "keybag" in lower || "matching key" in lower || "fairplay" in lower || "e8008018" in lower
    }

    private fun installPackage(inst: ServicePlist, remote: String, options: Map<String, Any>, onProgress: (Float, String) -> Unit) {
            val storeIpa = "ApplicationSINF" in options && "iTunesMetadata" in options
            inst.send(
                mapOf(
                    "Command" to "Install",
                    "PackagePath" to remote,
                    "ClientOptions" to options,
                ),
            )
            DiagLog.event(DiagEvent.INSTALL_SUBMITTED)
            // iPhone сам говорит, как идёт установка. Раньше молчание устройства
            // просто продолжало цикл: 80 попыток по 30 секунд — до сорока минут
            // с неизменной надписью «Устанавливаем…», и человек не понимал,
            // идёт что-то или всё зависло.
            val started = System.currentTimeMillis()
            var silence = 0
            var lastStatus = "Устанавливаем…"
            var stage = "Install"
            while (System.currentTimeMillis() - started < INSTALL_TIMEOUT_MS) {
                val dict = try { inst.recv(RECV_TIMEOUT_MS) } catch (_: TimeoutException) { null }
                if (dict == null) {
                    silence += 1
                    if (silence >= MAX_SILENT_ROUNDS) {
                        error("iPhone перестал отвечать после отправки IPA. Проверьте приложение на iPhone перед повторной попыткой.")
                    }
                    // Показываем, что ждём именно ответа телефона, и сколько уже.
                    val waited = (System.currentTimeMillis() - started) / 1000
                    onProgress(92f, "$lastStatus ждём ответа iPhone, $waited с")
                    continue
                }
                silence = 0
                val status = dict.str("Status")
                installResponseError(dict, stage, storeIpa)?.let { error(it) }
                val pct = dict.objectForKey("PercentComplete")?.toString()?.toFloatOrNull()
                if (status != null) {
                    stage = status
                    lastStatus = translateInstallStatus(status)
                }
                if (pct != null) onProgress(92f + pct.coerceIn(0f, 100f) * 0.08f, "$lastStatus ${pct.toInt()}%")
                else onProgress(92f, lastStatus)
                if (status == "Complete") {
                    DiagLog.event(DiagEvent.INSTALL_CONFIRMED)
                    onProgress(100f, "Установлено")
                    return
                }
            }
            error("iPhone не подтвердил установку за ${INSTALL_TIMEOUT_MS / 60000} минут. Проверьте приложение на iPhone перед повторной попыткой.")
    }

    private val RECV_TIMEOUT_MS = 10_000
    private val MAX_SILENT_ROUNDS = 6
    private val INSTALL_TIMEOUT_MS = 6 * 60_000L

    /** Статусы installation_proxy приходят по-английски; показываем по-русски. */
    private fun translateInstallStatus(status: String): String = when (status) {
        "CreatingStagingDirectory" -> "Готовим место на iPhone…"
        "ExtractingPackage" -> "Распаковываем на iPhone…"
        "InspectingPackage" -> "Проверяем пакет…"
        "PreflightingApplication" -> "Проверяем приложение…"
        "VerifyingApplication" -> "Проверяем подпись…"
        "CreatingContainer" -> "Создаём контейнер…"
        "InstallingEmbeddedProfile" -> "Ставим профиль…"
        "InstallingApplication" -> "Устанавливаем…"
        "PostflightingApplication" -> "Завершаем…"
        "SandboxingApplication" -> "Настраиваем доступы…"
        "GeneratingApplicationMap" -> "Почти готово…"
        "Complete" -> "Установлено"
        else -> "Устанавливаем…"
    }
}

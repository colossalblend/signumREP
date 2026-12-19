package pw.appbank.signum.data.device

import com.dd.plist.NSDictionary
import com.dd.plist.NSNumber
import com.dd.plist.NSObject
import org.bouncycastle.asn1.ASN1Primitive
import org.bouncycastle.asn1.pkcs.RSAPublicKey
import org.bouncycastle.asn1.x500.X500Name
import org.bouncycastle.asn1.x509.BasicConstraints
import org.bouncycastle.asn1.x509.Extension
import org.bouncycastle.asn1.x509.KeyUsage
import org.bouncycastle.cert.jcajce.JcaX509ExtensionUtils
import org.bouncycastle.cert.jcajce.JcaX509CertificateConverter
import org.bouncycastle.cert.jcajce.JcaX509v3CertificateBuilder
import org.bouncycastle.operator.jcajce.JcaContentSignerBuilder
import pw.appbank.signum.data.apple.Plist
import pw.appbank.signum.data.apple.data
import pw.appbank.signum.data.apple.dict
import pw.appbank.signum.data.apple.str
import pw.appbank.signum.data.api.DiagEvent
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.data.models.InstalledApp
import pw.appbank.signum.data.settings.SettingsStore
import java.io.ByteArrayInputStream
import java.math.BigInteger
import java.nio.ByteBuffer
import java.security.KeyFactory
import java.security.KeyPair
import java.security.KeyPairGenerator
import java.security.PrivateKey
import java.security.PublicKey
import java.security.SecureRandom
import java.security.cert.CertificateFactory
import java.security.cert.X509Certificate
import java.security.spec.PKCS8EncodedKeySpec
import java.security.spec.RSAPublicKeySpec
import java.security.spec.X509EncodedKeySpec
import java.util.Date
import java.util.UUID
import javax.net.ssl.SSLContext
import javax.net.ssl.TrustManager
import javax.net.ssl.X509TrustManager

class LockdownClient internal constructor(
    private val store: SettingsStore,
    private var stream: DeviceStream,
    private val wifi: WifiSession? = null,
) {
    private var sessionId: String? = null
    private var ssl = false
    private var tls: TlsPipe? = null

    fun queryType(): String {
        val r = request(mapOf("Request" to "QueryType"))
        if (wifi != null) return r.str("Type").orEmpty()
        val type = r.str("Type") ?: r.str("Request") ?: "com.apple.mobile.lockdown"
        android.util.Log.i("SignumPair", "queryType=$type")
        return type
    }

    fun getValue(domain: String? = null, key: String? = null): NSDictionary {
        val fields = mutableMapOf<String, Any?>("Request" to "GetValue")
        if (domain != null) fields["Domain"] = domain
        if (key != null) fields["Key"] = key
        return request(fields)
    }

    fun freeStorage(): Long? {
        val disk = getValue("com.apple.disk_usage").dict("Value") ?: return null
        val free = (disk.str("TotalDataAvailable") ?: disk.str("AmountDataAvailable"))?.toLongOrNull() ?: return null
        val capacity = disk.str("TotalDiskCapacity")?.toLongOrNull() ?: Long.MAX_VALUE
        return free.takeIf { capacity > 0 && it in 0L..capacity }
    }

    fun readInfo(): DeviceInfo {
        val name = stringValue("DeviceName")
        val udid = stringValue("UniqueDeviceID") ?: error("Не удалось определить iPhone")
        val product = stringValue("ProductType")
        val version = stringValue("ProductVersion")
        val battery = runCatching {
            getValue("com.apple.mobile.battery", "BatteryCurrentCapacity")
                .objectForKey("Value")
                ?.toString()
                ?.toIntOrNull()
        }.getOrNull()
        return DeviceInfo(
            udid = udid,
            productType = product,
            productVersion = version,
            deviceName = name,
            battery = battery?.takeIf { it in 0..100 },
            connection = if (wifi == null) "usb" else "wifi",
            paired = pairingFile(udid).exists(),
        )
    }

    fun pair(
        deviceNameHint: String = "Android",
        force: Boolean = false,
        onStatus: (String) -> Unit = {},
        expectedUdid: String? = null,
    ): DeviceInfo {
        check(wifi == null) { "Для первого сопряжения подключите iPhone по USB." }
        val info = readInfo()
        requireTargetDevice(expectedUdid, info.udid)
        val existing = pairingFile(info.udid)
        if (existing.exists() && !force) {
            android.util.Log.i("SignumPair", "using saved pairing")
            return info.copy(paired = true)
        }
        if (force && existing.exists()) {
            val old = runCatching { Plist.parse(existing.readBytes()) }.getOrNull()
            val oldHost = old?.str("HostID")
            if (!oldHost.isNullOrBlank()) {
                runCatching {
                    request(mapOf("Request" to "Unpair", "PairRecord" to mapOf("HostID" to oldHost)))
                }
            }
            existing.delete()
        }
        val hostId = UUID.randomUUID().toString().uppercase()
        val buid = loadOrCreateBuid()
        val rootKeys = generateKeys()
        val hostKeys = generateKeys()
        val rootCert = selfSigned(rootKeys, "Signum Root CA", ca = true)
        val hostCert = signedCert(rootKeys, rootCert, hostKeys.public, "Signum Host", ca = false)
        val devicePub = readDevicePublicKey()
        val deviceCert = signedCert(rootKeys, rootCert, devicePub, "Device", ca = false)
        val wifi = runCatching { stringValue("WiFiAddress") }.getOrNull()
        android.util.Log.i("SignumPair", "pair start")
        val pairRecord = mutableMapOf<String, Any?>(
            "DeviceCertificate" to pemCert(deviceCert),
            "HostCertificate" to pemCert(hostCert),
            "RootCertificate" to pemCert(rootCert),
            "HostID" to hostId,
            "SystemBUID" to buid,
        )
        if (!wifi.isNullOrBlank()) pairRecord["WiFiMACAddress"] = wifi
        repeat(15) { attempt ->
            onStatus("Разблокируйте iPhone и нажмите «Доверять этому компьютеру»… (${attempt + 1}/15)")
            val resp = request(
                mapOf(
                    "Request" to "Pair",
                    "PairRecord" to pairRecord,
                    "ProtocolVersion" to "2",
                    "PairingOptions" to mapOf("ExtendedPairingErrors" to true),
                ),
            )
            val err = resp.str("Error")
            android.util.Log.i("SignumPair", "try=${attempt + 1} err=$err")
            if (err == null) {
                val escrow = resp.objectForKey("EscrowBag")
                val fromDevice = resp.objectForKey("DeviceCertificate")
                val record = Plist.dict(
                    "HostID" to hostId,
                    "SystemBUID" to buid,
                    "HostCertificate" to pemCert(hostCert),
                    "HostPrivateKey" to pemKey(hostKeys.private),
                    "RootCertificate" to pemCert(rootCert),
                    "RootPrivateKey" to pemKey(rootKeys.private),
                    "DeviceCertificate" to ((fromDevice as? com.dd.plist.NSData)?.bytes() ?: deviceCert?.let(::pemCert)),
                    "EscrowBag" to (escrow as? com.dd.plist.NSData)?.bytes(),
                    "DeviceName" to (info.deviceName ?: deviceNameHint),
                    "WiFiMACAddress" to wifi,
                )
                existing.parentFile?.mkdirs()
                existing.writeBytes(Plist.xml(record))
                return info.copy(paired = true)
            }
            when {
                err.contains("UserDenied", true) ->
                    error("На iPhone нажмите «Доверять» и введите код-пароль.")
                err.contains("PasswordProtected", true) ||
                    err.contains("PairingDialogResponsePending", true) ||
                    err.contains("PairingDialog", true) ->
                    Thread.sleep(2_000)
                else -> {
                    if (attempt < 2) Thread.sleep(1_000) else error("Не удалось установить доверие. Разблокируйте iPhone и нажмите «Доверять».")
                }
            }
        }
        error(
            "На iPhone не появилось «Доверять». " +
                "Разблокируйте телефон, оставьте экран включённым и нажмите «Доверять» ещё раз.",
        )
    }

    fun startSession(udid: String, mux: UsbMux? = null) {
        if (mux != null) reconnect(mux)
        try {
            doStartSession(udid)
        } catch (e: Exception) {
            if (mux == null) throw e
            val msg = e.message.orEmpty()
            val pairBroken = msg.contains("InvalidHostID", true) ||
                msg.contains("InvalidPair", true) ||
                (msg.contains("Сессия lockdown") && !msg.contains("matching", true))
            if (!pairBroken) {
                android.util.Log.w("SignumPair", "StartSession/TLS failed, keep pairing: $msg")
                throw e
            }
            android.util.Log.w("SignumPair", "StartSession failed, re-pair: $msg")
            reconnect(mux)
            pair(force = true, expectedUdid = udid)
            reconnect(mux)
            doStartSession(udid)
        }
    }

    fun reconnect(mux: UsbMux) {
        tls = null
        ssl = false
        sessionId = null
        runCatching { stream.close() }
        stream = mux.connect(UsbMux.LOCKDOWN_PORT)
        queryType()
    }

    private fun doStartSession(udid: String) {
        val rec = Plist.parse(pairingFile(udid).readBytes())
        val hostId = rec.str("HostID") ?: error("Не удалось прочитать данные доверия")
        val buid = rec.str("SystemBUID") ?: error("Не удалось прочитать данные доверия")
        pw.appbank.signum.data.api.DebugDump.pair("StartSession")
        val resp = request(
            mapOf(
                "Request" to "StartSession",
                "HostID" to hostId,
                "SystemBUID" to buid,
            ),
        )
        val err = resp.str("Error")
        val enableSsl = resp.objectForKey("EnableSessionSSL")
        sessionId = resp.str("SessionID")
        pw.appbank.signum.data.api.DebugDump.pair(
            "StartSession err=$err ssl=$enableSsl",
        )
        if (err == "InvalidHostID" || err == "InvalidPairRecord") error("Сессия lockdown: $err")
        if (err != null || sessionId.isNullOrBlank()) error("Не удалось начать сессию с iPhone. Разблокируйте устройство и проверьте доверие.")
        if (enableSsl?.toString() == "true" || (enableSsl as? com.dd.plist.NSNumber)?.boolValue() == true) {
            ssl = true
            tls = TlsPipe.start(stream, pairingFile(udid), pinDevice = wifi != null)
            val probe = runCatching { stringValue("ProductVersion") }
            pw.appbank.signum.data.api.DebugDump.pair(
                "tls probe ProductVersion=${probe.getOrNull()} err=${probe.exceptionOrNull()?.message}",
            )
            probe.exceptionOrNull()?.let { throw it }
        }
        check(wifi == null || tls != null) { "iPhone не подтвердил защищённую сессию по Wi-Fi. Подключите его по USB." }
    }

    internal fun enableWifiSync() {
        check(wifi == null && tls != null) { "Подключите iPhone по USB и подтвердите доверие." }
        val domain = "com.apple.mobile.wireless_lockdown"
        val key = "EnableWifiConnections"
        val result = request(mapOf("Request" to "SetValue", "Domain" to domain, "Key" to key, "Value" to true))
        check(result.str("Error") == null && (getValue(domain, key).objectForKey("Value") as? NSNumber)?.boolValue() == true) {
            "iPhone не подтвердил синхронизацию по Wi-Fi. Разблокируйте его и повторите по USB."
        }
    }

    internal fun wallpaper(mux: UsbMux, udid: String): ByteArray? {
        if (stringValue("UniqueDeviceID") != udid) return null
        startSession(udid)
        if (sessionId.isNullOrBlank()) return null
        val response = request(mapOf("Request" to "StartService", "Service" to "com.apple.springboardservices"))
        if (response.str("Error") != null) return null
        val port = response.str("Port")?.toIntOrNull()?.takeIf { it in 1..65535 } ?: return null
        val service = mux.connect(port, 1_000)
        try {
            val secure = response.objectForKey("EnableServiceSSL")
            val pipe = if ((secure as? NSNumber)?.boolValue() == true || secure?.toString() == "true") {
                TlsPipe.start(service, pairingFile(udid))
            } else RawPipe(service)
            for (name in listOf("homescreen", "lockscreen")) {
                val xml = Plist.xml(Plist.dict("command" to "getWallpaperPreviewImage", "wallpaperName" to name))
                pipe.write(ByteBuffer.allocate(4).putInt(xml.size).array() + xml)
                val size = ByteBuffer.wrap(pipe.readExact(4, 1_500)).int
                if (size !in 1..(8 * 1024 * 1024)) return null
                val reply = com.dd.plist.PropertyListParser.parse(pipe.readExact(size, 2_500)) as? NSDictionary
                val png = reply?.data("pngData") ?: continue
                if (png.size >= 24 && ByteBuffer.wrap(png).long == 0x89504E470D0A1A0AuL.toLong()) return png
            }
            return null
        } finally {
            service.close()
        }
    }

    internal fun openService(name: String, mux: UsbMux?, udid: String): BytePipe {
        val resp = request(mapOf("Request" to "StartService", "Service" to name))
        val err = resp.str("Error")
        if (err == "PasswordProtected" || err == "DeviceLocked") error("Разблокируйте iPhone и повторите установку.")
        if (err != null) error("Не удалось подключиться к iPhone")
        val port = resp.str("Port")?.toIntOrNull()?.takeIf { it in 1..65535 }
            ?: error("Не удалось подключиться к iPhone")
        val secure = resp.objectForKey("EnableServiceSSL")
        val useTls = (secure as? NSNumber)?.boolValue() == true || secure?.toString() == "true"
        check(wifi == null || useTls) { "iPhone не предложил защищённую передачу по Wi-Fi. Используйте USB." }
        val service = wifi?.connect(port) ?: checkNotNull(mux).connect(port)
        return if (useTls) {
            TlsPipe.start(service, pairingFile(udid), pinDevice = wifi != null)
        } else RawPipe(service)
    }

    private fun validatePair(udid: String) {
        val rec = Plist.parse(pairingFile(udid).readBytes())
        val record = mutableMapOf<String, Any?>()
        for (key in listOf("HostID", "SystemBUID", "HostCertificate", "RootCertificate", "DeviceCertificate")) {
            rec.data(key)?.let { record[key] = it } ?: rec.str(key)?.let { record[key] = it }
        }
        if (record["HostID"] == null) return
        val resp = request(mapOf("Request" to "ValidatePair", "PairRecord" to record))
        val err = resp.str("Error")
        if (!err.isNullOrBlank()) android.util.Log.w("SignumPair", "ValidatePair $err")
        else android.util.Log.i("SignumPair", "ValidatePair ok")
    }

    private fun stringValue(key: String): String? {
        val r = getValue(key = key)
        return r.str("Value") ?: r.str(key)
    }

    private fun request(fields: Map<String, Any?>): NSDictionary {
        val merged = linkedMapOf<String, Any?>("Label" to "Signum")
        sessionId?.let { merged["SessionID"] = it }
        merged.putAll(fields)
        val dict = Plist.dict(*merged.entries.map { it.key to it.value }.toTypedArray())
        val xml = String(Plist.xml(dict), Charsets.UTF_8)
            .replace(Regex("<!DOCTYPE[^>]*>\\s*", RegexOption.IGNORE_CASE), "")
            .toByteArray()
        val header = ByteBuffer.allocate(4).putInt(xml.size).array()
        writeAll(header + xml)
        val lenBytes = readAll(4, 12_000)
        val len = ByteBuffer.wrap(lenBytes).int
        if (len <= 0 || len > 8_000_000) error("Повреждённый ответ iPhone")
        val payload = readAll(len, 20_000)
        return Plist.parse(payload)
    }

    private fun writeAll(data: ByteArray) {
        (tls ?: RawPipe(stream)).write(data)
    }

    private fun readAll(count: Int, timeoutMs: Int): ByteArray {
        return (tls ?: RawPipe(stream)).readExact(count, timeoutMs)
    }

    fun pairingFile(udid: String): java.io.File {
        require(udid.matches(Regex("[A-Fa-f0-9-]{16,64}"))) { "Некорректный идентификатор iPhone." }
        return java.io.File(store.pairingDir(), "$udid.plist")
    }

    private fun loadOrCreateBuid(): String {
        val file = java.io.File(store.filesDir(), "system_buid.txt")
        if (file.exists()) {
            val old = file.readText().trim()
            if (old.isNotEmpty()) return old
        }
        val created = UUID.randomUUID().toString().uppercase()
        file.writeText(created)
        return created
    }

    private fun pemCert(cert: X509Certificate): ByteArray = pemBlock("CERTIFICATE", cert.encoded)

    private fun pemKey(key: PrivateKey): ByteArray = pemBlock("PRIVATE KEY", key.encoded)

    private fun pemBlock(type: String, der: ByteArray): ByteArray {
        val b64 = android.util.Base64.encodeToString(der, android.util.Base64.NO_WRAP)
        val lines = b64.chunked(64).joinToString("\n")
        return "-----BEGIN $type-----\n$lines\n-----END $type-----\n".toByteArray()
    }

    private fun generateKeys(): KeyPair {
        val g = KeyPairGenerator.getInstance("RSA")
        g.initialize(2048)
        return g.generateKeyPair()
    }

    private fun readDevicePublicKey(): PublicKey {
        val raw = getValue(key = "DevicePublicKey")
        val bytes = raw.data("Value")
            ?: raw.str("Value")?.toByteArray(Charsets.US_ASCII)
            ?: error("Не удалось получить данные iPhone")
        return parseRsaPublic(bytes)
    }

    private fun parseRsaPublic(bytes: ByteArray): PublicKey {
        val text = runCatching { bytes.toString(Charsets.US_ASCII) }.getOrDefault("")
        val der = if (text.contains("BEGIN")) decodePem(text) else bytes
        runCatching {
            KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(der))
        }.getOrNull()?.let { return it }
        val rsa = RSAPublicKey.getInstance(ASN1Primitive.fromByteArray(der))
        return KeyFactory.getInstance("RSA").generatePublic(RSAPublicKeySpec(rsa.modulus, rsa.publicExponent))
    }

    private fun decodePem(text: String): ByteArray {
        val b64 = text.lineSequence()
            .filter { it.isNotBlank() && !it.contains("BEGIN") && !it.contains("END") }
            .joinToString("")
        return android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
    }

    private fun selfSigned(keys: KeyPair, cn: String, ca: Boolean): X509Certificate {
        return signedCert(keys, null, keys.public, cn, ca)
    }

    private fun signedCert(
        issuerKeys: KeyPair,
        issuerCert: X509Certificate?,
        subjectKey: PublicKey,
        cn: String,
        ca: Boolean,
    ): X509Certificate {
        val now = Date()
        val until = Date(now.time + 3650L * 24 * 3600 * 1000)
        val subject = X500Name("CN=$cn")
        val issuer = if (issuerCert != null) X500Name(issuerCert.subjectX500Principal.name) else subject
        val serial = BigInteger(64, SecureRandom()).abs().max(BigInteger.ONE)
        val builder = JcaX509v3CertificateBuilder(
            issuer,
            serial,
            now,
            until,
            subject,
            subjectKey,
        )
        builder.addExtension(Extension.basicConstraints, true, BasicConstraints(ca))
        if (!ca) {
            builder.addExtension(
                Extension.keyUsage,
                true,
                KeyUsage(KeyUsage.digitalSignature or KeyUsage.keyEncipherment),
            )
            val ski = JcaX509ExtensionUtils().createSubjectKeyIdentifier(subjectKey)
            builder.addExtension(Extension.subjectKeyIdentifier, false, ski)
        }
        val signer = JcaContentSignerBuilder("SHA256WithRSA").build(issuerKeys.private)
        return JcaX509CertificateConverter().getCertificate(builder.build(signer))
    }

    companion object {
        fun trustAll(): X509TrustManager = object : X509TrustManager {
            override fun checkClientTrusted(c: Array<X509Certificate>, a: String) {}
            override fun checkServerTrusted(c: Array<X509Certificate>, a: String) {}
            override fun getAcceptedIssuers(): Array<X509Certificate> = emptyArray()
        }

        fun trustAllContext(): SSLContext {
            val ctx = SSLContext.getInstance("TLS")
            ctx.init(null, arrayOf<TrustManager>(trustAll()), SecureRandom())
            return ctx
        }
    }
}

internal fun matchesUdid(a: String, b: String): Boolean =
    a.isNotBlank() && a.replace("-", "").equals(b.replace("-", ""), ignoreCase = true)

internal fun requireTargetDevice(expected: String?, actual: String) {
    check(expected.isNullOrBlank() || matchesUdid(expected, actual)) {
        "Подключён другой iPhone. Подключите выбранное устройство и повторите задачу."
    }
}

class DeviceService(
    private val context: android.content.Context,
    private val store: SettingsStore,
) {
    @Volatile
    private var claimed: ClaimedAppleUsb? = null

    @Volatile
    var onUsbChange: (() -> Unit)? = null

    @Volatile
    var hostActivity: android.app.Activity? = null

    @Volatile
    private var sessionBusy = false

    // Один сеанс с iPhone за раз. ReentrantLock, а не synchronized: списку
    // устройств нужен tryLock — он не должен ждать конца многоминутной установки.
    private val usbLock = java.util.concurrent.locks.ReentrantLock()

    /** Последняя известная версия iOS по серийному номеру — пока USB занят установкой. */
    private val knownInfo = java.util.concurrent.ConcurrentHashMap<String, DeviceInfo>()

    suspend fun preview(udid: String): ByteArray? {
        val job = kotlinx.coroutines.currentCoroutineContext()[kotlinx.coroutines.Job]
        if (!udid.matches(Regex("[A-Fa-f0-9-]{16,64}")) || usbLock.hasQueuedThreads() || !usbLock.tryLock()) return null
        return try {
            if (!java.io.File(store.pairingDir(), "$udid.plist").isFile) return null
            val device = AppleUsb.listAppleDevices(context).firstOrNull {
                AppleUsb.hasPermission(context, it) && matchesUdid(udid, it.serialNumber.orEmpty())
            } ?: return null
            val deadline = android.os.SystemClock.elapsedRealtime() + 4_000
            fun checkActive() {
                check(job?.isActive != false && !usbLock.hasQueuedThreads() && android.os.SystemClock.elapsedRealtime() < deadline)
            }
            checkActive()
            val claim = AppleUsb.claim(context, device, preview = true)
            try {
                val mux = UsbMux(UsbLink(claim, ::checkActive))
                mux.handshake(2_000)
                LockdownClient(store, mux.connect(UsbMux.LOCKDOWN_PORT)).wallpaper(mux, udid)
            } finally {
                AppleUsb.release(claim)
            }
        } catch (_: Exception) {
            null
        } finally {
            usbLock.unlock()
        }
    }

    private val permissionWaiters = java.util.concurrent.ConcurrentHashMap<Int, java.util.concurrent.CountDownLatch>()

    fun notifyUsbChanged() {
        onUsbChange?.invoke()
    }

    fun onUsbIntent(action: String, device: android.hardware.usb.UsbDevice?, granted: Boolean) {
        if (device != null && (action == USB_PERMISSION || action == android.hardware.usb.UsbManager.ACTION_USB_DEVICE_DETACHED)) {
            permissionWaiters.remove(device.deviceId)?.countDown()
        }
        if (sessionBusy) return
        if (action == android.hardware.usb.UsbManager.ACTION_USB_DEVICE_ATTACHED &&
            device != null &&
            AppleUsb.looksLikeIphone(device) &&
            !AppleUsb.hasPermission(context, device)
        ) {
            runCatching { AppleUsb.requestPermission(hostActivity ?: context, device) }
        }
        onUsbChange?.invoke()
    }

    fun attached(): List<UsbPreview> =
        AppleUsb.listAppleDevices(context).map {
            UsbPreview(
                name = it.productName ?: "iPhone",
                serial = runCatching { it.serialNumber }.getOrNull(),
                deviceName = it.deviceName,
                hasPermission = AppleUsb.hasPermission(context, it),
            )
        }

    fun requestAccess(): String {
        val apple = AppleUsb.listAppleDevices(context)
        if (apple.isEmpty()) {
            val others = AppleUsb.allDevices(context)
            return if (others.isEmpty()) {
                "iPhone не виден. Подключите разблокированный iPhone кабелем USB‑C и повторите."
            } else {
                "iPhone не найден. Отключите другие USB-устройства и подключите iPhone напрямую."
            }
        }
        val selected = store.load().selectedDeviceUdid
        val first = apple.firstOrNull { dev ->
            selected == "usb-${dev.deviceId}" || (!selected.isNullOrBlank() &&
                runCatching { matchesUdid(selected, dev.serialNumber.orEmpty()) }.getOrDefault(false))
        } ?: apple.singleOrNull() ?: return "Сначала выберите iPhone в списке устройств."
        if (AppleUsb.hasPermission(context, first)) {
            return "USB уже разрешён: ${first.productName ?: "iPhone"}"
        }
        return try {
            AppleUsb.requestPermission(hostActivity ?: context, first)
            "Разрешите доступ к «${first.productName ?: "iPhone"}» в системном окне и не сворачивайте Signum."
        } catch (e: Exception) {
            "Не удалось запросить USB: ${e.message ?: e.javaClass.simpleName}"
        }
    }

    fun withDevice(
        onStatus: (String) -> Unit = {},
        forcePair: Boolean = false,
        expectedUdid: String? = store.load().selectedDeviceUdid,
        waitForReconnect: Boolean = false,
        block: (LockdownClient, UsbMux) -> Unit,
    ): DeviceInfo {
        usbLock.lock()
        try {
            var target = expectedUdid?.takeIf { it.isNotBlank() }
            sessionBusy = true
            var last: Exception? = null
            try {
                repeat(4) { attempt ->
                    onStatus(if (attempt == 0) "Подключаем iPhone…" else "Связь сбросилась, подключаемся снова… (${attempt + 1}/4)")
                    try {
                        val live = awaitDevice(target, waitForReconnect, onStatus)
                        if (target?.startsWith("usb-") == true || target == null) {
                            target = runCatching { live.serialNumber }.getOrNull()?.takeIf { it.isNotBlank() }
                                ?: error("Не удалось определить серийный номер iPhone. Разрешите доступ к USB.")
                        }
                        val claim = AppleUsb.claim(context, live)
                        claimed = claim
                        val mux = UsbMux(UsbLink(claim))
                        onStatus("Связь с iPhone…")
                        Thread.sleep(300L + attempt * 200L)
                        mux.handshake()
                        val stream = mux.connect(UsbMux.LOCKDOWN_PORT)
                        Thread.sleep(80)
                        val lock = LockdownClient(store, stream)
                        lock.queryType()
                        val info = lock.pair(force = forcePair, onStatus = onStatus, expectedUdid = target)
                        target = info.udid
                        val selected = store.load().selectedDeviceUdid
                        if (selected.isNullOrBlank() || selected == "usb-${live.deviceId}") {
                            store.save(store.load().copy(selectedDeviceUdid = info.udid))
                        }
                        block(lock, mux)
                        return info
                    } catch (e: Exception) {
                        last = e
                        android.util.Log.w("SignumUsb", "session try=${attempt + 1}", e)
                        claimed?.let { AppleUsb.release(it) }
                        claimed = null
                        if (!isUsbReset(e) || attempt == 3) throw e
                        Thread.sleep(500L * (attempt + 1))
                    }
                }
                throw last ?: IllegalStateException("Не удалось связаться с iPhone")
            } finally {
                claimed?.let { AppleUsb.release(it) }
                claimed = null
                sessionBusy = false
            }
        } finally {
            usbLock.unlock()
        }
    }

    fun enableWifiSync(udid: String): DeviceInfo {
        val info = withDevice(expectedUdid = udid) { lock, mux ->
            val id = lock.readInfo().udid
            requireTargetDevice(udid, id)
            lock.startSession(id, mux)
            lock.enableWifiSync()
        }
        DiagLog.event(DiagEvent.WIFI_DEVICE_ENABLED)
        return info
    }

    /** A network connection may use an existing USB pairing, never create or replace one. */
    internal fun withWifiDevice(
        host: String,
        expectedUdid: String?,
        onStatus: (String) -> Unit,
        block: (LockdownClient, DeviceInfo, WifiSession) -> Unit,
    ) {
        val address = wifiAddress(host) ?: error("Укажите локальный IPv4-адрес iPhone в сети Wi-Fi.")
        val target = expectedUdid?.takeIf { it.matches(Regex("[A-Fa-f0-9-]{16,64}")) }
            ?: error("Сначала подключите выбранный iPhone по USB и подтвердите доверие.")
        check(java.io.File(store.pairingDir(), "$target.plist").isFile) { "Подключите iPhone по USB и нажмите «Доверять»." }
        usbLock.lock()
        try {
            sessionBusy = true
            onStatus("Проверяем доверие iPhone по Wi-Fi…")
            DiagLog.event(DiagEvent.WIFI_DEVICE_CONNECT)
            WifiSession(address).use { network ->
                val lock = LockdownClient(store, network.connect(UsbMux.LOCKDOWN_PORT), network)
                check(lock.queryType() == "com.apple.mobile.lockdown") { "Проверьте IP-адрес iPhone в сети Wi-Fi." }
                lock.startSession(target)
                val info = lock.readInfo()
                requireTargetDevice(target, info.udid)
                DiagLog.event(DiagEvent.WIFI_DEVICE_VERIFIED)
                network.startHeartbeat(ServicePlist(lock.openService("com.apple.mobile.heartbeat", null, target)))
                block(lock, info, network)
            }
        } finally {
            sessionBusy = false
            usbLock.unlock()
        }
    }

    private fun isUsbReset(e: Exception): Boolean {
        if (e is UsbResetException || e is java.util.concurrent.TimeoutException) return true
        val msg = e.message.orEmpty()
        return msg.contains("сброс", true) || msg.contains("reset", true) ||
            msg.contains("DETACH", true) || msg.contains("timeout", true)
    }

    private fun awaitDevice(target: String?, wait: Boolean, onStatus: (String) -> Unit): android.hardware.usb.UsbDevice {
        val deadline = android.os.SystemClock.elapsedRealtime() + if (wait) 120_000L else 500L
        while (true) {
            val devices = AppleUsb.listAppleDevices(context)
            val device = when {
                target == null -> devices.singleOrNull()
                target.startsWith("usb-") -> devices.firstOrNull { "usb-${it.deviceId}" == target }
                else -> devices.firstOrNull { dev ->
                    runCatching { matchesUdid(target, dev.serialNumber.orEmpty()) }.getOrDefault(false)
                } ?: devices.singleOrNull()?.takeUnless { AppleUsb.hasPermission(context, it) }
            }
            if (device != null) {
                if (!AppleUsb.hasPermission(context, device)) {
                    onStatus("Разрешите доступ к USB на Android…")
                    if (!waitForPermission(device, onStatus)) error("Разрешите доступ к USB на Android и повторите.")
                }
                if (target == null || target.startsWith("usb-") || matchesUdid(target, device.serialNumber.orEmpty())) return device
            }
            if (target == null && devices.size > 1) error("Выберите нужный iPhone на вкладке «iPhone».")
            if (android.os.SystemClock.elapsedRealtime() >= deadline) {
                error("Подключите выбранный iPhone по USB, разблокируйте его и повторите задачу.")
            }
            onStatus("Ждём подключения выбранного iPhone по USB…")
            Thread.sleep(500)
        }
    }

    private fun waitForPermission(device: android.hardware.usb.UsbDevice, onStatus: (String) -> Unit): Boolean {
        if (AppleUsb.hasPermission(context, device)) return true
        val latch = java.util.concurrent.CountDownLatch(1)
        permissionWaiters[device.deviceId] = latch
        return try {
            AppleUsb.requestPermission(hostActivity ?: context, device)
            for (tick in 1..90) {
                if (latch.await(1, java.util.concurrent.TimeUnit.SECONDS) || AppleUsb.hasPermission(context, device)) break
                onStatus("Разрешите доступ к USB на Android…")
            }
            AppleUsb.hasPermission(context, device)
        } finally {
            permissionWaiters.remove(device.deviceId, latch)
        }
    }

    fun listDevices(): List<pw.appbank.signum.data.models.DeviceInfo> {
        return AppleUsb.listAppleDevices(context).map { dev ->
            val serial = runCatching { dev.serialNumber }.getOrNull()?.takeIf { it.isNotBlank() }
            val info = probeInfo(dev, serial)
            val udid = info?.udid ?: serial ?: "usb-${dev.deviceId}"
            val pairingExists = serial != null && java.io.File(store.pairingDir(), "$udid.plist").exists()
            info?.copy(paired = pairingExists) ?: DeviceInfo(
                udid = udid,
                productType = dev.productName,
                deviceName = dev.productName ?: "iPhone",
                connection = "usb",
                paired = pairingExists,
            )
        }
    }

    /**
     * Версия iOS для списка устройств. Захват USB силой (claimInterface force)
     * посреди идущей установки отбирал интерфейс у неё и ронял установку —
     * поэтому, пока USB занят, показываем последнюю известную версию.
     */
    private fun probeInfo(dev: android.hardware.usb.UsbDevice, serial: String?): DeviceInfo? {
        if (!AppleUsb.hasPermission(context, dev)) return null
        if (!usbLock.tryLock()) return serial?.let { knownInfo[it] }
        return try {
            runCatching {
                val claim = AppleUsb.claim(context, dev)
                try {
                    val mux = UsbMux(UsbLink(claim))
                    mux.handshake()
                    val client = LockdownClient(store, mux.connect(UsbMux.LOCKDOWN_PORT))
                    val info = client.readInfo()
                    info.copy(freeStorage = if (info.paired) runCatching { client.freeStorage() }.getOrNull() else null)
                } finally { AppleUsb.release(claim) }
            }.getOrNull()?.also { v -> if (serial != null) knownInfo[serial] = v }
                ?: serial?.let { knownInfo[it] }
        } finally {
            usbLock.unlock()
        }
    }

    fun trust(): String {
        var msg = "Доверие установлено"
        val info = withDevice(onStatus = { status -> msg = status }, forcePair = true) { _, _ -> }
        msg = "Доверие установлено: ${info.deviceName ?: "iPhone"}. Можно ставить приложения."
        return msg
    }

    fun installedApps(): List<InstalledApp> {
        var apps: List<InstalledApp> = emptyList()
        withDevice { lock, mux ->
            val info = lock.readInfo()
            lock.startSession(info.udid, mux)
            val svc = lock.openService("com.apple.mobile.installation_proxy", mux, info.udid)
            val proxy = ServicePlist(svc)
            apps = proxy.browseApps()
        }
        return apps
    }

    data class UsbPreview(
        val name: String,
        val serial: String?,
        val deviceName: String,
        val hasPermission: Boolean,
    )
}

internal class ServicePlist(private val stream: BytePipe) {
    fun send(fields: Map<String, Any?>) {
        val xml = Plist.xml(Plist.dict(*fields.entries.map { it.key to it.value }.toTypedArray()))
        val header = ByteBuffer.allocate(4).putInt(xml.size).array()
        stream.write(header + xml)
    }

    fun recv(timeout: Int = 20_000): NSDictionary {
        val lenBytes = stream.readExact(4, timeout)
        val len = ByteBuffer.wrap(lenBytes).int
        check(len in 1..(16 * 1024 * 1024)) { "iPhone прислал некорректный размер ответа." }
        val payload = try { stream.readExact(len, timeout) } catch (_: java.util.concurrent.TimeoutException) {
            throw UsbResetException("ответ iPhone прервался")
        }
        return Plist.parse(payload)
    }

    fun browseApps(): List<InstalledApp> {
        send(
            mapOf(
                    "Command" to "Browse",
                    "ClientOptions" to mapOf(
                    "ApplicationType" to "Any",
                    "ReturnAttributes" to listOf(
                        "CFBundleIdentifier",
                        "CFBundleName",
                        "CFBundleDisplayName",
                        "CFBundleShortVersionString",
                        "CFBundleVersion",
                        "IsPlaceholder",
                        "iTunesMetadata",
                        "iTunesStoreItemIdentifier",
                    ),
                ),
            ),
        )
        val apps = mutableListOf<InstalledApp>()
        repeat(512) {
            val dict = recv(15_000)
            if (dict.str("Error") != null) error("Не удалось получить список приложений. Разблокируйте iPhone и повторите.")
            val status = dict.str("Status")
            val list = dict.objectForKey("CurrentList") as? com.dd.plist.NSArray
            if (list != null) {
                for (i in 0 until list.count()) {
                    val d = list.objectAtIndex(i) as? NSDictionary ?: continue
                    val bid = d.str("CFBundleIdentifier") ?: continue
                    apps += InstalledApp(
                        bundleId = bid,
                        name = d.str("CFBundleDisplayName") ?: d.str("CFBundleName"),
                        version = d.str("CFBundleShortVersionString") ?: d.str("CFBundleVersion"),
                        appStoreId = d.str("iTunesStoreItemIdentifier") ?: d.dict("iTunesMetadata")?.str("itemId")
                            ?: d.data("iTunesMetadata")?.let(::itemIdFromMetadata),
                        isPlaceholder = placeholderFlag(d.objectForKey("IsPlaceholder")),
                    )
                }
            }
            if (status == "Complete") return apps.distinctBy { it.bundleId }
        }
        error("iPhone не завершил передачу списка приложений. Повторите запрос.")
    }
}

internal fun placeholderFlag(value: NSObject?): Boolean = when (value) {
    is NSNumber -> value.boolValue()
    else -> value?.toString()?.trim()?.let { it.equals("true", true) || it == "1" } == true
}

internal fun itemIdFromMetadata(bytes: ByteArray): String? = runCatching {
    val dict = Plist.parse(bytes)
    fun find(value: Any?): String? = when (value) {
        is NSDictionary -> sequenceOf("itemId", "iTunesStoreItemIdentifier", "trackId")
            .mapNotNull { key -> value.str(key)?.takeIf { id -> id.isNotEmpty() && id.all { it in '0'..'9' } } }
            .firstOrNull()
            ?: value.allKeys().asSequence().map { value.objectForKey(it) }
                .filter { it is NSDictionary || it is com.dd.plist.NSArray }
                .mapNotNull { find(it) }.firstOrNull()
        is com.dd.plist.NSArray -> (0 until value.count()).asSequence()
            .mapNotNull { find(value.objectAtIndex(it)) }.firstOrNull()
        else -> null
    }
    find(dict)
}.getOrNull()

internal interface BytePipe {
    fun write(data: ByteArray)
    fun readExact(count: Int, timeoutMs: Int): ByteArray
}

private class RawPipe(private val stream: DeviceStream) : BytePipe {
    override fun write(data: ByteArray) = stream.write(data)
    override fun readExact(count: Int, timeoutMs: Int) = stream.readExact(count, timeoutMs)
}

private class TlsPipe(private val tls: BcTlsPipe) : BytePipe {
    override fun write(data: ByteArray) = tls.write(data)
    override fun readExact(count: Int, timeoutMs: Int) = tls.readExact(count, timeoutMs)

    companion object {
        fun start(raw: DeviceStream, pairing: java.io.File, pinDevice: Boolean = false): TlsPipe {
            val rec = Plist.parse(pairing.readBytes())
            val hostCertDer = decodePemOrDer(
                rec.data("HostCertificate") ?: error("Не удалось прочитать данные доверия"),
                "CERTIFICATE",
            )
            val rootCertDer = rec.data("RootCertificate")?.let { decodePemOrDer(it, "CERTIFICATE") }
            val hostKey = keyFrom(rec.data("HostPrivateKey") ?: error("Не удалось прочитать данные доверия"))
            val hostCert = certFrom(rec.data("HostCertificate") ?: error("Не удалось прочитать данные доверия"))
            pw.appbank.signum.data.api.DebugDump.pair(
                "tls cert=${hostCert.subjectX500Principal} der=${hostCertDer.size}b key=${hostKey.algorithm}",
            )
            val pin = if (pinDevice) decodePemOrDer(
                rec.data("DeviceCertificate") ?: error("Обновите доверие к iPhone по USB."), "CERTIFICATE",
            ) else null
            val proto = lockdownTlsConnect(raw, hostCertDer, hostKey, rootCertDer, pin)
            return TlsPipe(BcTlsPipe(proto))
        }

        private fun certFrom(bytes: ByteArray): X509Certificate {
            val der = decodePemOrDer(bytes, "CERTIFICATE")
            return CertificateFactory.getInstance("X.509")
                .generateCertificate(ByteArrayInputStream(der)) as X509Certificate
        }

        private fun keyFrom(bytes: ByteArray): PrivateKey {
            val der = decodePemOrDer(bytes, "PRIVATE KEY")
            return KeyFactory.getInstance("RSA").generatePrivate(PKCS8EncodedKeySpec(der))
        }

        private fun decodePemOrDer(bytes: ByteArray, type: String): ByteArray {
            val text = runCatching { String(bytes, Charsets.US_ASCII) }.getOrDefault("")
            if (!text.contains("BEGIN")) return bytes
            val b64 = text.lineSequence()
                .filter { it.isNotBlank() && !it.contains("BEGIN") && !it.contains("END") }
                .joinToString("")
            return android.util.Base64.decode(b64, android.util.Base64.DEFAULT)
        }
    }
}

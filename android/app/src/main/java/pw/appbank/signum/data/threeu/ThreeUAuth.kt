package pw.appbank.signum.data.threeu

import com.dd.plist.BinaryPropertyListWriter
import com.dd.plist.NSDictionary
import com.dd.plist.NSNumber
import pw.appbank.signum.data.apple.Plist
import pw.appbank.signum.data.apple.data
import pw.appbank.signum.data.apple.dict
import pw.appbank.signum.data.apple.str
import pw.appbank.signum.data.device.AfcClient
import pw.appbank.signum.data.device.BytePipe
import pw.appbank.signum.data.device.LockdownClient
import pw.appbank.signum.data.device.UsbMux
import pw.appbank.signum.data.device.WifiSession
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.TimeoutException

/**
 * Авторизация устройства через 3uTools AirFair sync (3uFPSync):
 * шаг 2 → ATC RequestingSync/ReadyForSync → AFC afsync.rq → шаг 3 →
 * запись afsync.rs → FinishedSyncingMetadata. После этого в FairPlay keybag
 * появляется запись 3u, и IPA с пересобранным SINF ставится как купленный.
 */
internal object ThreeUAuth {
    private const val ATC_MAX_FRAME = 16 * 1024 * 1024

    fun authorize(
        lock: LockdownClient,
        mux: UsbMux?,
        udid: String,
        wifi: WifiSession?,
        afc: AfcClient,
        onProgress: (String) -> Unit = {},
    ) {
        onProgress("3u: читаем параметры FairPlay…")
        val itunes = lock.getValue(domain = "com.apple.mobile.iTunes").let { it.dict("Value") ?: it }
        val deviceType = (itunes.objectForKey("FairPlayDeviceType") as? NSNumber)?.longValue() ?: 0L
        val keyTypeSupport = (itunes.objectForKey("KeyTypeSupportVersion") as? NSNumber)?.longValue() ?: 0L
        val certificate = itunes.data("FairPlayCertificate")
            ?: error("3u: iPhone не сообщил FairPlayCertificate.")

        val client = ThreeUClient()
        onProgress("3u: запрашиваем авторизацию у сервера 3u…")
        val step2 = client.step2(udid)

        onProgress("3u: синхронизация с iPhone…")
        val atc = AtcChannel(lock.openService("com.apple.atc", mux, udid))
        val readyGrappa = atc.handshake(step2.grappa)
        wifi?.checkAlive()

        val rq = afc.readFile("/AirFair/sync/afsync.rq")
        val rqSig = afc.readFile("/AirFair/sync/afsync.rq.sig")

        onProgress("3u: получаем ключи устройства…")
        val step3 = client.step3(
            deviceType = deviceType,
            keyTypeSupport = keyTypeSupport,
            step2Value = step2.value,
            udid = udid,
            certificate = certificate,
            readyGrappa = readyGrappa,
            rq = rq,
            rqSig = rqSig,
        )
        wifi?.checkAlive()

        onProgress("3u: записываем ключи в iPhone…")
        afc.writeFile("/AirFair/sync/afsync.rs", step3.rs)
        afc.writeFile("/AirFair/sync/afsync.rs.sig", step3.rsSig)

        atc.finishSync()
        onProgress("3u: устройство авторизовано.")
    }

    private class AtcChannel(private val pipe: BytePipe) {
        fun handshake(grappa: ByteArray): ByteArray {
            // При старте сервис присылает служебные сообщения; ждём SyncAllowed.
            repeat(10) {
                val reply = recv(2_000) ?: return@repeat
                if (reply.str("Command") == "SyncAllowed") return@repeat
            }
            send(
                mapOf(
                    "Command" to "RequestingSync",
                    "Session" to 1,
                    "Params" to mapOf(
                        "HostInfo" to mapOf(
                            "SyncHostName" to "pc",
                            "SyncedDataclasses" to emptyList<Any>(),
                            "Version" to "12.6.0.100",
                            "Grappa" to grappa,
                            "LibraryID" to "5AC547BA5322B210",
                        ),
                        "Dataclasses" to listOf("Keybag"),
                        "DataclassAnchors" to emptyMap<String, Any>(),
                    ),
                ),
            )
            repeat(12) {
                val reply = recv(5_000) ?: error("3u: iPhone не ответил на запрос синхронизации.")
                when (reply.str("Command")) {
                    "ReadyForSync" -> {
                        val info = reply.dict("Params")?.dict("DeviceInfo")
                        return info?.data("Grappa")?.takeIf { it.isNotEmpty() }
                            ?: error("3u: iPhone не передал Grappa для синхронизации.")
                    }
                    "SyncFailed", "SyncFinished" -> error("3u: iPhone отклонил синхронизацию (${reply.str("Command")}).")
                }
            }
            error("3u: iPhone не подтвердил готовность к синхронизации.")
        }

        fun finishSync() {
            send(
                mapOf(
                    "Command" to "FinishedSyncingMetadata",
                    "Session" to 1,
                    "Params" to mapOf(
                        "SyncTypes" to mapOf("VoiceMemo" to 1, "Ringtone" to 1, "Media" to 1),
                        "DataclassAnchors" to mapOf("Data" to "0", "Book" to "0", "Media" to "0"),
                    ),
                ),
            )
            repeat(5) {
                if (recv(3_000) == null) return
            }
        }

        private fun send(fields: Map<String, Any?>) {
            val dict = Plist.dict(*fields.entries.map { it.key to it.value }.toTypedArray())
            val body = BinaryPropertyListWriter.writeToArray(dict)
            val header = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(body.size).array()
            pipe.write(header + body)
        }

        private fun recv(timeoutMs: Int): NSDictionary? {
            val lenBytes = try {
                pipe.readExact(4, timeoutMs)
            } catch (_: TimeoutException) {
                return null
            }
            val len = ByteBuffer.wrap(lenBytes).order(ByteOrder.LITTLE_ENDIAN).int
            if (len <= 0 || len > ATC_MAX_FRAME) error("3u: некорректный размер ответа ATC ($len).")
            val payload = pipe.readExact(len, timeoutMs)
            return Plist.parseObject(payload) as? NSDictionary
                ?: error("3u: неожиданный ответ ATC.")
        }
    }
}

package pw.appbank.signum.data.threeu

import java.nio.ByteBuffer
import java.nio.ByteOrder

/**
 * AirFair PackType из 3uFPSync: заголовок 12 байт (magic LE, type LE, CRC-16/XMODEM LE, длина LE)
 * и payload. Типы: 0x64D2/0x64CB — шаг 2, 0x64CC/0x64CD — шаг 3, 0x64CF — ошибка, 0x64C9 — код.
 */
object ThreeUPack {
    const val MAGIC = 0x35467891
    const val STEP2_REQUEST = 0x64D2
    const val STEP2_RESPONSE = 0x64CB
    const val STEP3_REQUEST = 0x64CC
    const val STEP3_RESPONSE = 0x64CD
    const val STEP3_ERROR = 0x64CF
    const val STEP3_ERROR_CODE = 0x64C9

    data class Pack(val kind: Int, val payload: ByteArray, val crcMatches: Boolean)
    data class Step2Result(val value: Long, val grappa: ByteArray, val crcMatches: Boolean)
    data class Step3Result(val rs: ByteArray, val rsSig: ByteArray, val numbers: ByteArray, val crcMatches: Boolean)

    /** CRC-16/XMODEM: полином 0x1021, init 0, без отражения (binascii.crc_hqx(data, 0)). */
    fun crc16(data: ByteArray): Int {
        var crc = 0
        for (b in data) {
            crc = crc xor ((b.toInt() and 0xFF) shl 8)
            repeat(8) {
                crc = if (crc and 0x8000 != 0) ((crc shl 1) xor 0x1021) and 0xFFFF else (crc shl 1) and 0xFFFF
            }
        }
        return crc and 0xFFFF
    }

    fun makePack(region: ByteArray, kind: Int): ByteArray {
        val out = ByteBuffer.allocate(12 + region.size).order(ByteOrder.LITTLE_ENDIAN)
        out.putInt(MAGIC)
        out.putShort(kind.toShort())
        out.putShort(crc16(region).toShort())
        out.putInt(region.size)
        out.put(region)
        return out.array()
    }

    fun parsePack(data: ByteArray): Pack {
        if (data.size < 12) error("3u: ответ слишком короткий (${data.size} байт)")
        val buf = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        val magic = buf.int
        if (magic != MAGIC) error("3u: неверный формат ответа (0x${Integer.toHexString(magic)})")
        val kind = buf.short.toInt() and 0xFFFF
        val crc = buf.short.toInt() and 0xFFFF
        val length = buf.int
        if (length <= 0 || data.size < 12 + length) error("3u: ответ обрезан ($length байт заявлено)")
        val payload = data.copyOfRange(12, 12 + length)
        return Pack(kind, payload, crc16(payload) == crc)
    }

    /** UDID без дефисов; регистр сохраняется, как его отдаёт устройство. */
    fun normalizedUdidHex(raw: String): String? {
        val hex = raw.trim().replace("-", "")
        if (hex.isEmpty() || !hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
        return hex
    }

    fun maskedUdid(raw: String): String {
        val hex = raw.replace("-", "")
        return if (hex.length > 12) "${hex.take(8)}…${hex.takeLast(4)}" else "***"
    }

    /** Шаг 2: u32 длина + ASCII UDID (hex без дефисов). */
    fun step2Region(udidHex: String): ByteArray {
        val ascii = udidHex.toByteArray(Charsets.US_ASCII)
        return ByteBuffer.allocate(4 + ascii.size).order(ByteOrder.LITTLE_ENDIAN).putInt(ascii.size).put(ascii).array()
    }

    fun parseStep2Response(response: ByteArray): Step2Result {
        if (response.size >= 6 && readU32(response, 0) == MAGIC.toLong() && (response[4].toInt() and 0xFF) == 0xC9) {
            error("3u: сервер вернул код ошибки 0x${(response[5].toInt() and 0xFF).toString(16)}")
        }
        val pack = parsePack(response)
        if (pack.kind != STEP2_RESPONSE) error("3u: неожиданный тип ответа шага 2 (0x${pack.kind.toString(16)})")
        val payload = pack.payload
        if (payload.size < 8) error("3u: ответ шага 2 слишком короткий")
        val value = readU32(payload, 0)
        val grappaLen = readU32(payload, 4).toInt()
        if (grappaLen <= 0 || 8 + grappaLen > payload.size) error("3u: неверная длина Grappa ($grappaLen)")
        val grappa = payload.copyOfRange(8, 8 + grappaLen)
        return Step2Result(value, grappa, pack.crcMatches)
    }

    /** Шаг 3: deviceType, keyTypeSupport, step2Value, UDID, сертификат, Grappa, afsync.rq и подпись. */
    fun buildStep3Region(
        deviceType: Long,
        keyTypeSupport: Long,
        step2Value: Long,
        udidHex: String,
        certificate: ByteArray,
        readyGrappa: ByteArray,
        rq: ByteArray,
        rqSig: ByteArray,
    ): ByteArray {
        val hex = normalizedUdidHex(udidHex) ?: error("3u: UDID не является шестнадцатеричной строкой")
        if (hex.length % 2 != 0) error("3u: UDID нечётной длины")
        val udidBytes = ByteArray(hex.length / 2) { i -> hex.substring(i * 2, i * 2 + 2).toInt(16).toByte() }
        val out = java.io.ByteArrayOutputStream()
        fun u32(v: Long) {
            out.write(ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putInt(v.toInt()).array())
        }
        fun field(bytes: ByteArray) {
            u32(bytes.size.toLong())
            out.write(bytes)
        }
        u32(deviceType)
        u32(keyTypeSupport)
        u32(step2Value)
        field(udidBytes)
        field(certificate)
        field(readyGrappa)
        field(rq)
        field(rqSig)
        return out.toByteArray()
    }

    fun parseStep3Response(response: ByteArray): Step3Result {
        if (response.size >= 6 && readU32(response, 0) == MAGIC.toLong() && (response[4].toInt() and 0xFF) == 0xC9) {
            val isErrorCodePack = response.size >= 12 && readU16(response, 4) == STEP3_ERROR_CODE &&
                12 + readU32(response, 8) <= response.size
            if (!isErrorCodePack) {
                error("3u: сервер вернул код ошибки 0x${(response[5].toInt() and 0xFF).toString(16)}")
            }
        }
        val pack = parsePack(response)
        return when (pack.kind) {
            STEP3_RESPONSE -> {
                val payload = pack.payload
                var offset = 0
                fun readField(label: String): ByteArray {
                    if (offset + 4 > payload.size) error("3u: ответ шага 3 обрезан ($label)")
                    val len = readU32(payload, offset).toInt()
                    offset += 4
                    if (len < 0 || offset + len > payload.size) error("3u: ответ шага 3 обрезан ($label, $len байт)")
                    val bytes = payload.copyOfRange(offset, offset + len)
                    offset += len
                    return bytes
                }
                val rs = readField("afsync.rs")
                val rsSig = readField("afsync.rs.sig")
                val numbers = readField("numbers")
                Step3Result(rs, rsSig, numbers, pack.crcMatches)
            }
            STEP3_ERROR -> {
                val payload = pack.payload
                val message = if (payload.size >= 4) {
                    val declared = readU32(payload, 0).toInt()
                    val count = minOf(declared, payload.size - 4).coerceAtLeast(0)
                    String(payload, 4, count, Charsets.UTF_8)
                } else String(payload, Charsets.UTF_8)
                error("3u: сервер отклонил авторизацию${if (message.isBlank()) "" else ": $message"}")
            }
            STEP3_ERROR_CODE -> {
                val code = if (pack.payload.size > 1) pack.payload[1].toInt() and 0xFF else -1
                error("3u: сервер вернул код ошибки 0x${Integer.toHexString(code)}")
            }
            else -> error("3u: неожиданный тип ответа шага 3 (0x${pack.kind.toString(16)})")
        }
    }

    private fun readU32(data: ByteArray, offset: Int): Long =
        ByteBuffer.wrap(data, offset, 4).order(ByteOrder.LITTLE_ENDIAN).int.toLong() and 0xFFFFFFFFL

    private fun readU16(data: ByteArray, offset: Int): Int =
        ByteBuffer.wrap(data, offset, 2).order(ByteOrder.LITTLE_ENDIAN).short.toInt() and 0xFFFF
}

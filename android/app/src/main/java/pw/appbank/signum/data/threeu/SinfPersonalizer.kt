package pw.appbank.signum.data.threeu

import java.io.File
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Пересборка SINF из 3uFPSync: разворачивает priv исходным ключом FairPlay
 * (c1f2 для 3uTools-пакетов или своим 32-hex), переоборачивает под c1f2,
 * меняет selectors на e3cfae50/00000002 и buyer name на Anonymous.
 * Внешний sign-blob не трогается.
 */
object SinfPersonalizer {
    const val CREDENTIAL_HEX = "c1f2fa8a9545286ebdc7dc59efc4ca3e"
    private val TARGET_USER = byteArrayOf(0xE3.toByte(), 0xCF.toByte(), 0xAE.toByte(), 0x50)
    private val TARGET_KEY = byteArrayOf(0x00, 0x00, 0x00, 0x02)
    private const val TARGET_BUYER = "Anonymous"

    data class Outcome(val data: ByteArray, val modified: Boolean)
    data class Result(val modified: Int, val skipped: Int, val total: Int)

    private class SinfError(message: String) : Exception(message)

    private data class Atom(var type: String, var payload: ByteArray)
    private data class InnerAtom(
        val type: String,
        val payloadOffset: Int,
        val payloadLength: Int,
        val declaredPayloadLength: Int,
    )
    private data class Parsed(
        val rootChildren: MutableList<Atom>,
        val schiIndex: Int,
        val schiAtoms: MutableList<Atom>,
        val userIndex: Int,
        val keyIndex: Int,
        val ivivIndex: Int,
        val nameIndex: Int,
        val privIndex: Int,
    )
    private data class Decrypted(
        val clear: ByteArray,
        val iviv: ByteArray,
        val trailerLength: Int,
    )

    fun credentialBytes(hex: String): ByteArray {
        if (hex.length != 32) throw SinfError("Ключ должен быть 32-значной шестнадцатеричной строкой.")
        val out = ByteArray(16)
        for (i in 0 until 16) {
            val hi = Character.digit(hex[i * 2], 16)
            val lo = Character.digit(hex[i * 2 + 1], 16)
            if (hi < 0 || lo < 0) throw SinfError("Ключ содержит недопустимые символы.")
            out[i] = ((hi shl 4) or lo).toByte()
        }
        return out
    }

    fun process(
        sinfData: ByteArray,
        credentialHex: String = CREDENTIAL_HEX,
        sourceCredentialHex: String? = null,
    ): Outcome {
        val parsed = parseStructure(sinfData)
        val trimmedSource = sourceCredentialHex?.trim().orEmpty()
        val usableSource: String? = trimmedSource
            .takeIf { it.isNotEmpty() && !it.equals(credentialHex, true) }
            ?.takeIf { candidate -> runCatching { credentialBytes(candidate) }.isSuccess }

        var decrypted: Decrypted? = null
        var usedTargetCredential = false
        var targetError: SinfError? = null
        try {
            decrypted = decrypt(parsed, credentialHex)
            usedTargetCredential = true
        } catch (e: SinfError) {
            if (e.message == "sinfNotC1F2") targetError = e else throw e
        }
        if (decrypted == null && usableSource != null) {
            decrypted = try {
                decrypt(parsed, usableSource)
            } catch (_: SinfError) {
                throw SinfError("SINF не удалось расшифровать ни ключом 3u, ни указанным ключом Apple ID.")
            }
        }
        val dec = decrypted ?: throw (targetError ?: SinfError("SINF не зашифрован ключом 3u."))
        val clear = dec.clear
        val innerAtoms = parseInner(clear)

        val outerNamePayload = parsed.schiAtoms[parsed.nameIndex].payload
        val outerName = cString(outerNamePayload)
        val outerUser = parsed.schiAtoms[parsed.userIndex].payload
        val outerKey = parsed.schiAtoms[parsed.keyIndex].payload
        val targetNameBytes = TARGET_BUYER.toByteArray(Charsets.UTF_8)
        val outerIsTarget = outerUser.contentEquals(TARGET_USER) && outerKey.contentEquals(TARGET_KEY) &&
            outerName.contentEquals(targetNameBytes)

        var innerIsTarget = true
        for (atom in innerAtoms) {
            val payload = clear.copyOfRange(atom.payloadOffset, atom.payloadOffset + atom.payloadLength)
            when {
                atom.type == "name" -> if (!cString(payload).contentEquals(targetNameBytes)) innerIsTarget = false
                (atom.type == "user" || atom.type == "key ") && atom.payloadLength == 4 -> {
                    val wanted = if (atom.type == "user") TARGET_USER else TARGET_KEY
                    if (!payload.contentEquals(wanted)) innerIsTarget = false
                }
            }
        }

        if (usedTargetCredential && outerIsTarget && innerIsTarget) return Outcome(sinfData, false)

        val credential = credentialBytes(credentialHex)
        val credKey = credential.map { (it.toInt() xor 0x30).toByte() }.toByteArray()
        val iviv = parsed.schiAtoms[parsed.ivivIndex].payload
        if (iviv.size != 16) throw SinfError("iviv должен быть 16 байт.")

        val newClearOut = java.io.ByteArrayOutputStream()
        newClearOut.write("itun".toByteArray(Charsets.US_ASCII))
        for (atom in innerAtoms) {
            val oldPayload = clear.copyOfRange(atom.payloadOffset, atom.payloadOffset + atom.payloadLength)
            val newPayload = when {
                atom.type == "name" -> makeNamePayload(oldPayload.size)
                (atom.type == "user" || atom.type == "key ") && oldPayload.size == 4 ->
                    if (atom.type == "user") TARGET_USER else TARGET_KEY
                else -> oldPayload
            }
            val delta = newPayload.size - atom.payloadLength
            val declared = maxOf(atom.declaredPayloadLength + delta, newPayload.size)
            val size = declared + 8
            newClearOut.write(byteArrayOf(
                ((size ushr 24) and 0xFF).toByte(),
                ((size ushr 16) and 0xFF).toByte(),
                ((size ushr 8) and 0xFF).toByte(),
                (size and 0xFF).toByte(),
            ))
            newClearOut.write(atom.type.toByteArray(Charsets.ISO_8859_1))
            newClearOut.write(newPayload)
        }
        var newClear = newClearOut.toByteArray()
        if (newClear.size % 16 != 0) newClear += ByteArray(16 - newClear.size % 16)

        val newIV = md5(targetNameBytes + iviv)
        val newCipher = aesCbc(newClear, credKey, newIV, encrypt = true)
        val newPriv = if (dec.trailerLength == 8) newCipher + ByteArray(8) else newCipher

        val newSchiAtoms = parsed.schiAtoms.map { Atom(it.type, it.payload.copyOf()) }.toMutableList()
        newSchiAtoms[parsed.userIndex].payload = TARGET_USER
        newSchiAtoms[parsed.keyIndex].payload = TARGET_KEY
        newSchiAtoms[parsed.nameIndex].payload = makeNamePayload(outerNamePayload.size)
        newSchiAtoms[parsed.privIndex].payload = newPriv

        val newRootChildren = parsed.rootChildren.map { Atom(it.type, it.payload.copyOf()) }.toMutableList()
        newRootChildren[parsed.schiIndex].payload = serializeAtoms(newSchiAtoms)
        val finalBytes = serializeAtoms(listOf(Atom("sinf", serializeAtoms(newRootChildren))))

        // Самопроверка: перечитываем результат и расшифровываем тем же ключом.
        val checkParsed = parseStructure(finalBytes)
        val check = decrypt(checkParsed, credentialHex)
        if (!check.clear.contentEquals(newClear)) throw SinfError("Самопроверка пересобранного SINF не прошла.")
        if (!checkParsed.schiAtoms[checkParsed.userIndex].payload.contentEquals(TARGET_USER) ||
            !checkParsed.schiAtoms[checkParsed.keyIndex].payload.contentEquals(TARGET_KEY) ||
            !cString(checkParsed.schiAtoms[checkParsed.nameIndex].payload).contentEquals(targetNameBytes)
        ) throw SinfError("Самопроверка selectors SINF не прошла.")
        return Outcome(finalBytes, true)
    }

    /** Пересобирает IPA в output, заменяя только изменённые SINF. */
    fun personalize(
        ipa: File,
        output: File,
        sourceCredentialHex: String = "",
        checkCancelled: () -> Unit = {},
    ): Result {
        val replacements = HashMap<String, ByteArray>()
        var modified = 0
        var skipped = 0
        var total = 0
        ZipFile(ipa).use { zip ->
            val sinfEntries = zip.entries().toList().filter { it.name.lowercase().endsWith(".sinf") }
            total = sinfEntries.size
            if (total == 0) {
                error("Новый метод поддерживает только зашифрованные IPA из App Store: в файле нет SINF.")
            }
            for (entry in sinfEntries) {
                checkCancelled()
                val data = zip.getInputStream(entry).use { input ->
                    val bytes = input.readBytes()
                    if (bytes.size > 16 * 1024 * 1024) error("SINF слишком большой: ${entry.name}")
                    bytes
                }
                val outcome = process(data, CREDENTIAL_HEX, sourceCredentialHex)
                if (outcome.modified) {
                    replacements[entry.name] = outcome.data
                    modified++
                } else {
                    skipped++
                }
            }
        }
        output.parentFile?.mkdirs()
        ZipFile(ipa).use { zip ->
            ZipOutputStream(output.outputStream().buffered()).use { out ->
                for (entry in zip.entries().toList()) {
                    checkCancelled()
                    val replacement = replacements[entry.name]
                    val name = entry.name
                    if (entry.isDirectory) {
                        out.putNextEntry(ZipEntry(name))
                        out.closeEntry()
                        continue
                    }
                    out.putNextEntry(ZipEntry(name))
                    if (replacement != null) {
                        out.write(replacement)
                    } else {
                        zip.getInputStream(entry).use { it.copyTo(out) }
                    }
                    out.closeEntry()
                }
            }
        }
        return Result(modified, skipped, total)
    }

    private fun parseStructure(bytes: ByteArray): Parsed {
        val roots = parseAtoms(bytes)
        if (roots.size != 1 || roots[0].type != "sinf") throw SinfError("SINF повреждён: нет корневого atom sinf.")
        val rootChildren = parseAtoms(roots[0].payload).toMutableList()
        val schiIndices = rootChildren.indices.filter { rootChildren[it].type == "schi" }
        if (schiIndices.size != 1) throw SinfError("SINF повреждён: ожидался один schi.")
        val schiIndex = schiIndices[0]
        val schiAtoms = parseAtoms(rootChildren[schiIndex].payload).toMutableList()
        fun unique(type: String): Int {
            val matches = schiAtoms.indices.filter { schiAtoms[it].type == type }
            if (matches.size != 1) throw SinfError("SINF повреждён: ожидался один atom $type.")
            return matches[0]
        }
        return Parsed(
            rootChildren, schiIndex, schiAtoms,
            unique("user"), unique("key "), unique("iviv"), unique("name"), unique("priv"),
        )
    }

    private fun decrypt(parsed: Parsed, credentialHex: String): Decrypted {
        val user = parsed.schiAtoms[parsed.userIndex].payload
        val key = parsed.schiAtoms[parsed.keyIndex].payload
        val iviv = parsed.schiAtoms[parsed.ivivIndex].payload
        val namePayload = parsed.schiAtoms[parsed.nameIndex].payload
        val privPayload = parsed.schiAtoms[parsed.privIndex].payload
        if (iviv.size != 16) throw SinfError("SINF повреждён: iviv не 16 байт.")
        if (user.size != 4 || key.size != 4) throw SinfError("SINF повреждён: selectors не 4 байта.")
        val credential = try {
            credentialBytes(credentialHex)
        } catch (_: SinfError) {
            throw SinfError("sinfNotC1F2")
        }
        val credKey = credential.map { (it.toInt() xor 0x30).toByte() }.toByteArray()
        val nameC = cString(namePayload)
        val iv = md5(nameC + iviv)
        val (cipher, trailer) = splitPriv(privPayload)
        val clear = aesCbc(cipher, credKey, iv, encrypt = false)
        val innerAtoms = parseInner(clear)
        validateInnerAtoms(innerAtoms)
        return Decrypted(clear, iviv, trailer)
    }

    private fun validateInnerAtoms(atoms: List<InnerAtom>) {
        if (atoms.none { it.type == "key " && it.payloadLength == 16 }) throw SinfError("SINF повреждён: нет рабочего ключа.")
        if (atoms.none { it.type == "iviv" && it.payloadLength == 16 }) throw SinfError("SINF повреждён: нет iviv.")
        if (atoms.none { it.type == "name" && it.payloadLength > 0 }) throw SinfError("SINF повреждён: нет name.")
    }

    private fun splitPriv(payload: ByteArray): Pair<ByteArray, Int> {
        if (payload.isNotEmpty() && payload.size % 16 == 0) return payload to 0
        if (payload.size > 8 && (payload.size - 8) % 16 == 0) {
            if (payload.takeLast(8).any { it != 0.toByte() }) throw SinfError("SINF повреждён: хвост priv не нулевой.")
            return payload.copyOfRange(0, payload.size - 8) to 8
        }
        throw SinfError("SINF повреждён: недопустимая длина priv (${payload.size}).")
    }

    private fun parseAtoms(bytes: ByteArray): MutableList<Atom> {
        val atoms = mutableListOf<Atom>()
        var offset = 0
        while (offset < bytes.size) {
            if (offset + 8 > bytes.size) throw SinfError("SINF повреждён: заголовок atom обрезан.")
            val size = beU32(bytes, offset)
            val type = String(bytes, offset + 4, 4, Charsets.ISO_8859_1)
            if (size < 8 || offset + size > bytes.size) throw SinfError("SINF повреждён: неверный размер atom $type.")
            atoms += Atom(type, bytes.copyOfRange(offset + 8, offset + size))
            offset += size
        }
        return atoms
    }

    private fun serializeAtoms(atoms: List<Atom>): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        for (atom in atoms) {
            val typeBytes = atom.type.toByteArray(Charsets.ISO_8859_1)
            if (typeBytes.size != 4) throw SinfError("SINF повреждён: тип atom не 4 байта.")
            val size = atom.payload.size + 8
            out.write(byteArrayOf(
                ((size ushr 24) and 0xFF).toByte(),
                ((size ushr 16) and 0xFF).toByte(),
                ((size ushr 8) and 0xFF).toByte(),
                (size and 0xFF).toByte(),
            ))
            out.write(typeBytes)
            out.write(atom.payload)
        }
        return out.toByteArray()
    }

    private fun parseInner(clear: ByteArray): List<InnerAtom> {
        if (clear.size < 4 || String(clear, 0, 4, Charsets.US_ASCII) != "itun") throw SinfError("sinfNotC1F2")
        val atoms = mutableListOf<InnerAtom>()
        var offset = 4
        while (offset < clear.size) {
            if (offset + 8 > clear.size) {
                if (clear.copyOfRange(offset, clear.size).all { it == 0.toByte() }) break
                throw SinfError("SINF повреждён: внутренний atom обрезан.")
            }
            val size = beU32(clear, offset)
            val type = String(clear, offset + 4, 4, Charsets.ISO_8859_1)
            if (size < 8) throw SinfError("SINF повреждён: внутренний atom $type неверного размера.")
            val payloadOffset = offset + 8
            val declared = size - 8
            if (payloadOffset + declared <= clear.size) {
                atoms += InnerAtom(type, payloadOffset, declared, declared)
                offset = payloadOffset + declared
            } else if (payloadOffset <= clear.size && type == "name") {
                // В исходных SINF хвост из 8 нулей может быть обрезан у name.
                atoms += InnerAtom(type, payloadOffset, clear.size - payloadOffset, declared)
                offset = clear.size
            } else {
                throw SinfError("SINF повреждён: внутренний atom $type выходит за границы.")
            }
        }
        return atoms
    }

    private fun makeNamePayload(oldLength: Int): ByteArray {
        val name = TARGET_BUYER.toByteArray(Charsets.UTF_8)
        return if (oldLength <= name.size) name else name + ByteArray(oldLength - name.size)
    }

    private fun cString(bytes: ByteArray): ByteArray {
        val zero = bytes.indexOf(0.toByte())
        return if (zero >= 0) bytes.copyOfRange(0, zero) else bytes
    }

    private fun beU32(bytes: ByteArray, offset: Int): Int =
        ((bytes[offset].toInt() and 0xFF) shl 24) or
            ((bytes[offset + 1].toInt() and 0xFF) shl 16) or
            ((bytes[offset + 2].toInt() and 0xFF) shl 8) or
            (bytes[offset + 3].toInt() and 0xFF)

    private fun md5(data: ByteArray): ByteArray = MessageDigest.getInstance("MD5").digest(data)

    private fun aesCbc(data: ByteArray, key: ByteArray, iv: ByteArray, encrypt: Boolean): ByteArray {
        if (key.size != 16 || iv.size != 16) throw SinfError("AES-128-CBC требует 16-байтовый ключ и IV.")
        if (data.size % 16 != 0) throw SinfError("Длина данных для AES-128-CBC не кратна 16.")
        if (data.isEmpty()) return ByteArray(0)
        val cipher = Cipher.getInstance("AES/CBC/NoPadding")
        cipher.init(
            if (encrypt) Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE,
            SecretKeySpec(key, "AES"),
            IvParameterSpec(iv),
        )
        return cipher.doFinal(data)
    }
}

package pw.appbank.signum.data.threeu

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import java.security.MessageDigest
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream
import javax.crypto.Cipher
import javax.crypto.spec.IvParameterSpec
import javax.crypto.spec.SecretKeySpec

class SinfPersonalizerTest {
    @get:Rule val folder = TemporaryFolder()

    // ── Синтетический SINF в формате c1f2 ────────────────────────────────────

    private fun atom(type: String, payload: ByteArray): ByteArray {
        val typeBytes = type.toByteArray(Charsets.ISO_8859_1)
        assertEquals(4, typeBytes.size)
        val out = java.io.ByteArrayOutputStream()
        val size = 8 + payload.size
        out.write(byteArrayOf(
            ((size ushr 24) and 0xFF).toByte(), ((size ushr 16) and 0xFF).toByte(),
            ((size ushr 8) and 0xFF).toByte(), (size and 0xFF).toByte(),
        ))
        out.write(typeBytes)
        out.write(payload)
        return out.toByteArray()
    }

    private fun md5(data: ByteArray): ByteArray = MessageDigest.getInstance("MD5").digest(data)

    private fun aes(data: ByteArray, key: ByteArray, iv: ByteArray, encrypt: Boolean): ByteArray {
        val cipher = Cipher.getInstance("AES/CBC/NoPadding")
        cipher.init(if (encrypt) Cipher.ENCRYPT_MODE else Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), IvParameterSpec(iv))
        return cipher.doFinal(data)
    }

    private fun sinfFor(credentialHex: String, withTruncatedTrailer: Boolean = false): ByteArray {
        val credKey = SinfPersonalizer.credentialBytes(credentialHex).map { (it.toInt() xor 0x30).toByte() }.toByteArray()
        val iviv = ByteArray(16) { 7 }
        val workKey = ByteArray(16) { 0x11 }
        // name 12 байт (8 текста + 4 нуля): clear = 4 + 12 + 12 + 24 + 24 + 20 = 96, кратно 16 без внешнего паддинга.
        val namePayload = "OldBuyer".toByteArray() + ByteArray(4)
        val clear = java.io.ByteArrayOutputStream()
        clear.write("itun".toByteArray(Charsets.US_ASCII))
        clear.write(atom("user", byteArrayOf(0, 0, 0, 0x0a)))
        clear.write(atom("key ", byteArrayOf(0, 0, 0, 0x0a)))
        clear.write(atom("key ", workKey))
        clear.write(atom("iviv", iviv))
        clear.write(atom("name", namePayload))
        val clearBytes = clear.toByteArray()
        require(clearBytes.size % 16 == 0) { "test clear must be 16-byte aligned: ${clearBytes.size}" }
        val iv = md5("OldBuyer".toByteArray() + iviv)
        var cipher = aes(clearBytes, credKey, iv, encrypt = true)
        if (withTruncatedTrailer) cipher += ByteArray(8)
        val schi = java.io.ByteArrayOutputStream()
        schi.write(atom("user", byteArrayOf(0, 0, 0, 0x0a)))
        schi.write(atom("key ", byteArrayOf(0, 0, 0, 0x0a)))
        schi.write(atom("iviv", iviv))
        schi.write(atom("name", "OldBuyer".toByteArray()))
        schi.write(atom("priv", cipher))
        val rootChildren = atom("schi", schi.toByteArray())
        return atom("sinf", rootChildren)
    }

    private fun decryptWith(credentialHex: String, sinf: ByteArray): ByteArray {
        // Достаём priv из результата и расшифровываем тем же ключом: проверка, что рабочий ключ цел.
        val credKey = SinfPersonalizer.credentialBytes(credentialHex).map { (it.toInt() xor 0x30).toByte() }.toByteArray()
        val just = SinfPersonalizer.process(sinf, credentialHex)
        // Внешний контейнер: sinf → schi → atoms. Ищем atom priv.
        fun u32(b: ByteArray, o: Int) = ((b[o].toInt() and 0xFF) shl 24) or ((b[o + 1].toInt() and 0xFF) shl 16) or
            ((b[o + 2].toInt() and 0xFF) shl 8) or (b[o + 3].toInt() and 0xFF)
        fun atoms(bytes: ByteArray): List<Pair<String, ByteArray>> {
            val list = mutableListOf<Pair<String, ByteArray>>()
            var off = 0
            while (off < bytes.size) {
                val size = u32(bytes, off)
                val type = String(bytes, off + 4, 4, Charsets.ISO_8859_1)
                list += type to bytes.copyOfRange(off + 8, off + size)
                off += size
            }
            return list
        }
        val root = atoms(just.data).single().second
        val schi = atoms(root).first { it.first == "schi" }.second
        val children = atoms(schi)
        val iviv = children.first { it.first == "iviv" }.second
        val name = children.first { it.first == "name" }.second.let { b -> b.copyOfRange(0, b.indexOf(0.toByte()).takeIf { it >= 0 } ?: b.size) }
        val priv = children.first { it.first == "priv" }.second
        val cipherPart = if (priv.size % 16 == 0) priv else priv.copyOfRange(0, priv.size - 8)
        val iv = md5(name + iviv)
        return aes(cipherPart, credKey, iv, encrypt = false)
    }

    private fun containsWorkKey(clear: ByteArray): Boolean {
        outer@ for (i in 0..clear.size - 16) {
            var same = true
            for (j in 0..15) if (clear[i + j] != 0x11.toByte()) { same = false; break }
            if (same) return true
        }
        return false
    }

    @Test fun repersonalizesToC1f2AndKeepsWorkKey() {
        val original = sinfFor(SinfPersonalizer.CREDENTIAL_HEX)
        val outcome = SinfPersonalizer.process(original)
        assertTrue(outcome.modified)

        val just = SinfPersonalizer.process(outcome.data)
        assertFalse(just.modified)

        val clear = decryptWith(SinfPersonalizer.CREDENTIAL_HEX, outcome.data)
        assertTrue(containsWorkKey(clear))
        // selectors изменены на целевые
        val targetUser = byteArrayOf(0xE3.toByte(), 0xCF.toByte(), 0xAE.toByte(), 0x50)
        val targetKey = byteArrayOf(0, 0, 0, 2)
        assertTrue(clear.toList().windowed(4).any { it.toByteArray().contentEquals(targetUser) })
        assertTrue("Anonymous".toByteArray().let { n -> clear.toList().windowed(n.size).any { it.toByteArray().contentEquals(n) } })
    }

    @Test fun handlesPrivWithZeroTrailer() {
        val original = sinfFor(SinfPersonalizer.CREDENTIAL_HEX, withTruncatedTrailer = true)
        val outcome = SinfPersonalizer.process(original)
        assertTrue(outcome.modified)
        // Результат снова расшифровывается и содержит work key.
        assertTrue(containsWorkKey(decryptWith(SinfPersonalizer.CREDENTIAL_HEX, outcome.data)))
    }

    @Test fun foreignCredentialNeedsSourceKey() {
        val other = "00112233445566778899aabbccddeeff"
        val original = sinfFor(other)
        val failed = runCatching { SinfPersonalizer.process(original) }
        assertTrue(failed.isFailure)
        val ok = SinfPersonalizer.process(original, SinfPersonalizer.CREDENTIAL_HEX, other)
        assertTrue(ok.modified)
        assertTrue(containsWorkKey(decryptWith(SinfPersonalizer.CREDENTIAL_HEX, ok.data)))
    }

    @Test fun corruptSinfIsRejected() {
        assertTrue(runCatching { SinfPersonalizer.process("not a plist".toByteArray()) }.isFailure)
    }

    private fun makeZip(file: File, entries: Map<String, ByteArray>) {
        ZipOutputStream(file.outputStream()).use { out ->
            for ((name, data) in entries) {
                out.putNextEntry(ZipEntry(name))
                out.write(data)
                out.closeEntry()
            }
        }
    }

    @Test fun personalizeRewritesOnlySinfAndRejectsUnencryptedIpa() {
        val input = folder.newFile("input.ipa")
        val sinf = sinfFor(SinfPersonalizer.CREDENTIAL_HEX)
        val info = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict><key>CFBundleIdentifier</key><string>org.example.app</string></dict></plist>".toByteArray()
        val binary = byteArrayOf(1, 2, 3, 4)
        makeZip(input, mapOf(
            "Payload/Test.app/Info.plist" to info,
            "Payload/Test.app/Test" to binary,
            "Payload/Test.app/SC_Info/Test.sinf" to sinf,
            "Payload/Test.app/PlugIns/Widget.appex/SC_Info/Widget.sinf" to sinfFor("ffeeddccbbaa99887766554433221100", withTruncatedTrailer = true),
            "iTunesMetadata.plist" to "<plist><dict></dict></plist>".toByteArray(),
        ))
        val output = File(folder.root, "out.ipa")
        val result = SinfPersonalizer.personalize(input, output, "ffeeddccbbaa99887766554433221100")
        assertEquals(2, result.total)
        assertEquals(2, result.modified)
        ZipFile(output).use { zip ->
            val outSinf = zip.getInputStream(zip.getEntry("Payload/Test.app/SC_Info/Test.sinf")).readBytes()
            assertTrue(SinfPersonalizer.process(outSinf).modified.not())
            assertTrue(containsWorkKey(decryptWith(SinfPersonalizer.CREDENTIAL_HEX, outSinf)))
            assertArrayEquals(info, zip.getInputStream(zip.getEntry("Payload/Test.app/Info.plist")).readBytes())
            assertArrayEquals(binary, zip.getInputStream(zip.getEntry("Payload/Test.app/Test")).readBytes())
            val plugin = zip.getInputStream(zip.getEntry("Payload/Test.app/PlugIns/Widget.appex/SC_Info/Widget.sinf")).readBytes()
            assertTrue(containsWorkKey(decryptWith(SinfPersonalizer.CREDENTIAL_HEX, plugin)))
        }

        val plain = folder.newFile("plain.ipa")
        makeZip(plain, mapOf("Payload/Test.app/Info.plist" to info))
        val error = runCatching { SinfPersonalizer.personalize(plain, File(folder.root, "x.ipa")) }.exceptionOrNull()
        assertTrue(error?.message.orEmpty().contains("нет SINF"))
    }
}

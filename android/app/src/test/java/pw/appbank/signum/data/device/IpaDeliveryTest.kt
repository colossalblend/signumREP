package pw.appbank.signum.data.device

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import pw.appbank.signum.data.apple.Plist
import pw.appbank.signum.data.signing.IpaTweaks
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.ZipEntry
import java.util.zip.ZipFile
import java.util.zip.ZipOutputStream

class IpaDeliveryTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun storePackagingPreservesOriginalAppAndMetadataForInstall() {
        val ipa = folder.newFile("download.ipa")
        val data = kotlin.random.Random(42).nextBytes(350_000)
        val contents = mapOf(
            "Payload/Demo.app/Info.plist" to Plist.xml(Plist.dict("CFBundleIdentifier" to "org.example.demo",
                "CFBundleExecutable" to "Main", "MinimumOSVersion" to "16.1")),
            "Payload/Demo.app/Main" to data,
            "Payload/Demo.app/SC_Info/Main.sinf" to byteArrayOf(1, 2, 3),
            "iTunesMetadata.plist" to Plist.xml(Plist.dict("appleId" to "a@example.invalid")),
            "META-INF/other.plist" to byteArrayOf(42),
        )
        ZipOutputStream(ipa.outputStream()).use { zip ->
            for ((name, body) in contents + ("META-INF/com.apple.ZipMetadata.plist" to byteArrayOf(7))) {
                zip.putNextEntry(ZipEntry(name))
                zip.write(body)
                zip.closeEntry()
            }
        }
        val before = ipa.readBytes()
        assertThrows(IllegalStateException::class.java) { IpaTweaks.repack(ipa) { error("cancelled") } }
        assertArrayEquals(before, ipa.readBytes())
        IpaTweaks.repack(ipa)
        IpaTweaks.verify(ipa)
        ZipFile(ipa).use { zip ->
            assertEquals(contents.size, zip.size())
            for ((name, bytes) in contents) assertArrayEquals(bytes, zip.getInputStream(zip.getEntry(name)).use { it.readBytes() })
        }
        val pkg = readInstallPackage(ipa)
        assertEquals("16.1", pkg.minimumIos)
        assertEquals("org.example.demo", pkg.options["CFBundleIdentifier"])
        assertArrayEquals(contents.getValue("iTunesMetadata.plist"), pkg.options["iTunesMetadata"] as ByteArray)
        assertArrayEquals(byteArrayOf(1, 2, 3), pkg.options["ApplicationSINF"] as ByteArray)
        val damaged = ipa.readBytes().apply { this[10000] = (this[10000].toInt() xor 1).toByte() }
        ipa.writeBytes(damaged)
        assertThrows(Exception::class.java) { IpaTweaks.verify(ipa) }
    }

    @Test fun afcChecksEveryChunkAndTheFinalAcknowledgement() {
        val ipa = folder.newFile("demo.ipa").apply { writeBytes(kotlin.random.Random(3).nextBytes(540_000)) }
        val sent = ByteArrayOutputStream()
        var closeStatus = 0L
        val pipe = object : BytePipe {
            lateinit var reply: ByteBuffer
            override fun write(data: ByteArray) {
                val request = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
                assertEquals("CFA6LPAA", String(data, 0, 8, Charsets.US_ASCII))
                assertEquals(data.size.toLong(), request.getLong(8))
                val op = request.getLong(32)
                if (op == 16L) {
                    assertEquals(48L, request.getLong(16))
                    assertEquals(123L, request.getLong(40))
                    sent.write(data, 48, data.size - 48)
                }
                reply = ByteBuffer.allocate(48).order(ByteOrder.LITTLE_ENDIAN)
                    .putLong(request.getLong(0)).putLong(48).putLong(48).putLong(request.getLong(24))
                    .putLong(if (op == 13L) 14L else 1L)
                    .putLong(when (op) { 13L -> 123L; 20L -> closeStatus; else -> 0L })
                reply.rewind()
            }
            override fun readExact(count: Int, timeoutMs: Int) = ByteArray(count).also { reply.get(it) }
        }
        val afc = AfcClient(pipe)
        afc.upload(ipa, "PublicStaging/demo.ipa")
        assertArrayEquals(ipa.readBytes(), sent.toByteArray())
        closeStatus = 18L
        val failure = assertThrows(IllegalStateException::class.java) { afc.upload(ipa, "PublicStaging/demo.ipa") }
        assertTrue(failure.message.orEmpty().contains("недостаточно места"))
    }

    @Test fun corruptPhoneResponseIsRejectedBeforeAllocation() {
        val proxy = ServicePlist(object : BytePipe {
            override fun write(data: ByteArray) = Unit
            override fun readExact(count: Int, timeoutMs: Int): ByteArray {
                assertEquals(4, count)
                return ByteBuffer.allocate(4).putInt(Int.MAX_VALUE).array()
            }
        })
        assertThrows(IllegalStateException::class.java) { proxy.recv() }
    }
}

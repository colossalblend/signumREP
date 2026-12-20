package pw.appbank.signum.data.threeu

import org.junit.Assert.*
import org.junit.Test

class ThreeUPackTest {
    @Test fun crc16MatchesXmodemCheckValue() {
        assertEquals(0x31C3, ThreeUPack.crc16("123456789".toByteArray()))
        assertEquals(0, ThreeUPack.crc16(ByteArray(0)))
    }

    @Test fun packRoundtripKeepsKindCrcAndPayload() {
        val region = ThreeUPack.step2Region("000080300000000000000001")
        val pack = ThreeUPack.makePack(region, ThreeUPack.STEP2_REQUEST)
        val parsed = ThreeUPack.parsePack(pack)
        assertEquals(ThreeUPack.STEP2_REQUEST, parsed.kind)
        assertTrue(parsed.crcMatches)
        assertArrayEquals(region, parsed.payload)
        // Испорченный CRC не ломает разбор, но виден флагом.
        val broken = pack.copyOf()
        broken[6] = (broken[6].toInt() xor 0xFF).toByte()
        assertFalse(ThreeUPack.parsePack(broken).crcMatches)
    }

    @Test fun step2RegionAndResponse() {
        val region = ThreeUPack.step2Region("000080300000000000000001")
        assertEquals(24, region[0].toInt())
        assertEquals("000080300000000000000001", String(region, 4, 24, Charsets.US_ASCII))

        val payload = java.nio.ByteBuffer.allocate(8 + 4).order(java.nio.ByteOrder.LITTLE_ENDIAN)
            .putInt(0x12345678).putInt(4).put(byteArrayOf(1, 2, 3, 4)).array()
        val step2 = ThreeUPack.parseStep2Response(ThreeUPack.makePack(payload, ThreeUPack.STEP2_RESPONSE))
        assertEquals(0x12345678L, step2.value)
        assertArrayEquals(byteArrayOf(1, 2, 3, 4), step2.grappa)

        val error = ThreeUPack.makePack(byteArrayOf(9), 0x1234).also { it[4] = 0xC9.toByte(); it[5] = 0x17.toByte() }
        assertTrue(runCatching { ThreeUPack.parseStep2Response(error) }.exceptionOrNull()?.message.orEmpty().contains("0x17"))
    }

    @Test fun step3RegionAndResponse() {
        val region = ThreeUPack.buildStep3Region(
            3, 4, 0xAABBCCDDL, "00008030-0000000000000001",
            "cert".toByteArray(), "grappa".toByteArray(), "rq".toByteArray(), "rqs".toByteArray(),
        )
        val buf = java.nio.ByteBuffer.wrap(region).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        assertEquals(3L, buf.int.toLong() and 0xFFFFFFFFL)
        assertEquals(4L, buf.int.toLong() and 0xFFFFFFFFL)
        assertEquals(0xAABBCCDDL, buf.int.toLong() and 0xFFFFFFFFL)
        assertEquals(12, buf.int)
        buf.position(buf.position() + 12)
        assertEquals(4, buf.int)
        val cert = ByteArray(4); buf.get(cert)
        assertEquals("cert", String(cert, Charsets.US_ASCII))

        val out = java.io.ByteArrayOutputStream()
        fun field(bytes: ByteArray) {
            out.write(java.nio.ByteBuffer.allocate(4).order(java.nio.ByteOrder.LITTLE_ENDIAN).putInt(bytes.size).array())
            out.write(bytes)
        }
        field("rsdata".toByteArray())
        field("sig".toByteArray())
        field("1,2,3".toByteArray())
        val step3 = ThreeUPack.parseStep3Response(ThreeUPack.makePack(out.toByteArray(), ThreeUPack.STEP3_RESPONSE))
        assertEquals("rsdata", String(step3.rs, Charsets.US_ASCII))
        assertEquals("sig", String(step3.rsSig, Charsets.US_ASCII))
        assertEquals("1,2,3", String(step3.numbers, Charsets.US_ASCII))

        val errRegion = java.io.ByteArrayOutputStream()
        val msg = "denied".toByteArray()
        errRegion.write(java.nio.ByteBuffer.allocate(4).order(java.nio.ByteOrder.LITTLE_ENDIAN).putInt(msg.size).array())
        errRegion.write(msg)
        val errPack = ThreeUPack.makePack(errRegion.toByteArray(), ThreeUPack.STEP3_ERROR)
        val err = runCatching { ThreeUPack.parseStep3Response(errPack) }.exceptionOrNull()
        assertTrue(err?.message.orEmpty().contains("denied"))
    }

    @Test fun udidNormalizationAndMasking() {
        assertEquals("000080300000000000000001", ThreeUPack.normalizedUdidHex(" 00008030-0000000000000001 "))
        assertEquals("00008030ABCDEF1234567890", ThreeUPack.normalizedUdidHex("00008030-ABCDEF1234567890"))
        assertEquals("00008030abcdef1234567890", ThreeUPack.normalizedUdidHex("00008030-abcdef1234567890"))
        assertNull(ThreeUPack.normalizedUdidHex("not-a-udid"))
        assertEquals("00008030…7890", ThreeUPack.maskedUdid("00008030-0000000000007890"))
    }
}

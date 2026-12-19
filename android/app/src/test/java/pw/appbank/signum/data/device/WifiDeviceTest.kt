package pw.appbank.signum.data.device

import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.EOFException
import java.net.InetAddress
import java.net.ServerSocket
import java.util.concurrent.TimeoutException
import org.junit.Assert.*
import org.junit.Test
import pw.appbank.signum.data.apple.Plist
import pw.appbank.signum.data.apple.str

class WifiDeviceTest {
    @Test fun onlyLiteralPrivateIpv4IsAccepted() {
        for (ip in listOf("192.168.1.55", "172.16.0.10", "172.31.5.99", "10.0.0.1")) {
            assertEquals(ip, wifiAddress(ip)?.hostAddress)
        }
        for (bad in listOf("", "localhost", "127.0.0.1", "192.168.1", "10.0.0.256", "10.0.0.01", "172.32.0.1",
                "http://10.1.1.1", "10.0.0.1:1234", "224.0.0.1", "8.8.8.8", "169.254.0.1")) assertNull(wifiAddress(bad))
    }

    @Test fun socketPreservesFrameBoundariesAndRejectsTruncation() {
        val local = InetAddress.getLoopbackAddress()
        ServerSocket(0, 1, local).use { server ->
            WifiSession(local).use { session ->
                val client = session.connect(server.localPort)
                server.accept().use { peer ->
                    assertThrows(TimeoutException::class.java) { client.readExact(4, 100) }
                    peer.getOutputStream().write(byteArrayOf(1, 2, 3, 4, 5, 6))
                    peer.shutdownOutput()
                    assertArrayEquals(byteArrayOf(1, 2, 3, 4), client.readExact(4, 1_000))
                    assertThrows(EOFException::class.java) { client.readExact(4, 1_000) }
                }
            }
        }
    }

    @Test fun heartbeatRepliesOnItsOwnSocketAndClosesWithSession() {
        val local = InetAddress.getLoopbackAddress()
        ServerSocket(0, 1, local).use { server ->
            WifiSession(local).use { session ->
                val channel = session.connect(server.localPort)
                val service = ServicePlist(object : BytePipe {
                    override fun write(data: ByteArray) = channel.write(data)
                    override fun readExact(count: Int, timeoutMs: Int) = channel.readExact(count, timeoutMs)
                })
                server.accept().use { peer ->
                    peer.soTimeout = 2_000
                    val input = DataInputStream(peer.getInputStream())
                    val output = DataOutputStream(peer.getOutputStream())
                    session.startHeartbeat(service)
                    repeat(2) {
                        val payload = Plist.xml(Plist.dict("Command" to "Marco"))
                        output.writeInt(payload.size)
                        output.write(payload)
                        val size = input.readInt()
                        assertTrue(size in 1..8192)
                        val reply = ByteArray(size)
                        input.readFully(reply)
                        assertEquals("Polo", Plist.parse(reply).str("Command"))
                    }
                    session.close()
                    assertEquals(-1, input.read())
                }
            }
        }
    }
}

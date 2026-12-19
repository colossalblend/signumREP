package pw.appbank.signum.data.device

import java.io.EOFException
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import okio.buffer
import okio.sink
import pw.appbank.signum.data.api.DiagEvent
import pw.appbank.signum.data.api.DiagLog

/** Accept only a literal LAN address. Never resolve a URL or host supplied by a web page. */
internal fun wifiAddress(text: String): InetAddress? {
    val parts = text.trim().split('.')
    if (parts.size != 4) return null
    val bytes = ByteArray(4)
    for ((index, part) in parts.withIndex()) {
        val value = part.toIntOrNull() ?: return null
        if (value !in 0..255 || value.toString() != part) return null
        bytes[index] = value.toByte()
    }
    return InetAddress.getByAddress(bytes).takeIf { it.isSiteLocalAddress }
}

internal class WifiStream(private val socket: Socket) : DeviceStream {
    // Socket.soTimeout applies only to reads. A suspended iPhone may also stop reading AFC writes.
    private val output = socket.sink().buffer().apply { timeout().timeout(30, TimeUnit.SECONDS) }
    override fun write(data: ByteArray) {
        output.write(data)
        output.flush()
    }

    override fun read(max: Int, timeoutMs: Int): ByteArray {
        socket.soTimeout = timeoutMs.coerceAtLeast(1)
        val bytes = ByteArray(max)
        val n = socket.getInputStream().read(bytes)
        if (n < 0) throw EOFException("iPhone закрыл соединение по Wi-Fi.")
        return if (n == max) bytes else bytes.copyOf(n)
    }

    override fun readExact(count: Int, timeoutMs: Int): ByteArray {
        val deadline = System.nanoTime() + timeoutMs * 1_000_000L
        val out = ByteArray(count)
        var offset = 0
        while (offset < count) {
            val left = deadline - System.nanoTime()
            try {
                if (left <= 0) throw SocketTimeoutException()
                socket.soTimeout = (left / 1_000_000).toInt().coerceAtLeast(1)
                val n = socket.getInputStream().read(out, offset, count - offset)
                if (n < 0) throw EOFException("iPhone закрыл соединение по Wi-Fi.")
                offset += n
            } catch (e: SocketTimeoutException) {
                if (offset > 0) throw IOException("Ответ iPhone по Wi-Fi прервался.", e)
                throw TimeoutException("iPhone не ответил по Wi-Fi.")
            }
        }
        return out
    }

    override fun close() = socket.close()
}

/** One connection per service. Closing the session also unblocks an outstanding heartbeat read. */
internal class WifiSession(private val address: InetAddress) : AutoCloseable {
    private val sockets = mutableListOf<Socket>()
    @Volatile private var closed = false
    @Volatile private var lost = false

    fun connect(port: Int): WifiStream {
        require(port in 1..65535)
        checkAlive()
        val socket = Socket(java.net.Proxy.NO_PROXY)
        sockets.add(socket)
        socket.tcpNoDelay = true
        socket.connect(InetSocketAddress(address, port), 5_000)
        return WifiStream(socket)
    }

    fun checkAlive() {
        if (lost || closed) throw IOException("Потеряна связь с iPhone по Wi-Fi.")
    }

    fun startHeartbeat(service: ServicePlist) {
        kotlin.concurrent.thread(name = "signum-iphone-heartbeat", isDaemon = true) {
            try {
                while (!closed) {
                    service.recv(60_000)
                    service.send(mapOf("Command" to "Polo"))
                }
            } catch (_: Exception) {
                if (!closed) {
                    lost = true
                    DiagLog.event(DiagEvent.WIFI_DEVICE_LOST)
                }
            }
        }
    }

    override fun close() {
        closed = true
        sockets.asReversed().forEach { runCatching { it.close() } }
    }
}

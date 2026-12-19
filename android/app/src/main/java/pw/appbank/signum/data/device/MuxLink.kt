package pw.appbank.signum.data.device

/** Кадры usbmux на физическом USB. По сети службы iPhone работают поверх TCP напрямую. */
interface MuxLink : AutoCloseable {
    /** Отправить кадр целиком (транспорт сам решает про ZLP и т.п.). */
    fun write(packet: ByteArray)

    /**
     * Блокирующее чтение в буфер. Возвращает число прочитанных байт или -1,
     * если за таймаут не пришло ничего. Обрыв соединения бросает IOException.
     */
    fun read(into: ByteArray, timeoutMs: Int): Int
}

/** Классический транспорт: USB bulk endpoints заявленного iPhone. */
class UsbLink(private val usb: ClaimedAppleUsb, private val checkActive: (() -> Unit)? = null) : MuxLink {
    override fun write(packet: ByteArray) {
        checkActive?.invoke()
        val sent = usb.connection.bulkTransfer(usb.bulkOut, packet, packet.size, if (checkActive == null) 4_000 else 200)
        if (sent != packet.size) throw UsbResetException("пакет передан не полностью")
        // Зависит от скорости шины и конечной точки: 64, 512 или 1024 байта.
        if (packet.isNotEmpty() && packet.size % usb.bulkOut.maxPacketSize.coerceAtLeast(1) == 0) {
            usb.connection.bulkTransfer(usb.bulkOut, ByteArray(0), 0, 200)
        }
    }

    override fun read(into: ByteArray, timeoutMs: Int): Int {
        checkActive?.invoke()
        val wait = if (checkActive == null) timeoutMs else timeoutMs.coerceIn(1, 100)
        return usb.connection.bulkTransfer(usb.bulkIn, into, into.size, wait)
    }

    override fun close() {}
}

interface DeviceStream : AutoCloseable {
    fun write(data: ByteArray)
    fun read(max: Int, timeoutMs: Int): ByteArray
    fun readExact(count: Int, timeoutMs: Int): ByteArray
}

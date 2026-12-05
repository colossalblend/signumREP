package pw.appbank.signum.data.api

import java.io.IOException
import java.io.InterruptedIOException
import java.net.ProtocolException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.time.Duration
import java.time.Instant
import java.time.format.DateTimeFormatter
import java.time.format.DateTimeParseException
import java.util.Locale
import javax.net.ssl.SSLException
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import kotlin.math.min
import kotlin.random.Random

/**
 * Когда имеет смысл повторить запрос к Apple и сколько ждать перед повтором.
 *
 * Логика вынесена сюда намеренно: здесь нет ни Android, ни OkHttp, поэтому она
 * проверяется обычными JVM-тестами (см. RetryPolicyTest), а интерцептор остаётся
 * тонкой обёрткой.
 *
 * Главное правило: повторяем только то, что безопасно повторить. Вход, проверка
 * кода 2FA и покупка — это POST, и второй такой запрос Apple воспринимает как
 * новую попытку: код 2FA сгорает, счётчик неудачных входов растёт, аккаунт
 * временно блокируется. Поэтому их мы не повторяем ни при каких условиях.
 */
object RetryPolicy {

    /** Сколько раз повторяем сверх первой попытки. */
    const val MAX_RETRIES: Int = 3

    /** Базовая задержка перед первым повтором. */
    const val BASE_DELAY_MS: Long = 300

    /** Потолок задержки: дольше человек воспринимает приложение как зависшее. */
    const val MAX_DELAY_MS: Long = 4_000

    /** Потолок ожидания, даже если Apple в Retry-After просит больше. */
    const val MAX_RETRY_AFTER_MS: Long = 8_000

    /** HTTP-методы без побочных эффектов: только их можно повторять. */
    private val SAFE_METHODS = setOf("GET", "HEAD", "OPTIONS")

    /**
     * Коды, за которыми стоит временная проблема на стороне Apple или сети.
     *
     * 401/403 — отказ по учётным данным, 409 — требуется 2FA, 404 — приложение
     * не куплено. Это содержательные ответы: повтор их не изменит, а время
     * входа утроит.
     */
    private val RETRYABLE_CODES = setOf(408, 425, 429, 500, 502, 503, 504)

    /** true — такой метод безопасно отправить повторно. */
    fun isSafeMethod(method: String): Boolean =
        SAFE_METHODS.contains(method.uppercase(Locale.US))

    /** true — такой код ответа имеет смысл повторить. */
    fun isRetryableCode(code: Int): Boolean = RETRYABLE_CODES.contains(code)

    /**
     * true — такая транспортная ошибка похожа на временную.
     *
     * [UnknownHostException] исключён сознательно: сбой DNS по хосту пода
     * (pNN-buy.itunes.apple.com) разбирает StorePodRouting — он уводит запрос на
     * buy.itunes.apple.com. Если повторять здесь, запасной маршрут включится
     * на несколько секунд позже, а при настоящем отсутствии сети человек
     * получит ошибку втрое медленнее.
     *
     * Ошибки проверки сертификата ([SSLPeerUnverifiedException],
     * [SSLHandshakeException]) тоже не повторяем: повтор их не исправит, а при
     * подмене сертификата лишь упорнее стучится к перехватчику.
     *
     * Порядок веток важен: [SocketTimeoutException] наследуется от
     * [InterruptedIOException], поэтому проверяется раньше. Остальные
     * InterruptedIOException — это отмена вызова или общий callTimeout OkHttp,
     * их повтором не лечат.
     */
    fun isRetryableFailure(error: Throwable): Boolean = when (error) {
        is UnknownHostException -> false
        is SSLPeerUnverifiedException -> false
        is SSLHandshakeException -> false
        is SocketTimeoutException -> true
        is InterruptedIOException -> false
        is SocketException -> true
        is SSLException -> true
        is ProtocolException -> true
        is IOException -> true
        else -> false
    }

    /**
     * Пауза перед повтором номер [attempt] (1 — первый повтор).
     *
     * Экспонента с «полным джиттером»: 300 мс → 600 → 1200, но фактическая
     * пауза выбирается случайно в [0, предел]. Без джиттера несколько
     * параллельных запросов (список версий, метаданные, иконки) повторяются
     * синхронно и бьют по Apple одной пачкой — ровно то поведение, за которое
     * прилетает 429.
     *
     * [retryAfterMs] — значение заголовка Retry-After, если Apple его прислала:
     * оно важнее нашей экспоненты, но ограничено [MAX_RETRY_AFTER_MS].
     */
    fun delayMs(
        attempt: Int,
        retryAfterMs: Long? = null,
        random: Random = Random.Default,
    ): Long {
        if (attempt < 1) return 0
        if (retryAfterMs != null && retryAfterMs > 0) {
            return min(retryAfterMs, MAX_RETRY_AFTER_MS)
        }
        val ceiling = min(BASE_DELAY_MS shl (attempt - 1), MAX_DELAY_MS)
        return random.nextLong(ceiling + 1)
    }

    /**
     * Разбор заголовка Retry-After: либо секунды, либо HTTP-дата.
     *
     * Возвращает null для мусора и для даты в прошлом — тогда работает обычная
     * экспонента, а не нулевая пауза.
     */
    fun parseRetryAfterMs(header: String?, now: Instant = Instant.now()): Long? {
        val raw = header?.trim().orEmpty()
        if (raw.isEmpty()) return null
        raw.toLongOrNull()?.let { seconds ->
            return if (seconds <= 0) null else seconds * 1_000
        }
        return try {
            val at = Instant.from(DateTimeFormatter.RFC_1123_DATE_TIME.parse(raw))
            val ms = Duration.between(now, at).toMillis()
            if (ms > 0) ms else null
        } catch (_: DateTimeParseException) {
            null
        } catch (_: RuntimeException) {
            null
        }
    }

    /** Повторять ли ответ с кодом [code] у запроса метода [method] на попытке [attempt]. */
    fun shouldRetryResponse(method: String, code: Int, attempt: Int): Boolean =
        attempt <= MAX_RETRIES && isSafeMethod(method) && isRetryableCode(code)

    /** Повторять ли упавший с [error] запрос метода [method] на попытке [attempt]. */
    fun shouldRetryFailure(method: String, error: Throwable, attempt: Int): Boolean =
        attempt <= MAX_RETRIES && isSafeMethod(method) && isRetryableFailure(error)
}

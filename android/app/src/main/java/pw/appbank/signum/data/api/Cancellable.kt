package pw.appbank.signum.data.api

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive

/**
 * `runCatching` для корутин.
 *
 * Обычный `runCatching` ловит всё подряд, в том числе [CancellationException].
 * В корутине это значит: человек ушёл с экрана, отменил поиск или закрыл окно
 * загрузки, а код продолжает работу и показывает ошибку вида
 * «StandaloneCoroutine was cancelled» — или, хуже, делает следующий шаг
 * (повтор, откат на другой движок) вместо того, чтобы остановиться.
 *
 * Здесь отмена нашей корутины пробрасывается дальше, а всё остальное
 * превращается в [Result.failure], как у `runCatching`.
 *
 * Про таймауты. `withTimeout` внутри [block] бросает
 * `TimeoutCancellationException` — это наследник [CancellationException], но по
 * смыслу это «операция не уложилась во время», то есть обычная ошибка, которую
 * надо показать. Различаем по состоянию своей корутины: если она сама отменена
 * (отменили нас или внешний `withTimeout` вокруг вызова) — `ensureActive`
 * пробросит отмену; если жива — исключение пришло из вложенного таймаута, и оно
 * становится ошибкой. Внешний таймаут так и остаётся отменой: его ловит тот,
 * кто его поставил.
 */
suspend inline fun <R> suspendRunCatching(block: () -> R): Result<R> =
    try {
        Result.success(block())
    } catch (e: CancellationException) {
        currentCoroutineContext().ensureActive()
        Result.failure(e)
    } catch (e: Throwable) {
        // Блокирующий вызов, прерванный из-за отмены, бросает не отмену, а своё
        // (InterruptedIOException, «Canceled» от OkHttp). Если нас отменили,
        // это тоже отмена, а не ошибка для показа.
        currentCoroutineContext().ensureActive()
        Result.failure(e)
    }

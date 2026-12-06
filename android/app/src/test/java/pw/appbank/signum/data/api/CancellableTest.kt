package pw.appbank.signum.data.api

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CancellableTest {

    @Test
    fun успехИОшибкаКакУRunCatching() = runBlocking {
        assertEquals(42, suspendRunCatching { 42 }.getOrNull())
        val failure = suspendRunCatching { error("сбой") }
        assertTrue(failure.isFailure)
        assertEquals("сбой", failure.exceptionOrNull()?.message)
    }

    @Test
    fun отменаКорутиныПробрасываетсяДальше() = runBlocking {
        val started = CompletableDeferred<Unit>()
        var reachedAfter = false
        var caught: Throwable? = null
        val job = launch {
            try {
                suspendRunCatching {
                    started.complete(Unit)
                    awaitCancellation()
                }
                // С обычным runCatching выполнение дошло бы сюда.
                reachedAfter = true
            } catch (e: CancellationException) {
                caught = e
                throw e
            }
        }
        started.await()
        job.cancel()
        job.join()
        assertFalse(reachedAfter)
        assertTrue(caught is CancellationException)
    }

    @Test
    fun ошибкаВОтменённойКорутинеТожеОтмена() = runBlocking {
        val started = CompletableDeferred<Unit>()
        var reachedAfter = false
        val job = launch {
            suspendRunCatching {
                started.complete(Unit)
                try {
                    awaitCancellation()
                } catch (_: CancellationException) {
                    // Так ведёт себя прерванный блокирующий вызов: своё исключение вместо отмены.
                    throw java.io.InterruptedIOException("Canceled")
                }
            }
            reachedAfter = true
        }
        started.await()
        job.cancel()
        job.join()
        assertFalse(reachedAfter)
    }

    @Test
    fun вложенныйТаймаутСтановитсяОшибкой() = runBlocking {
        val result = suspendRunCatching {
            withTimeout(10) { delay(5_000) }
        }
        assertTrue(result.exceptionOrNull() is TimeoutCancellationException)
    }
}

package pw.appbank.signum.data.api

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.SocketException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.time.Instant
import java.time.temporal.ChronoUnit
import javax.net.ssl.SSLHandshakeException
import kotlin.random.Random

class RetryPolicyTest {

    @Test
    fun safeMethodsAreRetryable_mutatingAreNot() {
        assertTrue(RetryPolicy.isSafeMethod("GET"))
        assertTrue(RetryPolicy.isSafeMethod("get"))
        assertTrue(RetryPolicy.isSafeMethod("HEAD"))
        assertFalse(RetryPolicy.isSafeMethod("POST"))
        assertFalse(RetryPolicy.isSafeMethod("PUT"))
        assertFalse(RetryPolicy.isSafeMethod("DELETE"))
    }

    @Test
    fun loginPostIsNeverRetried_evenOnTransientCodes() {
        // Повтор POST authenticate/securitycode сжёг бы код 2FA — запрещено всегда.
        for (code in intArrayOf(429, 500, 502, 503, 504)) {
            assertFalse("POST $code", RetryPolicy.shouldRetryResponse("POST", code, attempt = 1))
        }
        assertFalse(RetryPolicy.shouldRetryFailure("POST", SocketTimeoutException(), attempt = 1))
    }

    @Test
    fun transientServerCodesRetryForGet() {
        for (code in intArrayOf(408, 425, 429, 500, 502, 503, 504)) {
            assertTrue("GET $code", RetryPolicy.shouldRetryResponse("GET", code, attempt = 1))
        }
    }

    @Test
    fun credentialAndContentCodesAreNotRetried() {
        for (code in intArrayOf(400, 401, 403, 404, 409, 200, 301)) {
            assertFalse("GET $code", RetryPolicy.shouldRetryResponse("GET", code, attempt = 1))
        }
    }

    @Test
    fun stopsAfterMaxRetries() {
        assertTrue(RetryPolicy.shouldRetryResponse("GET", 503, attempt = RetryPolicy.MAX_RETRIES))
        assertFalse(RetryPolicy.shouldRetryResponse("GET", 503, attempt = RetryPolicy.MAX_RETRIES + 1))
    }

    @Test
    fun transportFailuresThatAreTransientRetry() {
        assertTrue(RetryPolicy.isRetryableFailure(SocketTimeoutException()))
        assertTrue(RetryPolicy.isRetryableFailure(SocketException("Connection reset")))
        assertTrue(RetryPolicy.isRetryableFailure(IOException("stream closed")))
    }

    @Test
    fun dnsAndPinningFailuresDoNotRetry() {
        // UnknownHostException ведёт StorePodRouting; пиннинг-ошибку повторять опасно.
        assertFalse(RetryPolicy.isRetryableFailure(UnknownHostException("p25-buy.itunes.apple.com")))
        assertFalse(RetryPolicy.isRetryableFailure(SSLHandshakeException("pin mismatch")))
    }

    @Test
    fun retryAfterSecondsParsed() {
        assertEquals(3_000L, RetryPolicy.parseRetryAfterMs("3"))
        assertNull(RetryPolicy.parseRetryAfterMs("0"))
        assertNull(RetryPolicy.parseRetryAfterMs(""))
        assertNull(RetryPolicy.parseRetryAfterMs(null))
        assertNull(RetryPolicy.parseRetryAfterMs("мусор"))
    }

    @Test
    fun retryAfterHttpDateParsed() {
        val now = Instant.parse("2026-01-01T00:00:00Z")
        val future = "Thu, 01 Jan 2026 00:00:05 GMT"
        val ms = RetryPolicy.parseRetryAfterMs(future, now)
        assertEquals(5_000L, ms)
        val past = "Wed, 31 Dec 2025 23:59:55 GMT"
        assertNull(RetryPolicy.parseRetryAfterMs(past, now))
    }

    @Test
    fun delayHonoursRetryAfterButCaps() {
        // Retry-After важнее экспоненты…
        assertEquals(3_000L, RetryPolicy.delayMs(attempt = 1, retryAfterMs = 3_000L))
        // …но не дольше потолка.
        assertEquals(RetryPolicy.MAX_RETRY_AFTER_MS, RetryPolicy.delayMs(attempt = 1, retryAfterMs = 60_000L))
    }

    @Test
    fun jitteredDelayStaysWithinCeiling() {
        val rnd = Random(42)
        repeat(500) {
            val d1 = RetryPolicy.delayMs(attempt = 1, random = rnd)
            val d2 = RetryPolicy.delayMs(attempt = 2, random = rnd)
            val d3 = RetryPolicy.delayMs(attempt = 3, random = rnd)
            assertTrue(d1 in 0..RetryPolicy.BASE_DELAY_MS)
            assertTrue(d2 in 0..(RetryPolicy.BASE_DELAY_MS * 2))
            assertTrue(d3 in 0..(RetryPolicy.BASE_DELAY_MS * 4))
        }
    }

    @Test
    fun delayNeverExceedsMaxDelay() {
        val rnd = Random(7)
        repeat(200) {
            val d = RetryPolicy.delayMs(attempt = 10, random = rnd)
            assertTrue(d <= RetryPolicy.MAX_DELAY_MS)
        }
    }

    @Test
    fun nowDefaultDoesNotThrow() {
        // parseRetryAfterMs с текущим временем по умолчанию — просто не падает.
        val soon = Instant.now().plus(2, ChronoUnit.SECONDS)
        val header = java.time.format.DateTimeFormatter.RFC_1123_DATE_TIME
            .withZone(java.time.ZoneOffset.UTC).format(soon)
        val ms = RetryPolicy.parseRetryAfterMs(header)
        assertTrue(ms == null || ms in 1..3_000)
    }
}

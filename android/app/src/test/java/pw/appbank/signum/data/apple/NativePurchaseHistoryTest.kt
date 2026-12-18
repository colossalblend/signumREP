package pw.appbank.signum.data.apple

import org.junit.Assert.assertEquals
import org.junit.Test

class NativePurchaseHistoryTest {
    @Test fun libraryCommandDoesNotRequireSuccessFlag() {
        val history = NativePurchaseHistory.parse("""{"count":5,"apps":[{"id":"123456789","name":"Reader","kind":"iOS App","purchaseDate":"2026-01-03"},{"id":123456789,"name":"Old","kind":"iOS App"},{"id":"223456789","kind":"In-App Purchase"},{"id":"323456789","kind":"Book"},{"id":"invalid"}]}""")
        assertEquals(listOf("123456789"), history.map { it.adamId })
        assertEquals("Reader", history.single().name)
        assertEquals("2026-01-03", history.single().date)
    }

    @Test(expected = IllegalStateException::class)
    fun failedCommandIsNotAnEmptyHistory() {
        NativePurchaseHistory.parse("""{"error":"service unavailable"}""")
    }
}

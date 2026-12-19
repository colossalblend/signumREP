package pw.appbank.signum.data.apple

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AppleSessionRedirectTest {
    @Test fun resolvesRelativeLocationsAndChecksTheDestinationBeforeForwardingSessionHeaders() {
        val base = "https://idmsa.apple.com/auth/login"
        assertEquals("https://idmsa.apple.com/auth/next", appleSessionRedirect(base, "next"))
        assertEquals("https://daiquiri-ext.itunes.apple.com/auth", appleSessionRedirect(base, "//daiquiri-ext.itunes.apple.com/auth"))
        for (location in listOf("//idmsa.apple.com.example.invalid/", "https://example.invalid/?idmsa.apple.com",
            "http://account.apple.com/", "https://account.apple.com:444/", "https://user@appleid.apple.com/")) {
            assertNull(location, appleSessionRedirect(base, location))
        }
    }
}

package pw.appbank.signum.data.catalog

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import pw.appbank.signum.data.api.SignumApiException
import pw.appbank.signum.data.models.CatalogApp
import pw.appbank.signum.data.models.CatalogFeed
import java.net.UnknownHostException
import javax.net.ssl.SSLHandshakeException

class CatalogCacheTest {
    @get:Rule val folder = TemporaryFolder()

    @Test fun onlyRecentValidFeedsAreShownOffline() {
        val file = folder.newFile()
        val cache = CatalogCache(file)
        val dns = SignumApiException("offline", UnknownHostException())
        val feed = CatalogFeed(listOf(CatalogApp("example", "Example")))
        cache.save(feed)
        assertEquals(feed, cache.fallback(dns))
        assertNull(cache.fallback(SignumApiException("client_outdated")))
        assertNull(cache.fallback(SignumApiException("tls", SSLHandshakeException("invalid"))))
        file.setLastModified(System.currentTimeMillis() - 86_401_000L)
        assertNull(cache.fallback(dns))
        file.writeText("{broken")
        assertNull(cache.fallback(dns))
    }
}

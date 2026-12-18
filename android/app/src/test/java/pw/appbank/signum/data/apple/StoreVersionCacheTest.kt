package pw.appbank.signum.data.apple

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class StoreVersionCacheTest {
    @Test
    fun labelAndBatchShareOneResponseEvenWhenMinimumIsAbsent() {
        val calls = mutableListOf<String>()
        val cache = StoreVersionCache({ "a" }) { _, _, ext ->
            calls += ext
            IpatoolOutput.VersionMeta(ext, "1.2", "", if (ext == "1") "15.0" else null, emptyList())
        }
        val ids = listOf("1", " 1 ", "2", "latest", "", "-1", "invalid")
        assertTrue(cache.minimums("a", "123", ids, cachedOnly = true).isEmpty())
        assertTrue(calls.isEmpty())
        assertEquals("1.2", cache.get("a", "123", "1")?.displayVersion)
        assertEquals("1.2", cache.get("a", "123", "2")?.displayVersion)
        val ready = mutableListOf<Pair<String, String>>()
        val result = cache.minimums("a", "123", ids, cachedOnly = false) { id, ios -> ready += id to ios }
        assertEquals(mapOf("1" to "15.0"), result)
        assertEquals(listOf("1" to "15.0"), ready)
        assertEquals(result, cache.minimums("a", "123", ids, cachedOnly = true))
        assertEquals(listOf("1", "2"), calls)
    }

    @Test
    fun changingAccountDuringLoadDoesNotPublishOldValues() {
        var active = "a"
        val calls = mutableListOf<String>()
        val cache = StoreVersionCache({ active }) { email, _, ext ->
            calls += email
            active = "b"
            IpatoolOutput.VersionMeta(ext, email, "", "15.0", emptyList())
        }
        val result = cache.minimums("a", "123", listOf("1", "2"), cachedOnly = false) { _, _ ->
            error("Previous account's metadata was published")
        }
        assertTrue(result.isEmpty())
        assertNull(cache.get("a", "123", "1"))
        assertNull(cache.get("b", "123", "1", cachedOnly = true))
        assertEquals("b", cache.get("b", "123", "1")?.displayVersion)
        assertEquals(listOf("a", "b"), calls)
    }
}

package pw.appbank.signum.data.device

import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import pw.appbank.signum.data.apple.Plist
import java.io.ByteArrayOutputStream

class InstallServerTest {
    @get:Rule val folder = TemporaryFolder()
    private val session by lazy {
        val file = folder.newFile("store.ipa").apply { writeText("0123456789") }
        InstallServer.Serving(file, "Пример", "com.example.reader", "1.5", 8000, "http://127.0.0.1:8000/test")
    }

    private fun request(line: String, headers: String = ""): Pair<String, String> {
        val raw = "$line HTTP/1.1\r\nHost: localhost\r\n$headers\r\n"
        val out = ByteArrayOutputStream()
        InstallServer().serve(raw.byteInputStream(), out, session)
        val response = out.toString("UTF-8")
        return response.substringBefore("\r\n\r\n") to response.substringAfter("\r\n\r\n")
    }

    @Test fun manifestPointsToTheSameJobAndFullDownloadIsByteExact() {
        val (head, xml) = request("GET /test/manifest.plist?cache=off")
        assertTrue(head.startsWith("HTTP/1.1 200"))
        assertNotNull(Plist.parseText(xml).objectForKey("items"))
        assertTrue(xml.contains("${session.url}/app.ipa"))
        val (full, data) = request("GET /test/app.ipa")
        assertFalse(full.contains("Content-Range"))
        assertEquals("0123456789", data)
        assertTrue(request("GET /previous/app.ipa").first.startsWith("HTTP/1.1 404"))
    }

    @Test fun localHttpPageOffersFileAndExplainsHowToUseTheSameIpaOnDevice() {
        val (head, page) = request("GET /test")
        assertTrue(head.startsWith("HTTP/1.1 200"))
        assertTrue(page.contains("${session.url}/app.ipa") && page.contains("Перейти к установке"))
        assertFalse(page.contains("itms-services:") || page.contains("Установить на iPhone"))
        assertTrue(request("HEAD /test/app.ipa").first.contains("Content-Disposition: attachment"))
    }

    @Test fun iphoneCanProbeSizeAndResumeIncludingSuffixRequests() {
        val (head, body) = request("HEAD /test/app.ipa")
        assertTrue(head.contains("Content-Length: 10"))
        assertEquals("", body)
        val (range, suffix) = request("GET /test/app.ipa", "range: bytes=-3\r\n")
        assertTrue(range.contains("206 Partial Content"))
        assertTrue(range.contains("Content-Range: bytes 7-9/10"))
        assertEquals("789", suffix)
        assertEquals("345", request("GET /test/app.ipa", "Range: bytes=3-5\r\n").second)
        assertEquals("6789", request("GET /test/app.ipa", "Range: bytes=6-\r\n").second)
        for (invalid in listOf("-0", "10-", "9-4", "-", "0-1,4-5")) {
            assertTrue(request("GET /test/app.ipa", "Range: bytes=$invalid\r\n").first.contains("416 Range"))
        }
    }

    @Test fun incompleteAddressExplainsRecoveryWithoutExposingCurrentSession() {
        for (path in listOf("/", "/index.html", "/expired", "/expired/app.ipa", "/app.ipa")) {
            val (head, text) = request("GET $path")
            assertTrue(head.startsWith(if (path == "/" || path == "/index.html") "HTTP/1.1 200" else "HTTP/1.1 404"))
            assertTrue(text.contains("QR-код"))
            assertFalse(text.contains(session.url) || text.contains(session.title) || text.contains("0123456789"))
        }
        assertEquals("0123456789", request("GET ${session.url}/app.ipa?source=safari").second)
        assertTrue(request("GET http://example.invalid/test/app.ipa").first.startsWith("HTTP/1.1 404"))
    }
}

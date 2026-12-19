package pw.appbank.signum.data.api

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class DiagFilterTest {
    @get:Rule val folder = TemporaryFolder()
    private val privateText = "user@example.test /data/user/0/file.ipa https://example.test/a?token=abc Cookie: session 123456"

    @Test fun noAndroidCallsBeforeInit() {
        DiagLog.note("queue", "install phase=verify elapsedMs=330")
        AutoLog.report("ui", "APIInternalError", privateText)
        assertFalse(DiagLog.isRecording())
    }

    @Test fun onlyKnownFieldsSurvive() {
        assertEquals("OPEN_APP", DiagFilter.note("ui", "открыл приложение — $privateText"))
        assertEquals("UPDATE_DOWNLOADED", DiagFilter.note("app", "обновление скачано: $privateText"))
        assertNull(DiagFilter.note("http", "GET $privateText"))
        assertNull(DiagFilter.note("ipatool", "запуск: auth $privateText"))
        assertNull(DiagFilter.note("auto", "HTTP_OK\n$privateText"))
        assertFalse(DiagFilter.allowed("HTTP_OK\nCRASH"))
        assertEquals(DiagEvent.NETWORK_TIMEOUT, AutoLog.classify("timeout $privateText"))
    }

    @Test fun queueAndInstallHaveClosedVocabularies() {
        for (phase in listOf("verify", "export", "install")) {
            assertEquals("install phase=$phase", DiagFilter.note("queue", "install phase=$phase elapsedMs=123456"))
        }
        for (cause in listOf("IllegalStateException", "IpatoolException")) {
            val failed = "install failed phase=install cause=$cause"
            assertEquals(failed, DiagFilter.note("queue", failed))
            assertNull(DiagFilter.note("queue", "$failed $privateText"))
        }
        val stage = "stage=ExtractingPackage error=APIInternalError"
        assertEquals(stage, DiagFilter.note("install", stage))
        assertNull(DiagFilter.note("install", "$stage\n$privateText"))
        assertNull(DiagFilter.note("install", "stage=ExtractingPackage error=Alice"))
        assertNull(DiagFilter.note("queue", "install phase=Alice elapsedMs=123"))
        assertNull(DiagFilter.note("queue", "install phase=verify elapsedMs=$privateText"))
    }

    @Test fun nestedInstallFailureWinsOverGenericCode() {
        assertEquals(DiagEvent.INSTALL_API_INTERNAL, AutoLog.classify("APIInternalError $privateText"))
        assertEquals(DiagEvent.INSTALL_IX46_APP_STORE, AutoLog.classify("APIInternalError IXErrorDomain Code=46 (creator App Store)"))
        assertEquals(DiagEvent.INSTALL_IX46_AIRTRAFFIC, AutoLog.classify("APIInternalError IXErrorDomain Code=46 (creator AirTraffic)"))
        assertEquals(DiagEvent.INSTALL_API_INTERNAL, AutoLog.classify("APIInternalError IXErrorDomain Code=460"))
        assertEquals(DiagEvent.STORE_NO_FILE, AutoLog.classify("empty songList"))
        assertEquals(DiagEvent.INSTALL_DEVICE_FULL, AutoLog.classify("APIInternalError No space left on device"))
        assertEquals(DiagEvent.INSTALL_INCOMPATIBLE, AutoLog.classify("APIInternalError DeviceOSVersionTooLow"))
        assertEquals(DiagEvent.INSTALL_PACKAGE_INVALID, AutoLog.classify("APIInternalError PackageExtractionFailed"))
        assertEquals(DiagEvent.LOCAL_STORAGE_FULL, AutoLog.classify("На Android недостаточно места для IPA. ENOSPC"))
        assertEquals(DiagEvent.APP_VERIFICATION_FAILED, AutoLog.classify("APIInternalError ApplicationVerificationFailed"))
    }

    @Test fun logcatAllowsPaddingButNeverArbitraryMessages() {
        assertEquals(DiagEvent.PAIR_VALIDATED, DiagFilter.logcat("I/SignumPair   : ValidatePair ok"))
        assertEquals(DiagEvent.USB_PERMISSION_FAILED, DiagFilter.logcat("E/SignumUsb: requestPermission"))
        assertNull(DiagFilter.logcat("E/SignumPair: tls alert cause $privateText"))
        assertNull(DiagFilter.logcat("E/AndroidRuntime: FATAL EXCEPTION $privateText"))
        assertNull(DiagFilter.logcat("I/SignumPair: $privateText"))
    }

    @Test fun retryAfterRestartPreservesNewAndManualEvents() {
        val file = folder.newFile("support-session.log")
        file.writeText("[http] $privateText\n[auto] HTTP_OK $privateText\n[manual] $privateText\n")
        val first = DiagJournal(file)
        assertEquals("", file.readText())
        first.append(true, "CRASH")
        first.append(false, "INSTALL_API_INTERNAL")
        val sent = first.snapshot(true)
        assertEquals("[auto] CRASH\n", sent)
        for (response in listOf("", "{}", "not json", """{"ok":true,"ignored":true,"delivered":false}""",
            """{"ok":false,"delivered":true}""", """{"ok":"true","delivered":true}""")) {
            assertFalse(first.confirm(true, sent, response))
        }
        val next = DiagJournal(file)
        assertEquals(sent, next.snapshot(true))
        next.append(true, "SESSION_START")
        assertTrue(next.confirm(true, sent, """{"ok":true,"delivered":true}"""))
        val restored = DiagJournal(file)
        assertEquals("[auto] SESSION_START\n", restored.snapshot(true))
        restored.clear(autoOnly = true)
        assertEquals("[manual] INSTALL_API_INTERNAL\n", file.readText())
    }
}

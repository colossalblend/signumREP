package pw.appbank.signum.data.device

import org.junit.Assert.assertTrue
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import pw.appbank.signum.data.apple.Plist
import org.junit.Test

class InstallFailureTest {
    @Test fun genericResponseIsNeverReportedAsInstalledEvenIfStatusSaysComplete() {
        val reply = Plist.dict("Status" to "Complete", "Error" to "APIInternalError",
            "ErrorDetail" to mapOf("NSUnderlyingError" to mapOf("Description" to "DeviceOSVersionTooLow")))
        assertTrue(installResponseError(reply, "PreflightingApplication")!!.contains("iOS"))
        assertTrue(installResponseError(Plist.dict("Status" to "Failed"), "Install")!!.contains("APIInternalError"))
        val nested = Plist.dict("Status" to "Complete", "NSUnderlyingError" to mapOf("Code" to 28, "Domain" to "NSPOSIXErrorDomain"))
        assertTrue(installResponseError(nested, "ExtractingPackage")!!.contains("недостаточно места"))
        assertTrue(installResponseError(Plist.dict("Status" to "Complete", "ErrorCode" to "0xe8008018"), "Install")!!.contains("Сертификат"))
        assertNull(installResponseError(Plist.dict("Status" to "Complete", "ErrorCode" to 0), "Install"))
        assertNull(installResponseError(Plist.dict("Status" to "Complete"), "Install"))
    }

    @Test fun iosWrapperDistinguishesSignatureRestrictionSpaceAndUnknown() {
        fun reason(detail: String) = installFailure("APIInternalError", detail)
        assertTrue(reason("ApplicationVerificationFailed: invalid code signature").contains("подпись"))
        assertTrue(reason("InstallProhibited").contains("запрещена"))
        assertTrue(reason("PackageExtractionFailed: ENOSPC").contains("места"))
        assertTrue(reason("failed for /a/private/path.ipa").let { "APIInternalError" in it && "/a/private" !in it })
    }

    @Test fun preflightRejectsUnrelatedDeviceOldIosAndInsufficientSpace() {
        requireTargetDevice("12345678-abcdef1234567890", "12345678ABCDEF1234567890")
        assertThrows(IllegalStateException::class.java) { requireTargetDevice("iphone1", "iphone2") }
        val pkg = InstallPackage(emptyMap(), "17.2", 1000)
        pkg.checkDevice("17.10", null)
        assertThrows(IllegalStateException::class.java) { pkg.checkDevice("17.1.1", 2000) }
        assertThrows(IllegalStateException::class.java) { pkg.checkDevice("17.2", 999) }
    }

    @Test fun nestedDiskErrorTakesPriorityOverGenericInstallationCode() {
        val reason = installFailure("APIInternalError", "copyfile failed: No space left on device")
        assertTrue(reason.contains("недостаточно места"))
        assertTrue(installFailure("APIInternalError", "NSCocoaErrorDomain Code = 640").contains("недостаточно места"))
        assertTrue(installFailure("APIInternalError", "NSPOSIXErrorDomain Code=280").contains("APIInternalError"))
        assertTrue(installFailure("APIInternalError", "").contains("APIInternalError"))
    }

    @Test fun identifiesBothCompetingCoordinatorsEvenInsideNestedErrors() {
        for (creator in listOf("App Store", "AirTraffic")) {
            val raw = "Error Domain=IXErrorDomain Code=46 A coordinated app install already exists for [org.example.app] with scope IXCoordinatorScopeGlobal (creator $creator)"
            val reply = Plist.dict("Status" to "Complete", "Error" to "APIInternalError", "ErrorDescription" to raw)
            val shown = installResponseError(reply, "Install", storeIpa = true)!!
            assertTrue(creator in shown && "не удаляя приложение" in shown && "org.example" !in shown)
            assertTrue("Медиаматериалы" !in shown && "кабел" !in shown)
        }
        val nested = Plist.dict("Error" to "APIInternalError", "ErrorDetail" to mapOf("Domain" to "IXErrorDomain", "Code" to 46))
        assertTrue("IXErrorDomain 46" in installResponseError(nested, "Install")!!)
        assertTrue("уже начата" !in installFailure("APIInternalError", "IXErrorDomain Code=460"))
        assertTrue("уже начата" !in installFailure("APIInternalError", "MIInstallerErrorDomain Code=46"))
    }

    @Test fun storeSignInAdviceDoesNotOverrideExplicitRefusalsOrAffectLocalSigning() {
        assertTrue("Медиаматериалы и покупки" in installFailure("APIInternalError", "", storeIpa = true))
        assertTrue("Медиаматериалы" !in installFailure("APIInternalError", "", storeIpa = false))
        assertTrue("Медиаматериалы" !in installFailure("APIInternalError", "ENOSPC", storeIpa = true))
        assertTrue("Медиаматериалы" in installFailure("APIInternalError", "No active App Store account"))
    }
}

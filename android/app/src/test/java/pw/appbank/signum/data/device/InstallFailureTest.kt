package pw.appbank.signum.data.device

import org.junit.Assert.assertTrue
import org.junit.Test

class InstallFailureTest {
    @Test fun nestedDiskErrorTakesPriorityOverGenericInstallationCode() {
        val reason = installFailure("APIInternalError", "copyfile failed: No space left on device")
        assertTrue(reason.contains("недостаточно места"))
        assertTrue(installFailure("APIInternalError", "").contains("APIInternalError"))
    }
}

package pw.appbank.signum.data.api

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ProxyConfigTest {
    @Test
    fun acceptsOnlyTcpPortRange() {
        assertFalse(ProxyConfig.validPort(0))
        assertFalse(ProxyConfig.validPort(-1))
        assertTrue(ProxyConfig.validPort(1))
        assertTrue(ProxyConfig.validPort(65535))
        assertFalse(ProxyConfig.validPort(65536))
        assertFalse(ProxyConfig.validPort(73313))
    }
}

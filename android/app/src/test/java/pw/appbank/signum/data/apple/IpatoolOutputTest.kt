package pw.appbank.signum.data.apple

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.apple.IpatoolOutput.IpatoolException
import pw.appbank.signum.data.apple.IpatoolOutput.Kind

/**
 * Разбор вывода ipatool-cpp 1.3.8 + патчи Signum 0001–0010 (`--format json`).
 */
class IpatoolOutputTest {
    @Test
    fun directDownloadChecksAccountAndIdentifierInIpa() {
        val file = java.io.File.createTempFile("store", ".ipa")
        try {
            java.util.zip.ZipOutputStream(file.outputStream()).use { zip ->
                fun plist(path: String, data: String) {
                    zip.putNextEntry(java.util.zip.ZipEntry(path))
                    zip.write("""<?xml version="1.0"?><plist version="1.0"><dict>$data</dict></plist>""".toByteArray())
                    zip.closeEntry()
                }
                plist("Payload/App.app/Info.plist", "<key>CFBundleIdentifier</key><string>com.example</string>")
                plist("iTunesMetadata.plist", "<key>appleId</key><string>a@b.c</string><key>itemId</key><integer>389801252</integer>")
            }
            assertTrue(matchesStoreIpa(file, "A@b.c", "389801252"))
            assertTrue(matchesStoreIpa(file, "a@b.c", "com.example"))
            assertFalse(matchesStoreIpa(file, "other@b.c", "389801252"))
            assertFalse(matchesStoreIpa(file, "a@b.c", "389801253"))
            assertFalse(matchesStoreIpa(file, "a@b.c", "com.other"))
        } finally {
            file.delete()
        }
    }

    @Test
    fun catalogUsesBundleWhenNumericIdIsUnavailableButNotForPlaceholders() {
        assertEquals("389801252", CatalogResolve.storeTarget("389801252", "org.example.reader"))
        assertEquals("org.example.reader", CatalogResolve.storeTarget(null, " org.example.reader "))
        assertNull(CatalogResolve.storeTarget("NONE", "app.store.389801252"))
        assertNull(CatalogResolve.storeTarget("00000000", "NONE"))
    }

    @Test
    fun nativeTargetSelectsExactlyOneFlag() {
        assertEquals(listOf("-i", "389801252"), nativeTarget("389801252"))
        assertEquals(listOf("-b", "ph.telegra.Telegraph"), nativeTarget("ph.telegra.Telegraph"))
        listOf("", "--purchase", "00000000", "com..bad", "my app", "com.app -i 389801252").forEach {
            assertTrue(runCatching { nativeTarget(it) }.isFailure)
        }
    }

    @Test
    fun ambiguousLicenseNeedsRealVersionsForThatTarget() {
        val ok = """{"success":true,"bundleID":"com.app","externalVersionIdentifiers":["812345"]}"""
        assertTrue(confirmedLicense(ok, "com.app"))
        assertFalse(confirmedLicense(ok, "com.other"))
        assertFalse(confirmedLicense(ok.replace("812345", "bad"), "389801252"))
        assertFalse(confirmedLicense("""{"success":true}""", "389801252"))
        expectFailure { confirmedLicense(ok.replace("true", "false"), "com.app") }
    }

    private fun expectFailure(block: () -> Unit): IpatoolException {
        try {
            block()
        } catch (e: IpatoolException) {
            return e
        }
        fail("ожидалось IpatoolException")
        throw AssertionError()
    }

    // ── auth login / auth info ──────────────────────────────────────────────

    @Test
    fun authInfoJson() {
        // nlohmann::json — ключи по алфавиту.
        val acc = IpatoolOutput.account("""{"email":"user@example.com","name":"Ivan Petrov","storefront":"RU","success":true}""" + "\n")
        assertEquals("user@example.com", acc.email)
        assertEquals("Ivan Petrov", acc.name)
        assertEquals("RU", acc.storefront)
    }

    @Test
    fun authInfoUnknownStorefrontFallsBackToRaw() {
        val acc = IpatoolOutput.account("""{"email":"a@b.c","name":"","storefront":"143469-16,29","success":true}""")
        assertEquals("143469-16,29", acc.storefront)
    }

    @Test
    fun resultWithoutSuccessIsFailure() {
        val e = expectFailure { IpatoolOutput.account("""{"email":"a@b.c","success":false}""") }
        assertEquals(Kind.UNKNOWN, e.kind)
        assertFalse(e.toString().contains("a@b.c"))
    }

    @Test
    fun sessionRequiresAnOwnerAndOnlyRecognizesAppleDomainAliases() {
        assertTrue(sameAppleId(" User@me.com ", "user@icloud.com"))
        assertTrue(sameAppleId("user@mac.com", "USER@me.com"))
        assertFalse(sameAppleId("user@example.com", "user@icloud.com"))
        assertFalse(sameAppleId("user@mac.com", "other@icloud.com"))
        assertFalse(sameAppleId("", ""))
        assertEquals(Kind.NO_OUTPUT, expectFailure { IpatoolOutput.account("""{"success":true,"email":null}""") }.kind)
    }

    @Test
    fun emptyStdoutIsNoOutput() {
        val e = expectFailure { IpatoolOutput.account("") }
        assertEquals(Kind.NO_OUTPUT, e.kind)
    }

    @Test
    fun textFormatIsNotMistakenForJson() {
        // Если флаг --format json потеряется, вывод будет текстовым — это не результат.
        assertNull(IpatoolOutput.lastJsonObject("12:00:01 INF email=a@b.c name= storefront=RU success=true\n"))
    }

    // ── purchase: перед JSON строка «Purchasing: …» ─────────────────────────

    @Test
    fun purchaseTakesLastJsonLine() {
        val out = "Purchasing: Telegram Messenger (ph.telegra.Telegraph)\n{\"success\":true}\n"
        assertEquals(true, IpatoolOutput.result(out)["success"].toString().toBoolean())
    }

    // ── search ──────────────────────────────────────────────────────────────

    @Test
    fun searchJson() {
        val out = """{"apps":[{"bundleID":"ph.telegra.Telegraph","id":686449807,"name":"Telegram Messenger","price":0.0,"version":"12.2"},""" +
            """{"bundleID":"x.y","id":0,"name":"broken","price":0,"version":""}],"count":2,"success":true}"""
        val apps = IpatoolOutput.search(out)
        assertEquals(1, apps.size)
        assertEquals("686449807", apps[0].id)
        assertEquals("ph.telegra.Telegraph", apps[0].bundleId)
        assertEquals("12.2", apps[0].version)
        assertEquals(0.0, apps[0].price!!, 0.0)
    }

    @Test
    fun searchWithoutAppsIsEmpty() {
        assertTrue(IpatoolOutput.search("""{"apps":[],"count":0,"success":true}""").isEmpty())
    }

    @Test
    fun multilineAppsWithoutSuccessKeepOuterObject() {
        val out = """
            {
                "apps": [
                    {"id":123,"name":"A }"},
                    {"id":456,"name":"B"}
                ],
                "count":2
            }
        """.trimIndent()
        assertEquals("2", IpatoolOutput.lastJsonObject(out)?.get("count").toString())
        assertEquals(listOf("123", "456"), IpatoolOutput.search(out).map { it.id })
        assertNull(IpatoolOutput.lastJsonObject(out.dropLast(1)))
        expectFailure { IpatoolOutput.search("""{"apps":[],"success":false}""") }
    }

    // ── list-versions ───────────────────────────────────────────────────────

    @Test
    fun listVersionsJson() {
        val out = """{"bundleID":"com.example.app","externalVersionIdentifiers":["812345","812400","812977"],"success":true}"""
        val v = IpatoolOutput.versions(out)
        assertEquals("com.example.app", v.bundleId)
        assertEquals(listOf("812345", "812400", "812977"), v.ids)
        // Подбор совместимости требует порядок от новой сборки к старой.
        assertEquals(listOf("812977", "812400", "812345"), IpatoolOutput.latestFirst(v.ids))
    }

    @Test
    fun listVersionsDropsDuplicatesAndBlanks() {
        val out = """{"bundleID":"b","externalVersionIdentifiers":["1"," ","1","2"],"success":true}"""
        assertEquals(listOf("1", "2"), IpatoolOutput.versions(out).ids)
        assertEquals(listOf("7"), IpatoolOutput.latestFirst(listOf("7")))
        assertTrue(IpatoolOutput.latestFirst(emptyList()).isEmpty())
    }

    // ── get-version-metadata (ordered_json, необязательные поля) ─────────────

    @Test
    fun versionMetadataFull() {
        val out = """{"externalVersionID":"812977","displayVersion":"12.2","releaseDate":"2025-11-20T08:00:00Z",""" +
            """"minimumOSVersion":"15.0","supportedPlatforms":["iPhoneOS"],"success":true}"""
        val m = IpatoolOutput.versionMetadata(out)
        assertEquals("812977", m.externalVersionId)
        assertEquals("12.2", m.displayVersion)
        assertEquals("15.0", m.minimumOSVersion)
        assertEquals(listOf("iPhoneOS"), m.supportedPlatforms)
    }

    @Test
    fun versionMetadataWithoutOptionalFields() {
        val m = IpatoolOutput.versionMetadata("""{"externalVersionID":"1","displayVersion":"1.0","releaseDate":"","success":true}""")
        assertNull(m.minimumOSVersion)
        assertTrue(m.supportedPlatforms.isEmpty())
    }

    // ── download ────────────────────────────────────────────────────────────

    @Test
    fun downloadJson() {
        val d = IpatoolOutput.download("""{"output":"/data/user/0/x/cache/download.ipa","purchased":true,"success":true}""")
        assertEquals("/data/user/0/x/cache/download.ipa", d.output)
        assertTrue(d.purchased)
    }

    @Test
    fun resumeOffsetDoesNotInflateSpeedOrEta() {
        val meter = DownloadMeter()
        val mb = 1024L * 1024L
        assertFalse(meter.label(40 * mb, 50 * mb, 0).contains("/с"))
        val after = meter.label(42 * mb, 50 * mb, 2_000_000_000)
        assertTrue("42 из 50" in after && "МБ/с" in after && "≈8 с" in after)
        assertFalse(meter.label(0, null, 3_000_000_000).contains("/с"))
    }

    @Test
    fun progressLines() {
        assertEquals(0, IpatoolOutput.progress("PROGRESS:0"))
        assertEquals(42, IpatoolOutput.progress("PROGRESS:42"))
        assertEquals(100, IpatoolOutput.progress("PROGRESS:100\r"))
        assertEquals(100, IpatoolOutput.progress("PROGRESS:250"))
        assertNull(IpatoolOutput.progress("PROGRESS:"))
        assertNull(IpatoolOutput.progress("PROGRESS:-1"))
        assertNull(IpatoolOutput.progress("Downloading:  12% |███░░| (14/119 MB)"))
        assertNull(IpatoolOutput.progress("xPROGRESS:5"))
    }

    @Test
    fun jobPercentMatchesKotlinScale() {
        assertEquals(35f, IpatoolOutput.jobPercent(0), 0.001f)
        assertEquals(52f, IpatoolOutput.jobPercent(50), 0.001f)
        assertEquals(69f, IpatoolOutput.jobPercent(100), 0.001f)
    }

    @Test
    fun twoFactorPrompt() {
        assertTrue(IpatoolOutput.isTwoFactorPrompt("Enter 2FA code: "))
        assertTrue(IpatoolOutput.isTwoFactorPrompt("Enter 2FA code:"))
        assertFalse(IpatoolOutput.isTwoFactorPrompt("Session expired. Enter 2FA code to re-authenticate: "))
        assertFalse(IpatoolOutput.isTwoFactorPrompt("PROGRESS:1"))
    }

    // ── Ошибки (stderr + код выхода) ────────────────────────────────────────

    @Test
    fun notLoggedIn() {
        val e = IpatoolOutput.classify(1, "Not logged in.\n")
        assertEquals(Kind.NOT_LOGGED_IN, e.kind)
    }

    @Test
    fun twoFactorRequired() {
        val e = IpatoolOutput.classify(1, "Enter 2FA code: \nError: two-factor auth code required. Retry with --auth-code CODE\n")
        assertEquals(Kind.AUTH_CODE_REQUIRED, e.kind)
        val wrongCode = "Login error: Your Apple ID or password was entered incorrectly."
        assertEquals(Kind.AUTH_CODE_REQUIRED, IpatoolOutput.classify(1, wrongCode, submittedCode = true).kind)
        assertEquals(Kind.AUTH_CODE_REQUIRED, IpatoolOutput.classify(1, "Login error: MZFinance.BadLogin.Configurator_message", submittedCode = true).kind)
        assertEquals(Kind.AUTH_CODE_REQUIRED, IpatoolOutput.classify(1, "Login error: Invalid verification code").kind)
    }

    @Test
    fun licenseRequiredWithHints() {
        val e = IpatoolOutput.classify(
            1,
            "Error: you must purchase this app first.\nRun: ipatool search to find the bundle ID, then: ipatool purchase -b BUNDLE_ID\n" +
                "Or re-run with --purchase to acquire the license automatically.\n",
        )
        assertEquals(Kind.LICENSE_REQUIRED, e.kind)
        assertFalse(e.licenseReported)
        assertTrue(IpatoolOutput.classify(1, "Purchase error: license already exists").licenseReported)
        assertFalse(IpatoolOutput.classify(1, "Purchase error: license already exists?").licenseReported)
    }

    @Test
    fun paidApp() {
        val e = IpatoolOutput.classify(1, "Error: purchasing paid apps is not supported.\n")
        assertEquals(Kind.PAID_APP, e.kind)
    }

    @Test
    fun sessionExpiredAfterSilentRelogin() {
        val e = IpatoolOutput.classify(
            1,
            "Session expired. Enter 2FA code to re-authenticate: Re-login failed: 2FA code rejected\nError: session expired. Please log in again.\n",
        )
        assertEquals(Kind.SESSION_EXPIRED, e.kind)
        assertEquals(Kind.SESSION_EXPIRED, IpatoolOutput.classify(1, "list-purchases failed for 2025: HTTP 401").kind)
    }

    @Test
    fun badCredentials() {
        val e = IpatoolOutput.classify(1, "Login error: Your Apple ID or password was entered incorrectly.\n")
        assertEquals(Kind.BAD_CREDENTIALS, e.kind)
    }

    @Test
    fun unknownLoginError() {
        val e = IpatoolOutput.classify(1, "Login error: kbsync generation failed\n")
        assertEquals(Kind.LOGIN_FAILED, e.kind)
        assertFalse(e.message!!.contains("kbsync"))
    }

    @Test
    fun httpErrorsTakePriorityOverLoginAndNeverEchoBody() {
        for (status in listOf("status=503", "HTTP 500", "HTTP/2 502", "HTTP 599")) {
            val e = IpatoolOutput.classify(1, "Login error: something went wrong ($status)\npassword=secret")
            assertEquals(Kind.SERVER_ERROR, e.kind)
            assertFalse(e.toString().contains("secret"))
        }
        val rate = IpatoolOutput.classify(1, "Login error: rate limited by Apple (HTTP 429): token=secret")
        assertEquals(Kind.RATE_LIMITED, rate.kind)
        assertFalse(rate.toString().contains("secret"))
        assertEquals(Kind.LOGIN_FAILED, IpatoolOutput.classify(1, "Login error: status=5002").kind)
    }

    @Test
    fun networkErrorIgnoresWarningsAndProgress() {
        val e = IpatoolOutput.classify(
            1,
            "Warning: App Store bag request failed: x\nPROGRESS:12\nDownload error: Couldn't resolve host name\n",
        )
        assertEquals(Kind.NETWORK, e.kind)
        assertFalse(e.toString().contains("resolve host"))
    }

    @Test
    fun downloadHttpError() {
        val e = IpatoolOutput.classify(1, "PROGRESS:40\nDownload error: Download failed: HTTP 403\n")
        assertEquals(Kind.DOWNLOAD_FAILED, e.kind)
    }

    @Test
    fun crashBySignal() {
        // 128 + SIGSEGV(11): так Process.exitValue() видит смерть от сигнала на Android.
        val e = IpatoolOutput.classify(139, "")
        assertEquals(Kind.CRASH, e.kind)
        assertTrue(e.message!!.contains("139"))
    }

    @Test
    fun ansiColorsAreStripped() {
        val e = IpatoolOutput.classify(1, "\u001B[31mError: purchasing paid apps is not supported.\n\u001B[0m")
        assertEquals(Kind.PAID_APP, e.kind)
    }

    @Test
    fun unknownErrorHidesRawText() {
        val e = IpatoolOutput.classify(1, "Error: invalid response: empty songList [tried: redownload: HTTP 200]\n")
        assertEquals(Kind.UNKNOWN, e.kind)
        assertFalse(e.message!!.contains("empty songList"))
        assertTrue(e.message!!.contains("не вернул файл"))
        assertEquals(Kind.SESSION_EXPIRED, IpatoolOutput.classify(1, "Download error: 2042 Sign In to the iTunes Store").kind)
    }

    // ── Окружение ───────────────────────────────────────────────────────────

    @Test
    fun proxyUrls() {
        assertEquals("socks5h://127.0.0.1:1080", IpatoolOutput.proxyUrl("socks5", "127.0.0.1", 1080, "", ""))
        assertEquals("socks4a://h:1", IpatoolOutput.proxyUrl("socks4", "h", 1, "", ""))
        assertEquals("http://u%40x:p%3Aw%20d@proxy.local:3128", IpatoolOutput.proxyUrl("http", "proxy.local", 3128, "u@x", "p:w d"))
        assertEquals("socks5h://[::1]:9050", IpatoolOutput.proxyUrl("socks5", "::1", 9050, "", ""))
        assertNull(IpatoolOutput.proxyUrl("http", " ", 80, "", ""))
        assertNull(IpatoolOutput.proxyUrl("http", "h", 0, "", ""))
        assertNull(IpatoolOutput.proxyUrl("http", "h", 65536, "", ""))
    }

    @Test
    fun environmentWithProxyAndDeviceId() {
        val env = IpatoolOutput.environment("/data/home", "/data/tmp", "abc", "0A.1B.2C.3D.4E.5F", "socks5h://h:1")
        assertEquals("/data/home", env["HOME"])
        assertEquals("/data/tmp", env["TMPDIR"])
        assertEquals("abc", env["IPATOOL_MACHINE_ID"])
        assertEquals("0A1B2C3D4E5F", env["IPATOOL_DEVICE_MAC"])
        assertEquals("socks5h://h:1", env["https_proxy"])
        assertEquals("socks5h://h:1", env["http_proxy"])
        assertEquals("socks5h://h:1", env["ALL_PROXY"])
        assertFalse(env.containsKey("IPATOOL_PASSWORD"))
    }

    @Test
    fun environmentWithoutProxyOrBadDeviceId() {
        val env = IpatoolOutput.environment("/h", "/t", "m", "short", null)
        assertFalse(env.containsKey("IPATOOL_DEVICE_MAC"))
        assertFalse(env.keys.any { it.contains("proxy", ignoreCase = true) })
        assertTrue(IpatoolOutput.inheritedToDrop.contains("IPATOOL_PASSWORD"))
        assertTrue(IpatoolOutput.inheritedToDrop.contains("IPATOOL_STOP_FILE"))
        assertTrue(IpatoolOutput.inheritedToDrop.contains("IPATOOL_DOWNLOAD_KIB"))
    }
}

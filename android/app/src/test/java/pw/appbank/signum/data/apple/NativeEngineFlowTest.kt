package pw.appbank.signum.data.apple

import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import pw.appbank.signum.data.models.AppSettings
import java.io.File
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

/** Drive the real ProcessBuilder, pipes, timeout/cancellation and account checks offline. */
class NativeEngineFlowTest {
    @get:Rule val folder = TemporaryFolder()
    private val email = "test@example.invalid"
    private val target = "389801252"

    private fun engine(): IpatoolNativeEngine {
        assumeTrue(File("/bin/sh").canExecute())
        val root = folder.root
        val host = object : IpatoolHost {
            override fun filesDir() = root
            override fun cacheDir() = root
            override fun nativeLibDir() = root.path
            override fun knownEmails() = listOf(email)
            override fun ipatoolMachineId() = "test-installation"
            override fun load() = AppSettings()
            override fun log(message: String) {
                assertFalse(message.contains("fixture-password"))
                assertFalse(message.contains(email))
            }
        }
        File(root, IpatoolNativeEngine.BINARY).apply {
            writeText("""
                #!/bin/sh
                set -eu
                [ "${'$'}1" = --format ] && [ "${'$'}2" = json ] || exit 1
                shift 2
                echo "${'$'}1" >> commands
                case "${'$'}1" in
                    auth)
                        if [ "${'$'}2" = login ]; then
                            [ "${'$'}#" = 4 ] && [ "${'$'}IPATOOL_PASSWORD" = fixture-password ] || exit 1
                            printf 'Enter 2FA code: \n' >&2
                            read -r code
                            if [ "${'$'}code" != 123456 ]; then echo 'Login error: Invalid verification code' >&2; exit 1; fi
                            mkdir -p .ipatool
                            echo '{"email":"$email","name":"Demo","success":true}' > .ipatool/account
                        fi
                        cat .ipatool/account ;;
                    list-versions)
                        echo '{"externalVersionIdentifiers":["1","2","3"],"bundleID":"com.example.reader","success":true}' ;;
                    purchase) echo 'Purchasing: Reader'; echo '{"success":true}' ;;
                    list-purchases) echo '{"count":1,"apps":[{"id":"$target","name":"Reader","kind":"iOS App"}]}' ;;
                    download)
                        [ "${'$'}4" = -o ] && [ "${'$'}5" = "${'$'}HOME/file.ipa" ] || exit 1
                        if [ ! -s file.ipa.tmp ]; then
                            head -c 1024 fixture.ipa > file.ipa.tmp
                            echo 'Download error: connection reset' >&2
                            exit 1
                        fi
                        tail -c +1025 fixture.ipa >> file.ipa.tmp
                        mv file.ipa.tmp file.ipa
                        echo 'PROGRESS:100' >&2
                        printf '{"success":true,"output":"%s"}\n' "${'$'}5" ;;
                    *) exit 1 ;;
                esac
            """.trimIndent() + "\n")
            check(setExecutable(true))
        }
        return IpatoolNativeEngine(host) { "00.01.02.03.04.05" }
    }

    @Test(timeout = 15_000) fun loginThenRecoverDownloadAndCheckOwner() {
        val engine = engine()
        val home = engine.homeFor(email)
        assertEquals(IpatoolNativeEngine.LoginOutcome.NeedsCode, engine.login(email, "fixture-password", null))
        assertTrue(engine.login(email, "fixture-password", "123456") is IpatoolNativeEngine.LoginOutcome.Success)
        assertEquals(listOf("auth", "auth"), File(home, "commands").readLines()) // a single login, then auth info
        assertEquals(IpatoolNativeEngine.Purchase.ACQUIRED, engine.purchase(email, target))
        repeat(2) { assertEquals(listOf("3", "2", "1"), engine.listVersionIds(email, target)) }
        assertEquals(1, File(home, "commands").readLines().count { it == "list-versions" })
        assertEquals(target, NativePurchaseHistory.parse(engine.listPurchases(email)).single().adamId)
        val fixture = File(home, "fixture.ipa")
        ZipOutputStream(fixture.outputStream()).use { zip ->
            fun plist(path: String, dict: String) {
                zip.putNextEntry(ZipEntry(path))
                zip.write("""<?xml version="1.0"?><plist version="1.0"><dict>$dict</dict></plist>""".toByteArray())
                zip.closeEntry()
            }
            plist("Payload/Reader.app/Info.plist", "<key>CFBundleIdentifier</key><string>com.example.reader</string><key>CFBundleExecutable</key><string>data</string>")
            plist("iTunesMetadata.plist", "<key>appleId</key><string>$email</string><key>itemId</key><integer>$target</integer><key>softwareVersionExternalIdentifier</key><integer>3</integer>")
            zip.putNextEntry(ZipEntry("Payload/Reader.app/data"))
            zip.write(kotlin.random.Random(1).nextBytes(8192))
            zip.closeEntry()
        }
        val dest = File(home, "file.ipa")
        engine.download(email, target, dest, null, verifyOwner = true) { _, _ -> }
        assertArrayEquals(fixture.readBytes(), dest.readBytes())
        assertTrue(engine.canReuseDownload(email, target, dest) {})
        assertTrue(engine.canReuseDownload(email, target, dest, "3") {})
        assertFalse(engine.canReuseDownload(email, target, dest, "2") {})
        assertFalse(engine.canReuseDownload(email, "389801253", dest) {})
        assertEquals(2, File(home, "commands").readLines().count { it == "download" })
        engine.forget(email)
        assertFalse(engine.hasSession(email))
    }

    @Test(timeout = 10_000) fun cancellationAndWrongCodeLeaveNoSession() {
        val engine = engine()
        try {
            repeat(2) {
                assertEquals(IpatoolNativeEngine.LoginOutcome.NeedsCode, engine.login(email, "fixture-password", null))
                if (it == 0) engine.cancelPendingLogin()
            }
            val error = runCatching { engine.login(email, "fixture-password", "123450") }.exceptionOrNull()
            assertEquals(IpatoolOutput.Kind.AUTH_CODE_REQUIRED, (error as IpatoolOutput.IpatoolException).kind)
            assertFalse(engine.hasSession(email))
            assertEquals(2, File(engine.homeFor(email), "commands").readLines().size)
        } finally {
            engine.cancelPendingLogin()
        }
    }
}

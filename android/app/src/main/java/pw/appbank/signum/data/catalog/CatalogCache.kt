package pw.appbank.signum.data.catalog

import kotlinx.serialization.SerializationException
import kotlinx.serialization.encodeToString
import pw.appbank.signum.data.api.SignumApiException
import pw.appbank.signum.data.api.SignumJson
import pw.appbank.signum.data.models.CatalogFeed
import java.io.File
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.nio.file.Files
import java.nio.file.StandardCopyOption

internal class CatalogCache(private val file: File) {
    fun save(feed: CatalogFeed) {
        val temp = File.createTempFile("feed", ".tmp", file.parentFile)
        try {
            temp.writeText(SignumJson.encodeToString(feed))
            Files.move(temp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temp.delete()
        }
    }

    fun fallback(error: SignumApiException): CatalogFeed? {
        // Never substitute cached data for an API refusal or a TLS error.
        when (error.cause) {
            is UnknownHostException, is ConnectException, is SocketTimeoutException -> Unit
            else -> return null
        }
        return readFresh()
    }

    fun readFresh(): CatalogFeed? {
        if (file.length() !in 1L..8_388_608L || System.currentTimeMillis() - file.lastModified() !in 0L..86_400_000L) return null
        return try {
            SignumJson.decodeFromString<CatalogFeed>(file.readText()).takeIf { it.apps.isNotEmpty() }
        } catch (_: IOException) {
            null
        } catch (_: SerializationException) {
            null
        }
    }
}

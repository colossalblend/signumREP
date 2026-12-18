package pw.appbank.signum.data.apple

import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import pw.appbank.signum.data.api.Http
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.data.models.AppStoreSearchHit
import pw.appbank.signum.data.settings.SettingsStore
import java.io.File
import java.util.Locale
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class AppStoreClient(
    private val settings: SettingsStore,
    private val native: IpatoolNativeEngine,
) {
    private val bundleAdamCache = ConcurrentHashMap<String, String>()
    private val versions = StoreVersionCache(settings::activeEmail, native::versionMetadata)

    companion object {
        @Synchronized
        fun deviceGuid(settings: SettingsStore): String {
            val file = File(settings.filesDir(), "store_guid.txt")
            if (file.exists()) return file.readText().trim()
            val hex = UUID.randomUUID().toString().replace("-", "").take(12).uppercase(Locale.US)
            return hex.chunked(2).joinToString(".").also { file.writeText(it) }
        }
    }

    fun deviceGuid(): String = deviceGuid(settings)

    fun adamIdFromQuery(query: String): String? {
        val q = query.trim()
        val compact = q.filterNot(Char::isWhitespace)
        if (compact.length in 8..12 && compact.all { it in '0'..'9' }) return compact
        return Regex("""(?i)(?:^|[/ ?&])id\s*=?\s*(\d{8,12})(?!\d)""")
            .find(q)?.groupValues?.get(1)
    }

    private fun fetch(request: Request): String = Http.itunes.newCall(request).execute().use { response ->
        check(response.isSuccessful) { "Ошибка поиска ${request.url.host}: HTTP ${response.code}" }
        response.body?.string().orEmpty()
    }

    fun searchAppMagic(term: String): List<AppStoreSearchHit> {
        val q = adamIdFromQuery(term) ?: term.trim()
        if (q.isEmpty()) return emptyList()
        val url = "https://appmagic.rocks/api/v2/search".toHttpUrl().newBuilder()
            .addQueryParameter("name", q).addQueryParameter("limit", "100").build()
        val request = Request.Builder().url(url)
            .header("User-Agent", "Mozilla/5.0")
            .header("Referer", "https://appmagic.rocks/").build()
        return StoreSearch.parseAppMagic(fetch(request), q)
    }

    private fun itunes(key: String, value: String, country: String, limit: Int): List<AppStoreSearchHit> {
        val endpoint = if (key == "term") "search" else "lookup"
        val url = "https://itunes.apple.com/$endpoint".toHttpUrl().newBuilder()
            .addQueryParameter(key, value).addQueryParameter("entity", "software")
            .addQueryParameter("country", country).addQueryParameter("limit", limit.toString()).build()
        return StoreSearch.parseItunes(fetch(Request.Builder().url(url).build()))
    }

    fun search(term: String, country: String = "ru"): List<AppStoreSearchHit> {
        val q = term.trim()
        if (q.isEmpty()) return emptyList()
        val id = adamIdFromQuery(q)
        return if (id != null) itunes("id", id, country, 1) else itunes("term", q, country, 25)
    }

    fun developerApps(artistId: String, country: String = "ru"): List<AppStoreSearchHit> {
        val id = artistId.trim().takeIf { it.isStoreId() } ?: return emptyList()
        return itunes("id", id, country, 100)
    }

    fun resolveAdamId(appStoreId: String?, bundleId: String?): String? {
        appStoreId?.trim()?.takeIf { it.isStoreId() }?.let { return it }
        val bundle = bundleId?.trim()?.takeIf { it.isNotEmpty() && it != "NONE" } ?: return null
        bundleAdamCache[bundle]?.let { return it }
        for (country in listOf("ru", "us")) {
            val hit = itunes("bundleId", bundle, country, 1).firstOrNull { it.bundleId.equals(bundle, true) } ?: continue
            bundleAdamCache[bundle] = hit.adamId
            return hit.adamId
        }
        return null
    }

    private fun owner(): String? = settings.activeEmail()?.takeIf { it.isNotBlank() && native.hasSession(it) }

    fun ownsListing(appStoreId: String?, bundleId: String?, force: Boolean = false): Boolean {
        val email = owner() ?: return false
        val adam = resolveAdamId(appStoreId, bundleId) ?: return false
        return settings.activeEmail() == email && native.listVersionIds(email, adam, force).isNotEmpty() &&
            settings.activeEmail() == email
    }

    fun versionDisplay(adamId: String, externalVersionId: String): String {
        val ext = externalVersionId.trim()
        val email = owner() ?: return ext
        return versions.get(email, adamId.trim(), ext)?.displayVersion?.takeIf { it.isNotBlank() } ?: ext
    }

    fun versionMinIos(adamId: String, externalVersionId: String): String? {
        val email = owner() ?: return null
        return versions.get(email, adamId.trim(), externalVersionId.trim())?.minimumOSVersion
    }

    fun cachedVersionMinIos(adamId: String, externalIds: List<String>): Map<String, String> {
        val email = owner() ?: return emptyMap()
        return versions.minimums(email, adamId.trim(), externalIds, cachedOnly = true)
    }

    fun versionMinIosBatch(
        adamId: String,
        externalIds: List<String>,
        onReady: (String, String) -> Unit = { _, _ -> },
    ): Map<String, String> {
        val email = owner() ?: return emptyMap()
        return versions.minimums(email, adamId.trim(), externalIds, cachedOnly = false, onReady = onReady)
    }

    fun findVersionForDevice(
        adamId: String,
        deviceIos: String,
        force: Boolean = false,
    ): AppStoreVersionFit? {
        val adam = adamId.trim()
        val ios = deviceIos.trim()
        if (!adam.isStoreId() || ios.isEmpty()) return null
        val email = owner() ?: return null
        val ids = native.listVersionIds(email, adam, force)
        val ordered = ids.map { it.trim() }.filter { it.isStoreId() }.distinct().sortedByDescending { it.toLong() }
        var low = 0
        var high = ordered.size
        var found: AppStoreVersionFit? = null
        while (low < high) {
            val mid = (low + high) / 2
            // Пропуск minimumOSVersion не доказывает несовместимость более новых сборок.
            val candidate = (mid until high).firstNotNullOfOrNull { index ->
                val ext = ordered[index]
                val meta = versions.get(email, adam, ext) ?: return null
                val min = meta.minimumOSVersion ?: return@firstNotNullOfOrNull null
                AppStoreVersionFit(ext, meta.displayVersion.ifBlank { ext }, min, ids.first().trim() == ext)
            }
            if (candidate == null || CatalogResolve.compareIos(ios, candidate.minIos) >= 0) {
                if (candidate != null) found = candidate
                high = mid
            } else {
                low = mid + 1
            }
        }
        return found.takeIf { settings.activeEmail() == email }
    }
}

private fun String.isStoreId(): Boolean = all { it in '0'..'9' } && (toLongOrNull() ?: 0L) > 0L

internal class StoreVersionCache(
    private val activeEmail: () -> String?,
    private val load: (String, String, String) -> IpatoolOutput.VersionMeta,
) {
    private data class Key(val email: String, val adam: String, val ext: String)

    private val entries = ConcurrentHashMap<Key, IpatoolOutput.VersionMeta>()

    fun get(email: String, adam: String, ext: String, cachedOnly: Boolean = false): IpatoolOutput.VersionMeta? {
        if (!adam.isStoreId() || !ext.isStoreId() || activeEmail() != email) return null
        val key = Key(email, adam, ext)
        if (cachedOnly) return entries[key]
        val meta = entries.computeIfAbsent(key) {
            load(email, adam, ext).also { check(it.externalVersionId == ext) { "Неверный номер сборки ipatool" } }
        }
        return meta.takeIf { activeEmail() == email }
    }

    fun minimums(
        email: String,
        adam: String,
        externalIds: List<String>,
        cachedOnly: Boolean,
        onReady: (String, String) -> Unit = { _, _ -> },
    ): Map<String, String> {
        val values = mutableMapOf<String, String>()
        for (ext in externalIds.map { it.trim() }.distinct()) {
            if (activeEmail() != email) return emptyMap()
            val min = get(email, adam, ext, cachedOnly)?.minimumOSVersion ?: continue
            values[ext] = min
            onReady(ext, min)
        }
        return if (activeEmail() == email) values else emptyMap()
    }
}

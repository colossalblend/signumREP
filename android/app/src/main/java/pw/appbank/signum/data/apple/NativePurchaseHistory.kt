package pw.appbank.signum.data.apple

import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import okhttp3.Request
import pw.appbank.signum.data.api.Http
import pw.appbank.signum.data.api.SignumJson
import pw.appbank.signum.data.api.arr
import pw.appbank.signum.data.api.obj
import pw.appbank.signum.data.api.str
import pw.appbank.signum.data.api.suspendRunCatching
import pw.appbank.signum.data.models.PurchaseHistoryApp

internal object NativePurchaseHistory {
    // list-purchases returns count/apps, unlike commands with a success field.
    fun parse(stdout: String): List<PurchaseHistoryApp> {
        val result = IpatoolOutput.lastJsonObject(stdout)
        val rows = result?.arr("apps") ?: error("Не удалось прочитать историю покупок.")
        return rows.mapNotNull { row ->
            val item = row.obj() ?: return@mapNotNull null
            val id = item.str("id")?.takeIf { it.all { c -> c in '0'..'9' } && (it.toLongOrNull() ?: 0L) > 0L }
                ?: return@mapNotNull null
            val kind = item.str("kind")?.lowercase().orEmpty()
            if (kind.isNotEmpty() && (!kind.contains("app") || kind.contains("in-app") || kind.contains("in app"))) {
                return@mapNotNull null
            }
            PurchaseHistoryApp(
                adamId = id,
                name = item.str("name") ?: "Приложение",
                price = item.str("price"),
                date = item.str("purchaseDate"),
            )
        }.distinctBy { it.adamId }
    }

    // The CLI does not return icons or bundle IDs. Missing public metadata must
    // not hide purchases that have since been removed from the store.
    suspend fun enrich(apps: List<PurchaseHistoryApp>): List<PurchaseHistoryApp> {
        val found = mutableMapOf<String, PurchaseHistoryApp>()
        for (batch in apps.chunked(150)) {
            val byId = batch.associateBy { it.adamId }
            for (country in listOf("ru", "us")) {
                currentCoroutineContext().ensureActive()
                val missing = byId.keys.filterNot(found::containsKey)
                if (missing.isEmpty()) break
                val url = "https://itunes.apple.com/lookup?id=${missing.joinToString(",")}&entity=software&country=$country"
                suspendRunCatching {
                    Http.itunes.newCall(Request.Builder().url(url).build()).execute().use { response ->
                        if (!response.isSuccessful) return@use
                        val root = SignumJson.parseToJsonElement(response.body?.string().orEmpty()).obj()
                        for (row in root?.arr("results").orEmpty()) {
                            val info = row.obj() ?: continue
                            val id = info.str("trackId") ?: continue
                            val app = byId[id] ?: continue
                            found[id] = app.copy(
                                name = info.str("trackName") ?: app.name,
                                artist = info.str("artistName"),
                                artwork = info.str("artworkUrl100") ?: info.str("artworkUrl60"),
                                bundleId = info.str("bundleId"),
                            )
                        }
                    }
                }
            }
        }
        return apps.map { found[it.adamId] ?: it }
    }
}

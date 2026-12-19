package pw.appbank.signum.data.api

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.models.APP_BUILD
import pw.appbank.signum.data.models.APP_VERSION
import pw.appbank.signum.data.models.TestFlightOffer
import pw.appbank.signum.data.models.AppActivation
import pw.appbank.signum.data.models.CatalogApp
import pw.appbank.signum.data.models.CatalogAppDetail
import pw.appbank.signum.data.models.CatalogBanner
import pw.appbank.signum.data.models.CatalogFeed
import pw.appbank.signum.data.models.CatalogGroup
import pw.appbank.signum.data.models.CatalogVersion
import pw.appbank.signum.data.models.API_BASES
import pw.appbank.signum.data.models.OtaUpdateInfo

class SignumApiException(message: String, cause: Throwable? = null) : Exception(message, cause)

class SignumApi {
    fun fetchCatalogFeed(): CatalogFeed {
        val root = get("main.php")
        val list = root["apps"] as? JsonArray
            ?: root["data"] as? JsonArray
            ?: throw SignumApiException("Не удалось загрузить каталог")
        val bust = iconCacheKey()
        val parsed = list.mapNotNull { el ->
            val obj = el as? JsonObject ?: return@mapNotNull null
            parseCatalogApp(obj, bust)
        }
        val apps = fillStoreIds(parsed)
        return CatalogFeed(
            apps = apps,
            groups = parseGroups(root),
            banners = parseBanners(root),
        )
    }

    /**
     * Старый сервер не отдаёт `app_store_ids` в main.php. Без них карточку
     * каталога нельзя объединить с результатом App Store, поэтому недостающие
     * ID добираем одним пакетным запросом info.php?ids=, как ПК-клиент.
     */
    private fun fillStoreIds(apps: List<CatalogApp>): List<CatalogApp> {
        val missing = apps.filter { it.app_store_ids.isEmpty() }.map { it.id }
        if (missing.isEmpty()) return apps
        val found = HashMap<String, List<String>>()
        runCatching {
            missing.chunked(150).forEach { chunk ->
                val root = get("info.php", mapOf("ids" to chunk.joinToString(",")))
                val data = root["data"] as? JsonObject ?: return@forEach
                for ((id, payload) in data) {
                    val ids = (payload as? JsonObject)?.arr("versions")
                        ?.mapNotNull { (it as? JsonObject)?.anyStr("app_store_id")?.trim() }
                        ?.filter { it.isNotEmpty() && it.all(Char::isDigit) }
                        ?.distinct()
                        .orEmpty()
                    if (ids.isNotEmpty()) found[id] = ids
                }
            }
        }
        if (found.isEmpty()) return apps
        return apps.map { app -> found[app.id]?.let { app.copy(app_store_ids = it) } ?: app }
    }

    fun fetchAppInfo(id: String): JsonObject {
        val root = get("info.php", mapOf("id" to id))
        return (root["data"] as? JsonObject) ?: root
    }

    fun fetchCatalogAppDetail(id: String): CatalogAppDetail {
        val root = fetchAppInfo(id)
        val bust = iconCacheKey()
        val versions = root.arr("versions")?.mapNotNull { el ->
            parseCatalogVersion(el as? JsonObject ?: return@mapNotNull null, bust)
        }.orEmpty()
        return CatalogAppDetail(
            id = root.anyStr("id") ?: id,
            title = root.anyStr("title", "name") ?: id,
            iconUrl = root.anyStr("icon_url")?.let { cacheBust(it, bust) },
            inStore = root.anyBool("in_store", false),
            versions = versions,
            aliases = root.strList("aliases"),
        )
    }

    fun checkOta(): OtaUpdateInfo {
        val root = get("ota.php")
        val latest = root.str("version") ?: root.str("latest_version")
        val build = root.str("build")
        val url = root.str("download_url") ?: root.str("url")
        val notes = root.str("notes") ?: root.str("message")
        val has = if ("has_update" in root) root.bool("has_update") else latest != null &&
            (CatalogResolve.compareIos(latest, APP_VERSION) > 0 ||
                (latest == APP_VERSION && (build?.toLongOrNull() ?: 0L) > APP_BUILD.toLong()))
        // Как на ПК: нет поля — значит версия поддерживается.
        val supported = (root["client_supported"] as? kotlinx.serialization.json.JsonPrimitive)?.booleanOrNull ?: true
        return OtaUpdateInfo(
            hasUpdate = has || !supported,
            version = latest,
            build = build,
            downloadUrl = url,
            notes = notes,
            mandatory = root.bool("mandatory") || !supported,
            sha256 = root.str("sha256"),
            clientSupported = supported,
            minClientVersion = root.str("min_client_version"),
        )
    }

    fun fetchTb(id: String, force: Boolean = false): JsonObject =
        get("tb.php", mapOf("id" to id, "force" to if (force) "1" else "0"))

    /**
     * Живой QR активации (tb.php). Код действует ограниченное время — сервер
     * говорит сколько; по умолчанию 10 минут, как на ПК.
     */
    fun fetchTbActivation(id: String, force: Boolean): TbActivation {
        val clean = id.trim()
        if (clean.isEmpty()) throw SignumApiException("Не указан id активации")
        val root = fetchTb(clean, force)
        val payload = root.str("qr_payload")?.trim().orEmpty()
        if (!root.bool("ok") || payload.isEmpty()) {
            throw SignumApiException(root.str("error") ?: "Не удалось сгенерировать QR активации")
        }
        val ttl = (root.int("expires_in") ?: root.int("ttl_seconds") ?: 600).coerceAtLeast(0)
        return TbActivation(payload = payload, expiresInSec = ttl, hint = root.str("hint"))
    }

    private fun parseCatalogApp(obj: JsonObject, bust: String): CatalogApp? {
        val id = obj.anyStr("id") ?: return null
        if (!obj.anyBool("active", true) && !obj.anyBool("is_active", true)) return null
        val title = obj.anyStr("title", "name") ?: return null
        return CatalogApp(
            id = id,
            title = title,
            icon_url = obj.anyStr("icon_url")?.let { cacheBust(it, bust) },
            badge = obj.anyStr("badge"),
            version = obj.anyStr("version"),
            min_ios = obj.anyStr("min_ios"),
            active = obj.anyBool("active", true),
            in_store = obj.anyBool("in_store", false),
            color = obj.anyStr("color"),
            aliases = obj.strList("aliases").ifEmpty { null },
            category = obj.anyStr("category"),
            activation = decodeActivation(obj.obj("activation")),
            bundle_id = obj.anyStr("bundle_id"),
            app_store_id = obj.anyStr("app_store_id", "store_id", "adam_id"),
            app_store_ids = catalogStoreIds(obj),
            testflight = obj.obj("testflight")
                ?.anyStr("url")
                ?.trim()
                ?.takeIf { it.startsWith("https://testflight.apple.com/") }
                ?.let { TestFlightOffer(it) },
        )
    }

    /** ID из `app_store_ids`, `app_store_id` и ссылки `app_store_url` — как в ПК-клиенте. */
    private fun catalogStoreIds(obj: JsonObject): List<String> {
        val out = LinkedHashSet<String>()
        fun push(value: String?) {
            val id = value?.trim().orEmpty()
            if (id.isNotEmpty() && id.all(Char::isDigit)) out += id
        }
        obj.arr("app_store_ids")?.forEach { el ->
            push((el as? kotlinx.serialization.json.JsonPrimitive)?.content)
        }
        push(obj.anyStr("app_store_id", "store_id", "adam_id"))
        obj.anyStr("app_store_url")?.let { url ->
            Regex("/id(\\d+)").find(url)?.groupValues?.getOrNull(1)?.let(::push)
        }
        return out.toList()
    }

    private fun parseCatalogVersion(obj: JsonObject, bust: String): CatalogVersion? {
        val storeId = obj.anyStr("app_store_id", "store_id", "adam_id")
        val bundle = obj.anyStr("bundle_id")
        if ((bundle.isNullOrBlank() || bundle == "NONE") && storeId.isNullOrBlank()) return null
        return CatalogVersion(
            title = obj.anyStr("title", "label").orEmpty(),
            version = obj.anyStr("version").orEmpty(),
            bundleId = bundle,
            appStoreId = storeId,
            minIos = obj.anyStr("min_ios"),
            iconUrl = obj.anyStr("icon_url")?.let { cacheBust(it, bust) },
            inStore = obj.anyBool("in_store", false),
            isLatest = obj.anyBool("is_latest", false),
            description = obj.anyStr("description"),
        )
    }

    private fun parseGroups(root: JsonObject): List<CatalogGroup> {
        val arr = root.arr("groups")
        val parsed = arr?.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val id = o.anyStr("id") ?: return@mapNotNull null
            CatalogGroup(id = id, title = o.anyStr("title") ?: id, priority = o.int("priority"))
        }.orEmpty()
        if (parsed.isNotEmpty()) return parsed.sortedByDescending { it.priority ?: 0 }
        return CatalogResolve.DEFAULT_GROUPS
    }

    private fun parseBanners(root: JsonObject): List<CatalogBanner> {
        val arr = root.arr("banners") ?: return emptyList()
        return arr.mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            if (o["active"] != null && !o.bool("active", true)) return@mapNotNull null
            CatalogBanner(
                id = o.str("id").orEmpty(),
                title = o.str("title").orEmpty(),
                text = o.str("text"),
                style = o.str("style"),
                app_id = o.str("app_id"),
                action_label = o.str("action_label"),
                priority = o.int("priority"),
                active = o.bool("active", true),
            )
        }
    }

    // Let Coil reuse the same URL for the catalog and detail sheet all day.
    private fun iconCacheKey() = (System.currentTimeMillis() / 86_400_000L).toString()

    private fun cacheBust(url: String, bust: String): String {
        if (url.contains("signum_cb=")) return url
        val sep = if (url.contains('?')) '&' else '?'
        return "$url${sep}signum_cb=$bust"
    }

    /**
     * GET к API: сначала основной сервер, при сетевой ошибке, ответе 5xx или
     * нечитаемом теле — запасной (как api_get_json на ПК). Ответ «клиент
     * устарел» и прочие 4xx — окончательные, запасной сервер не спрашиваем.
     */
    private fun get(endpoint: String, extra: Map<String, String> = emptyMap()): JsonObject {
        var lastError: SignumApiException? = null
        for (base in API_BASES) {
            val builder = base.trimEnd('/').toHttpUrl()
                .newBuilder()
                .addPathSegment(endpoint.trimStart('/'))
                .addQueryParameter("vers", APP_VERSION)
                .addQueryParameter("build", APP_BUILD)
                .addQueryParameter("platform", "android")
                .addQueryParameter("devkey", "")
            extra.forEach { (k, v) -> builder.addQueryParameter(k, v) }
            val url = builder.build()
            if (!Hx.isApiHost(url.host)) continue
            val req = Request.Builder().url(url).get().header("Accept", "application/json").build()
            val outcome = try {
                Http.api.newCall(req).execute().use { resp -> handleResponse(resp) }
            } catch (e: java.io.IOException) {
                lastError = SignumApiException("Не удалось подключиться к каталогу. Проверьте интернет.", e)
                continue
            }
            when (outcome) {
                is ApiOutcome.Ok -> return outcome.root
                is ApiOutcome.Retry -> lastError = outcome.error
                is ApiOutcome.Fail -> throw outcome.error
            }
        }
        throw lastError ?: SignumApiException("Не удалось подключиться к каталогу")
    }

    private sealed interface ApiOutcome {
        data class Ok(val root: JsonObject) : ApiOutcome
        /** Сбой сервера — стоит спросить запасной. */
        data class Retry(val error: SignumApiException) : ApiOutcome
        data class Fail(val error: SignumApiException) : ApiOutcome
    }

    private fun handleResponse(resp: okhttp3.Response): ApiOutcome {
        val body = resp.body?.string().orEmpty()
        val root = runCatching { SignumJson.parseToJsonElement(body).jsonObject }.getOrNull()
        if (root == null) {
            val error = SignumApiException("Сервис вернул некорректные данные")
            return if (resp.isSuccessful || resp.code >= 500) ApiOutcome.Retry(error) else ApiOutcome.Fail(error)
        }
        val err = root.str("error").orEmpty()
        if (resp.code == 426 || err == "client_outdated") {
            val message = root.str("message") ?: "Приложение недоступно. Обновите Signum."
            clientOutdated.value = ClientOutdated(
                message = message,
                minClientVersion = root.str("min_client_version"),
            )
            return ApiOutcome.Fail(SignumApiException(message))
        }
        if (resp.isSuccessful && root.bool("ok", true)) return ApiOutcome.Ok(root)
        val error = SignumApiException(
            root.str("message")
                ?: root.str("error")
                ?: "Не удалось получить данные (${resp.code})",
        )
        return if (resp.code >= 500) ApiOutcome.Retry(error) else ApiOutcome.Fail(error)
    }

    companion object {
        /**
         * Сервер ответил «клиент устарел» на любом запросе. Экран слушает это
         * и закрывает приложение окном обновления — как ClientOutdatedGate на ПК.
         */
        val clientOutdated = kotlinx.coroutines.flow.MutableStateFlow<ClientOutdated?>(null)

        fun decodeActivation(obj: JsonObject?): AppActivation? {
            if (obj == null) return null
            return runCatching { SignumJson.decodeFromJsonElement<AppActivation>(obj) }.getOrNull()
        }
    }
}

data class ClientOutdated(val message: String, val minClientVersion: String? = null)

data class TbActivation(val payload: String, val expiresInSec: Int, val hint: String? = null)

package pw.appbank.signum.data.engine

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.runInterruptible
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import pw.appbank.signum.data.api.Errors
import pw.appbank.signum.data.api.suspendRunCatching
import pw.appbank.signum.data.models.API_BASES
import pw.appbank.signum.data.api.SignumApi
import pw.appbank.signum.data.api.SignumApiException
import pw.appbank.signum.data.catalog.CatalogCache
import pw.appbank.signum.data.apple.AppStoreClient
import pw.appbank.signum.data.apple.IpatoolNativeEngine
import pw.appbank.signum.data.apple.IpatoolOutput
import pw.appbank.signum.data.apple.NativePurchaseHistory
import pw.appbank.signum.data.apple.PurchaseHistoryClient
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.apple.BankOtp
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.device.DeviceService
import pw.appbank.signum.data.device.IpaInstaller
import pw.appbank.signum.data.device.InstallMethod
import pw.appbank.signum.data.device.InstallServer
import pw.appbank.signum.data.jobs.JobQueue
import pw.appbank.signum.data.jobs.InstallDestination
import pw.appbank.signum.data.jobs.CatalogDownloadFiles
import pw.appbank.signum.data.jobs.QueuedWork
import pw.appbank.signum.data.models.AccountRestoreScan
import okhttp3.HttpUrl.Companion.toHttpUrl
import pw.appbank.signum.data.api.Hx
import pw.appbank.signum.data.api.Http
import pw.appbank.signum.data.api.ProxyConfig
import pw.appbank.signum.data.models.AppSettings
import pw.appbank.signum.data.models.AppStoreSearchHit
import pw.appbank.signum.data.models.AuthStatus
import pw.appbank.signum.data.models.CatalogApp
import pw.appbank.signum.data.models.CatalogFeed
import pw.appbank.signum.data.models.CatalogInstallOffer
import pw.appbank.signum.data.models.CatalogVersion
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.data.models.InstalledApp
import pw.appbank.signum.data.models.LoginResult
import pw.appbank.signum.data.models.OtaUpdateInfo
import pw.appbank.signum.data.models.PurchaseHistoryResult
import pw.appbank.signum.data.models.SignOptions
import pw.appbank.signum.data.models.SigningStatus
import pw.appbank.signum.data.settings.SettingsStore
import pw.appbank.signum.data.signing.IpaTweaks
import java.io.File
import com.appbank.signum.R

class SignumEngine(context: Context) {
    private val app = context.applicationContext

    /** Текст из strings.xml (контекст приложения — без утечки активности). */
    fun str(@androidx.annotation.StringRes id: Int, vararg args: Any?): String =
        if (args.isEmpty()) app.getString(id) else app.getString(id, *args)
    val settings = SettingsStore(app)
    private val api = SignumApi()
    val native = IpatoolNativeEngine(settings) { AppStoreClient.deviceGuid(settings) }
    val store = AppStoreClient(settings, native)
    val region = pw.appbank.signum.data.region.StoreRegionManager(settings)
    val history = PurchaseHistoryClient(settings)
    val devices = DeviceService(app, settings)
    private val installer = IpaInstaller(devices)
    private val installServer = InstallServer()

    /** Живой Wi-Fi сервер установки (метод «server»). */
    private val _wifiServer = MutableStateFlow<InstallServer.Serving?>(null)
    val wifiServer: StateFlow<InstallServer.Serving?> = _wifiServer

    private val _settings = MutableStateFlow(this.settings.load())
    val settingsFlow: StateFlow<AppSettings> = _settings

    val jobs = JobQueue(destination = {
        val s = _settings.value
        InstallDestination(s.installMethod, s.selectedDeviceUdid, s.wifiHost.trim(), s.installMode == "3u")
    }) { work, progress ->
        when (work) {
            is QueuedWork.CatalogInstall -> runCatalog(work, progress)
            is QueuedWork.LocalIpa -> runLocal(work, progress)
        }
    }

    init {
        DiagLog.note("engine", "App Store: ipatool-cpp 1.3.8")
        Errors.detailed = _settings.value.detailedErrors
        // Прокси применяем до первого запроса: иначе сохранённая настройка
        // подхватилась бы только после того, как человек сохранит её заново.
        if (ProxyConfig.apply(_settings.value)) {
            Http.rebuild()
        }
    }

    fun authStatus(): AuthStatus {
        val email = settings.activeEmail()
        val accounts = settings.accountInfos { native.hasSession(it) }
        return AuthStatus(
            authenticated = email != null && accounts.any { it.active && it.sessionSaved },
            email = email,
            accounts = accounts,
            historyPasswordSaved = email != null && !settings.loadPassword(email).isNullOrBlank(),
            historySessionSaved = email != null && !settings.loadHistoryCookies(email).isNullOrBlank(),
        )
    }

    private val catalogCache = CatalogCache(File(app.cacheDir, "catalog-v1.json"))

    data class CatalogResult(val feed: CatalogFeed, val offline: Boolean)

    suspend fun cachedCatalog(): CatalogFeed? = withContext(Dispatchers.IO) { catalogCache.readFresh() }

    suspend fun fetchCatalog(): CatalogResult = withContext(Dispatchers.IO) {
        val feed = try {
            api.fetchCatalogFeed()
        } catch (e: SignumApiException) {
            return@withContext CatalogResult(catalogCache.fallback(e) ?: throw e, offline = true)
        }
        try {
            catalogCache.save(feed)
        } catch (e: java.io.IOException) {
            DiagLog.note("catalog", "cache write failed: ${e.javaClass.simpleName}")
        }
        CatalogResult(feed, offline = false)
    }

    suspend fun fetchOta(): OtaUpdateInfo = withContext(Dispatchers.IO) { api.checkOta() }

    suspend fun fetchTbActivation(id: String, force: Boolean) =
        withContext(Dispatchers.IO) { api.fetchTbActivation(id, force) }

    /**
     * Скачать обновление Signum и вернуть файл.
     *
     * Адрес приходит от сервера относительным (/releases/1.1.4.apk) — сводим
     * его с адресом API и проверяем узел: подменённая настройка не должна
     * уводить установку пакета на чужой сервер.
     */
    suspend fun downloadUpdate(
        info: OtaUpdateInfo,
        progress: (Float) -> Unit,
    ): java.io.File = withContext(Dispatchers.IO) {
        val raw = info.downloadUrl?.trim().orEmpty()
        if (raw.isEmpty()) error(str(R.string.eng_server_ne_dal_ssylku))
        // Относительную ссылку пробуем на основном сервере, затем на запасном
        // (как api_download_urls на ПК). Абсолютная ссылка на свой сервер
        // остаётся первой. Чужие узлы по-прежнему отклоняются.
        val urls = API_BASES.mapNotNull { base -> (base.trimEnd('/') + "/").toHttpUrl().resolve(raw) }
            .distinct()
        if (urls.isEmpty()) error(str(R.string.eng_ne_udalos_razobrat_ssylku))
        if (urls.any { !it.isHttps || it.port != 443 || !Hx.isApiHost(it.host) }) error(str(R.string.eng_obnovlenie_predlagayut_s_chuzhogo))

        val name = "Signum-${info.version ?: "new"}-${info.build ?: "new"}".replace(Regex("[^a-zA-Z0-9._-]"), "_").take(100)
        val target = java.io.File(settings.updatesDir(), "$name.apk")
        val client = Http.api.newBuilder()
            .followRedirects(false)
            .callTimeout(0, java.util.concurrent.TimeUnit.SECONDS)
            .readTimeout(60, java.util.concurrent.TimeUnit.SECONDS)
            .retryOnConnectionFailure(true)
            .build()
        var lastError: Throwable? = null
        var downloaded = false
        for (url in urls) {
            try {
                pw.appbank.signum.data.api.UpdateDownloader.download(client, url, target, info.sha256, progress)
                downloaded = true
                break
            } catch (e: java.io.IOException) {
                lastError = e
                DiagLog.note("app", "обновление: ${url.host} недоступен, пробуем другой сервер")
            }
        }
        if (!downloaded) throw lastError ?: IllegalStateException(str(R.string.vm_ne_udalos_skachat_obnovlenie))
        DiagLog.note("app", "обновление скачано: ${target.name}")
        target
    }

    suspend fun login(email: String, password: String, code: String?): LoginResult =
        withContext(Dispatchers.IO) {
            nativeLogin(email, password, code) { ensureActive() }
        }

    suspend fun resendCode(email: String, password: String): LoginResult = withContext(Dispatchers.IO) {
        native.cancelPendingLogin()
        nativeLogin(email, password, null) { ensureActive() }
    }

    private fun nativeLogin(email: String, password: String, code: String?, checkCancelled: () -> Unit): LoginResult {
        val em = email.trim().lowercase()
        if (em.isBlank() || password.isBlank()) error(str(R.string.eng_vvedite_apple_id_i))
        checkCancelled()
        val outcome = try {
            native.login(em, password, code, checkCancelled)
        } catch (e: IpatoolOutput.IpatoolException) {
            if (e.kind != IpatoolOutput.Kind.AUTH_CODE_REQUIRED) throw e
            // Код не подошёл (или устарел). Процесса уже нет — следующий код
            // уйдёт вторым процессом через --auth-code.
            return LoginResult(
                email = em,
                needs2fa = true,
                message = if (code.isNullOrBlank()) str(R.string.eng_vvedite_6_znachnyy_kod)
                else str(R.string.eng_apple_ne_prinyal_kod),
            )
        }
        return when (outcome) {
            IpatoolNativeEngine.LoginOutcome.NeedsCode ->
                LoginResult(email = em, needs2fa = true, message = str(R.string.eng_vvedite_6_znachnyy_kod))
            is IpatoolNativeEngine.LoginOutcome.Success -> {
                checkCancelled()
                history.clear()
                settings.storePassword(em, password)
                settings.markAccountAdded(em)
                settings.setActiveEmail(em)
                settings.deleteSessionBlob("store_$em")
                val where = outcome.account.storefront.takeIf { it.isNotBlank() }?.let { str(R.string.eng_vitrina, it) }.orEmpty()
                LoginResult(email = em, message = str(R.string.eng_apple_id_dobavlen_i, where))
            }
        }
    }

    private fun activeEmailOrFail(): String = settings.activeEmail() ?: error(str(R.string.eng_snachala_voydite_v_apple))

    /** Сохраняем адрес для повторного входа, но не сессию. */
    fun logout() {
        val email = settings.activeEmail()
        email?.let { native.forget(it) }
        history.clear()
        email?.let {
            settings.deletePassword(it)
            settings.deleteHistoryPending(it)
            settings.deleteSessionBlob("store_$it")
            settings.deleteHistoryCookies(it)
            settings.deleteHistoryTrust(it)
        }
        settings.setActiveEmail(null)
    }

    /** У каждого аккаунта своя папка ipatool. */
    fun switchAccount(email: String) {
        val target = email.trim().lowercase()
        if (target.isEmpty() || target == settings.activeEmail()) return
        DiagLog.note("app", "смена Apple ID")
        history.clear()
        settings.setActiveEmail(target)
    }

    /** Убрать сохранённый Apple ID со всеми его данными. */
    fun removeAccount(email: String) {
        val target = email.trim().lowercase()
        if (target.isEmpty()) return
        DiagLog.note("app", "удаление Apple ID из списка")
        val wasActive = target == settings.activeEmail()
        native.forget(target)
        settings.removeAccount(target)
        if (wasActive) history.clear()
    }

    suspend fun searchStore(query: String): List<AppStoreSearchHit> = coroutineScope {
        val requests = listOf<() -> List<AppStoreSearchHit>>(
            { store.search(query, "ru") }, { store.search(query, "us") }, { store.searchAppMagic(query) },
        ).map { fetch -> async(Dispatchers.IO) {
            try { fetch() } catch (e: CancellationException) { throw e }
            catch (_: Exception) { emptyList() }
        } }
        val hits = requests.flatMap { it.await() }.distinctBy { it.adamId }.take(100)
        val adam = store.adamIdFromQuery(query)
        if (adam == null || hits.any { it.adamId == adam }) return@coroutineScope hits
        val owner = settings.activeEmail()
            ?: error(str(R.string.eng_prilozhenie_ne_naydeno_v))
        val owned = listVersionIds(adam).isNotEmpty()
        if (settings.activeEmail() != owner) error(str(R.string.eng_apple_id_izmenilsya_povtorite))
        if (!owned) return@coroutineScope hits
        listOf(AppStoreSearchHit(adamId = adam, name = str(R.string.eng_prilozhenie, adam), foundOnAccount = true)) + hits
    }

    // ── Альтернативный способ: временный Apple ID банка ─────────────────

    suspend fun bankSendSms(bankKey: String, phone: String): Pair<BankOtp.Session, String> =
        withContext(Dispatchers.IO) {
            val bank = BankOtp.Bank.parse(bankKey) ?: error(str(R.string.eng_neizvestnyy_bank))
            BankOtp.sendSms(bank, phone)
        }

    suspend fun bankValidate(session: BankOtp.Session, code: String): String =
        withContext(Dispatchers.IO) { BankOtp.validate(session, code) }

    suspend fun bankCredentials(session: BankOtp.Session): BankOtp.Credentials =
        withContext(Dispatchers.IO) { BankOtp.credentials(session) }

    suspend fun developerApps(artistId: String): List<AppStoreSearchHit> =
        withContext(Dispatchers.IO) { store.developerApps(artistId) }

    suspend fun listVersionIds(adamId: String, force: Boolean = false): List<String> =
        runInterruptible(Dispatchers.IO) { native.listVersionIds(activeEmailOrFail(), adamId, force) }

    suspend fun versionMetadata(adamId: String, externalVersionId: String) =
        runInterruptible(Dispatchers.IO) { store.versionMetadata(adamId, externalVersionId) }

    suspend fun fetchHistory(
        code: String?,
        loadMore: Boolean,
        batchId: String?,
        force: Boolean,
    ): PurchaseHistoryResult = withContext(Dispatchers.IO) {
        val email = settings.activeEmail() ?: error(str(R.string.vm_snachala_voydite_v_apple_2))
        runInterruptible { history.fetch(email, settings.loadPassword(email), code, loadMore, batchId, force) }
    }

    /** «Попробовать без кода»: история через сессию App Store, без reportaproblem и 2FA. */
    suspend fun fetchHistoryViaLibrary(): PurchaseHistoryResult = withContext(Dispatchers.IO) {
        val email = settings.activeEmail() ?: error(str(R.string.vm_snachala_voydite_v_apple_2))
        val apps = NativePurchaseHistory.parse(runInterruptible { native.listPurchases(email) })
        if (apps.isEmpty()) error(str(R.string.eng_cherez_biblioteku_pokupok_ne))
        val enriched = NativePurchaseHistory.enrich(apps)
        check(settings.activeEmail() == email) { str(R.string.eng_apple_id_izmenilsya_povtorite) }
        history.storeLibraryResult(email, enriched)
    }

    fun cachedHistory(): PurchaseHistoryResult? {
        val email = settings.activeEmail() ?: return null
        return history.loadCached(email)
    }

    suspend fun listDevices(): List<DeviceInfo> = withContext(Dispatchers.IO) { devices.listDevices() }

    suspend fun trustDevice(): String = withContext(Dispatchers.IO) { devices.trust() }

    suspend fun installedApps(): List<InstalledApp> =
        withContext(Dispatchers.IO) { devices.installedApps() }

    fun requestUsb(): String = devices.requestAccess()

    fun toggleFavorite(appId: String) {
        _settings.value = _settings.value.copy(favoriteAppIds = settings.toggleFavorite(appId))
    }

    fun saveSettings(next: AppSettings) {
        val normalized = next.copy(proxyPort = next.proxyPort.takeIf { ProxyConfig.validPort(it) } ?: 0)
        settings.save(normalized)
        _settings.value = normalized
        Errors.detailed = normalized.detailedErrors
        // Прокси нельзя подменить у готового клиента OkHttp, поэтому при смене
        // настройки клиентов пересобираем. Иначе человек нажал бы «Сохранить»,
        // а запросы продолжали бы идти напрямую.
        if (ProxyConfig.apply(normalized)) {
            Http.rebuild()
        }
    }

    fun selectDevice(udid: String) {
        saveSettings(_settings.value.copy(selectedDeviceUdid = udid))
    }

    suspend fun resolveCatalogInstall(app: CatalogApp, deviceIos: String?): CatalogInstallOffer =
        withContext(Dispatchers.IO) {
            val detail = suspendRunCatching { api.fetchCatalogAppDetail(app.id) }.getOrElse { error ->
                if (CatalogResolve.storeTarget(app.app_store_id, app.bundle_id) != null) {
                    return@withContext resolveOffer(
                        appId = app.id,
                        title = app.title,
                        icon = app.icon_url,
                        inStore = app.in_store == true,
                        version = app.version,
                        minIos = app.min_ios,
                        bundleId = app.bundle_id,
                        storeId = app.app_store_id,
                        deviceIos = deviceIos,
                        aliases = app.aliases.orEmpty(),
                    )
                }
                throw error
            }
            val versions = detail.versions
            val aliases = (app.aliases.orEmpty() + detail.aliases).distinct()
            if (versions.isEmpty()) {
                return@withContext resolveOffer(
                    appId = app.id,
                    title = detail.title,
                    icon = detail.iconUrl ?: app.icon_url,
                    inStore = app.in_store == true,
                    version = app.version,
                    minIos = app.min_ios,
                    bundleId = app.bundle_id,
                    storeId = app.app_store_id,
                    deviceIos = deviceIos,
                    aliases = aliases,
                )
            }
            val loggedIn = authStatus().authenticated
            val storeCompatible = CatalogResolve.pickPrimary(versions.filter { it.inStore && CatalogResolve.compatible(it, deviceIos) }, deviceIos)
            val storeAny = CatalogResolve.pickPrimary(versions.filter { it.inStore }, deviceIos)
            val restoreOnly = storeCompatible == null && storeAny == null
            val owned = if (loggedIn && restoreOnly) probeOwnedCatalogVersions(versions, false) else emptyList()
            val picked = when {
                storeCompatible != null -> storeCompatible
                storeAny != null -> storeAny
                owned.isNotEmpty() -> CatalogResolve.pickPrimary(owned, deviceIos)
                else -> CatalogResolve.pickPrimary(versions, deviceIos)
            }
            val base = CatalogInstallOffer(
                appId = app.id,
                appTitle = detail.title,
                title = picked?.title ?: detail.title,
                iconUrl = picked?.iconUrl ?: detail.iconUrl ?: app.icon_url,
                inStore = picked?.inStore == true,
                source = if (picked?.inStore == true) "app_store" else "restore",
                message = "",
                catalogVersions = versions,
                showAccountVersions = false,
                aliases = aliases,
                deviceIos = deviceIos,
            )
            if (picked == null) {
                return@withContext base.copy(message = str(R.string.eng_v_kataloge_net_versiy))
            }
            val offer = CatalogResolve.applyVersion(base, picked, deviceIos)
            when {
                picked.inStore && storeCompatible != null ->
                    offer.copy(message = str(R.string.eng_dostupna_novaya_versiya_v))
                picked.inStore -> offer
                owned.any { it.identity == picked.identity } ->
                    offer.copy(message = str(R.string.eng_versiya_naydena_v_pokupkah))
                else -> offer.copy(
                    message = str(R.string.eng_versiya_iz_kataloga_esli),
                )
            }
        }

    suspend fun probeAccountRestore(
        appId: String,
        appTitle: String,
        versions: List<CatalogVersion>,
        exclude: CatalogVersion?,
        deviceIos: String?,
        force: Boolean,
    ): AccountRestoreScan = withContext(Dispatchers.IO) {
        if (!authStatus().authenticated) {
            return@withContext AccountRestoreScan(
                deviceIos = deviceIos,
                message = str(R.string.vm_snachala_voydite_v_apple),
            )
        }
        val owned = probeOwnedCatalogVersions(versions, force)
        val installed = if (owned.isEmpty() || devices.attached().none { it.hasPermission }) emptyMap() else {
            suspendRunCatching { devices.installedApps() }.getOrDefault(emptyList())
                .filter { !it.isPlaceholder }.associateBy { it.bundleId }
        }
        val excludeId = exclude?.identity.orEmpty()
        val items = owned
            .filter { it.identity != excludeId }
            .mapNotNull { CatalogResolve.toRestoreItem(appId, appTitle, it, deviceIos, installed) }
            .sortedWith { a, b ->
                val cmp = CatalogResolve.compareIos(b.version, a.version)
                if (cmp != 0) cmp else a.title.compareTo(b.title, ignoreCase = true)
            }
        val message = when {
            items.isNotEmpty() -> null
            owned.isEmpty() ->
                str(R.string.eng_na_etom_apple_id, appTitle)
            else -> str(R.string.eng_drugih_versiy_v_pokupkah)
        }
        AccountRestoreScan(deviceIos = deviceIos, items = items, message = message)
    }

    private suspend fun probeOwnedCatalogVersions(
        versions: List<CatalogVersion>,
        force: Boolean,
    ): List<CatalogVersion> = withContext(Dispatchers.IO) {
        // ipatool serializes access to its session. Don't queue a process per version.
        val owner = activeEmailOrFail()
        val owned = mutableMapOf<String, Boolean>()
        versions.mapNotNull { version ->
            ensureActive()
            val target = CatalogResolve.storeTarget(version.appStoreId, version.bundleId) ?: return@mapNotNull null
            val adam = if (pw.appbank.signum.data.catalog.StoreSearch.isAdamId(target)) target
                else suspendRunCatching { store.resolveAdamId(null, target) }.getOrNull()
            val lookup = adam ?: target
            val hasVersions = owned.getOrPut(lookup) { runInterruptible { native.listVersionIds(owner, lookup, force).isNotEmpty() } }
            if (hasVersions) version.copy(appStoreId = adam) else null
        }
    }

    fun applyCatalogVersion(
        offer: CatalogInstallOffer,
        version: CatalogVersion,
        deviceIos: String?,
    ): CatalogInstallOffer = CatalogResolve.applyVersion(offer, version, deviceIos)

    fun resolveOffer(
        appId: String,
        title: String,
        icon: String?,
        inStore: Boolean,
        version: String?,
        minIos: String?,
        bundleId: String?,
        storeId: String?,
        deviceIos: String?,
        aliases: List<String> = emptyList(),
    ): CatalogInstallOffer {
        val incompatible = !minIos.isNullOrBlank() && !deviceIos.isNullOrBlank() &&
            CatalogResolve.compareIos(deviceIos, minIos) < 0
        val msg = if (inStore) {
            str(R.string.eng_versiya_dostupna_v_app)
        } else {
            str(R.string.eng_etoy_versii_uzhe_net)
        }
        return CatalogInstallOffer(
            appId = appId,
            appTitle = title,
            title = title,
            version = version,
            bundleId = bundleId,
            appStoreId = storeId,
            minIos = minIos,
            iconUrl = icon,
            inStore = inStore,
            source = if (inStore) "app_store" else "restore",
            message = msg,
            aliases = aliases,
            deviceCompatible = if (incompatible) false else null,
            deviceIos = deviceIos,
        )
    }

    fun enqueueInstall(
        title: String,
        adamId: String?,
        bundleId: String?,
        inStore: Boolean,
        alreadyOwned: Boolean,
        version: String?,
        externalVersionId: String?,
        install: Boolean,
        ownerEmail: String? = settings.activeEmail(),
    ): String {
        return jobs.enqueueCatalog(
            title, adamId, bundleId, inStore, alreadyOwned, version, externalVersionId, install,
            directOwner = ownerEmail?.trim()?.lowercase(),
        )
    }

    fun enqueueLocal(path: String, sign: Boolean, install: Boolean): String {
        val name = File(path).name
        return jobs.enqueueLocal(path, name, sign, install)
    }

    fun cancelJob(id: String) = jobs.cancel(id)

    fun signingStatus(): SigningStatus {
        val auth = authStatus()
        return SigningStatus(
            authenticated = auth.authenticated,
            email = auth.email,
            certReady = auth.authenticated,
            message = if (auth.authenticated) str(R.string.eng_apple_id_gotov) else str(R.string.eng_voydite_v_apple_id),
        )
    }

    fun cacheSize(): Long = settings.ipaCacheDir().walkTopDown().filter { it.isFile }.sumOf { it.length() }

    fun clearCache() {
        settings.ipaCacheDir().listFiles()?.forEach { it.deleteRecursively() }
    }

    fun cachedIpas() = settings.ipaCacheDir().listFiles()?.filter { it.extension.equals("ipa", true) }
        ?.map {
            val meta = runCatching { IpaTweaks.metadata(it) }.getOrNull()
            pw.appbank.signum.data.models.CachedIpa(
                filename = it.name,
                path = it.absolutePath,
                bundleId = meta?.bundleId,
                name = meta?.name,
                version = meta?.version,
                size = it.length(),
                modifiedAt = it.lastModified(),
            )
        }
        ?.sortedByDescending { it.modifiedAt }
        ?: emptyList()

    private fun runCatalog(
        work: QueuedWork.CatalogInstall,
        progress: (Float, String, String) -> Unit,
    ) {
        val adam = work.adamId?.trim().orEmpty()
        val owner = work.directOwner?.takeIf { it.isNotBlank() } ?: error(str(R.string.eng_snachala_voydite_v_apple))
        val target = adam.ifEmpty { work.bundleId?.trim().orEmpty() }
        if (target.isEmpty()) error(str(R.string.eng_ne_udalos_opredelit_prilozhenie))
        if (!work.install && !settings.canExportToDownloads()) {
            error(str(R.string.eng_vyberite_dostupnuyu_papku_skachivaniya))
        }
        val output = CatalogDownloadFiles.output(settings.cacheDir(), work.jobId)
        // Только проверенный файл этой задачи можно повторно установить или экспортировать.
        val dest = File(output.parentFile, "verified.ipa")
        val checkCancelled = { jobs.throwIfCancelled(work.jobId) }
        progress(5f, "auth", str(R.string.eng_vhod_v_app_store))
        if (!native.canReuseDownload(owner, target, dest, work.externalVersionId, checkCancelled)) {
            if (dest.exists()) check(dest.delete()) { "Не удалось заменить IPA." }
            try {
                native.download(
                    owner, target, output, work.externalVersionId,
                    checkCancelled = checkCancelled,
                    verifyOwner = true,
                    allowPurchase = work.inStore && !work.alreadyOwned,
                ) { pct, msg -> progress(pct, "download", msg) }
                progress(70f, "verify", "Проверяем содержимое IPA…")
                IpaTweaks.repack(output, checkCancelled)
                IpaTweaks.verify(output, checkCancelled)
                check(output.renameTo(dest)) { "Не удалось сохранить IPA." }
            } finally {
                CatalogDownloadFiles.cleanup(output, keepPartials = true)
            }
        }
        jobs.throwIfCancelled(work.jobId)
        if (!work.install) {
            progress(95f, "export", "Сохраняем IPA…")
            jobs.throwIfCancelled(work.jobId)
            // Имя по названию и версии, а не по числовому adamId: файл уезжает
            // в папку пользователя, где «6763622616.ipa» ничего не значит.
            val pretty = listOfNotNull(
                work.title.trim().takeIf { it.isNotEmpty() },
                IpaTweaks.metadata(dest).version?.trim()?.takeIf { it.isNotEmpty() },
            ).joinToString(" ").ifBlank { adam }
            val saved = settings.exportToDownloads(dest, pretty, checkCancelled)
            native.dropPartials(output)
            CatalogDownloadFiles.cleanup(dest, keepPartials = false)
            progress(
                100f,
                "done",
                str(R.string.eng_sohraneno, saved),
            )
            return
        }
        progress(71f, "device", str(R.string.eng_podklyuchaem_iphone))
        val destination = checkNotNull(work.destination) { "Выберите способ установки." }
        installOnPhone(work.jobId, dest, work.title, destination, progress)
        if (destination.method != "server") {
            native.dropPartials(output)
            CatalogDownloadFiles.cleanup(dest, keepPartials = false)
        }
    }

    /** USB и сопряжённый iPhone подтверждают установку. QR даёт только ссылку на IPA. */
    private fun installOnPhone(
        jobId: String,
        ipa: File,
        title: String,
        destination: InstallDestination,
        onProgress: (Float, String, String) -> Unit,
    ) {
        if (destination.method == "server") {
            shareOnPhone(jobId, ipa, title, destination, onProgress)
            return
        }
        val useThreeU = destination.threeU
        val workIpa = if (useThreeU) prepareThreeU(jobId, ipa, onProgress) else ipa
        val authorizedUdid = settings.load().threeUAuthorizedUdid
        val remember: (String) -> Unit = { udid ->
            val s = settings.load()
            if (s.threeUAuthorizedUdid != udid) {
                saveSettings(s.copy(threeUAuthorizedUdid = udid))
            }
        }
        try {
            when (destination.method) {
                "wifi" -> {
                    val host = destination.host
                    if (host.isEmpty()) {
                        error(str(R.string.eng_ukazhite_ip_iphone_v))
                    }
                    installer.install(
                        workIpa, InstallMethod.WifiDevice(host), destination.udid,
                        destination::bind,
                        threeU = useThreeU, threeUAuthorizedUdid = authorizedUdid,
                        onThreeUAuthorized = remember,
                    ) { pct, msg ->
                        onProgress(pct, "install", msg)
                    }
                }
                else -> installer.install(
                    workIpa, expectedUdid = destination.udid, onIdentified = destination::bind,
                    threeU = useThreeU, threeUAuthorizedUdid = authorizedUdid,
                    onThreeUAuthorized = remember,
                ) { pct, msg ->
                    onProgress(pct, "install", msg)
                }
            }
        } finally {
            if (useThreeU && workIpa != ipa) {
                runCatching { workIpa.delete() }
            }
        }
    }

    private fun prepareThreeU(
        jobId: String,
        ipa: File,
        onProgress: (Float, String, String) -> Unit,
    ): File {
        onProgress(72f, "install", "3u: готовим IPA для нового метода…")
        val dir = File(settings.cacheDir(), "threeu").apply { mkdirs() }
        val out = File(dir, "3u-$jobId.ipa")
        try {
            pw.appbank.signum.data.threeu.SinfPersonalizer.personalize(
                ipa, out, settings.load().threeUSourceCredential,
                checkCancelled = { jobs.throwIfCancelled(jobId) },
            )
        } catch (e: Exception) {
            out.delete()
            throw e
        }
        return out
    }

    private fun shareOnPhone(
        jobId: String,
        ipa: File,
        title: String,
        destination: InstallDestination,
        onProgress: (Float, String, String) -> Unit,
    ) {
        // A batch shares one app at a time. Never replace the link while it is in use.
        while (_wifiServer.value != null) {
            onProgress(90f, "device", "Завершите предыдущую передачу по Wi-Fi, чтобы получить следующую ссылку.")
            Thread.sleep(500)
        }
        val meta = runCatching { IpaTweaks.metadata(ipa) }.getOrNull()
        onProgress(95f, "device", "Готовим ссылку для передачи IPA…")
        val serving = installServer.start(
            jobId = jobId,
            ipa = ipa,
            title = meta?.name?.takeIf { !it.isNullOrBlank() } ?: title.ifBlank { ipa.nameWithoutExtension },
            bundleId = meta?.bundleId.orEmpty(),
            version = meta?.version?.takeIf { !it.isNullOrBlank() } ?: "1.0",
        )
        try {
            onProgress(100f, "shared", "Подготовлена ссылка для скачивания IPA. Установка не запускалась.")
            _wifiServer.value = serving
        } catch (e: Exception) {
            installServer.stop()
            throw e
        }
    }

    @Synchronized
    fun installShared(serving: InstallServer.Serving, target: InstallDestination): Boolean {
        if (installServer.current !== serving || _wifiServer.value !== serving) return false
        if (!jobs.installShared(serving.jobId, serving.ipa.absolutePath, target)) return false
        installServer.stop()
        _wifiServer.value = null
        return true
    }

    @Synchronized
    fun stopInstallServer(session: InstallServer.Serving) {
        if (installServer.current !== session) return
        val shared = session.ipa
        installServer.stop()
        _wifiServer.value = null
        if (shared.name == "verified.ipa" && shared.parentFile == File(settings.cacheDir(), "temp/signum-${session.jobId}")) {
            native.dropPartials(File(shared.parentFile, "download.ipa"))
            CatalogDownloadFiles.cleanup(shared, keepPartials = false)
        }
    }

    private fun runLocal(
        work: QueuedWork.LocalIpa,
        progress: (Float, String, String) -> Unit,
    ) {
        val src = File(work.path)
        if (!src.exists()) error(str(R.string.eng_fayl_ipa_ne_nayden))
        var ipa = src
        if (work.sign) {
            progress(10f, "sign", str(R.string.eng_gotovim_fayl))
            val tweaked = File(settings.signedDir(), "signed-${src.name}")
            IpaTweaks.apply(src, tweaked, SignOptions())
            ipa = tweaked
            progress(40f, "sign", str(R.string.eng_fayl_gotov_stavim_na))
        }
        if (work.install) {
            progress(50f, "verify", "Проверяем содержимое IPA…")
            IpaTweaks.verify(ipa) { jobs.throwIfCancelled(work.jobId) }
            progress(55f, "install", str(R.string.eng_ustanovka))
            installOnPhone(work.jobId, ipa, src.nameWithoutExtension, checkNotNull(work.destination), progress)
        }
    }

}

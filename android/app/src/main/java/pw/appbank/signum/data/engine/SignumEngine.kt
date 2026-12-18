package pw.appbank.signum.data.engine

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.coroutines.CancellationException
import pw.appbank.signum.data.api.Errors
import pw.appbank.signum.data.api.suspendRunCatching
import pw.appbank.signum.data.models.API_BASES
import pw.appbank.signum.data.api.SignumApi
import pw.appbank.signum.data.api.SignumApiException
import pw.appbank.signum.data.catalog.CatalogCache
import pw.appbank.signum.data.apple.AnisetteClient
import pw.appbank.signum.data.apple.AppStoreClient
import pw.appbank.signum.data.apple.AppleAccount
import pw.appbank.signum.data.apple.GrandSlamClient
import pw.appbank.signum.data.apple.IpatoolNativeEngine
import pw.appbank.signum.data.apple.IpatoolOutput
import pw.appbank.signum.data.apple.PurchaseHistoryClient
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.apple.BankOtp
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.device.DeviceService
import pw.appbank.signum.data.device.IpaInstaller
import pw.appbank.signum.data.device.InstallMethod
import pw.appbank.signum.data.device.InstallServer
import pw.appbank.signum.data.jobs.JobQueue
import pw.appbank.signum.data.jobs.CatalogDownloadFiles
import pw.appbank.signum.data.jobs.QueuedWork
import pw.appbank.signum.data.models.AccountRestoreScan
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import pw.appbank.signum.data.api.Hx
import pw.appbank.signum.data.api.Http
import pw.appbank.signum.data.api.ProxyConfig
import pw.appbank.signum.data.models.AppSettings
import pw.appbank.signum.data.models.AppStoreSearchHit
import pw.appbank.signum.data.models.AppStoreVersion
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
    private val gs = GrandSlamClient()
    val anisette = AnisetteClient(settings)
    val apple = AppleAccount(settings, anisette, gs)
    val store = AppStoreClient(settings, anisette, gs)
    /** ipatool-cpp из APK (libipatool.so); включается настройкой «Движок». */
    val native = IpatoolNativeEngine(settings) { store.deviceGuid() }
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

    val jobs = JobQueue { work, progress ->
        when (work) {
            is QueuedWork.CatalogInstall -> runCatalog(work, progress)
            is QueuedWork.LocalIpa -> runLocal(work, progress)
        }
    }

    init {
        DiagLog.note("engine", "Android Store client: ipatool ${pw.appbank.signum.data.apple.StoreProtocol.UPSTREAM_VERSION} protocol port (routing ${pw.appbank.signum.data.apple.StorePodRouting.UPSTREAM_VERSION}); native SAP helper")
        store.restoreTokens()
        Errors.detailed = _settings.value.detailedErrors
        // Прокси применяем до первого запроса: иначе сохранённая настройка
        // подхватилась бы только после того, как человек сохранит её заново.
        if (ProxyConfig.apply(_settings.value)) {
            Http.rebuild()
        }
        if (!useNative() && !store.isReady() && store.hasSavedCredentials()) {
            Thread({
                runCatching { store.authenticate() }
            }, "signum-store-auth").apply {
                isDaemon = true
                start()
            }
        }
    }

    fun authStatus(): AuthStatus {
        val email = settings.activeEmail()
        val accounts = settings.accountInfos()
        return AuthStatus(
            authenticated = email != null &&
                (store.isReady() || settings.loadSessionBlob("store_$email") != null ||
                    (useNative() && native.hasSession(email))),
            email = email,
            accounts = accounts,
            historyPasswordSaved = email != null && !settings.loadPassword(email).isNullOrBlank(),
            historySessionSaved = email != null && !settings.loadHistoryCookies(email).isNullOrBlank(),
        )
    }

    private val catalogCache = CatalogCache(File(app.cacheDir, "catalog-v1.json"))

    data class CatalogResult(val feed: CatalogFeed, val offline: Boolean)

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
        val urls = API_BASES.mapNotNull { base -> base.trimEnd('/').toHttpUrl().resolve(raw) }
            .distinct()
        if (urls.isEmpty()) error(str(R.string.eng_ne_udalos_razobrat_ssylku))
        if (urls.any { !Hx.isApiHost(it.host) }) error(str(R.string.eng_obnovlenie_predlagayut_s_chuzhogo))

        val target = java.io.File(settings.updatesDir(), "Signum-${info.version ?: "new"}-${info.build ?: "new"}.apk")
        val client = Http.api.newBuilder()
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
            DiagLog.note("app", "вход в Apple ID: код ${if (code.isNullOrBlank()) "не введён" else "введён"}")
            viaEngine("auth login", { nativeLogin(email, password, code) }, { ensureActive() }) {
                store.login(email, password, code)
            }
        }

    suspend fun resendCode(): LoginResult = withContext(Dispatchers.IO) {
        if (!useNative()) return@withContext store.resendCode()
        // Новый код — новый вход без кода: прежний процесс, ждущий код, останавливаем.
        native.cancelPendingLogin()
        val em = lastNativeLoginEmail ?: settings.activeEmail() ?: error(str(R.string.eng_snachala_vvedite_apple_id))
        val pw = lastNativeLoginPassword ?: settings.loadPassword(em) ?: error(str(R.string.eng_vvedite_parol_zanovo))
        login(em, pw, null)
    }

    // ── Движок App Store: Kotlin или нативный ipatool ───────────────────

    /** Нативный движок выбран в настройках и есть в этой сборке. */
    fun useNative(): Boolean = _settings.value.storeEngine == "native" && native.available()

    @Volatile
    private var lastNativeLoginEmail: String? = null

    @Volatile
    private var lastNativeLoginPassword: String? = null

    /**
     * Операция на выбранном движке. Нативный движок отказал (нет файла, упал,
     * сеть, своя сессия устарела, непонятный ответ) — пишем причину в журнал и
     * повторяем на Kotlin. Ответы Apple по существу (неверный пароль, нужна
     * лицензия, платное приложение, нужен код 2FA) и отмена задачи не
     * повторяются: Kotlin получил бы то же самое.
     *
     * [checkCancelled] бросает, если операцию отменили (задачу в очереди или
     * корутину вызывающего). Отмена ≠ сбой движка: процесс могли остановить
     * как раз из-за отмены, и его «ошибка» не должна запускать ту же работу
     * заново на Kotlin. Поэтому перед откатом проверяем отмену.
     */
    private inline fun <T> viaEngine(
        op: String,
        nativeCall: () -> T,
        checkCancelled: () -> Unit = {},
        kotlinCall: () -> T,
    ): T {
        if (!useNative()) return kotlinCall()
        val failure: Exception = try {
            return nativeCall()
        } catch (e: IpatoolOutput.IpatoolException) {
            if (!e.fallbackToKotlin) throw e
            e
        } catch (e: java.io.IOException) {
            e
        }
        checkCancelled()
        val kind = (failure as? IpatoolOutput.IpatoolException)?.kind?.name ?: failure.javaClass.simpleName
        android.util.Log.w("SignumIpatool", "$op: нативный движок отказал ($kind), повтор на Kotlin", failure)
        DiagLog.note("engine", "ipatool $op: $kind: ${failure.message} — повтор на Kotlin-клиенте")
        return kotlinCall()
    }

    private fun nativeLogin(email: String, password: String, code: String?): LoginResult {
        val em = email.trim().lowercase()
        if (em.isBlank() || password.isBlank()) error(str(R.string.eng_vvedite_apple_id_i))
        lastNativeLoginEmail = em
        lastNativeLoginPassword = password
        val outcome = try {
            native.login(em, password, code)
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
                // Как Kotlin-вход: пароль (для тихого перелогина и истории
                // покупок), аккаунт в списке и выбран активным. Kotlin-сессия
                // прежнего аккаунта сбрасывается — она чужая.
                lastNativeLoginPassword = null
                store.clear()
                settings.storePassword(em, password)
                settings.markAccountAdded(em)
                settings.setActiveEmail(em)
                store.restoreTokens()
                val where = outcome.account.storefront.takeIf { it.isNotBlank() }?.let { str(R.string.eng_vitrina, it) }.orEmpty()
                LoginResult(email = em, message = str(R.string.eng_apple_id_dobavlen_i, where))
            }
        }
    }

    private fun activeEmailOrFail(): String = settings.activeEmail() ?: error(str(R.string.eng_snachala_voydite_v_apple))

    private fun nativeVersionDisplay(adamId: String, externalVersionId: String): String {
        val ext = externalVersionId.trim()
        if (ext.isEmpty() || ext == "latest") return ext
        val owner = activeEmailOrFail()
        // Тот же ключ кэша, что у AppStoreClient.versionDisplay — подписи общие.
        val cacheKey = "version_label_$owner:$adamId:$ext"
        settings.loadHistoryCache(cacheKey)?.let { return it }
        val label = native.versionMetadata(owner, adamId, ext).displayVersion.ifBlank { return ext }
        if (settings.activeEmail() == owner) settings.storeHistoryCache(cacheKey, label)
        return label
    }

    /**
     * Выйти из Apple ID.
     *
     * store.clear() очищает только то, что в памяти. Сессия лежит на диске, и
     * authStatus() считает человека вошедшим, пока есть active_email и блоб
     * session_<почта>. Ни то, ни другое здесь не убиралось — выход не работал
     * вовсе: экран сразу показывал прежний аккаунт.
     *
     * Сам аккаунт из списка не убираем: он остаётся, чтобы на него можно было
     * переключиться, просто уже без сохранённого входа.
     */
    fun logout() {
        val email = settings.activeEmail()
        email?.let { native.forget(it) }
        history.clear()
        store.clear()
        apple.logout()
        email?.let {
            settings.deletePassword(it)
            settings.deleteHistoryPending(it)
            // "store_<почта>", а не просто почта: под этим ключом лежит
            // сессия App Store, её и проверяет authStatus().
            settings.deleteSessionBlob("store_$it")
            settings.deleteHistoryCookies(it)
            settings.deleteHistoryTrust(it)
        }
        settings.setActiveEmail(null)
    }

    /**
     * Переключиться на другой сохранённый Apple ID.
     *
     * Сессию в памяти сбрасываем и поднимаем заново: она принадлежит прежнему
     * аккаунту, и без сброса следующий запрос ушёл бы от его имени.
     */
    fun switchAccount(email: String) {
        val target = email.trim().lowercase()
        if (target.isEmpty() || target == settings.activeEmail()) return
        DiagLog.note("app", "смена Apple ID")
        history.clear()
        store.clear()
        settings.setActiveEmail(target)
        store.restoreTokens()
    }

    /** Убрать сохранённый Apple ID со всеми его данными. */
    fun removeAccount(email: String) {
        val target = email.trim().lowercase()
        if (target.isEmpty()) return
        DiagLog.note("app", "удаление Apple ID из списка")
        val wasActive = target == settings.activeEmail()
        native.forget(target)
        settings.removeAccount(target)
        if (wasActive) {
            history.clear()
            store.clear()
            apple.logout()
            // removeAccount уже перевёл активным первый из оставшихся —
            // поднимаем его сессию, иначе человек остался бы «нигде».
            store.restoreTokens()
        }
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
        val owned = withContext(Dispatchers.IO) { routedListVersionIds(adam, false) { ensureActive() }.isNotEmpty() }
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
        withContext(Dispatchers.IO) { routedListVersionIds(adamId, force) { ensureActive() } }

    private fun routedListVersionIds(
        adamId: String,
        force: Boolean,
        checkCancelled: () -> Unit = {},
    ): List<String> =
        viaEngine("list-versions", { native.listVersionIds(activeEmailOrFail(), adamId, force) }, checkCancelled) {
            store.listVersionIds(adamId, force)
        }

    private fun routedVersionDisplay(
        adamId: String,
        externalVersionId: String,
        checkCancelled: () -> Unit = {},
    ): String =
        viaEngine("get-version-metadata", { nativeVersionDisplay(adamId, externalVersionId) }, checkCancelled) {
            store.versionDisplay(adamId, externalVersionId)
        }

    suspend fun versionDisplay(adamId: String, externalVersionId: String): String =
        withContext(Dispatchers.IO) { routedVersionDisplay(adamId, externalVersionId) { ensureActive() } }

    suspend fun listVersions(adamId: String, force: Boolean = false): List<AppStoreVersion> =
        withContext(Dispatchers.IO) {
            if (!useNative()) return@withContext store.listVersions(adamId, force)
            val ids = routedListVersionIds(adamId, force) { ensureActive() }
            ids.mapIndexed { index, id ->
                AppStoreVersion(
                    version = suspendRunCatching { routedVersionDisplay(adamId, id) { ensureActive() } }.getOrDefault(id),
                    externalVersionId = id,
                    isLatest = index == 0,
                    alreadyOwned = true,
                )
            }
        }

    suspend fun fetchHistory(
        code: String?,
        loadMore: Boolean,
        batchId: String?,
        force: Boolean,
    ): PurchaseHistoryResult = withContext(Dispatchers.IO) {
        val email = settings.activeEmail() ?: error(str(R.string.vm_snachala_voydite_v_apple_2))
        history.fetch(email, settings.loadPassword(email), code, loadMore, batchId, force)
    }

    /** «Попробовать без кода»: история через сессию App Store, без reportaproblem и 2FA. */
    suspend fun fetchHistoryViaLibrary(): PurchaseHistoryResult = withContext(Dispatchers.IO) {
        val email = settings.activeEmail() ?: error(str(R.string.vm_snachala_voydite_v_apple_2))
        val apps = store.listPurchasesViaLibrary()
        if (apps.isEmpty()) error(str(R.string.eng_cherez_biblioteku_pokupok_ne))
        history.storeLibraryResult(email, apps)
    }

    fun cachedHistory(): PurchaseHistoryResult? {
        val email = settings.activeEmail() ?: return null
        return history.loadCached(email)
    }

    suspend fun listDevices(): List<DeviceInfo> = withContext(Dispatchers.IO) {
        val listed = devices.listDevices()
        if (listed.isNotEmpty()) return@withContext listed
        devices.attached().map {
            DeviceInfo(
                udid = it.serial ?: it.deviceName,
                deviceName = it.name,
                connection = "usb",
                paired = it.hasPermission,
            )
        }
    }

    suspend fun trustDevice(): String = withContext(Dispatchers.IO) { devices.trust() }

    suspend fun installedApps(): List<InstalledApp> =
        withContext(Dispatchers.IO) { devices.installedApps() }

    fun requestUsb(): String = devices.requestAccess()

    fun toggleFavorite(appId: String) {
        _settings.value = _settings.value.copy(favoriteAppIds = settings.toggleFavorite(appId))
    }

    fun saveSettings(next: AppSettings) {
        settings.save(next)
        _settings.value = next
        Errors.detailed = next.detailedErrors
        // Прокси нельзя подменить у готового клиента OkHttp, поэтому при смене
        // настройки клиентов пересобираем. Иначе человек нажал бы «Сохранить»,
        // а запросы продолжали бы идти напрямую.
        if (ProxyConfig.apply(next)) {
            Http.rebuild()
        }
    }

    fun selectDevice(udid: String) {
        saveSettings(_settings.value.copy(selectedDeviceUdid = udid))
    }

    suspend fun resolveCatalogInstall(app: CatalogApp, deviceIos: String?): CatalogInstallOffer =
        withContext(Dispatchers.IO) {
            val detail = suspendRunCatching { api.fetchCatalogAppDetail(app.id) }.getOrElse { error ->
                if (!app.app_store_id.isNullOrBlank()) {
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
        val installed = suspendRunCatching { devices.installedApps() }.getOrDefault(emptyList())
            .filter { !it.isPlaceholder }.associateBy { it.bundleId }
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
    ): List<CatalogVersion> = coroutineScope {
        versions.map { version ->
            async(Dispatchers.IO) {
                if (!version.hasIdentity) return@async null
                val owned = suspendRunCatching {
                    val adam = store.resolveAdamId(version.appStoreId, version.bundleId)
                    adam != null && routedListVersionIds(adam, force) { ensureActive() }.isNotEmpty()
                }.getOrElse { error ->
                    val msg = error.message.orEmpty()
                    if (msg.contains("password token", true) || msg.contains("устарела")) throw error
                    false
                }
                if (owned) version else null
            }
        }.awaitAll().filterNotNull()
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
        val iosNote = if (incompatible) {
            str(R.string.eng_telefon_ne_podderzhivaet_etu, minIos, deviceIos)
        } else ""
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
            message = msg + iosNote,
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
    ): String {
        return jobs.enqueueCatalog(
            title, adamId, bundleId, inStore, alreadyOwned, version, externalVersionId, install,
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
        val owner = work.directOwner ?: activeEmailOrFail()
        val target = if (work.directOwner != null && adam.isEmpty()) work.bundleId.orEmpty() else adam
        if (target.isEmpty()) error(str(R.string.eng_ne_udalos_opredelit_prilozhenie))
        if (!work.install && !settings.canExportToDownloads()) {
            error(str(R.string.eng_vyberite_dostupnuyu_papku_skachivaniya))
        }
        val dest = CatalogDownloadFiles.output(settings.cacheDir(), work.jobId)
        val downloadNative = {
            progress(5f, "auth", str(R.string.eng_nativnyy_dvizhok_ipatool))
            native.download(
                owner, target, dest, work.externalVersionId,
                checkCancelled = { jobs.throwIfCancelled(work.jobId) },
                verifyOwner = work.directOwner != null,
            ) { pct, msg -> progress(pct, "download", msg) }
            dest
        }
        if (work.directOwner != null) {
            downloadNative()
        } else viaEngine(
            "download",
            downloadNative,
            // Отменённую задачу не докачиваем на Kotlin, даже если процесс
            // движка успел завершиться ошибкой.
            {
                jobs.throwIfCancelled(work.jobId)
                check(settings.activeEmail() == owner) { str(R.string.eng_apple_id_izmenilsya_povtorite) }
            },
        ) {
            // Частичный файл движка Kotlin-загрузке не нужен (у неё свой формат докачки).
            native.dropPartials(dest)
            progress(5f, "auth", str(R.string.eng_vhod_v_app_store))
            store.authenticate()
            store.purchaseAndDownload(
                adamId = adam,
                dest = dest,
                externalVersionId = work.externalVersionId,
                alreadyOwned = work.alreadyOwned || !work.inStore,
            ) { pct, msg -> progress(pct, "download", msg) }
        }
        jobs.throwIfCancelled(work.jobId)
        if (!work.install) {
            // Файл от App Store склеен дозаписью: без пересборки iPhone откажется
            // ставить его по ссылке.
            progress(96f, "download", str(R.string.eng_peresobiraem_fayl))
            IpaTweaks.repack(dest)
            jobs.throwIfCancelled(work.jobId)
            // Имя по названию и версии, а не по числовому adamId: файл уезжает
            // в папку пользователя, где «6763622616.ipa» ничего не значит.
            val pretty = listOfNotNull(
                work.title.trim().takeIf { it.isNotEmpty() },
                IpaTweaks.metadata(dest).version?.trim()?.takeIf { it.isNotEmpty() },
            ).joinToString(" ").ifBlank { adam }
            val saved = settings.exportToDownloads(dest, pretty)
            CatalogDownloadFiles.cleanup(dest)
            progress(
                100f,
                "done",
                str(R.string.eng_sohraneno, saved),
            )
            return
        }
        progress(71f, "device", str(R.string.eng_podklyuchaem_iphone))
        installOnPhone(dest, work.title) { pct, stage, msg -> progress(pct, stage, msg) }
        if (settings.load().installMethod != "server") {
            CatalogDownloadFiles.cleanup(dest)
        }
    }

    /**
     * Ставит приложение выбранным в настройках способом: USB, Wi-Fi напрямую
     * (mux по TCP 27015) или запуск локального Wi-Fi сервера (itms-services).
     */
    private fun installOnPhone(
        ipa: File,
        title: String,
        onProgress: (Float, String, String) -> Unit,
    ) {
        val s = settings.load()
        when (s.installMethod) {
            "wifi" -> {
                val host = s.wifiHost.trim()
                if (host.isEmpty()) {
                    error(str(R.string.eng_ukazhite_ip_iphone_v))
                }
                installer.install(ipa, InstallMethod.WifiDevice(host)) { pct, msg ->
                    onProgress(pct, "install", msg)
                }
            }
            "server" -> {
                val meta = runCatching { IpaTweaks.metadata(ipa) }.getOrNull()
                val serving = installServer.start(
                    ipa = ipa,
                    title = meta?.name?.takeIf { !it.isNullOrBlank() } ?: title.ifBlank { ipa.nameWithoutExtension },
                    bundleId = meta?.bundleId.orEmpty(),
                    version = meta?.version?.takeIf { !it.isNullOrBlank() } ?: "1.0",
                )
                _wifiServer.value = serving
                onProgress(
                    100f,
                    "done",
                    str(R.string.eng_wi_fi_server_otkroyte, serving.url),
                )
            }
            else -> installer.install(ipa) { pct, msg ->
                onProgress(pct, "install", msg)
            }
        }
    }

    fun stopInstallServer() {
        installServer.stop()
        _wifiServer.value = null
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
            progress(55f, "install", str(R.string.eng_ustanovka))
            installOnPhone(ipa, src.nameWithoutExtension) { pct, stage, msg -> progress(pct, stage, msg) }
        }
    }

}

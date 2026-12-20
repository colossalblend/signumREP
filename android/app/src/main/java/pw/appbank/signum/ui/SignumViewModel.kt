package pw.appbank.signum.ui

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import pw.appbank.signum.data.device.InstallServer
import kotlinx.coroutines.withContext
import kotlinx.coroutines.launch
import kotlinx.coroutines.runInterruptible
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.api.DiagEvent
import pw.appbank.signum.data.api.Errors
import pw.appbank.signum.data.api.suspendRunCatching
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.catalog.CatalogSearch
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.data.apple.BankOtp
import pw.appbank.signum.data.engine.SignumEngine
import pw.appbank.signum.data.models.AccountRestoreScan
import pw.appbank.signum.data.models.AccountRestoreVersion
import pw.appbank.signum.data.models.AppSettings
import pw.appbank.signum.data.models.AppStoreSearchHit
import pw.appbank.signum.data.models.StoreDeveloper
import pw.appbank.signum.data.models.AppStoreVersion
import pw.appbank.signum.data.models.AuthStatus
import pw.appbank.signum.data.models.OtaUpdateInfo
import pw.appbank.signum.data.models.CatalogApp
import pw.appbank.signum.data.models.CatalogBanner
import pw.appbank.signum.data.models.CatalogGroup
import pw.appbank.signum.data.models.CatalogInstallOffer
import pw.appbank.signum.data.models.CatalogSection
import pw.appbank.signum.data.models.CatalogVersion
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.data.models.InstalledApp
import pw.appbank.signum.data.models.JobStatus
import pw.appbank.signum.data.models.PurchaseHistoryApp
import pw.appbank.signum.data.models.HISTORY_SOURCE_LIBRARY
import pw.appbank.signum.data.models.HISTORY_SOURCE_REPORTPROBLEM
import pw.appbank.signum.data.models.SignOptions
import com.appbank.signum.R
import androidx.annotation.StringRes
import pw.appbank.signum.data.apple.IpatoolNativeEngine
import pw.appbank.signum.data.apple.IpatoolOutput

data class StoreAction(
    val target: String,
    val title: String,
    val download: Boolean,
    val accounts: List<String>,
    val inStore: Boolean = true,
    val version: String? = null,
    val externalVersionId: String? = null,
    val selected: Set<String> = emptySet(),
    val confirming: Boolean = false,
    val started: Boolean = false,
    val results: Map<String, String> = emptyMap(),
) {
    val running get() = started && results.size < selected.size
}

data class UiState(
    val settings: AppSettings = AppSettings(),
    val catalog: List<CatalogApp> = emptyList(),
    val groups: List<CatalogGroup> = emptyList(),
    val banners: List<CatalogBanner> = emptyList(),
    val catalogLoading: Boolean = false,
    val catalogError: String = "",
    val search: String = "",
    /** Где искать: `catalog` — каталог Signum (в памяти), `store` — App Store (AppMagic + iTunes). */
    val catalogScope: String = "catalog",
    val storeHits: List<AppStoreSearchHit> = emptyList(),
    val storeSearching: Boolean = false,
    val storeSearchError: String = "",
    val storeAction: StoreAction? = null,
    val groupFilter: String = "all",
    val offer: CatalogInstallOffer? = null,
    val offerLoading: Boolean = false,
    val offerError: String = "",
    val versions: List<AppStoreVersion> = emptyList(),
    val versionsLoading: Boolean = false,
    val versionsError: String = "",
    val versionsSearch: String = "",
    val versionsVisibleCount: Int = 12,
    val versionsExpanded: Boolean = false,
    val chosenVersion: AppStoreVersion? = null,
    val versionFitBusy: Boolean = false,
    val selectMode: Boolean = false,
    val selectedAppIds: Set<String> = emptySet(),
    val bulkBusy: Boolean = false,
    val regionNotice: String = "",
    val regionCode: String = "",
    val regionName: String = "",
    val regionBusy: Boolean = false,
    val regionMessage: String = "",
    val regionPendingRestore: Boolean = false,
    val restoreScan: AccountRestoreScan? = null,
    val restoreOpen: Boolean = false,
    val restoreLoading: Boolean = false,
    val restoreSearch: String = "",
    val restoreVisibleCount: Int = 12,
    val restoreScans: Map<String, AccountRestoreScan> = emptyMap(),
    val bankAltOpen: Boolean = false,
    val auth: AuthStatus = AuthStatus(false),
    val accountRequests: Int = 0,
    val loginEmail: String = "",
    val loginPassword: String = "",
    val loginCode: String = "",
    val loginStep: String = "credentials",
    val loginBusy: Boolean = false,
    val loginMessage: String = "",
    val history: List<PurchaseHistoryApp> = emptyList(),
    val historySearch: String = "",
    val historyLoading: Boolean = false,
    val historyNeeds2fa: Boolean = false,
    val history2fa: String = "",
    val historyMessage: String = "",
    val historySelected: Set<String> = emptySet(),
    val historyBusy: Boolean = false,
    /** `reportproblem` или `library` (без кода, список может быть неполным). */
    val historySource: String = HISTORY_SOURCE_REPORTPROBLEM,
    val historyLibraryLoading: Boolean = false,
    val devices: List<DeviceInfo> = emptyList(),
    val selectedDevice: DeviceInfo? = null,
    val installed: List<InstalledApp> = emptyList(),
    /** Открытая карточка TestFlight-приложения; null — карточка закрыта. */
    val testFlightApp: CatalogApp? = null,
    val testFlightUrl: String = "",
    val deviceMessage: String = "",
    // Альтернативный способ: шаг потока — phone, code, done.
    val bankAltStep: String = "phone",
    val bankAltPhone: String = "",
    val bankAltCode: String = "",
    val bankAltBusy: Boolean = false,
    val bankAltMessage: String = "",
    val bankAltLogin: String = "",
    val bankAltPassword: String = "",
    val bankAltLink: String = "",
    val devHits: List<StoreDeveloper> = emptyList(),
    val openedDeveloper: StoreDeveloper? = null,
    val developerApps: List<AppStoreSearchHit> = emptyList(),
    val developerLoading: Boolean = false,
    val developerError: String = "",
    /** Отмеченные для пакетной загрузки приложения разработчика (App Store ID). */
    val developerPicked: Set<String> = emptySet(),
    val developerBatchBusy: Boolean = false,
    /** Поиск разработчиков идёт параллельно поиску приложений — свой флаг. */
    val devSearching: Boolean = false,
    /** Сборки, для которых ещё выясняем минимальную iOS (рисуем «iOS…»). */
    val versionsIosPending: Set<String> = emptySet(),
    val ota: OtaUpdateInfo? = null,
    val otaBusy: Boolean = false,
    val otaPercent: Float = 0f,
    val otaMessage: String = "",
    val otaFile: String = "",
    val diagRecording: Boolean = false,
    val diagAuto: Boolean = true,
    val diagBusy: Boolean = false,
    val diagMessage: String = "",
    val devicesLoading: Boolean = false,
    val wifiSyncBusy: Boolean = false,
    val signPath: String = "",
    val signOptions: SignOptions = SignOptions(),
    val signMessage: String = "",
    // ── Экраны аккаунта, устройств, файла и настроек ──
    /** Сведения о выбранном IPA: имя, bundle id, версия, минимальная iOS. */
    val signMeta: pw.appbank.signum.data.models.IpaMetadata? = null,
    val signBusy: Boolean = false,
    val historyHasMore: Boolean = false,
    val historyNextBatchId: String? = null,
    val historyLoadingMore: Boolean = false,
    /** Форма входа поверх уже вошедшего аккаунта: «Добавить Apple ID» и «Войти снова». */
    val addingAccount: Boolean = false,
    val installedLoading: Boolean = false,
    val otaChecking: Boolean = false,
    val otaCheckMessage: String = "",
    val cacheBytes: Long = -1L,
    /** Окно с QR активации: из карточки приложения или сразу после установки. */
    val activation: ActivationView? = null,
    /** Открыт выбор способа установки (USB / Wi-Fi сервер). */
    val installMethodOpen: Boolean = false,
    /** Сервер не принимает эту версию Signum — экран закрыт окном обновления. */
    val clientOutdated: pw.appbank.signum.data.api.ClientOutdated? = null,
) {
    val accountBusy: Boolean get() = accountOperationBusy || addingAccount || loginStep == "two_factor"
    val accountOperationBusy: Boolean get() = accountRequests > 0 || loginBusy ||
        historyLoading || historyLoadingMore || historyLibraryLoading || historyBusy || storeAction != null ||
        regionBusy || regionPendingRestore || bulkBusy || developerBatchBusy || bankAltBusy || signBusy ||
        offerLoading || offer != null || restoreLoading || installMethodOpen
}

/** QR активации, готовый к показу: живые коды tb.php уже подставлены. */
data class ActivationView(
    val appTitle: String,
    val source: pw.appbank.signum.data.models.AppActivation,
    val items: List<ActivationItemView>,
    val loading: Boolean = false,
    val error: String = "",
)

data class ActivationItemView(
    val item: pw.appbank.signum.data.models.AppActivationItem,
    val payload: String,
    val hint: String,
    /** Когда код перестанет действовать (мс), если сервер дал срок. */
    val expiresAt: Long? = null,
) {
    val inApp: Boolean get() = item.mode == "in_app_scan"
    val live: Boolean get() = !item.tb_id.isNullOrBlank()
}

class SignumViewModel(val engine: SignumEngine) : ViewModel() {
    /**
     * Текст из strings.xml. Состояние экрана хранит готовые строки (сообщения,
     * подсказки), поэтому берём их через контекст приложения, а не UiText.
     */
    private fun str(@StringRes id: Int, vararg args: Any?): String = engine.str(id, *args)

    // Активации, которые ждут завершения установки. Объявлено ДО init: init
    // запускает showActivationAfterInstall(), и на Dispatchers.Main.immediate
    // тело корутины выполняется синхронно — поле к этому моменту уже должно
    // существовать, иначе NPE и мгновенный вылет при запуске (так падал 1.2.3).
    private val pendingActivations = java.util.concurrent.ConcurrentHashMap<String, Pair<String, pw.appbank.signum.data.models.AppActivation>>()

    private val _state = MutableStateFlow(
        // Запись переживает перезапуск приложения, поэтому её состояние берём
        // у самого журнала, а не считаем выключенным по умолчанию.
        UiState(
            settings = engine.settingsFlow.value,
            diagRecording = DiagLog.isActive(),
            diagAuto = DiagLog.autoEnabled(),
        ),
    )
    val state: StateFlow<UiState> = _state

    // Сетевой запрос может продолжаться после закрытия карточки.
    private suspend fun <T> accountRequest(block: suspend () -> T): T {
        _state.update { it.copy(accountRequests = it.accountRequests + 1) }
        return try {
            block()
        } finally {
            _state.update { it.copy(accountRequests = it.accountRequests - 1) }
        }
    }

    private fun launchAccountRequest(block: suspend () -> Unit) = viewModelScope.launch { accountRequest(block) }

    private var catalogJob: Job? = null
    private var loginJob: Job? = null
    private var historyJob: Job? = null
    private var versionFitJob: Job? = null
    private var regionRecoveryJob: Job? = null
    private var versionsJob: Job? = null
    private var restoreJob: Job? = null

    init {
        refreshAuth()
        loadCatalog()
        engine.devices.onUsbChange = { refreshDevices() }
        viewModelScope.launch {
            engine.settingsFlow.collect { s -> _state.update { it.copy(settings = s) } }
        }
        checkOta()
        recoverRegionAfterCrash()
        restoreRegionWhenQueueIdle()
        watchClientOutdated()
        showActivationAfterInstall()
    }

    // ── Устаревший клиент ──────────────────────────────────────────────

    private fun watchClientOutdated() {
        viewModelScope.launch {
            pw.appbank.signum.data.api.SignumApi.clientOutdated.collect { info ->
                if (info != null) _state.update { it.copy(clientOutdated = info) }
            }
        }
    }

    // ── Активация после установки ──────────────────────────────────────
    //
    // Некоторым банкам после установки нужна активация по QR. Как на ПК:
    // если у выбранной версии есть свой QR, показываем его, как только дело
    // в очереди завершилось.

    // Активации, которые ждут завершения установки — см. объявление в начале класса.
    private fun showActivationAfterInstall() {
        viewModelScope.launch {
            engine.jobs.jobsFlow.collect { jobs ->
                if (pendingActivations.isEmpty()) return@collect
                // Повтор использует тот же jobId. Убираем привязку только при очистке очереди.
                val retained = jobs.mapTo(HashSet()) { it.id }
                pendingActivations.keys.removeAll { it !in retained }
                for (job in jobs) {
                    when (job.status) {
                        JobStatus.done -> {
                            if (job.phase == "shared") continue
                            val (title, activation) = pendingActivations.remove(job.id) ?: continue
                            openActivation(title, activation, force = true)
                        }
                        else -> Unit
                    }
                }
            }
        }
    }

    /** Активация из карточки каталога, без пустых пунктов. */
    fun activationFor(appId: String?): pw.appbank.signum.data.models.AppActivation? {
        if (appId.isNullOrBlank()) return null
        val raw = _state.value.catalog.firstOrNull { it.id == appId }?.activation ?: return null
        if (raw.enabled == false) return null
        val items = raw.items.filter {
            !it.qr_payload.isNullOrBlank() || !it.url.isNullOrBlank() || !it.tb_id.isNullOrBlank()
        }
        return if (items.isEmpty()) null else raw.copy(items = items)
    }

    /** Пункт активации именно для ставящейся версии: по App Store ID, bundle ID или названию. */
    private fun activationForInstalled(
        full: pw.appbank.signum.data.models.AppActivation,
        appStoreId: String?,
        bundleId: String?,
        title: String?,
    ): pw.appbank.signum.data.models.AppActivation? {
        val store = appStoreId?.trim().orEmpty()
        val bundle = bundleId?.trim().orEmpty()
        val name = title?.trim()?.lowercase().orEmpty()
        val item = full.items.firstOrNull { store.isNotEmpty() && it.app_store_id?.trim() == store }
            ?: full.items.firstOrNull { bundle.isNotEmpty() && bundle != "NONE" && it.bundle_id?.trim() == bundle }
            ?: full.items.firstOrNull { name.isNotEmpty() && it.title.trim().lowercase() == name }
            ?: return null
        return pw.appbank.signum.data.models.AppActivation(
            enabled = true,
            provider = full.provider,
            title = full.title?.takeIf { it.isNotBlank() } ?: str(R.string.act_aktivatsiya_posle_ustanovki),
            message = item.hint?.takeIf { it.isNotBlank() } ?: full.message
                ?: str(R.string.vm_dlya_vhoda_v_bank),
            items = listOf(item),
        )
    }

    fun openActivation(appTitle: String, activation: pw.appbank.signum.data.models.AppActivation, force: Boolean = false) {
        _state.update {
            it.copy(
                activation = ActivationView(
                    appTitle = appTitle,
                    source = activation,
                    items = activation.items.map(::staticActivationItem),
                    loading = activation.items.any { item -> !item.tb_id.isNullOrBlank() },
                ),
            )
        }
        refreshActivation(force)
    }

    fun closeActivation() = _state.update { it.copy(activation = null) }

    private var activationRequest = 0

    /** Подставить живые коды tb.php. force — попросить у сервера новый код. */
    fun refreshActivation(force: Boolean) {
        val current = _state.value.activation ?: return
        if (current.source.items.none { !it.tb_id.isNullOrBlank() }) return
        val request = ++activationRequest
        _state.update { st -> st.copy(activation = st.activation?.copy(loading = true, error = "")) }
        viewModelScope.launch {
            val items = coroutineScope {
                current.source.items.map { item ->
                    async {
                        val tb = item.tb_id?.trim().orEmpty()
                        if (tb.isEmpty()) return@async staticActivationItem(item)
                        suspendRunCatching { engine.fetchTbActivation(tb, force) }.fold(
                            { live ->
                                ActivationItemView(
                                    item = item,
                                    payload = live.payload,
                                    hint = item.hint?.takeIf { it.isNotBlank() } ?: live.hint?.takeIf { it.isNotBlank() }
                                        ?: str(R.string.vm_otskaniruyte_qr_kameroy_iphone),
                                    // Без срока (0) код считаем бессрочным, иначе окно обновляло бы его без конца.
                                    expiresAt = if (live.expiresInSec > 0) System.currentTimeMillis() + live.expiresInSec * 1000L else null,
                                )
                            },
                            { e ->
                                val base = staticActivationItem(item)
                                base.copy(
                                    payload = if (force) "" else base.payload,
                                    hint = str(R.string.vm_ne_udalos_sgenerirovat_qr) + Errors.localize(e.message ?: str(R.string.vm_oshibka_seti)),
                                )
                            },
                        )
                    }
                }.awaitAll()
            }
            if (request != activationRequest) return@launch
            _state.update { st ->
                val view = st.activation ?: return@update st
                if (view.source != current.source) return@update st
                st.copy(activation = view.copy(items = items, loading = false))
            }
        }
    }

    private fun staticActivationItem(item: pw.appbank.signum.data.models.AppActivationItem): ActivationItemView {
        val payload = (item.qr_payload ?: item.url ?: "").trim()
        val hint = item.hint?.trim()?.takeIf { it.isNotEmpty() } ?: if (item.mode == "in_app_scan") {
            str(R.string.vm_otkroyte_prilozhenie_i_otskaniruyte)
        } else {
            str(R.string.vm_otskaniruyte_qr_kameroy_iphone_2)
        }
        return ActivationItemView(item = item, payload = payload, hint = hint)
    }

    /**
     * Возвращает страну обратно, как только очередь опустела.
     *
     * Установка идёт асинхронно, поэтому вернуть страну сразу после постановки
     * в очередь нельзя — файл ещё не скачан. Ждём, пока не останется активных
     * дел, и только тогда переезжаем назад.
     */
    private fun restoreRegionWhenQueueIdle() {
        viewModelScope.launch {
            engine.jobs.jobsFlow.collect { jobs ->
                val busy = jobs.any { it.status == JobStatus.queued || it.status == JobStatus.running }
                if (busy || !_state.value.regionPendingRestore) return@collect
                val email = engine.settings.activeEmail() ?: return@collect
                val status = coroutineScope {
                    async(Dispatchers.IO) {
                        suspendRunCatching { engine.region.restoreOriginal(email) }.getOrNull()
                    }.await()
                }
                _state.update {
                    it.copy(
                        regionPendingRestore = engine.region.pendingRestore(email) != null,
                        regionCode = status?.code ?: it.regionCode,
                        regionName = status?.name ?: it.regionName,
                        regionNotice = status?.let { s -> str(R.string.vm_strana_magazina_vozvraschena, s.name) }
                            ?: it.regionNotice,
                    )
                }
            }
        }
    }

    /**
     * Смена страны магазина могла оборваться: Android легко убивает процесс в
     * фоне, и тогда человек остаётся с аккаунтом в чужой стране, ничего об
     * этом не зная. Проверяем при каждом запуске и возвращаем исходную.
     */
    private fun recoverRegionAfterCrash() {
        regionRecoveryJob?.cancel()
        regionRecoveryJob = launchAccountRequest {
            val notes = coroutineScope {
                async(Dispatchers.IO) {
                    suspendRunCatching { engine.region.recoverInterruptedRegionChange() }
                        .getOrDefault(emptyList())
                }.await()
            }
            if (notes.isNotEmpty()) {
                _state.update { it.copy(regionNotice = notes.joinToString("\n\n")) }
            }
        }
    }

    fun dismissRegionNotice() = _state.update { it.copy(regionNotice = "") }

    override fun onCleared() {
        engine.devices.onUsbChange = null
        loginJob?.cancel()
        historyJob?.cancel()
        regionRecoveryJob?.cancel()
        versionsJob?.cancel()
        restoreJob?.cancel()
        engine.native.cancelPendingLogin()
        super.onCleared()
    }

    fun loadCatalog() {
        if (catalogJob?.isActive == true) return
        catalogJob = viewModelScope.launch {
            _state.update { it.copy(catalogLoading = true, catalogError = "") }
            if (_state.value.catalog.isEmpty()) {
                engine.cachedCatalog()?.let { feed ->
                    _state.update { it.copy(catalog = feed.apps, groups = feed.groups, banners = feed.banners, catalogLoading = false) }
                }
            }
            suspendRunCatching { engine.fetchCatalog() }
                .onSuccess { (feed, offline) ->
                    _state.update {
                        it.copy(
                            catalog = feed.apps,
                            groups = feed.groups,
                            banners = feed.banners,
                            catalogLoading = false,
                            catalogError = if (offline) str(R.string.vm_catalog_offline) else "",
                        )
                    }
                }
                .onFailure { e ->
                    _state.update { it.copy(catalogLoading = false, catalogError = Errors.localize(e.message ?: "")) }
                }
        }
    }

    /**
     * Задача поиска по App Store. Держим её, чтобы отменять предыдущую:
     * иначе каждое нажатие клавиши оставляло висеть свой запрос, и на слово
     * из восьми букв уходило восемь обращений к Apple, чьи ответы приходили
     * вразнобой.
     */
    private var searchJob: Job? = null

    fun setSearch(q: String) {
        val storeScope = q.trim().length >= 2
        searchJob?.cancel()
        _state.update {
            it.copy(
                search = q,
                storeHits = emptyList(),
                devHits = emptyList(),
                storeSearchError = "",
                storeSearching = storeScope,
                devSearching = storeScope,
            )
        }
        if (!storeScope) return
        searchJob = viewModelScope.launch {
            // Пауза после последнего нажатия: пока человек печатает, в сеть
            // не ходим вовсе.
            delay(300)
            // Разработчиков ищем тем же вводом и параллельно, как на ПК:
            // приложения показываем выше, студии — ниже, и если студий не
            // нашлось, раздела просто нет.
            launch {
                val devs = if (StoreSearch.directId(q) != null) emptyList() else try {
                    StoreSearch.searchDevelopers(q)
                } catch (e: kotlinx.coroutines.CancellationException) {
                    throw e
                } catch (_: Exception) {
                    emptyList()
                }
                if (_state.value.search == q) _state.update { it.copy(devHits = devs, devSearching = false) }
            }
            val hits = try {
                StoreSearch.searchApps(q, ownedOnAccount = ::ownedOnActiveAccount)
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                if (_state.value.search == q) {
                    _state.update {
                        it.copy(
                            storeSearching = false,
                            storeSearchError = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_vypolnit_poisk)),
                        )
                    }
                }
                return@launch
            }
            if (_state.value.search != q) return@launch
            _state.update { it.copy(storeHits = hits, storeSearching = false) }
            val withIcons = suspendRunCatching { StoreSearch.fillIosIcons(hits) }.getOrNull() ?: return@launch
            if (withIcons !== hits && _state.value.search == q) _state.update { it.copy(storeHits = withIcons) }
        }
    }

    /**
     * Есть ли номер приложения в покупках текущего Apple ID. Спрашиваем, только
     * когда введён номер, которого не знает ни один магазин: приложение могли
     * снять с продажи, а в покупках оно осталось.
     */
    private suspend fun ownedOnActiveAccount(adamId: String): Boolean {
        val owner = engine.settings.activeEmail() ?: return false
        val owned = accountRequest { suspendRunCatching { engine.listVersionIds(adamId).isNotEmpty() }.getOrDefault(false) }
        return owned && engine.settings.activeEmail() == owner
    }

    /** Открыть разработчика и показать всё, что у него есть в магазине. */
    fun openDeveloper(dev: StoreDeveloper) {
        _state.update {
            it.copy(
                openedDeveloper = dev,
                developerApps = emptyList(),
                developerLoading = true,
                developerError = "",
                developerPicked = emptySet(),
            )
        }
        viewModelScope.launch {
            val result = suspendRunCatching { StoreSearch.developerApps(dev.artistId) }
            if (_state.value.openedDeveloper?.artistId != dev.artistId) return@launch
            _state.update {
                it.copy(
                    developerApps = result.getOrDefault(emptyList()),
                    developerLoading = false,
                    developerError = result.exceptionOrNull()
                        ?.let { e -> Errors.localize(e.message ?: str(R.string.vm_ne_udalos_zagruzit_prilozheniya)) }
                        .orEmpty(),
                )
            }
        }
    }

    fun closeDeveloper() = _state.update {
        it.copy(
            openedDeveloper = null,
            developerApps = emptyList(),
            developerLoading = false,
            developerError = "",
            developerPicked = emptySet(),
        )
    }

    fun toggleDeveloperPick(adamId: String) = _state.update { state ->
        val next = state.developerPicked.toMutableSet()
        if (!next.remove(adamId)) next.add(adamId)
        state.copy(developerPicked = next)
    }

    /** «Выбрать все» / «Снять все». */
    fun toggleDeveloperPickAll() = _state.update { state ->
        val all = state.developerApps.mapTo(HashSet()) { it.adamId }
        state.copy(developerPicked = if (state.developerPicked.size == all.size) emptySet() else all)
    }

    /**
     * Скачать отмеченные приложения разработчика разом.
     *
     * Ставим по одному и не прерываемся на ошибке: если одно не встало в
     * очередь, остальные всё равно должны уехать — иначе непонятно, что
     * скачалось, а что нет.
     */
    fun queueDeveloperPicked(onDone: () -> Unit) {
        val state = _state.value
        if (state.developerPicked.isEmpty() || state.developerBatchBusy) return
        if (!_state.value.auth.authenticated) {
            _state.update { it.copy(developerError = str(R.string.vm_snachala_voydite_v_apple)) }
            return
        }
        val chosen = state.developerApps.filter { it.adamId in state.developerPicked }
        DiagLog.note("ui", "нажал «Скачать отмеченные» — ${chosen.size} шт · ${state.openedDeveloper?.name.orEmpty()}")
        _state.update { it.copy(developerBatchBusy = true, developerError = "") }
        val failed = mutableListOf<String>()
        for (hit in chosen) {
            runCatching {
                engine.enqueueInstall(
                    title = hit.name,
                    adamId = hit.adamId,
                    bundleId = hit.bundleId,
                    inStore = !hit.removedFromStore,
                    alreadyOwned = hit.removedFromStore,
                    version = null,
                    externalVersionId = null,
                    install = false,
                )
            }.onFailure { failed += hit.name }
        }
        if (failed.size == chosen.size) {
            _state.update {
                it.copy(developerBatchBusy = false, developerError = str(R.string.vm_ne_udalos_postavit_v))
            }
            return
        }
        _state.update {
            it.copy(
                developerBatchBusy = false,
                developerPicked = emptySet(),
                developerError = if (failed.isEmpty()) "" else
                    str(R.string.vm_ne_udalos_postavit_v_2, failed.joinToString(", ")),
            )
        }
        if (failed.isEmpty()) {
            closeDeveloper()
            onDone()
        }
    }

    fun setGroup(id: String) = _state.update { it.copy(groupFilter = id) }

    fun visibleApps(): List<CatalogApp> {
        val s = _state.value
        val byGroup = if (s.groupFilter == "all") s.catalog else s.catalog.filter { (it.category ?: "app") == s.groupFilter }
        return CatalogSearch.search(byGroup, s.search)
    }

    fun deviceIos(): String? = _state.value.selectedDevice?.productVersion

    fun catalogSections(): List<CatalogSection>? {
        val s = _state.value
        if (s.groupFilter != "all" || s.search.isNotBlank()) return null
        return CatalogResolve.sections(s.catalog, s.groups)
    }

    fun closeTestFlight() {
        _state.update { it.copy(testFlightApp = null, testFlightUrl = "") }
    }

    /** Подбор версии для открытого приложения — держим, чтобы его можно было отменить. */
    private var offerJob: Job? = null

    /**
     * «Открываем приложение…» можно закрыть: раньше окно загрузки не
     * закрывалось ничем, и при медленной сети человек ждал без выхода.
     */
    fun cancelOpenOffer() {
        offerJob?.cancel()
        offerJob = null
        _state.update { it.copy(offerLoading = false) }
    }

    fun openOffer(app: CatalogApp) {
        DiagLog.note("ui", "открыл приложение — ${app.title} · ${app.id}")
        // TestFlight-приложение нечего разрешать в версии и нечего покупать:
        // ставит его сам iPhone по приглашению. Ветка стоит здесь, а не в
        // карточках каталога, — через openOffer проходят все три места,
        // откуда открывают приложение.
        val invite = app.testflight?.url?.trim().orEmpty()
        if (invite.isNotEmpty()) {
            _state.update { it.copy(testFlightApp = app, testFlightUrl = invite) }
            return
        }
        offerJob?.cancel()
        offerJob = launchAccountRequest {
            _state.update {
                it.copy(
                    offerLoading = true,
                    offerError = "",
                    offer = null,
                    versions = emptyList(),
                    versionsLoading = false,
                    versionsError = "",
                    versionsSearch = "",
                    versionsVisibleCount = 12,
                    chosenVersion = null,
                    restoreOpen = false,
                    restoreSearch = "",
                    restoreVisibleCount = 12,
                    bankAltOpen = false,
                )
            }
            val deviceIos = _state.value.selectedDevice?.productVersion
            suspendRunCatching { engine.resolveCatalogInstall(app, deviceIos) }
                .onSuccess { offer ->
                    _state.update {
                        it.copy(
                            offer = offer,
                            offerLoading = false,
                        )
                    }
                    loadStoreVersions(offer.appStoreId, force = false)
                    probeRestore(offer, force = false)
                }
                .onFailure { e ->
                    // Отмена («Отмена» в окне загрузки) сюда не попадает — её пробрасывает
                    // suspendRunCatching, иначе открывалось бы окно ошибки «Не удалось подобрать версию».
                    _state.update {
                        it.copy(offerLoading = false, offerError = Errors.localize(e.message ?: ""))
                    }
                }
        }
    }

    fun chooseOfferDownload(): Boolean {
        val state = _state.value
        val offer = state.offer ?: return false
        val id = CatalogResolve.storeTarget(offer.appStoreId, offer.bundleId) ?: return false
        val accounts = state.auth.accounts.filter { it.sessionSaved }.map { it.email }
        val active = state.auth.email
        if (accounts.size < 2 || active !in accounts) return false
        _state.update { it.copy(storeAction = StoreAction(id, offer.appTitle, true, accounts,
            inStore = offer.inStore,
            version = state.chosenVersion?.version ?: offer.version,
            externalVersionId = state.chosenVersion?.externalVersionId,
            selected = setOfNotNull(active))) }
        return true
    }

    fun openStoreAction(target: String, title: String, download: Boolean) {
        if (_state.value.storeAction != null || StoreSearch.directId(target) != target) return
        val accounts = _state.value.auth.accounts.filter { it.sessionSaved }.map { it.email }
        _state.update { it.copy(storeAction = StoreAction(target, title, download, accounts)) }
    }

    fun editStoreAction(action: StoreAction?) = _state.update {
        if (it.storeAction?.running == true) it else it.copy(storeAction = action)
    }

    fun submitStoreAction(): Boolean {
        val action = _state.value.storeAction ?: return false
        if (!action.confirming || action.started || action.selected.isEmpty() ||
            !action.accounts.containsAll(action.selected)) return false
        if (action.download) {
            val email = action.selected.singleOrNull() ?: return false
            val numeric = StoreSearch.isAdamId(action.target)
            engine.jobs.enqueueCatalog(
                title = action.title, adamId = action.target.takeIf { numeric },
                bundleId = action.target.takeUnless { numeric }, inStore = action.inStore, alreadyOwned = !action.inStore,
                version = action.version, externalVersionId = action.externalVersionId, install = false, directOwner = email,
            )
            editStoreAction(null)
            if (_state.value.offer != null) closeOffer()
            return true
        }
        editStoreAction(action.copy(started = true))
        viewModelScope.launch {
            for (email in action.accounts.filter { it in action.selected }) {
                val result = suspendRunCatching {
                    withContext(Dispatchers.IO) { engine.native.purchase(email, action.target) }
                }.fold(
                    onSuccess = { if (it == IpatoolNativeEngine.Purchase.OWNED) "Уже куплено" else "Куплено" },
                    onFailure = {
                        when ((it as? IpatoolOutput.IpatoolException)?.kind) {
                            IpatoolOutput.Kind.PAID_APP -> "Платное приложение"
                            IpatoolOutput.Kind.SESSION_EXPIRED, IpatoolOutput.Kind.NOT_LOGGED_IN -> "Войдите заново"
                            IpatoolOutput.Kind.NETWORK, IpatoolOutput.Kind.TIMEOUT -> "Проверьте сеть"
                            IpatoolOutput.Kind.RATE_LIMITED -> "Лимит запросов Apple. Повторите позже"
                            IpatoolOutput.Kind.SERVER_ERROR -> "Сервис Apple временно недоступен"
                            else -> "Покупка не подтверждена"
                        }
                    },
                )
                _state.update { state ->
                    val current = state.storeAction ?: return@update state
                    state.copy(storeAction = current.copy(results = current.results + (email to result)))
                }
            }
        }
        return false
    }

    fun openStoreHit(hit: AppStoreSearchHit) {
        DiagLog.note("ui", "открыл результат App Store — ${hit.name} · ${hit.adamId}")
        val gone = hit.removedFromStore
        val offer = engine.resolveOffer(
            appId = "store:${hit.adamId}",
            title = hit.name,
            icon = hit.artwork,
            inStore = !gone && !hit.foundOnAccount,
            version = hit.version,
            minIos = hit.minIos,
            bundleId = hit.bundleId,
            storeId = hit.adamId,
            deviceIos = _state.value.selectedDevice?.productVersion,
        )
        // Тексты те же, что на ПК: человек должен сразу понимать, откуда
        // возьмётся приложение.
        val resolved = when {
            hit.foundOnAccount -> offer.copy(
                source = "restore",
                message = str(R.string.vm_prilozhenie_naydeno_v_pokupkah),
            )
            gone -> offer.copy(
                source = "restore",
                message = str(R.string.vm_etogo_prilozheniya_uzhe_net),
            )
            else -> offer
        }
        _state.update {
            it.copy(
                offer = resolved,
                offerError = "",
                versions = emptyList(),
                chosenVersion = null,
                versionsError = "",
                versionsSearch = "",
                versionsVisibleCount = 12,
                versionsIosPending = emptySet(),
                restoreOpen = false,
                bankAltOpen = false,
            )
        }
        loadStoreVersions(hit.adamId, force = false)
    }

    fun closeOffer() {
        ++storeVersionsRequest
        versionFitJob?.cancel()
        offerJob?.cancel()
        versionsJob?.cancel()
        restoreJob?.cancel()
        _state.update { it.copy(
            offer = null, offerError = "", offerLoading = false, bankAltOpen = false,
            restoreOpen = false, restoreLoading = false, versionsLoading = false, versionFitBusy = false,
            versions = emptyList(), chosenVersion = null, versionsIosPending = emptySet(), versionsExpanded = false,
        ) }
    }

    fun closeOfferError() = _state.update { it.copy(offerError = "") }

    fun chooseVersion(v: AppStoreVersion) = _state.update { it.copy(chosenVersion = v) }

    fun setVersionsExpanded(value: Boolean) = _state.update { it.copy(versionsExpanded = value) }

    fun setVersionsSearch(q: String) = _state.update {
        it.copy(versionsSearch = q, versionsVisibleCount = 12)
    }

    fun showMoreVersions() = _state.update { it.copy(versionsVisibleCount = it.versionsVisibleCount + 12) }

    /**
     * Ищет самую свежую сборку, которая запустится на подключённом iPhone.
     *
     * Перебирать все сборки подряд бессмысленно: минимальная iOS не убывает с
     * ростом версии, поэтому внизу работает деление пополам — у приложения с
     * сотнями сборок это около десятка проверок вместо всех.
     */
    fun pickVersionForDevice() {
        val adam = _state.value.offer?.appStoreId ?: return
        if (_state.value.versionFitBusy) return
        val deviceIos = _state.value.selectedDevice?.productVersion
        if (deviceIos.isNullOrBlank()) {
            _state.update { it.copy(versionsError = str(R.string.vm_podklyuchite_iphone_chtoby_podobrat)) }
            return
        }
        versionFitJob = launchAccountRequest {
            _state.update { it.copy(versionFitBusy = true, versionsError = "") }
            val fit = suspendRunCatching {
                runInterruptible(Dispatchers.IO) { engine.store.findVersionForDevice(adam, deviceIos) }
            }.getOrElse { e ->
                _state.update { it.copy(versionFitBusy = false, versionsError = Errors.localize(e.message.orEmpty())) }
                return@launchAccountRequest
            }
            if (_state.value.offer?.appStoreId != adam) {
                _state.update { it.copy(versionFitBusy = false) }
                return@launchAccountRequest
            }
            if (fit == null) {
                _state.update {
                    it.copy(
                        versionFitBusy = false,
                        versionsError = str(R.string.vm_ni_odna_versiya_iz, deviceIos),
                    )
                }
                return@launchAccountRequest
            }
            val picked = AppStoreVersion(
                version = fit.version,
                externalVersionId = fit.externalVersionId,
                isLatest = fit.isLatest,
                alreadyOwned = true,
                minIos = fit.minIos,
            )
            _state.update { state ->
                val merged = if (state.versions.any { it.externalVersionId == picked.externalVersionId }) {
                    state.versions.map { if (it.externalVersionId == picked.externalVersionId) picked else it }
                } else {
                    listOf(picked) + state.versions
                }
                state.copy(
                    versions = merged,
                    chosenVersion = picked,
                    versionsSearch = "",
                    versionFitBusy = false,
                )
            }
        }
    }

    /**
     * Что стоит на iPhone в версии старее каталожной.
     *
     * Обложки (`in_store == false`) сознательно пропускаем: их «версии» — это
     * разные приложения под одной карточкой, и предложить «обновиться» значит
     * подменить установленное чужим. Сверка идёт по данным, которые каталог уже
     * прислал, поэтому сеть здесь не нужна.
     */
    fun availableUpdates(): List<Pair<CatalogApp, InstalledApp>> {
        val installed = _state.value.installed.associateBy { it.bundleId }
        return _state.value.catalog.mapNotNull { app ->
            if (app.in_store != true) return@mapNotNull null
            val bundle = app.bundle_id?.trim().orEmpty()
            if (bundle.isEmpty()) return@mapNotNull null
            val have = installed[bundle] ?: return@mapNotNull null
            val remote = app.version?.trim().orEmpty()
            val current = have.version?.trim().orEmpty()
            if (remote.isEmpty() || current.isEmpty()) return@mapNotNull null
            if (CatalogResolve.compareIos(remote, current) <= 0) return@mapNotNull null
            app to have
        }
    }

    /** Ставит в очередь обновление одного приложения из каталога. */
    fun queueUpdate(app: CatalogApp, onDone: () -> Unit) {
        if (_state.value.bulkBusy) return
        withInstallMethod(true) {
            viewModelScope.launch {
                _state.update { it.copy(bulkBusy = true) }
                val ok = suspendRunCatching { queueCatalogApp(app) }.getOrDefault(false)
                _state.update {
                    it.copy(
                        bulkBusy = false,
                        catalogError = if (ok) "" else str(R.string.vm_ne_udalos_postavit_v_3, app.title),
                    )
                }
                if (ok) onDone()
            }
        }
    }

    fun queueAllUpdates(onDone: () -> Unit) {
        val apps = availableUpdates().map { it.first }
        if (apps.isEmpty() || _state.value.bulkBusy) return
        withInstallMethod(true) {
            viewModelScope.launch {
                _state.update { it.copy(bulkBusy = true) }
                var queued = 0
                for (app in apps) if (suspendRunCatching { queueCatalogApp(app) }.getOrDefault(false)) queued++
                _state.update { it.copy(bulkBusy = false) }
                if (queued > 0) onDone()
            }
        }
    }

    fun storeRegions(): List<pw.appbank.signum.data.region.StoreRegion> =
        runCatching { engine.region.regions() }.getOrDefault(emptyList())

    fun loadStoreRegion() {
        val email = engine.settings.activeEmail() ?: run {
            _state.update { it.copy(regionMessage = str(R.string.vm_snachala_voydite_v_apple_2)) }
            return
        }
        if (_state.value.regionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(regionBusy = true, regionMessage = "") }
            val status = coroutineScope {
                async(Dispatchers.IO) { suspendRunCatching { engine.region.currentRegion(email) } }.await()
            }
            _state.update {
                it.copy(
                    regionBusy = false,
                    regionCode = status.getOrNull()?.code.orEmpty(),
                    regionName = status.getOrNull()?.name.orEmpty(),
                    regionMessage = status.exceptionOrNull()?.message.orEmpty(),
                    regionPendingRestore = engine.region.pendingRestore(email) != null,
                )
            }
        }
    }

    /**
     * Меняет страну магазина.
     *
     * `temporary = true` пишет снимок исходной страны до переключения, чтобы её
     * можно было вернуть даже если приложение убьют посреди установки.
     */
    fun changeStoreRegion(iso3: String, temporary: Boolean = false) {
        val email = engine.settings.activeEmail() ?: run {
            _state.update { it.copy(regionMessage = str(R.string.vm_snachala_voydite_v_apple_2)) }
            return
        }
        if (_state.value.regionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(regionBusy = true, regionMessage = "") }
            val status = coroutineScope {
                async(Dispatchers.IO) {
                    suspendRunCatching {
                        if (temporary) engine.region.switchTemporarily(email, iso3)
                        else engine.region.switchTo(email, iso3)
                    }
                }.await()
            }
            _state.update {
                it.copy(
                    regionBusy = false,
                    regionCode = status.getOrNull()?.code ?: it.regionCode,
                    regionName = status.getOrNull()?.name ?: it.regionName,
                    regionMessage = status.exceptionOrNull()?.message
                        ?: status.getOrNull()?.message.orEmpty(),
                    regionPendingRestore = engine.region.pendingRestore(email) != null,
                )
            }
        }
    }

    fun restoreStoreRegion() {
        val email = engine.settings.activeEmail() ?: return
        if (_state.value.regionBusy) return
        viewModelScope.launch {
            _state.update { it.copy(regionBusy = true, regionMessage = "") }
            val status = coroutineScope {
                async(Dispatchers.IO) { suspendRunCatching { engine.region.restoreOriginal(email) } }.await()
            }
            _state.update {
                it.copy(
                    regionBusy = false,
                    regionCode = status.getOrNull()?.code ?: it.regionCode,
                    regionName = status.getOrNull()?.name ?: it.regionName,
                    regionMessage = status.exceptionOrNull()?.message.orEmpty(),
                    regionPendingRestore = engine.region.pendingRestore(email) != null,
                )
            }
        }
    }

    fun toggleFavorite(appId: String) = engine.toggleFavorite(appId)

    fun setSelectMode(on: Boolean) = _state.update {
        it.copy(selectMode = on, selectedAppIds = if (on) it.selectedAppIds else emptySet())
    }

    fun toggleSelected(appId: String) = _state.update { state ->
        val next = state.selectedAppIds.toMutableSet()
        if (!next.remove(appId)) next.add(appId)
        state.copy(selectedAppIds = next)
    }

    /**
     * Ставит в очередь всё отмеченное разом.
     *
     * Каждое приложение всё равно надо разобрать так же, как при открытии
     * карточки, поэтому идём по одному, а не пачкой: зато то, что не удалось,
     * возвращаем текстом, а не роняем молча всю операцию.
     */
    fun installSelected(onDone: () -> Unit) {
        val ids = _state.value.selectedAppIds.toList()
        if (ids.isEmpty() || _state.value.bulkBusy) return
        if (!_state.value.auth.authenticated) {
            _state.update { it.copy(catalogError = str(R.string.vm_snachala_voydite_v_apple)) }
            return
        }
        withInstallMethod(true) {
            viewModelScope.launch {
                _state.update { it.copy(bulkBusy = true, catalogError = "") }
                var queued = 0
                val failed = mutableListOf<String>()
                val remaining = ids.toMutableSet()
                for (appId in ids) {
                    val app = _state.value.catalog.firstOrNull { it.id == appId } ?: continue
                    val ok = suspendRunCatching { queueCatalogApp(app) }.getOrDefault(false)
                    if (ok) {
                        queued++
                        remaining.remove(appId)
                    } else failed += app.title
                }
                _state.update {
                    it.copy(
                        bulkBusy = false,
                        selectMode = remaining.isNotEmpty(),
                        selectedAppIds = remaining,
                        catalogError = when {
                            failed.isEmpty() -> ""
                            queued == 0 -> str(R.string.vm_ne_udalos_postavit_v_3, failed.joinToString(", "))
                            else -> str(R.string.vm_postavleno_ne_poluchilos, queued, failed.joinToString(", "))
                        },
                    )
                }
                if (queued > 0) onDone()
            }
        }
    }

    private suspend fun queueCatalogApp(app: CatalogApp): Boolean {
        val deviceIos = _state.value.selectedDevice?.productVersion
        val offer = suspendRunCatching { engine.resolveCatalogInstall(app, deviceIos) }.getOrNull() ?: return false
        val target = CatalogResolve.storeTarget(offer.appStoreId, offer.bundleId) ?: return false
        engine.enqueueInstall(
            title = offer.title,
            adamId = target.takeIf(StoreSearch::isAdamId),
            bundleId = offer.bundleId,
            inStore = offer.inStore,
            alreadyOwned = !offer.inStore,
            version = offer.version,
            externalVersionId = null,
            install = true,
        )
        return true
    }

    fun refreshStoreVersions() {
        val adam = _state.value.offer?.appStoreId ?: return
        loadStoreVersions(adam, force = true)
    }

    fun openRestoreVersions() {
        val offer = _state.value.offer ?: return
        val cached = _state.value.restoreScans[offer.appId]
        if (cached != null) {
            _state.update { it.copy(restoreOpen = true, restoreScan = cached, restoreSearch = "", restoreVisibleCount = 12) }
            return
        }
        _state.update { it.copy(restoreOpen = true, restoreSearch = "", restoreVisibleCount = 12) }
        probeRestore(offer, force = false)
    }

    fun closeRestoreVersions() = _state.update { it.copy(restoreOpen = false) }

    fun setRestoreSearch(q: String) = _state.update {
        it.copy(restoreSearch = q, restoreVisibleCount = 12)
    }

    fun showMoreRestore() = _state.update { it.copy(restoreVisibleCount = it.restoreVisibleCount + 12) }

    fun refreshRestoreVersions() {
        val offer = _state.value.offer ?: return
        probeRestore(offer, force = true)
    }

    fun chooseRestoreItem(item: AccountRestoreVersion) {
        val offer = _state.value.offer ?: return
        val deviceIos = _state.value.selectedDevice?.productVersion
        val next = CatalogResolve.applyRestoreItem(offer, item, deviceIos)
        _state.update {
            it.copy(
                offer = next,
                restoreOpen = false,
                versions = emptyList(),
                chosenVersion = null,
                versionsError = "",
                versionsSearch = "",
                versionsVisibleCount = 12,
                offerError = "",
            )
        }
        loadStoreVersions(item.appStoreId, force = false)
        probeRestore(next, force = false)
    }

    /**
     * Альтернативный способ — временный Apple ID банка.
     *
     * Раньше кнопка открывала окно «сейчас этот способ недоступен». Теперь за
     * ней тот же поток, что и на ПК: телефон → код из SMS → логин и пароль.
     */
    private var bankSession: BankOtp.Session? = null

    fun openBankAlt() = _state.update {
        it.copy(
            bankAltOpen = true,
            bankAltStep = "phone",
            bankAltCode = "",
            bankAltMessage = "",
            bankAltLogin = "",
            bankAltPassword = "",
            bankAltLink = "",
        )
    }

    fun closeBankAlt() = _state.update { it.copy(bankAltOpen = false) }

    fun setBankAltPhone(v: String) = _state.update { it.copy(bankAltPhone = v) }
    fun setBankAltCode(v: String) = _state.update { it.copy(bankAltCode = v) }

    fun bankAltSendSms(bankKey: String) {
        if (_state.value.bankAltBusy) return
        _state.update { it.copy(bankAltBusy = true, bankAltMessage = str(R.string.vm_otpravlyaem_sms)) }
        viewModelScope.launch {
            suspendRunCatching { engine.bankSendSms(bankKey, _state.value.bankAltPhone) }
                .onSuccess { (session, msg) ->
                    bankSession = session
                    _state.update {
                        it.copy(bankAltBusy = false, bankAltStep = "code", bankAltMessage = msg)
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(bankAltBusy = false, bankAltMessage = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_otpravit_sms)))
                    }
                }
        }
    }

    fun bankAltConfirm() {
        val session = bankSession ?: return
        if (_state.value.bankAltBusy) return
        _state.update { it.copy(bankAltBusy = true, bankAltMessage = str(R.string.vm_proveryaem_kod)) }
        viewModelScope.launch {
            suspendRunCatching {
                engine.bankValidate(session, _state.value.bankAltCode)
                engine.bankCredentials(session)
            }
                .onSuccess { creds ->
                    _state.update {
                        it.copy(
                            bankAltBusy = false,
                            bankAltStep = "done",
                            bankAltLogin = creds.login,
                            bankAltPassword = creds.password,
                            bankAltLink = creds.link.orEmpty(),
                            bankAltMessage = str(R.string.vm_eta_uchetnaya_zapis_zhivet),
                        )
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(bankAltBusy = false, bankAltMessage = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_poluchit_uchetnuyu)))
                    }
                }
        }
    }

    // ===== Выбор способа установки (USB/Wi-Fi или Wi-Fi сервер) =====

    /** Отложенное действие: выполнится, когда в диалоге выберут способ установки. */
    private var pendingInstallAction: (() -> Unit)? = null
    private var sharedInstall: InstallServer.Serving? = null

    /**
     * Красивый выбор способа установки в момент постановки в очередь.
     * iPhone найден (USB/Wi-Fi) — кабель уже под рукой, не найден —
     * Wi-Fi сервер; но способ всегда можно выбрать вручную. До выбора
     * установка не начинается.
     */
    private fun withInstallMethod(install: Boolean, action: () -> Unit) {
        if (!install) {
            action()
            return
        }
        if (pendingInstallAction != null) return
        DiagLog.event(DiagEvent.DELIVERY_PICKER)
        pendingInstallAction = action
        _state.update { it.copy(installMethodOpen = true) }
        refreshDevices()
    }

    /** Пользователь выбрал способ установки: запоминаем его и ставим приложение. */
    fun pickInstallMethod(method: String, host: String, mode: String = "normal") {
        val state = _state.value
        if (method !in setOf("usb", "wifi", "server")) return
        if (mode != "3u" && mode != "normal") return
        if (method == "usb" && (state.devicesLoading || state.selectedDevice == null || state.deviceMessage.isNotBlank())) {
            retryInstallDeviceSearch()
            return
        }
        val settings = engine.settingsFlow.value
        if (method == "wifi" && (settings.wifiDeviceUdid.isNullOrBlank() ||
                settings.wifiDeviceUdid != state.settings.wifiDeviceUdid ||
                settings.wifiDeviceUdid != settings.selectedDeviceUdid ||
                pw.appbank.signum.data.device.wifiAddress(host) == null)) return
        if (sharedInstall != null && method == "server") return
        val action = pendingInstallAction
        pendingInstallAction = null
        sharedInstall = null
        _state.update { it.copy(installMethodOpen = false) }
        if (action == null) return
        DiagLog.event(if (method == "usb") DiagEvent.DELIVERY_USB else DiagEvent.DELIVERY_WIFI)
        val next = settings.copy(
            installMethod = method,
            installMode = if (mode == "3u") "3u" else "normal",
            selectedDeviceUdid = if (method == "usb") state.selectedDevice?.udid else settings.selectedDeviceUdid,
            wifiHost = if (method == "wifi") host.trim() else settings.wifiHost,
        )
        engine.saveSettings(next)
        _state.update { it.copy(settings = next) }
        action()
    }

    /** Диалог закрыли без выбора — установка отменяется. */
    fun cancelInstallMethod() {
        if (pendingInstallAction == null) return
        DiagLog.event(DiagEvent.DELIVERY_CANCELLED)
        pendingInstallAction = null
        sharedInstall = null
        _state.update { it.copy(installMethodOpen = false) }
    }

    fun retryInstallDeviceSearch() {
        if (_state.value.installMethodOpen && !_state.value.devicesLoading) {
            refreshDevices()
        }
    }

    fun queueOffer(install: Boolean, onQueued: () -> Unit = {}): Boolean {
        val offer = _state.value.offer ?: return false
        DiagLog.event(if (install) DiagEvent.OFFER_INSTALL else DiagEvent.OFFER_EXPORT)
        if (CatalogResolve.storeTarget(offer.appStoreId, offer.bundleId) == null) {
            DiagLog.event(DiagEvent.OFFER_NO_ID)
            _state.update {
                it.copy(offerError = str(R.string.vm_ne_udalos_opredelit_prilozhenie))
            }
            return false
        }
        if (!_state.value.auth.authenticated) {
            DiagLog.event(DiagEvent.STORE_LOGIN_NEEDED)
            _state.update { it.copy(offerError = str(R.string.vm_snachala_voydite_v_apple)) }
            return false
        }
        withInstallMethod(install) {
            queueOfferNow(install)
            onQueued()
        }
        return true
    }

    /** Сама постановка в очередь карточки приложения — уже после выбора способа. */
    private fun queueOfferNow(install: Boolean) {
        val offer = _state.value.offer ?: return
        val target = CatalogResolve.storeTarget(offer.appStoreId, offer.bundleId) ?: return
        val adam = target.takeIf(StoreSearch::isAdamId)
        val chosen = _state.value.chosenVersion
        val jobId = engine.enqueueInstall(
            title = offer.title,
            adamId = adam,
            bundleId = offer.bundleId,
            inStore = offer.inStore,
            alreadyOwned = chosen?.alreadyOwned ?: !offer.inStore,
            version = chosen?.version ?: offer.version,
            externalVersionId = chosen?.externalVersionId,
            install = install,
        )
        if (install) {
            activationFor(offer.appId)
                ?.let { activationForInstalled(it, adam, offer.bundleId, offer.title) }
                ?.let { pendingActivations[jobId] = offer.appTitle to it }
        }
        closeOffer()
    }

    private var storeVersionsRequest = 0

    private fun loadStoreVersions(adamId: String?, force: Boolean) {
        versionsJob?.cancel()
        versionFitJob?.cancel()
        _state.update { it.copy(versionFitBusy = false, chosenVersion = null, versionsIosPending = emptySet()) }
        val request = ++storeVersionsRequest
        if (adamId.isNullOrBlank()) {
            _state.update { it.copy(versions = emptyList(), versionsLoading = false, versionsError = "") }
            return
        }
        if (!_state.value.auth.authenticated) {
            _state.update {
                it.copy(
                    versions = emptyList(),
                    versionsLoading = false,
                    versionsError = str(R.string.vm_voydite_v_apple_id),
                )
            }
            return
        }
        versionsJob = viewModelScope.launch versionLoad@{
            _state.update {
                it.copy(
                    versions = emptyList(),
                    chosenVersion = null,
                    versionsLoading = true,
                    versionsError = "",
                    versionsIosPending = emptySet(),
                )
            }
            val ids = suspendRunCatching { engine.listVersionIds(adamId, force) }
                .onFailure { e ->
                    if (_state.value.offer?.appStoreId == adamId) {
                        _state.update {
                            it.copy(
                                versionsLoading = false,
                                versionsError = Errors.localize(e.message ?: ""),
                            )
                        }
                    }
                }
                .getOrNull() ?: return@versionLoad
            if (request != storeVersionsRequest || _state.value.offer?.appStoreId != adamId) return@versionLoad
            if (ids.isEmpty()) {
                _state.update {
                    it.copy(
                        versions = emptyList(),
                        chosenVersion = null,
                        versionsLoading = false,
                        versionsError = "",
                    )
                }
                return@versionLoad
            }
            // То, что уже знаем, показываем сразу: значение неизменно, и
            // повторный заход по тому же приложению рисуется без ожидания.
            val knownIos = suspendRunCatching { withContext(Dispatchers.IO) { engine.store.cachedVersionMinIos(adamId, ids) } }
                .getOrDefault(emptyMap())
            val current = ids.mapIndexed { index, id ->
                AppStoreVersion(id, id, isLatest = index == 0, alreadyOwned = true, minIos = knownIos[id])
            }
            _state.update {
                it.copy(
                    versions = current,
                    chosenVersion = current.first(),
                    versionsLoading = false,
                    versionsIosPending = ids.filterNot { id -> id in knownIos }.toSet(),
                )
            }
            // ipatool выполняет команды последовательно. Сбой одной сборки не скрывает остальные.
            for ((index, id) in ids.withIndex()) {
                // One native process per row. Stop at the visible page, unless a
                // version search needs more labels. Closing the sheet cancels first().
                state.first { ui ->
                    index == 0 || (ui.versionsExpanded && (index < ui.versionsVisibleCount || (ui.versionsSearch.isNotBlank() &&
                        ui.versions.count { row -> CatalogResolve.versionMatchesSearch(row.version, row.externalVersionId, ui.versionsSearch) } <= ui.versionsVisibleCount)))
                }
                val meta = suspendRunCatching { engine.versionMetadata(adamId, id) }.getOrElse { error ->
                    // При общей ошибке не повторяем тот же запрос для сотен сборок.
                    if (error is IpatoolOutput.IpatoolException && error.kind in setOf(
                            IpatoolOutput.Kind.SESSION_EXPIRED, IpatoolOutput.Kind.NOT_LOGGED_IN,
                            IpatoolOutput.Kind.RATE_LIMITED, IpatoolOutput.Kind.NETWORK,
                            IpatoolOutput.Kind.TIMEOUT, IpatoolOutput.Kind.UNAVAILABLE, IpatoolOutput.Kind.SERVER_ERROR,
                        )) {
                        _state.update { it.copy(versionsIosPending = emptySet()) }
                        return@versionLoad
                    }
                    null
                }
                if (request != storeVersionsRequest || _state.value.offer?.appStoreId != adamId) return@versionLoad
                _state.update { state ->
                    fun enrich(item: AppStoreVersion) = if (item.externalVersionId != id || meta == null) item else item.copy(
                        version = meta.displayVersion.ifBlank { item.version },
                        minIos = meta.minimumOSVersion ?: item.minIos,
                    )
                    state.copy(
                        versions = state.versions.map(::enrich),
                        chosenVersion = state.chosenVersion?.let(::enrich),
                        versionsIosPending = state.versionsIosPending - id,
                    )
                }
            }
        }
    }

    private fun probeRestore(offer: CatalogInstallOffer, force: Boolean) {
        restoreJob?.cancel()
        if (!_state.value.auth.authenticated || offer.catalogVersions.size < 2) {
            _state.update { it.copy(restoreLoading = false, restoreScan = null) }
            return
        }
        if (!force) {
            _state.value.restoreScans[offer.appId]?.let { cached ->
                _state.update {
                    it.copy(
                        restoreScan = cached,
                        restoreLoading = false,
                        offer = it.offer?.copy(showAccountVersions = cached.items.isNotEmpty()),
                    )
                }
                return
            }
        }
        restoreJob = launchAccountRequest {
            _state.update { it.copy(restoreLoading = true) }
            val selected = offer.catalogVersions.firstOrNull { it.appStoreId == offer.appStoreId && it.bundleId == offer.bundleId }
                ?: offer.catalogVersions.firstOrNull { it.appStoreId == offer.appStoreId }
            suspendRunCatching {
                engine.probeAccountRestore(
                    appId = offer.appId,
                    appTitle = offer.appTitle,
                    versions = offer.catalogVersions,
                    exclude = selected,
                    deviceIos = offer.deviceIos ?: _state.value.selectedDevice?.productVersion,
                    force = force,
                )
            }.onSuccess { scan ->
                _state.update {
                    it.copy(
                        restoreLoading = false,
                        restoreScan = scan,
                        restoreScans = it.restoreScans + (offer.appId to scan),
                        offer = it.offer?.copy(showAccountVersions = scan.items.isNotEmpty()),
                    )
                }
            }.onFailure { e ->
                _state.update {
                    it.copy(
                        restoreLoading = false,
                        restoreScan = AccountRestoreScan(message = Errors.localize(e.message ?: "")),
                    )
                }
            }
        }
    }

    fun setLoginEmail(v: String) = _state.update { if (it.loginBusy) it else it.copy(loginEmail = v) }
    fun setLoginPassword(v: String) = _state.update { if (it.loginBusy) it else it.copy(loginPassword = v) }
    fun setLoginCode(v: String) = _state.update { it.copy(loginCode = v.filter { ch -> ch in '0'..'9' }.take(6)) }

    fun submitLogin() = login(resend = false)

    fun resendLoginCode() = login(resend = true)

    private fun login(resend: Boolean) {
        val s = _state.value
        if (s.loginBusy || s.loginEmail.isBlank() || s.loginPassword.isBlank()) return
        if (!resend && s.loginStep == "two_factor" && s.loginCode.length != 6) return
        if (s.accountOperationBusy || queueBusy()) {
            _state.update { it.copy(loginMessage = "Дождитесь завершения операции") }
            return
        }
        loginJob?.cancel()
        loginJob = viewModelScope.launch {
            _state.update { it.copy(loginBusy = true, loginMessage = "", loginCode = "") }
            suspendRunCatching {
                if (resend) engine.resendCode(s.loginEmail, s.loginPassword)
                else engine.login(s.loginEmail, s.loginPassword, s.loginCode.takeIf { it.length == 6 })
            }
                .onSuccess { r ->
                    val auth = withContext(Dispatchers.IO) { engine.authStatus() }
                    _state.update {
                        val state = if (auth.email != it.auth.email) it.withAccount(auth) else it.copy(auth = auth)
                        state.copy(
                            addingAccount = r.needs2fa && it.addingAccount,
                            loginEmail = r.email,
                            loginBusy = false,
                            loginStep = if (r.needs2fa) "two_factor" else "credentials",
                            loginMessage = r.message.orEmpty(),
                            loginCode = "",
                            loginPassword = if (r.needs2fa) it.loginPassword else "",
                        )
                    }
                    if (auth.email != s.auth.email) refreshAccountSearch()
                }
                .onFailure { e ->
                    _state.update { it.copy(loginBusy = false, loginMessage = Errors.localize(e.message ?: "")) }
                }
        }
    }

    fun logout() {
        DiagLog.note("ui", "нажал «Выйти из Apple ID»")
        forgetAccount(null)
    }

    fun loadHistory(force: Boolean) {
        // Двойное нажатие запускало два запроса подряд, и Apple присылала
        // два кода — второй делал первый недействительным.
        if (historyJob?.isActive == true || _state.value.loginBusy || !_state.value.auth.authenticated) return
        historyJob = viewModelScope.launch {
            _state.update { it.copy(historyLoading = true, historyMessage = "") }
            suspendRunCatching {
                // Opening the tab must not trigger a second IDMSA login after Store 2FA.
                if (!force) {
                    withContext(Dispatchers.IO) { engine.cachedHistory() } ?: engine.fetchHistoryViaLibrary()
                } else engine.fetchHistory(_state.value.history2fa.takeIf { it.length == 6 }, false, null, true)
            }
                .onSuccess { r ->
                    _state.update {
                        // Запрос кода приходит с пустым списком — уже показанную
                        // историю при этом не стираем.
                        val keepShown = r.needs2fa && r.apps.isEmpty()
                        it.copy(
                            history = if (keepShown) it.history else r.apps.distinctBy { app -> app.adamId },
                            historySelected = if (keepShown) it.historySelected else emptySet(),
                            historySource = if (keepShown) it.historySource else r.source,
                            historyLoading = false,
                            historyNeeds2fa = r.needs2fa,
                            historyMessage = r.message.orEmpty(),
                            history2fa = "",
                            historyHasMore = if (keepShown) it.historyHasMore else r.hasMore,
                            historyNextBatchId = if (keepShown) it.historyNextBatchId else r.nextBatchId,
                        )
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(historyLoading = false, history2fa = "", historyMessage = Errors.localize(e.message ?: ""))
                    }
                }
        }
    }

    /**
     * «Попробовать без кода»: история через уже сохранённую сессию App Store
     * (commerce-API, как ipatool list-purchases). Список может быть неполным —
     * экран показывает плашку и кнопку «Повторить с кодом».
     */
    fun loadHistoryViaLibrary() {
        if (historyJob?.isActive == true || _state.value.loginBusy || !_state.value.auth.authenticated) return
        historyJob = viewModelScope.launch {
            _state.update { it.copy(historyLibraryLoading = true, historyMessage = "") }
            suspendRunCatching { engine.fetchHistoryViaLibrary() }
                .onSuccess { r ->
                    _state.update {
                        it.copy(
                            history = r.apps,
                            historySource = r.source,
                            historyLibraryLoading = false,
                            historyHasMore = false,
                            historyNextBatchId = null,
                            historyNeeds2fa = false,
                            history2fa = "",
                            historySelected = emptySet(),
                            historyMessage = "",
                        )
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(historyLibraryLoading = false, historyMessage = Errors.localize(e.message ?: ""))
                    }
                }
        }
    }

    /** Полная история с reportaproblem — Apple при необходимости попросит код. */
    fun retryHistoryWithCode() = loadHistory(true)

    fun setHistorySearch(q: String) = _state.update { it.copy(historySearch = q) }
    fun setHistory2fa(q: String) = _state.update { it.copy(history2fa = q.filter { ch -> ch in '0'..'9' }.take(6)) }

    fun toggleHistorySelected(id: String) {
        if (id.isBlank()) return
        _state.update {
            val next = it.historySelected.toMutableSet()
            if (!next.add(id)) next.remove(id)
            it.copy(historySelected = next)
        }
    }

    fun toggleHistorySelectAll(ids: List<String>) {
        _state.update {
            val visible = ids.filter { id -> id.isNotBlank() }
            if (visible.isEmpty()) return@update it
            val allOn = visible.all { id -> it.historySelected.contains(id) }
            val next = it.historySelected.toMutableSet()
            if (allOn) next.removeAll(visible.toSet()) else next.addAll(visible)
            it.copy(historySelected = next)
        }
    }

    fun clearHistorySelection() = _state.update { it.copy(historySelected = emptySet()) }

    fun installFromHistory(item: PurchaseHistoryApp, install: Boolean, onQueued: () -> Unit = {}) {
        val owner = _state.value.auth.email ?: return
        withInstallMethod(install) {
            engine.enqueueInstall(
                title = item.name,
                adamId = item.adamId,
                bundleId = item.bundleId,
                inStore = false,
                alreadyOwned = true,
                version = null,
                externalVersionId = null,
                install = install,
                ownerEmail = owner,
            )
            _state.update {
                it.copy(historyMessage = str(R.string.vm_v_ocheredi_spisok_mozhno, item.name))
            }
            onQueued()
        }
    }

    fun enqueueSelectedHistory(install: Boolean, onQueued: () -> Unit = {}) {
        val owner = _state.value.auth.email ?: return
        val selected = _state.value.historySelected
        val items = _state.value.history.filter { selected.contains(it.adamId) }.distinctBy { it.adamId }
        if (items.isEmpty()) return
        withInstallMethod(install) {
            _state.update { it.copy(historyBusy = true) }
            items.forEach { item ->
                engine.enqueueInstall(
                    title = item.name,
                    adamId = item.adamId,
                    bundleId = item.bundleId,
                    inStore = false,
                    alreadyOwned = true,
                    version = null,
                    externalVersionId = null,
                    install = install,
                    ownerEmail = owner,
                )
            }
            _state.update {
                it.copy(
                    historyBusy = false,
                    historySelected = emptySet(),
                    historyMessage = if (install) {
                        str(R.string.vm_v_ocheredi_ustanovki_spisok, items.size)
                    } else {
                        str(R.string.vm_v_ocheredi_zagruzki_spisok, items.size)
                    },
                )
            }
            onQueued()
        }
    }

    /**
     * Обновить список устройств.
     *
     * keepMessage нужен после «Доверять»: там уже написан ответ об успехе, а
     * обновление списка стирало его в ту же секунду — человек видел, что
     * доверие установилось, но приложение об этом молчало.
     */
    private var deviceRefreshJob: Job? = null
    private var installedJob: Job? = null

    fun refreshDevices(keepMessage: Boolean = false) {
        deviceRefreshJob?.cancel()
        deviceRefreshJob = viewModelScope.launch {
            _state.update {
                it.copy(
                    devicesLoading = true,
                    deviceMessage = if (keepMessage) it.deviceMessage else "",
                )
            }
            suspendRunCatching { engine.listDevices() }
                .onSuccess { list ->
                    val saved = engine.settingsFlow.value.selectedDeviceUdid
                    val selected = list.find { !saved.isNullOrBlank() && pw.appbank.signum.data.device.matchesUdid(saved, it.udid) }
                        ?: list.singleOrNull()?.takeIf { saved.isNullOrBlank() || saved.startsWith("usb-") }
                    val changed = _state.value.selectedDevice?.udid != selected?.udid
                    if (changed) installedJob?.cancel()
                    _state.update {
                        it.copy(devices = list, selectedDevice = selected, devicesLoading = false,
                            deviceMessage = if (selected == null && list.isNotEmpty()) "Выберите нужный iPhone в списке устройств." else it.deviceMessage,
                            installed = if (changed) emptyList() else it.installed,
                            installedLoading = !changed && it.installedLoading,
                            restoreScans = if (changed) emptyMap() else it.restoreScans)
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(devicesLoading = false, deviceMessage = Errors.localize(e.message ?: ""))
                    }
                }
        }
    }

    fun trust() {
        DiagLog.note("ui", "нажал «Доверять»")
        viewModelScope.launch {
            _state.update { it.copy(deviceMessage = str(R.string.vm_razblokiruyte_iphone_i_nazhmite)) }
            suspendRunCatching { engine.trustDevice() }
                .onSuccess { msg ->
                    _state.update { it.copy(deviceMessage = msg) }
                    refreshDevices(keepMessage = true)
                }
                .onFailure { e -> _state.update { it.copy(deviceMessage = Errors.localize(e.message ?: "")) } }
        }
    }

    fun enableWifiSync(device: DeviceInfo) {
        if (_state.value.wifiSyncBusy || !device.paired || device.connection != "usb") return
        selectDevice(device)
        viewModelScope.launch {
            _state.update { it.copy(wifiSyncBusy = true, deviceMessage = "Проверяем синхронизацию по Wi-Fi…") }
            val result = suspendRunCatching { withContext(Dispatchers.IO) { engine.devices.enableWifiSync(device.udid) } }
            val message = result.fold(onSuccess = { info ->
                val settings = engine.settingsFlow.value
                if (settings.selectedDeviceUdid == device.udid) {
                    engine.saveSettings(settings.copy(
                        selectedDeviceUdid = info.udid, wifiDeviceUdid = info.udid,
                        wifiDeviceName = info.deviceName ?: "iPhone",
                        wifiHost = if (settings.wifiDeviceUdid == info.udid) settings.wifiHost else "",
                    ))
                }
                "Синхронизация по Wi-Fi включена. При установке выберите «Установка по Wi-Fi» и введите IP-адрес этого iPhone."
            }, onFailure = { Errors.localize(it.message.orEmpty()) })
            _state.update { it.copy(wifiSyncBusy = false, deviceMessage = message) }
        }
    }

    fun loadInstalled() {
        DiagLog.note("ui", "запросил список приложений на iPhone")
        if (_state.value.installedLoading) return
        val target = _state.value.selectedDevice ?: return
        engine.selectDevice(target.udid)
        installedJob = viewModelScope.launch {
            _state.update { it.copy(installedLoading = true) }
            suspendRunCatching { engine.installedApps() }
                .onSuccess { apps -> _state.update { it.copy(installed = apps, installedLoading = false) } }
                .onFailure { e ->
                    _state.update { it.copy(installedLoading = false, deviceMessage = Errors.localize(e.message ?: "")) }
                }
        }
    }

    fun restoreOffloaded(app: InstalledApp) {
        if (!app.isPlaceholder) return
        withInstallMethod(true) { launchAccountRequest { restoreOffloadedNow(app) } }
    }

    /**
     * «Восстановить все» — по одному, а не пачкой параллельных запросов:
     * раньше каждое приложение било в App Store одновременно, а сообщения
     * затирали друг друга, и человек видел только последнее.
     */
    fun restoreAllOffloaded() {
        val apps = _state.value.installed.filter { it.isPlaceholder }
        if (apps.isEmpty()) return
        withInstallMethod(true) {
            launchAccountRequest {
                var ok = 0
                for (app in apps) if (restoreOffloadedNow(app)) ok++
                _state.update {
                    it.copy(deviceMessage = str(R.string.vm_v_ochered_vosstanovleniya_dobavleno, ok, apps.size))
                }
            }
        }
    }

    private suspend fun restoreOffloadedNow(app: InstalledApp): Boolean {
        val owner = engine.settings.activeEmail()
        val deviceIos = _state.value.selectedDevice?.productVersion
        _state.update { it.copy(deviceMessage = str(R.string.vm_proveryaem_pokupku, app.name ?: app.bundleId)) }
        // resolveAdamId и findVersionForDevice ходят в сеть синхронно.
        // На главном потоке это NetworkOnMainThreadException: восстановление
        // сгруженного приложения не работало никогда, всегда падало с ошибкой.
        return withContext(Dispatchers.IO) {
            suspendRunCatching {
                if (owner.isNullOrBlank()) error(str(R.string.vm_snachala_voydite_v_apple))
                if (deviceIos.isNullOrBlank()) error(str(R.string.vm_ne_udalos_opredelit_versiyu))
                val adamId = app.appStoreId ?: engine.store.resolveAdamId(null, app.bundleId)
                    ?: error(str(R.string.vm_ne_udalos_opredelit_app))
                if (!runInterruptible { engine.store.ownsListing(adamId, app.bundleId) }) {
                    error(str(R.string.vm_etogo_prilozheniya_net_v))
                }
                val compatible = runInterruptible { engine.store.findVersionForDevice(adamId, deviceIos) }
                    ?: error(str(R.string.vm_v_pokupkah_net_versii, deviceIos))
                if (engine.settings.activeEmail() != owner) error(str(R.string.vm_apple_id_izmenilsya_povtorite))
                engine.enqueueInstall(
                    title = app.name ?: app.bundleId,
                    adamId = adamId,
                    bundleId = app.bundleId,
                    inStore = false,
                    alreadyOwned = true,
                    version = null,
                    externalVersionId = compatible.externalVersionId,
                    install = true,
                    ownerEmail = owner,
                )
            }.onSuccess {
                _state.update { it.copy(deviceMessage = str(R.string.vm_dobavleno_v_ochered_vosstanovleniya, app.name ?: app.bundleId)) }
            }.onFailure { error ->
                _state.update { it.copy(deviceMessage = Errors.localize(error.message ?: str(R.string.vm_ne_udalos_vosstanovit_prilozhenie))) }
            }.isSuccess
        }
    }

    fun selectDevice(d: DeviceInfo) {
        engine.selectDevice(d.udid)
        if (d.udid != _state.value.selectedDevice?.udid) {
            installedJob?.cancel()
            _state.update { it.copy(selectedDevice = d, installed = emptyList(), installedLoading = false, restoreScans = emptyMap(), deviceMessage = "") }
        }
    }

    fun requestUsb() {
        val msg = runCatching { engine.requestUsb() }.getOrElse { e ->
            Errors.localize(e.message ?: str(R.string.vm_ne_udalos_zaprosit_dostup))
        }
        _state.update { it.copy(deviceMessage = msg) }
        refreshDevices(keepMessage = true)
    }

    fun setSignPath(p: String) = _state.update { it.copy(signPath = p) }

    fun cancelJob(id: String) = engine.cancelJob(id)

    fun queueLocal(path: String, sign: Boolean, install: Boolean, onQueued: () -> Unit = {}) {
        withInstallMethod(install) {
            engine.enqueueLocal(path, sign, install)
            _state.update { it.copy(signMessage = str(R.string.vm_dobavleno_v_ochered)) }
            onQueued()
        }
    }

    /**
     * Узнать, вышла ли новая версия Signum.
     *
     * Спрашиваем один раз при запуске и молчим, если обновления нет: на ПК
     * человек видит баннер только когда есть что ставить.
     */
    private fun checkOta() {
        viewModelScope.launch {
            val info = suspendRunCatching { engine.fetchOta() }.getOrNull() ?: return@launch
            // Устаревший клиент закрываем окном обновления всегда — даже при
            // выключенной автопроверке: сервер его всё равно не примет.
            if (!info.clientSupported) {
                _state.update {
                    it.copy(
                        ota = info,
                        clientOutdated = pw.appbank.signum.data.api.ClientOutdated(
                            message = info.notes?.trim()?.takeIf { n -> n.isNotEmpty() }
                                ?: str(R.string.vm_eta_versiya_signum_ustarela),
                            minClientVersion = info.minClientVersion,
                        ),
                    )
                }
                return@launch
            }
            // Настройка «Автопроверка обновлений»: баннер не показываем.
            if (!engine.settingsFlow.value.autoUpdate) return@launch
            if (!info.hasUpdate || info.downloadUrl.isNullOrBlank()) return@launch
            _state.update { it.copy(ota = info) }
        }
    }

    fun dismissOta() = _state.update { it.copy(ota = null, otaMessage = "") }

    /** Скачать обновление. Устанавливает его уже экран — ему доступен Context. */
    fun downloadOta() {
        val info = _state.value.ota ?: return
        if (_state.value.otaBusy) return
        _state.update { it.copy(otaBusy = true, otaPercent = 0f, otaMessage = str(R.string.vm_zagruzka)) }
        viewModelScope.launch {
            suspendRunCatching { engine.downloadUpdate(info) { pct -> _state.update { s -> s.copy(otaPercent = pct) } } }
                .onSuccess { file ->
                    _state.update {
                        it.copy(otaBusy = false, otaPercent = 100f, otaFile = file.absolutePath, otaMessage = "")
                    }
                }
                .onFailure { e ->
                    _state.update {
                        it.copy(otaBusy = false, otaMessage = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_skachat_obnovlenie)))
                    }
                }
        }
    }

    /**
     * «Обновить Signum» из окна устаревшего клиента. Окно могло открыться по
     * ответу 426 на любой запрос, когда сведений об обновлении ещё нет, —
     * тогда сначала спрашиваем ota.php.
     */
    fun updateFromOutdatedGate() {
        if (_state.value.otaBusy || _state.value.otaChecking) return
        if (_state.value.ota?.downloadUrl.isNullOrBlank().not()) {
            downloadOta()
            return
        }
        viewModelScope.launch {
            _state.update { it.copy(otaChecking = true, otaMessage = "") }
            val info = suspendRunCatching { engine.fetchOta() }.getOrNull()
            if (info == null || info.downloadUrl.isNullOrBlank()) {
                _state.update {
                    it.copy(
                        otaChecking = false,
                        otaMessage = str(R.string.vm_ssylka_na_obnovlenie_nedostupna),
                    )
                }
                return@launch
            }
            _state.update { it.copy(otaChecking = false, ota = info.copy(mandatory = true)) }
            downloadOta()
        }
    }

    fun otaInstallStarted() = _state.update { it.copy(otaFile = "") }

    fun otaInstallFailed(message: String) =
        _state.update { it.copy(otaFile = "", otaMessage = message) }

    // ── Запись для поддержки ────────────────────────────────────────────
    //
    // Отправка идёт в фоновом потоке: она ходит в сеть, а вызывают её с
    // главного. Ответ показываем строкой под кнопками, как на ПК.

    fun setDiagRecording(on: Boolean) {
        if (on) DiagLog.start() else DiagLog.stop()
        _state.update { it.copy(diagRecording = on, diagMessage = if (on) str(R.string.vm_zapis_idet_povtorite_problemu) else str(R.string.vm_zapis_ostanovlena)) }
    }

    fun setDiagAuto(on: Boolean) {
        DiagLog.setAutoEnabled(on)
        _state.update {
            it.copy(
                diagAuto = on,
                diagRecording = DiagLog.isActive(),
                diagMessage = if (on) "" else str(R.string.vm_zhurnal_bolshe_ne_otpravlyaetsya),
            )
        }
    }

    fun sendDiagReport() {
        if (_state.value.diagBusy) return
        _state.update { it.copy(diagBusy = true, diagMessage = str(R.string.vm_otpravlyaem)) }
        viewModelScope.launch {
            val outcome = suspendRunCatching { withContext(Dispatchers.IO) { DiagLog.send() } }
            _state.update {
                it.copy(
                    diagBusy = false,
                    diagMessage = outcome.fold(
                        { str(R.string.vm_otchet_otpravlen_spasibo_po) },
                        { e -> Errors.localize(e.message ?: str(R.string.vm_ne_udalos_otpravit_otchet)) },
                    ),
                )
            }
        }
    }

    fun switchAccount(email: String): String? {
        val current = _state.value
        if (current.auth.email == email) return null
        fun fail(message: String): String {
            _state.update { it.copy(loginMessage = message) }
            return message
        }
        if (current.accountBusy || queueBusy()) {
            return fail("Дождитесь завершения операции")
        }
        historyJob?.cancel()
        versionsJob?.cancel()
        restoreJob?.cancel()
        val switched = runCatching {
            if (email !in engine.settings.knownEmails()) return fail("Apple ID больше не сохранён")
            engine.switchAccount(email)
        }
        val auth = runCatching { engine.authStatus() }.getOrElse { return fail("Не удалось проверить Apple ID") }
        if (auth.email == current.auth.email) return fail("Не удалось сменить Apple ID")
        val error = when {
            switched.isFailure || auth.email != email -> "Не удалось сменить Apple ID"
            !auth.authenticated -> "Войдите в Apple ID заново"
            else -> null
        }
        _state.update { it.withAccount(auth).copy(loginMessage = error ?: str(R.string.vm_vybran_apple_id, email)) }
        refreshAccountSearch()
        loadCatalog()
        return error
    }

    private fun refreshAccountSearch() {
        val query = _state.value.search
        if (StoreSearch.isAdamId(StoreSearch.normalizeQuery(query).orEmpty())) setSearch(query)
    }

    fun cancelHistory() {
        val job = historyJob ?: return
        job.cancel()
        viewModelScope.launch {
            job.join()
            if (historyJob === job) _state.update { it.copy(historyLoading = false, historyLoadingMore = false,
                historyLibraryLoading = false, historyMessage = "Загрузка истории остановлена.") }
        }
    }

    private fun UiState.withAccount(auth: AuthStatus) = copy(
        auth = auth, addingAccount = false, loginStep = "credentials",
        loginEmail = if (auth.authenticated) "" else auth.email.orEmpty(), loginCode = "", loginPassword = "",
        history = emptyList(), historySearch = "", historyHasMore = false, historyNextBatchId = null,
        historySelected = emptySet(), historyMessage = "", historyNeeds2fa = false, history2fa = "",
        historySource = HISTORY_SOURCE_REPORTPROBLEM, restoreScan = null, restoreScans = emptyMap(),
        regionCode = "", regionName = "", regionNotice = "", regionMessage = "",
    )

    fun removeAccount(email: String) = forgetAccount(email)

    private fun queueBusy() = engine.jobs.jobsFlow.value.any { it.status == JobStatus.running || it.status == JobStatus.queued }

    private fun forgetAccount(email: String?) {
        if (_state.value.accountBusy || queueBusy()) {
            _state.update { it.copy(loginMessage = "Дождитесь завершения операции") }
            return
        }
        launchAccountRequest {
            val previous = _state.value.auth.email
            val result = suspendRunCatching {
                withContext(Dispatchers.IO) {
                    if (email == null) engine.logout() else engine.removeAccount(email)
                }
            }
            val auth = withContext(Dispatchers.IO) { engine.authStatus() }
            val message = result.fold(
                { if (email == null) str(R.string.vm_vy_vyshli_iz_apple) else str(R.string.vm_apple_id_ubran, email) },
                { Errors.localize(it.message.orEmpty()) },
            )
            _state.update {
                val state = if (auth.email != it.auth.email) it.withAccount(auth) else it.copy(auth = auth)
                state.copy(loginMessage = message)
            }
            if (previous != auth.email) refreshAccountSearch()
        }
    }

    fun clearDiagLog() {
        DiagLog.clear()
        _state.update { it.copy(diagMessage = str(R.string.vm_zapis_ochischena)) }
    }

    fun saveSettings(s: AppSettings) = engine.saveSettings(s)

    // ── Wi-Fi сервер установки ────────────────────────────────────────

    val wifiServer: StateFlow<InstallServer.Serving?> = engine.wifiServer

    fun stopWifiServer(session: InstallServer.Serving) {
        if (sharedInstall === session) cancelInstallMethod()
        engine.stopInstallServer(session)
    }

    fun chooseSharedInstall(session: InstallServer.Serving, onQueued: () -> Unit) {
        if (wifiServer.value !== session || pendingInstallAction != null) return
        sharedInstall = session
        withInstallMethod(true) {
            val s = engine.settingsFlow.value
            val target = pw.appbank.signum.data.jobs.InstallDestination(
                s.installMethod, s.selectedDeviceUdid, s.wifiHost, s.installMode == "3u",
            )
            if (engine.installShared(session, target)) {
                DiagLog.event(DiagEvent.WIFI_TO_DEVICE)
                onQueued()
            } else {
                _state.update { it.copy(deviceMessage = "Сеанс передачи уже завершён. Откройте IPA заново.") }
            }
        }
    }

    fun refreshAuth() {
        _state.update { it.copy(auth = engine.authStatus()) }
    }

    // ── Аккаунт: несколько Apple ID и история покупок по страницам ──────

    /** «Добавить Apple ID» при уже вошедшем аккаунте. */
    fun startAddAccount() = _state.update {
        if (it.loginBusy || it.loginStep == "two_factor") return@update it
        it.copy(
            addingAccount = true,
            loginEmail = "",
            loginPassword = "",
            loginCode = "",
            loginStep = "credentials",
            loginMessage = "",
        )
    }

    /** «Войти снова» для сохранённого Apple ID без действующего входа. */
    fun startRelogin(email: String) = _state.update {
        if (it.loginBusy || it.loginStep == "two_factor") return@update it
        it.copy(
            addingAccount = true,
            loginEmail = email,
            loginPassword = "",
            loginCode = "",
            loginStep = "credentials",
            loginMessage = str(R.string.vm_vvedite_parol_apple_id, email),
        )
    }

    fun cancelAddAccount() {
        val job = loginJob
        job?.cancel()
        _state.update { it.copy(loginBusy = true, loginCode = "", loginEmail = "", loginPassword = "") }
        viewModelScope.launch {
            // Дождаться выхода из nativeLogin: он мог уже сохранить новый активный аккаунт.
            job?.join()
            withContext(Dispatchers.IO) { engine.native.cancelPendingLogin() }
            val auth = withContext(Dispatchers.IO) { engine.authStatus() }
            val changed = auth.email != _state.value.auth.email
            _state.update {
                val state = if (changed) it.withAccount(auth) else it.copy(auth = auth)
                state.copy(addingAccount = false, loginStep = "credentials", loginMessage = "", loginBusy = false)
            }
            if (changed) refreshAccountSearch()
        }
    }

    /**
     * «Загрузить ещё» и «До конца». Apple отдаёт историю страницами; страницу
     * приклеиваем к уже показанному списку без дублей.
     */
    fun loadMoreHistory(all: Boolean) {
        if (historyJob?.isActive == true || _state.value.loginBusy || !_state.value.historyHasMore || _state.value.historyNeeds2fa) return
        historyJob = viewModelScope.launch {
            _state.update { it.copy(historyLoadingMore = true, historyMessage = "") }
            var pages = 0
            try {
                while (true) {
                    val batch = _state.value.historyNextBatchId ?: break
                    val r = engine.fetchHistory(null, true, batch, false)
                    if (r.needs2fa) {
                        _state.update { it.copy(historyNeeds2fa = true, history2fa = "", historyMessage = r.message.orEmpty()) }
                        break
                    }
                    _state.update {
                        val known = it.history.mapTo(HashSet()) { a -> a.adamId }
                        val merged = it.history + r.apps.filter { a -> known.add(a.adamId) }
                        it.copy(
                            history = merged,
                            historyHasMore = r.hasMore && !r.nextBatchId.isNullOrBlank() && r.nextBatchId != batch,
                            historyNextBatchId = r.nextBatchId,
                            historyMessage = str(R.string.vm_zagruzheno_pokupok, merged.size),
                        )
                    }
                    pages++
                    // Ограничение на случай, если Apple будет возвращать ту же страницу.
                    if (!all || !_state.value.historyHasMore || pages >= 200) break
                }
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: Exception) {
                _state.update { it.copy(historyMessage = Errors.localize(e.message ?: "")) }
            } finally {
                _state.update { it.copy(historyLoadingMore = false) }
            }
        }
    }

    // ── Свой файл ──────────────────────────────────────────────────────

    /**
     * Скопировать выбранный IPA к себе и прочитать его Info.plist.
     *
     * Раньше копирование шло прямо в обработчике выбора файла, на главном
     * потоке: файл в сотни мегабайт вешал экран до «Приложение не отвечает».
     * И каждая копия оставалась в кэше навсегда — теперь прежняя удаляется.
     */
    fun pickIpa(ctx: android.content.Context, uri: android.net.Uri) {
        if (_state.value.signBusy) return
        val previous = _state.value.signPath
        viewModelScope.launch {
            _state.update { it.copy(signBusy = true, signMessage = str(R.string.vm_kopiruem_fayl)) }
            val outcome = withContext(Dispatchers.IO) {
                suspendRunCatching {
                    val name = queryDisplayName(ctx, uri)
                    val dest = java.io.File(ctx.cacheDir, "picked/${System.currentTimeMillis()}-${name.ifBlank { "app.ipa" }}")
                    dest.parentFile?.mkdirs()
                    try {
                        val input = ctx.contentResolver.openInputStream(uri) ?: error(str(R.string.vm_ne_udalos_otkryt_fayl))
                        input.use { src -> dest.outputStream().use { src.copyTo(it, 256 * 1024) } }
                    } catch (e: Exception) {
                        dest.delete()
                        throw e
                    }
                    val meta = runCatching { pw.appbank.signum.data.signing.IpaTweaks.metadata(dest) }.getOrElse {
                        dest.delete()
                        error(str(R.string.vm_eto_ne_ipa_fayl))
                    }
                    if (previous.isNotBlank() && previous != dest.absolutePath && canDiscardPicked(previous)) {
                        runCatching { java.io.File(previous).delete() }
                    }
                    dest to meta
                }
            }
            outcome.onSuccess { (file, meta) ->
                _state.update { it.copy(signBusy = false, signPath = file.absolutePath, signMeta = meta, signMessage = "") }
            }.onFailure { e ->
                _state.update { it.copy(signBusy = false, signMessage = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_prochitat_fayl))) }
            }
        }
    }

    private fun queryDisplayName(ctx: android.content.Context, uri: android.net.Uri): String {
        val raw = runCatching {
            ctx.contentResolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
        }.getOrNull() ?: uri.lastPathSegment?.substringAfterLast('/') ?: ""
        return raw.replace(Regex("[^\\p{L}\\p{N}._ -]"), "_").take(80)
    }

    private fun canDiscardPicked(path: String): Boolean = java.io.File(path).parentFile == java.io.File(engine.settings.cacheDir(), "picked") &&
        !engine.jobs.usesLocalFile(path) && wifiServer.value?.ipa?.absolutePath != path

    fun clearPickedIpa() {
        val path = _state.value.signPath
        if (canDiscardPicked(path)) runCatching { java.io.File(path).delete() }
        _state.update { it.copy(signPath = "", signMeta = null, signMessage = "") }
    }

    // ── Настройки ───────────────────────────────────────────────────────

    /** Ручная проверка обновлений — работает и при выключенной автопроверке. */
    fun checkUpdatesNow() {
        if (_state.value.otaChecking) return
        viewModelScope.launch {
            _state.update { it.copy(otaChecking = true, otaCheckMessage = "") }
            val result = suspendRunCatching { engine.fetchOta() }
            _state.update { st ->
                result.fold(
                    { info ->
                        if (!info.clientSupported) {
                            st.copy(
                                otaChecking = false,
                                ota = info,
                                clientOutdated = pw.appbank.signum.data.api.ClientOutdated(
                                    message = info.notes?.trim()?.takeIf { n -> n.isNotEmpty() }
                                        ?: str(R.string.vm_eta_versiya_signum_ustarela),
                                    minClientVersion = info.minClientVersion,
                                ),
                            )
                        } else if (info.hasUpdate && !info.downloadUrl.isNullOrBlank()) {
                            st.copy(otaChecking = false, ota = info, otaCheckMessage = str(R.string.vm_dostupna_versiya, info.version.orEmpty()).trim())
                        } else {
                            st.copy(otaChecking = false, otaCheckMessage = str(R.string.vm_ustanovlena_poslednyaya_versiya))
                        }
                    },
                    { e -> st.copy(otaChecking = false, otaCheckMessage = Errors.localize(e.message ?: str(R.string.vm_ne_udalos_proverit_obnovleniya))) },
                )
            }
        }
    }

    /** Все наши временные файлы: кэш IPA, подготовленные, выбранные и недокачанные. */
    private fun cacheRoots(): List<java.io.File> = listOf(
        engine.settings.ipaCacheDir(),
        engine.settings.signedDir(),
        java.io.File(engine.settings.cacheDir(), "picked"),
        java.io.File(engine.settings.cacheDir(), "temp"),
    )

    fun refreshCacheSize() {
        viewModelScope.launch {
            val bytes = withContext(Dispatchers.IO) {
                cacheRoots().sumOf { root -> root.walkTopDown().filter { it.isFile }.sumOf { it.length() } }
            }
            _state.update { it.copy(cacheBytes = bytes) }
        }
    }

    /**
     * Очистить кэш. Файлы идущих дел не трогаем: удалить их посреди загрузки
     * или установки — значит уронить дело.
     */
    fun clearCacheNow() {
        val busy = queueBusy() || wifiServer.value != null || _state.value.signBusy
        viewModelScope.launch {
            withContext(Dispatchers.IO) {
                val keep = _state.value.signPath
                cacheRoots().forEachIndexed { index, root ->
                    // temp — папки идущих загрузок; при активной очереди не трогаем.
                    if (busy && index >= 1) return@forEachIndexed
                    root.listFiles()?.forEach { f ->
                        if (f.absolutePath != keep) f.deleteRecursively()
                    }
                }
            }
            refreshCacheSize()
        }
    }

    class Factory(private val engine: SignumEngine) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T = SignumViewModel(engine) as T
    }
}

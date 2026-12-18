package pw.appbank.signum.ui.screens

import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.CheckBoxOutlineBlank
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.InstallMobile
import androidx.compose.material.icons.outlined.NorthEast
import androidx.compose.material.icons.outlined.QrCode2
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Checkbox
import androidx.compose.material3.RadioButton
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.data.catalog.CatalogSearch
import pw.appbank.signum.data.catalog.StoreSearch
import pw.appbank.signum.data.catalog.detectBankAlt
import pw.appbank.signum.data.catalog.displayName
import pw.appbank.signum.data.models.AccountRestoreScan
import pw.appbank.signum.data.models.AccountRestoreVersion
import pw.appbank.signum.data.models.AppStoreSearchHit
import pw.appbank.signum.data.models.AppStoreVersion
import pw.appbank.signum.data.models.CatalogApp
import pw.appbank.signum.data.models.CatalogBanner
import pw.appbank.signum.data.models.CatalogInstallOffer
import pw.appbank.signum.data.models.StoreDeveloper
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.StoreAction
import pw.appbank.signum.ui.components.CardShape
import pw.appbank.signum.ui.components.DialogSurface
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.PromoBanner
import pw.appbank.signum.ui.components.SearchField
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SignumField
import pw.appbank.signum.ui.components.SkeletonBlock
import pw.appbank.signum.ui.components.StatusChip
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.TestFlightSheet
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.components.rememberCopyText
import pw.appbank.signum.ui.theme.SignumColors
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/**
 * Каталог — витрина Signum: баннеры, поиск, разделы карточек, результаты
 * App Store и разработчики, а поверх — окна приложения, версий и разработчика.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CatalogScreen(vm: SignumViewModel, goInstalls: () -> Unit, goAccount: () -> Unit = {}) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    val reduceMotion = s.settings.motionReduced
    // Поиск по каталогу и разбиение на разделы — только когда меняются их
    // входные данные. Раньше они пересчитывались на каждую перекомпоновку
    // экрана: любой процент загрузки в очереди или тик OTA гонял поиск заново.
    val apps = remember(s.catalog, s.groupFilter, s.search) { vm.visibleApps().distinctBy { it.id } }
    val sections = remember(s.catalog, s.groups, s.groupFilter, s.search) { vm.catalogSections() }
    var catalogSort by rememberSaveable { mutableStateOf("default") }
    var compatibility by rememberSaveable { mutableStateOf("all") }
    val deviceIos = s.selectedDevice?.productVersion
    val displayedApps = remember(apps, catalogSort, compatibility, deviceIos) {
        // Без подключённого iPhone фильтр совместимости не действует — как на ПК.
        val compatible = if (deviceIos.isNullOrBlank()) apps else when (compatibility) {
            "yes" -> apps.filter { it.min_ios.isNullOrBlank() || CatalogResolve.compareIos(deviceIos, it.min_ios!!) >= 0 }
            "no" -> apps.filter { !it.min_ios.isNullOrBlank() && CatalogResolve.compareIos(deviceIos, it.min_ios!!) < 0 }
            else -> apps
        }
        when (catalogSort) {
            "name" -> compatible.sortedWith(compareBy(RU_COLLATOR) { it.title })
            // Без минимальной iOS — первыми, дальше по номеру, а не по строке:
            // иначе «10.0» встаёт раньше «9.0».
            "ios" -> compatible.sortedWith(Comparator { a, b ->
                val x = a.min_ios?.trim().orEmpty()
                val y = b.min_ios?.trim().orEmpty()
                when {
                    x.isEmpty() && y.isEmpty() -> 0
                    x.isEmpty() -> -1
                    y.isEmpty() -> 1
                    else -> CatalogResolve.compareIos(x, y)
                }
            })
            else -> compatible
        }
    }
    val displayedSections = if (catalogSort == "default" && (compatibility == "all" || deviceIos == null)) sections else null
    // Android 10+ exports to Downloads/Signum through MediaStore. Older
    // versions need a user-selected folder before the first export.
    var exportPending by rememberSaveable { mutableStateOf(false) }
    var devExportPending by rememberSaveable { mutableStateOf(false) }
    var directPending by rememberSaveable { mutableStateOf(false) }
    val direct = remember(s.search, s.storeSearching, s.storeHits) {
        StoreSearch.directId(s.search)?.takeIf { !s.storeSearching && s.storeHits.isEmpty() }
    }
    val folderPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocumentTree(),
    ) { uri ->
        if (uri != null) {
            vm.engine.settings.setDownloadsTree(uri)
            if (exportPending && vm.queueOffer(false)) goInstalls()
            if (devExportPending) vm.queueDeveloperPicked(goInstalls)
            if (directPending && vm.submitStoreAction()) goInstalls()
        }
        directPending = false
        exportPending = false
        devExportPending = false
    }
    // «Назад» в режиме выбора снимает режим, а не уходит с экрана.
    BackHandler(enabled = s.selectMode) { vm.setSelectMode(false) }
    val tfApp = s.testFlightApp
    if (tfApp != null && s.testFlightUrl.isNotBlank()) {
        // Про TestFlight на телефоне знаем, только если iPhone уже опрошен:
        // пустой список значит «не проверяли», а не «не установлен».
        val onPhone = if (s.installed.isEmpty()) null
        else s.installed.any { it.bundleId == "com.apple.TestFlight" }
        TestFlightSheet(
            title = tfApp.title,
            inviteUrl = s.testFlightUrl,
            testFlightOnPhone = onPhone,
            onClose = vm::closeTestFlight,
        )
    }
    val startExport: () -> Unit = export@{
        if (vm.chooseOfferDownload()) return@export
        if (!vm.engine.settings.canExportToDownloads()) {
            exportPending = true
            folderPicker.launch(null)
        } else if (vm.queueOffer(false)) {
            goInstalls()
        }
    }
    val favorites = remember(s.settings.favoriteAppIds) { s.settings.favoriteAppIds.toSet() }
    val typedQuery = s.search.trim().length >= 2
    // Одно приложение — одна карточка: результат App Store с тем же ID, что у
    // приложения каталога, превращается в карточку каталога, а если она уже
    // показана выше — не дублируется.
    val shownCatalogIds = remember(displayedSections, displayedApps) {
        (displayedSections?.flatMap { it.apps } ?: displayedApps).mapTo(HashSet()) { it.id }
    }
    val mergedStore = remember(s.storeHits, s.catalog, shownCatalogIds) {
        StoreSearch.mergeWithCatalog(s.storeHits, s.catalog, shownCatalogIds)
    }
    val devHits = remember(s.devHits) { s.devHits.distinctBy { it.artistId } }
    val onCatalogCard: (CatalogApp) -> Unit = { app ->
        if (s.selectMode) {
            haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
            vm.toggleSelected(app.id)
        } else {
            vm.openOffer(app)
        }
    }
    val onFavorite: (CatalogApp) -> Unit = { app ->
        haptic.performHapticFeedback(
            if (app.id in favorites) HapticFeedbackType.ToggleOff else HapticFeedbackType.ToggleOn,
        )
        vm.toggleFavorite(app.id)
    }
    // Появление и перестановка карточек при фильтрах и поиске — плавные,
    // если человек не просил убрать анимации.
    val itemMotion: LazyGridItemScope.() -> Modifier = {
        if (reduceMotion) Modifier else Modifier.animateItem()
    }
    val gridState = rememberLazyGridState()

    PullToRefreshBox(
        isRefreshing = s.catalogLoading && s.catalog.isNotEmpty(),
        onRefresh = vm::loadCatalog,
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyVerticalGrid(
            columns = GridCells.Adaptive(164.dp),
            state = gridState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            // Баннеры — первым делом, как на ПК: предупреждение должно попасться
            // на глаза раньше, чем человек полезет ставить приложение.
            if (s.banners.isNotEmpty()) {
                item(key = "banners", span = { GridItemSpan(maxLineSpan) }) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        s.banners.forEach { banner -> CatalogBannerCard(banner) }
                    }
                }
            }
            item(key = "header", span = { GridItemSpan(maxLineSpan) }) {
                CatalogHeader(
                    s = s,
                    deviceIos = deviceIos,
                    catalogSort = catalogSort,
                    onSort = { catalogSort = it },
                    compatibility = compatibility,
                    onCompatibility = { compatibility = it },
                    onRefresh = vm::loadCatalog,
                    onSearch = vm::setSearch,
                    onGroup = vm::setGroup,
                    onDismissRegion = vm::dismissRegionNotice,
                    onSelectMode = vm::setSelectMode,
                    onInstallSelected = { vm.installSelected(goInstalls) },
                )
            }
            when {
                s.catalogLoading && s.catalog.isEmpty() -> {
                    // Скелет вместо одинокого спиннера: сетка не прыгает, когда
                    // карточки приходят.
                    items(6, key = { "skeleton-$it" }) { SkeletonCard(reduceMotion = s.settings.staticLoaders) }
                }
                s.catalog.isEmpty() && s.catalogError.isBlank() -> {
                    item(key = "catalog-empty", span = { GridItemSpan(maxLineSpan) }) {
                        EmptyState(
                            title = stringResource(R.string.cat_katalog_poka_pust),
                            text = stringResource(R.string.cat_potyanite_ekran_vniz_ili),
                            icon = Icons.Outlined.Storefront,
                        )
                    }
                }
                s.catalog.isNotEmpty() && displayedApps.isEmpty() && displayedSections == null -> {
                    item(key = "catalog-nothing", span = { GridItemSpan(maxLineSpan) }) {
                        val bank = detectBankAlt(s.search)
                        EmptyState(
                            title = stringResource(R.string.cat_v_kataloge_nichego_ne),
                            text = stringResource(R.string.cat_poprobuyte_polnoe_nazvanie_sokraschenie),
                            icon = Icons.Outlined.SearchOff,
                        ) {
                            Spacer(Modifier.height(12.dp))
                            Text(
                                stringResource(R.string.cat_v_kataloge_sobrany_proverennye),
                                color = c.muted,
                                style = MaterialTheme.typography.bodySmall,
                                textAlign = TextAlign.Center,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(c.inset)
                                    .padding(12.dp),
                            )
                            if (bank != null) {
                                Spacer(Modifier.height(12.dp))
                                Text(
                                    stringResource(R.string.cat_v_kataloge_net_podhodyaschey, bank.displayName()),
                                    color = c.text,
                                    style = MaterialTheme.typography.bodyMedium,
                                    textAlign = TextAlign.Center,
                                )
                                Spacer(Modifier.height(12.dp))
                                PrimaryButton(stringResource(R.string.cat_alternativnyy_sposob_ustanovki), onClick = vm::openBankAlt, modifier = Modifier.fillMaxWidth())
                            }
                        }
                    }
                }
            }
            val favoriteApps = if (s.search.isBlank() && catalogSort == "default" && compatibility == "all") {
                s.catalog.filter { it.id in favorites }.distinctBy { it.id }
            } else emptyList()
            if (favoriteApps.isNotEmpty()) {
                item(key = "g-favorites", span = { GridItemSpan(maxLineSpan) }) {
                    GridSectionHeader(stringResource(R.string.cat_izbrannoe), favoriteApps.size, star = true)
                }
                items(favoriteApps, key = { "fav-${it.id}" }) { app ->
                    CatalogAppCard(
                        app = app,
                        favorite = true,
                        selectable = s.selectMode,
                        selected = app.id in s.selectedAppIds,
                        onToggleFavorite = { onFavorite(app) },
                        onClick = { onCatalogCard(app) },
                        modifier = itemMotion(),
                    )
                }
            }
            if (displayedSections != null) {
                // Ключи уникальны на всю сетку: приложение, попавшее в два раздела
                // (или дважды в ответ сервера), раньше роняло экран с
                // «Key was already used».
                val seen = HashSet<String>()
                displayedSections.forEach { section ->
                    val sectionApps = section.apps.filter { seen.add(it.id) }
                    if (sectionApps.isEmpty()) return@forEach
                    item(key = "g-${section.id}", span = { GridItemSpan(maxLineSpan) }) {
                        GridSectionHeader(section.title, sectionApps.size)
                    }
                    items(sectionApps, key = { it.id }) { app ->
                        CatalogAppCard(
                            app = app,
                            favorite = app.id in favorites,
                            selectable = s.selectMode,
                            selected = app.id in s.selectedAppIds,
                            onToggleFavorite = { onFavorite(app) },
                            onClick = { onCatalogCard(app) },
                            modifier = itemMotion(),
                        )
                    }
                }
            } else {
                items(displayedApps, key = { it.id }) { app ->
                    CatalogAppCard(
                        app = app,
                        favorite = app.id in favorites,
                        selectable = s.selectMode,
                        selected = app.id in s.selectedAppIds,
                        onToggleFavorite = { onFavorite(app) },
                        onClick = { onCatalogCard(app) },
                        modifier = itemMotion(),
                    )
                }
            }
            // ── Результаты App Store ─────────────────────────────────────────
            // Раздел есть всегда, когда введено от двух символов, — как на ПК:
            // со спиннером «Ищем…», ошибкой или пустым состоянием.
            if (typedQuery) {
                item(key = "store-title", span = { GridItemSpan(maxLineSpan) }) {
                    Column(Modifier.fillMaxWidth().padding(top = 12.dp)) {
                        Box(Modifier.fillMaxWidth().height(1.dp).background(c.divider))
                        Spacer(Modifier.height(16.dp))
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Storefront, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                stringResource(R.string.cat_rezultaty_app_store),
                                color = c.text,
                                style = MaterialTheme.typography.titleLarge,
                                modifier = Modifier
                                    .weight(1f)
                                    .semantics { heading() },
                            )
                            if (s.storeSearching || s.devSearching) {
                                CircularProgressIndicator(Modifier.size(14.dp), color = c.brandSoft, strokeWidth = 2.dp)
                                Spacer(Modifier.width(6.dp))
                                Text(stringResource(R.string.cat_ischem), color = c.muted, style = MaterialTheme.typography.bodySmall)
                            } else if (mergedStore.isNotEmpty()) {
                                CountPill(mergedStore.size)
                            }
                        }
                        if (direct != null) {
                            Spacer(Modifier.height(12.dp))
                            Text(direct, color = c.text, style = MaterialTheme.typography.titleMedium)
                            DialogBody("Нет данных в поиске. Попробуйте скачать напрямую.")
                            Spacer(Modifier.height(8.dp))
                            PrimaryButton("Скачать IPA", { vm.openStoreAction(direct, direct, true) }, Modifier.fillMaxWidth())
                            TextAction("Купить для Apple ID", onClick = { vm.openStoreAction(direct, direct, false) })
                        } else if (s.storeSearchError.isNotBlank()) {
                            StatusLine(s.storeSearchError, error = true)
                        }
                    }
                }
                if (s.storeSearching && s.storeHits.isEmpty()) {
                    items(4, key = { "store-skeleton-$it" }) { SkeletonCard(reduceMotion = s.settings.staticLoaders) }
                }
                if (!s.storeSearching && s.storeHits.isNotEmpty() && mergedStore.isEmpty()) {
                    item(key = "store-all-merged", span = { GridItemSpan(maxLineSpan) }) {
                        Notice(
                            title = stringResource(R.string.cat_vse_chto_nashlos_v),
                            tone = NoticeTone.Success,
                        )
                    }
                }
                if (direct == null && !s.storeSearching && !s.devSearching && s.storeHits.isEmpty() &&
                    s.devHits.isEmpty() && s.storeSearchError.isBlank()
                ) {
                    item(key = "store-empty", span = { GridItemSpan(maxLineSpan) }) {
                        EmptyState(
                            title = stringResource(R.string.cat_v_app_store_nichego),
                            text = stringResource(R.string.cat_poprobuyte_drugoe_nazvanie_ssylku),
                            icon = Icons.Outlined.SearchOff,
                        )
                    }
                }
                items(mergedStore, key = { m -> m.catalog?.let { "sc-${it.id}" } ?: "s${m.hit.adamId}" }) { m ->
                    val catalogApp = m.catalog
                    if (catalogApp != null) {
                        CatalogAppCard(
                            app = catalogApp,
                            favorite = catalogApp.id in favorites,
                            onAccount = m.hit.foundOnAccount,
                            onToggleFavorite = { onFavorite(catalogApp) },
                            onClick = { vm.openOffer(catalogApp) },
                            modifier = itemMotion(),
                        )
                    } else {
                        StoreHitCard(m.hit, modifier = itemMotion()) { vm.openStoreHit(m.hit) }
                    }
                }
                // Разработчики — под приложениями, как на ПК: сначала то, что
                // искали, потом «а кто это сделал и что ещё у него есть».
                if (devHits.isNotEmpty()) {
                    item(key = "dev-title", span = { GridItemSpan(maxLineSpan) }) {
                        Row(Modifier.fillMaxWidth().padding(top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(
                                stringResource(R.string.cat_razrabotchiki),
                                color = c.text,
                                style = MaterialTheme.typography.titleLarge,
                                modifier = Modifier.semantics { heading() },
                            )
                            Spacer(Modifier.width(8.dp))
                            Text("${devHits.size} ${pluralDevs(devHits.size)}", color = c.muted, style = MaterialTheme.typography.bodySmall)
                        }
                    }
                    items(devHits, key = { "dev-${it.artistId}" }, span = { GridItemSpan(maxLineSpan) }) { dev ->
                        DeveloperRow(dev, modifier = itemMotion()) { vm.openDeveloper(dev) }
                    }
                }
            }
        }
    }

    if (s.offerLoading) {
        // Окно загрузки закрывается «Назад» или нажатием мимо — подбор версии
        // отменяется. Раньше закрыть его было нельзя ничем.
        Dialog(onDismissRequest = vm::cancelOpenOffer) {
            DialogSurface {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    CircularProgressIndicator(Modifier.size(24.dp), color = c.brandSoft, strokeWidth = 2.5.dp)
                    Text(stringResource(R.string.cat_otkryvaem_prilozhenie), color = c.text, style = MaterialTheme.typography.bodyLarge, modifier = Modifier.weight(1f))
                }
                Spacer(Modifier.height(16.dp))
                SecondaryButton(stringResource(R.string.acc_otmena), onClick = vm::cancelOpenOffer, modifier = Modifier.fillMaxWidth())
            }
        }
    }

    if (s.offerError.isNotBlank() && s.offer == null && !s.offerLoading) {
        Dialog(onDismissRequest = vm::closeOfferError) {
            DialogSurface(scroll = true) {
                DialogTitle(stringResource(R.string.cat_ne_udalos_podobrat_versiyu))
                Spacer(Modifier.height(10.dp))
                StatusLine(s.offerError, error = true)
                Spacer(Modifier.height(16.dp))
                SecondaryButton(stringResource(R.string.cat_zakryt), onClick = vm::closeOfferError, modifier = Modifier.fillMaxWidth())
            }
        }
    }

    s.offer?.let { offer ->
        Dialog(
            onDismissRequest = vm::closeOffer,
            properties = DialogProperties(usePlatformDefaultWidth = true),
        ) {
            val offerActivation = remember(offer.appId, s.catalog) { vm.activationFor(offer.appId) }
            OfferDialog(
                offer = offer,
                versions = s.versions,
                versionsLoading = s.versionsLoading,
                versionsError = s.versionsError,
                versionsSearch = s.versionsSearch,
                versionsVisibleCount = s.versionsVisibleCount,
                chosenStore = s.chosenVersion,
                iosPending = s.versionsIosPending,
                error = s.offerError,
                showRestore = offer.showAccountVersions,
                onChooseStore = vm::chooseVersion,
                onSearchVersions = vm::setVersionsSearch,
                onMoreVersions = vm::showMoreVersions,
                onRefreshVersions = vm::refreshStoreVersions,
                onPickForDevice = vm::pickVersionForDevice,
                versionFitBusy = s.versionFitBusy,
                onInstall = { vm.queueOffer(true) { goInstalls() } },
                onExport = startExport,
                onPurchase = { vm.openStoreAction(offer.appStoreId.orEmpty().trim(), offer.appTitle, false) },
                onBankAlt = vm::openBankAlt,
                activationCount = offerActivation?.items?.size ?: 0,
                onActivation = { offerActivation?.let { vm.openActivation(offer.appTitle, it) } },
                onOtherVersions = vm::openRestoreVersions,
                onAccount = goAccount,
                onClose = vm::closeOffer,
            )
        }
    }

    s.storeAction?.let { action ->
        StoreActionDialog(action, vm::editStoreAction, onAccount = {
            vm.editStoreAction(null)
            vm.closeOffer()
            goAccount()
        }) {
            if (action.download && !vm.engine.settings.canExportToDownloads()) {
                directPending = true
                folderPicker.launch(null)
            } else if (vm.submitStoreAction()) goInstalls()
        }
    }

    if (s.restoreOpen && s.offer != null) {
        Dialog(
            onDismissRequest = { if (!s.restoreLoading) vm.closeRestoreVersions() },
            properties = DialogProperties(usePlatformDefaultWidth = true),
        ) {
            RestoreDialog(
                appTitle = s.offer?.appTitle.orEmpty(),
                scan = s.restoreScan,
                loading = s.restoreLoading,
                search = s.restoreSearch,
                visibleCount = s.restoreVisibleCount,
                onSearch = vm::setRestoreSearch,
                onMore = vm::showMoreRestore,
                onRefresh = vm::refreshRestoreVersions,
                onPick = vm::chooseRestoreItem,
                onClose = vm::closeRestoreVersions,
            )
        }
    }

    val openedDev = s.openedDeveloper
    if (openedDev != null) {
        Dialog(
            onDismissRequest = { if (!s.developerBatchBusy) vm.closeDeveloper() },
            properties = DialogProperties(usePlatformDefaultWidth = true),
        ) {
            DeveloperDialog(
                dev = openedDev,
                apps = s.developerApps,
                loading = s.developerLoading,
                error = s.developerError,
                picked = s.developerPicked,
                batchBusy = s.developerBatchBusy,
                onTogglePick = vm::toggleDeveloperPick,
                onToggleAll = vm::toggleDeveloperPickAll,
                onDownloadPicked = {
                    if (!vm.engine.settings.canExportToDownloads()) {
                        devExportPending = true
                        folderPicker.launch(null)
                    } else {
                        vm.queueDeveloperPicked(goInstalls)
                    }
                },
                onOpen = { hit ->
                    vm.closeDeveloper()
                    vm.openStoreHit(hit)
                },
                onClose = vm::closeDeveloper,
            )
        }
    }
    if (s.bankAltOpen) {
        val bank = detectBankAlt(
            s.offer?.appId,
            s.offer?.appTitle,
            s.offer?.title,
            *(s.offer?.aliases?.toTypedArray() ?: emptyArray()),
            s.search,
        )
        Dialog(onDismissRequest = vm::closeBankAlt) {
            DialogSurface(scroll = true) {
                DialogTitle(stringResource(R.string.cat_alternativnyy_sposob) + (bank?.let { " · ${it.displayName()}" } ?: ""))
                Spacer(Modifier.height(10.dp))
                if (bank == null) {
                    DialogBody(
                        stringResource(R.string.cat_etot_sposob_est_tolko),
                    )
                    Spacer(Modifier.height(16.dp))
                    SecondaryButton(stringResource(R.string.cat_ponyatno), onClick = vm::closeBankAlt, modifier = Modifier.fillMaxWidth())
                } else {
                    when (s.bankAltStep) {
                        "phone" -> {
                            DialogBody(
                                stringResource(R.string.cat_bank_prishlet_sms_i),
                            )
                            Spacer(Modifier.height(12.dp))
                            SignumField(
                                s.bankAltPhone,
                                vm::setBankAltPhone,
                                placeholder = "+7 999 123-45-67",
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.Phone),
                            )
                            Spacer(Modifier.height(12.dp))
                            PrimaryButton(
                                stringResource(R.string.cat_poluchit_kod),
                                onClick = { vm.bankAltSendSms(bank.name.lowercase()) },
                                loading = s.bankAltBusy,
                                enabled = s.bankAltPhone.isNotBlank(),
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        "code" -> {
                            DialogBody(stringResource(R.string.cat_vvedite_kod_iz_sms))
                            Spacer(Modifier.height(12.dp))
                            SignumField(
                                s.bankAltCode,
                                vm::setBankAltCode,
                                placeholder = stringResource(R.string.cat_kod_iz_sms),
                                keyboard = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                            )
                            Spacer(Modifier.height(12.dp))
                            PrimaryButton(
                                stringResource(R.string.acc_podtverdit),
                                onClick = vm::bankAltConfirm,
                                loading = s.bankAltBusy,
                                enabled = s.bankAltCode.isNotBlank(),
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        else -> {
                            // Логин и пароль показываем крупно и с возможностью
                            // скопировать: их придётся вводить на самом iPhone.
                            DialogBody(stringResource(R.string.cat_voydite_etim_apple_id))
                            Spacer(Modifier.height(12.dp))
                            CopyRow(stringResource(R.string.cat_login), s.bankAltLogin)
                            Spacer(Modifier.height(8.dp))
                            CopyRow(stringResource(R.string.acc_parol), s.bankAltPassword)
                            if (s.bankAltLink.isNotBlank()) {
                                Spacer(Modifier.height(8.dp))
                                CopyRow(stringResource(R.string.cat_ssylka), s.bankAltLink)
                            }
                        }
                    }
                    StatusLine(s.bankAltMessage)
                    Spacer(Modifier.height(12.dp))
                    SecondaryButton(stringResource(R.string.cat_zakryt), onClick = vm::closeBankAlt, modifier = Modifier.fillMaxWidth())
                }
            }
        }
    }
}

/** Шапка каталога: заголовок, подсказка про кабель, поиск, группы, сортировка и выбор. */
@Composable
private fun CatalogHeader(
    s: pw.appbank.signum.ui.UiState,
    deviceIos: String?,
    catalogSort: String,
    onSort: (String) -> Unit,
    compatibility: String,
    onCompatibility: (String) -> Unit,
    onRefresh: () -> Unit,
    onSearch: (String) -> Unit,
    onGroup: (String) -> Unit,
    onDismissRegion: () -> Unit,
    onSelectMode: (Boolean) -> Unit,
    onInstallSelected: () -> Unit,
) {
    val c = signumColors
    val groups = remember(s.groups) { s.groups.sortedByDescending { it.priority ?: 0 } }
    Column {
        PageHeader(
            title = stringResource(R.string.cat_katalog),
            subtitle = deviceIos?.let { stringResource(R.string.cat_banki_i_vazhnye_prilozheniya, it) }
                ?: stringResource(R.string.cat_banki_i_vazhnye_prilozheniya_2),
        ) {
            SecondaryButton(
                stringResource(R.string.dev_obnovit),
                onClick = onRefresh,
                icon = Icons.Outlined.Refresh,
                loading = s.catalogLoading,
            )
        }
        // Подсказка про кабель нужна, пока iPhone не подключён; когда он уже
        // на связи, она только отодвигала каталог вниз.
        if (deviceIos == null) {
            Spacer(Modifier.height(14.dp))
            PromoBanner(
                title = stringResource(R.string.cat_iphone_po_provodu),
                text = stringResource(R.string.cat_podklyuchite_kabel_razblokiruyte_iphone),
            )
        }
        Spacer(Modifier.height(14.dp))
        SearchField(
            s.search,
            onSearch,
            placeholder = "Название, ссылка, App Store ID или Bundle ID",
        )
        if (groups.isNotEmpty()) {
            Spacer(Modifier.height(10.dp))
            ChipRow {
                FilterChip(stringResource(R.string.dev_vse), s.groupFilter == "all") { onGroup("all") }
                groups.forEach { g ->
                    FilterChip(g.title, s.groupFilter == g.id) { onGroup(g.id) }
                }
            }
        }
        Spacer(Modifier.height(4.dp))
        ChipRow(label = stringResource(R.string.cat_sortirovka)) {
            FilterChip(stringResource(R.string.cat_po_katalogu), catalogSort == "default") { onSort("default") }
            FilterChip(stringResource(R.string.cat_po_nazvaniyu), catalogSort == "name") { onSort("name") }
            FilterChip(stringResource(R.string.cat_po_minimalnoy_ios), catalogSort == "ios") { onSort("ios") }
        }
        if (deviceIos != null) {
            ChipRow(label = stringResource(R.string.cat_sovmestimost)) {
                FilterChip(stringResource(R.string.dev_vse), compatibility == "all") { onCompatibility("all") }
                FilterChip(stringResource(R.string.cat_podhodit_dlya_ios, deviceIos), compatibility == "yes", tone = ChipTone.Good) { onCompatibility("yes") }
                FilterChip(stringResource(R.string.cat_ne_podhodit), compatibility == "no", tone = ChipTone.Warn) { onCompatibility("no") }
            }
        }
        StatusLine(s.catalogError, error = true)
        if (s.regionNotice.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Notice(title = stringResource(R.string.set_strana_magazina), text = s.regionNotice, tone = NoticeTone.Warning) {
                TextAction(stringResource(R.string.cat_ponyatno), onClick = onDismissRegion)
            }
        }
        Spacer(Modifier.height(6.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (s.selectMode) {
                PrimaryButton(
                    if (s.bulkBusy) stringResource(R.string.inst_stavim)
                    else stringResource(R.string.cat_ustanovit_vybrannye) + if (s.selectedAppIds.isEmpty()) "" else " · ${s.selectedAppIds.size}",
                    onClick = onInstallSelected,
                    enabled = s.selectedAppIds.isNotEmpty(),
                    loading = s.bulkBusy,
                    icon = Icons.Outlined.InstallMobile,
                    modifier = Modifier.weight(1f),
                )
                Spacer(Modifier.width(8.dp))
                TextAction(stringResource(R.string.acc_otmena), onClick = { onSelectMode(false) }, color = c.muted)
            } else {
                Spacer(Modifier.weight(1f))
                TextAction(stringResource(R.string.cat_vybrat_neskolko), onClick = { onSelectMode(true) })
            }
        }
    }
}

/** Горизонтальный ряд чипов с необязательной подписью слева. */
@Composable
private fun ChipRow(label: String? = null, content: @Composable () -> Unit) {
    val c = signumColors
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (label != null) {
            Text(label, color = c.muted, style = MaterialTheme.typography.labelMedium)
        }
        content()
    }
}

@Composable
private fun DialogTitle(text: String) {
    Text(
        text,
        color = signumColors.text,
        style = MaterialTheme.typography.titleLarge,
        modifier = Modifier.semantics { heading() },
    )
}

@Composable
private fun DialogBody(text: String) {
    Text(text, color = signumColors.muted, style = MaterialTheme.typography.bodyMedium)
}

@Composable
private fun CountPill(count: Int) {
    val c = signumColors
    Box(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(c.inset)
            .padding(horizontal = 10.dp, vertical = 3.dp),
    ) {
        Text("$count", color = c.muted, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun StoreActionDialog(
    action: StoreAction,
    edit: (StoreAction?) -> Unit,
    onAccount: () -> Unit,
    submit: () -> Unit,
) {
    val back = {
        if (action.confirming && !action.started) edit(action.copy(confirming = false)) else edit(null)
    }
    Dialog(onDismissRequest = back) {
        DialogSurface(scroll = true) {
            val choosing = !action.confirming
            val verb = if (action.download) "Скачать IPA" else "Купить бесплатно"
            DialogTitle(when {
                action.running -> "Покупки: ${action.results.size} из ${action.selected.size}"
                action.started -> "Итоги покупок"
                choosing -> "Выберите Apple ID"
                else -> "Подтверждение"
            })
            Spacer(Modifier.height(8.dp))
            DialogBody(listOfNotNull(action.title, action.version ?: action.target).distinct().joinToString(" · "))
            Spacer(Modifier.height(12.dp))
            if (action.accounts.isEmpty()) {
                DialogBody("Войдите в Apple ID через нативный движок.")
                PrimaryButton("Открыть аккаунт", onAccount, Modifier.fillMaxWidth())
            } else if (choosing) {
                action.accounts.forEach { email ->
                    val checked = email in action.selected
                    Row(
                        Modifier.fillMaxWidth().toggleable(
                            value = checked, role = if (action.download) Role.RadioButton else Role.Checkbox,
                        ) { include ->
                            val next = when {
                                action.download -> setOf(email)
                                include -> action.selected + email
                                else -> action.selected - email
                            }
                            edit(action.copy(selected = next))
                        }.minimumInteractiveComponentSize(),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (action.download) RadioButton(checked, null) else Checkbox(checked, null)
                        Spacer(Modifier.width(12.dp))
                        Text(email, color = signumColors.text)
                    }
                }
                PrimaryButton("Далее", { edit(action.copy(confirming = true)) }, Modifier.fillMaxWidth(),
                    enabled = action.selected.isNotEmpty())
            } else {
                if (!action.started) DialogBody(if (action.download) "Если нужно, приложение будет куплено бесплатно."
                    else "Добавить в покупки выбранных Apple ID?")
                val selected = action.accounts.filter { it in action.selected }
                selected.forEachIndexed { index, email ->
                    Spacer(Modifier.height(12.dp))
                    Text(email, color = signumColors.text)
                    if (action.started) DialogBody(action.results[email] ?: if (index == action.results.size) "Покупаем…" else "В очереди")
                }
                Spacer(Modifier.height(16.dp))
                if (!action.started) PrimaryButton(verb, submit, Modifier.fillMaxWidth())
                if (action.running) CircularProgressIndicator(Modifier.size(24.dp), color = signumColors.brandSoft)
            }
            if (!action.running) SecondaryButton(when {
                action.started -> "Готово"
                choosing -> "Отмена"
                else -> "Назад"
            }, back, Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun OfferDialog(
    offer: CatalogInstallOffer,
    versions: List<AppStoreVersion>,
    versionsLoading: Boolean,
    versionsError: String,
    versionsSearch: String,
    versionsVisibleCount: Int,
    chosenStore: AppStoreVersion?,
    iosPending: Set<String>,
    error: String,
    showRestore: Boolean,
    onChooseStore: (AppStoreVersion) -> Unit,
    onSearchVersions: (String) -> Unit,
    onMoreVersions: () -> Unit,
    onRefreshVersions: () -> Unit,
    onPickForDevice: () -> Unit,
    versionFitBusy: Boolean,
    onInstall: () -> Unit,
    onExport: () -> Unit,
    onPurchase: () -> Unit,
    onBankAlt: () -> Unit,
    activationCount: Int,
    onActivation: () -> Unit,
    onOtherVersions: () -> Unit,
    onAccount: () -> Unit,
    onClose: () -> Unit,
) {
    val c = signumColors
    val bank = detectBankAlt(offer.appId, offer.appTitle, offer.title, *offer.aliases.toTypedArray())
    val filtered = remember(versions, versionsSearch) {
        versions
            .filter { CatalogResolve.versionMatchesSearch(it.version, it.externalVersionId, versionsSearch) }
            .distinctBy { it.externalVersionId }
    }
    DialogSurface(Modifier.heightIn(max = 680.dp), scroll = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AppIcon(offer.iconUrl, offer.appTitle, c.brand, size = 60.dp, corner = 16.dp, glow = false)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    offer.appTitle,
                    color = c.text,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.semantics { heading() },
                )
                Spacer(Modifier.height(2.dp))
                Text(
                    listOfNotNull(
                        offer.title.takeIf { it.isNotBlank() && it != offer.appTitle },
                        CatalogSearch.formatVersion(offer.version, offer.minIos),
                    ).joinToString(" · "),
                    color = c.muted,
                    style = MaterialTheme.typography.bodySmall,
                    maxLines = 2,
                )
            }
        }
        Spacer(Modifier.height(14.dp))
        val store = offer.source == "app_store"
        if (offer.inStore && !offer.appStoreId.isNullOrBlank()) {
            pw.appbank.signum.ui.components.StoreRegions(offer.appStoreId)
        }
        if (!store || offer.message.isNotBlank()) {
            Notice(
                title = if (store) "App Store" else stringResource(R.string.cat_vosstanovlenie_iz_pokupok),
                text = offer.message,
                tone = if (store) NoticeTone.Success else NoticeTone.Warning,
            )
        }
        if (offer.deviceCompatible == false) {
            Spacer(Modifier.height(10.dp))
            Notice(
                title = stringResource(R.string.cat_iphone_ne_podderzhivaet_eto),
                text = stringResource(
                    R.string.cat_nuzhna_ios_ustanovit_mozhno,
                    offer.minIos.orEmpty(),
                    offer.deviceIos?.let { stringResource(R.string.cat_u_vas, it) } ?: "",
                ),
                tone = NoticeTone.Warning,
            )
        }
        StatusLine(error, error = true)
        if (StoreSearch.isAdamId(offer.appStoreId.orEmpty())) {
            TextAction("Купить для Apple ID", onClick = onPurchase)
        }
        Spacer(Modifier.height(14.dp))
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(c.inset)
                .border(1.dp, c.border, RoundedCornerShape(16.dp))
                .padding(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(stringResource(R.string.cat_versiya_dlya_skachivaniya), color = c.text, style = MaterialTheme.typography.titleSmall)
                    if (!versionsLoading && versions.isNotEmpty()) {
                        val shown = minOf(versionsVisibleCount, filtered.size)
                        Text(
                            if (versionsSearch.isNotBlank()) stringResource(R.string.cat_iz_vsego, shown, filtered.size, versions.size)
                            else stringResource(R.string.cat_iz, shown, versions.size),
                            color = c.muted,
                            style = MaterialTheme.typography.labelMedium,
                        )
                    }
                }
                if (!offer.deviceIos.isNullOrBlank() && !offer.appStoreId.isNullOrBlank()) {
                    TextAction(
                        if (versionFitBusy) stringResource(R.string.cat_podbiraem) else stringResource(R.string.cat_podobrat),
                        onClick = onPickForDevice,
                        enabled = !versionFitBusy && !versionsLoading,
                    )
                }
                TextAction(
                    stringResource(R.string.dev_obnovit),
                    onClick = onRefreshVersions,
                    enabled = !versionsLoading && !offer.appStoreId.isNullOrBlank(),
                )
            }
            when {
                versionsLoading -> {
                    Spacer(Modifier.height(8.dp))
                    repeat(3) {
                        SkeletonBlock(Modifier.fillMaxWidth().padding(vertical = 4.dp), height = 40.dp, corner = 10.dp)
                    }
                }
                versionsError.isNotBlank() -> {
                    StatusLine(versionsError, error = true)
                    if (versionsError.contains("войдите", true) || versionsError.contains("аккаунт", true) ||
                        versionsError.contains("сессия", true) || versionsError.contains("token", true)
                    ) {
                        TextAction(stringResource(R.string.cat_otkryt_akkaunt), onClick = onAccount)
                    }
                }
                versions.isEmpty() -> {
                    Spacer(Modifier.height(8.dp))
                    Text(
                        stringResource(R.string.cat_prilozheniya_esche_net_v),
                        color = c.muted,
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
                else -> {
                    Spacer(Modifier.height(8.dp))
                    SearchField(versionsSearch, onSearchVersions, placeholder = stringResource(R.string.cat_nomer_versii_ili_sborki))
                    Spacer(Modifier.height(6.dp))
                    val page = filtered.take(versionsVisibleCount)
                    if (page.isEmpty()) {
                        Text(
                            stringResource(R.string.cat_nichego_ne_naydeno_po, versionsSearch.trim()),
                            color = c.muted,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier.padding(vertical = 6.dp),
                        )
                    } else {
                        Column(Modifier.selectableGroup()) {
                            page.forEach { version ->
                                VersionRow(
                                    title = CatalogResolve.formatAppStoreVersionLabel(version.version, version.externalVersionId),
                                    subtitle = buildString {
                                        append(version.externalVersionId)
                                        if (version.isLatest) append(stringResource(R.string.cat_poslednyaya))
                                        // «В покупках» построчно не пишем: покупка на аккаунте
                                        // одна на все версии сразу, и метка ничего не значила.
                                        version.minIos?.trim()?.takeIf { it.isNotEmpty() }?.let { need ->
                                            append(" · iOS $need+")
                                        }
                                    },
                                    incompatible = version.minIos?.trim()?.takeIf { it.isNotEmpty() }?.let { need ->
                                        val have = offer.deviceIos?.trim().orEmpty()
                                        have.isNotEmpty() && CatalogResolve.compareIos(have, need) < 0
                                    } == true,
                                    selected = chosenStore?.externalVersionId == version.externalVersionId,
                                    iosLoading = version.minIos.isNullOrBlank() && version.externalVersionId in iosPending,
                                    onClick = { onChooseStore(version) },
                                )
                            }
                        }
                        if (versionsVisibleCount < filtered.size) {
                            Spacer(Modifier.height(6.dp))
                            SecondaryButton(
                                stringResource(R.string.cat_esche_iz, minOf(12, filtered.size - versionsVisibleCount), filtered.size - versionsVisibleCount),
                                onClick = onMoreVersions,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }
        }
        Spacer(Modifier.height(16.dp))
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton(
                if (offer.installedOnDevice) stringResource(R.string.cat_pereustanovit_na_iphone) else stringResource(R.string.sign_ustanovit_na_iphone),
                onClick = onInstall,
                icon = Icons.Outlined.InstallMobile,
                modifier = Modifier.fillMaxWidth(),
            )
            SecondaryButton(stringResource(R.string.cat_skachat_fayl), onClick = onExport, icon = Icons.Outlined.Download, modifier = Modifier.fillMaxWidth())
            if (bank != null) {
                SecondaryButton(
                    stringResource(R.string.cat_alternativnyy_sposob_2, bank.displayName()),
                    onClick = onBankAlt,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (activationCount > 0) {
                SecondaryButton(
                    if (activationCount == 1) stringResource(R.string.cat_aktivatsiya_qr) else stringResource(R.string.cat_aktivatsiya_vse_qr, activationCount),
                    onClick = onActivation,
                    icon = Icons.Outlined.QrCode2,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            if (showRestore) {
                SecondaryButton(stringResource(R.string.cat_vybrat_druguyu_versiyu), onClick = onOtherVersions, icon = Icons.Outlined.Restore, modifier = Modifier.fillMaxWidth())
            }
            TextAction(stringResource(R.string.cat_zakryt), onClick = onClose, color = c.muted, modifier = Modifier.align(Alignment.CenterHorizontally))
        }
    }
}

@Composable
private fun RestoreDialog(
    appTitle: String,
    scan: AccountRestoreScan?,
    loading: Boolean,
    search: String,
    visibleCount: Int,
    onSearch: (String) -> Unit,
    onMore: () -> Unit,
    onRefresh: () -> Unit,
    onPick: (AccountRestoreVersion) -> Unit,
    onClose: () -> Unit,
) {
    val c = signumColors
    val items = scan?.items.orEmpty()
    val filtered = remember(items, search) {
        val q = search.trim().lowercase()
        items.filter { item ->
            if (q.isEmpty()) true
            else listOf(item.version, item.appStoreId, item.bundleId, item.title, item.description)
                .filterNotNull()
                .joinToString(" ")
                .lowercase()
                .contains(q) || (item.appStoreId ?: "").contains(q.replace(" ", ""))
        }
    }
    DialogSurface(Modifier.heightIn(max = 680.dp), scroll = true) {
        DialogTitle(stringResource(R.string.cat_drugie_versii, appTitle))
        Spacer(Modifier.height(4.dp))
        Text(
            when {
                loading -> stringResource(R.string.cat_ischem_versii_v_pokupkah)
                !scan?.deviceIos.isNullOrBlank() -> stringResource(R.string.cat_tolko_versii_iz_pokupok, scan?.deviceIos.orEmpty())
                else -> stringResource(R.string.cat_tolko_versii_iz_pokupok_2)
            },
            color = c.muted,
            style = MaterialTheme.typography.bodySmall,
        )
        if (!loading) {
            TextAction(stringResource(R.string.cat_obnovit_spisok), onClick = onRefresh)
        }
        Spacer(Modifier.height(8.dp))
        if (loading) {
            repeat(3) {
                SkeletonBlock(Modifier.fillMaxWidth().padding(vertical = 5.dp), height = 64.dp, corner = 14.dp)
            }
        } else if (items.isEmpty()) {
            Text(
                scan?.message?.trim().orEmpty().ifEmpty { stringResource(R.string.cat_drugih_versiy_etogo_prilozheniya) },
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
            )
        } else {
            SearchField(search, onSearch, placeholder = stringResource(R.string.cat_poisk_po_versii_ili))
            Spacer(Modifier.height(6.dp))
            Text(
                if (filtered.isEmpty()) stringResource(R.string.cat_net_sovpadeniy) else stringResource(R.string.cat_iz, minOf(visibleCount, filtered.size), filtered.size),
                color = c.muted,
                style = MaterialTheme.typography.labelMedium,
            )
            if (filtered.isEmpty()) {
                Spacer(Modifier.height(8.dp))
                Text(stringResource(R.string.cat_nichego_ne_naydeno_po, search.trim()), color = c.muted, style = MaterialTheme.typography.bodyMedium)
            } else {
                filtered.take(visibleCount).forEach { item ->
                    RestoreItemRow(item, scan?.deviceIos, onPick)
                }
                if (visibleCount < filtered.size) {
                    Spacer(Modifier.height(8.dp))
                    SecondaryButton(
                        stringResource(R.string.cat_esche_iz, minOf(12, filtered.size - visibleCount), filtered.size - visibleCount),
                        onClick = onMore,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        SecondaryButton(stringResource(R.string.cat_nazad), onClick = onClose, modifier = Modifier.fillMaxWidth(), enabled = !loading)
    }
}

@Composable
private fun RestoreItemRow(
    item: AccountRestoreVersion,
    deviceIos: String?,
    onPick: (AccountRestoreVersion) -> Unit,
) {
    val c = signumColors
    Row(
        Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(c.inset)
            .clickable(role = Role.Button) { onPick(item) }
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AppIcon(item.iconUrl, item.appTitle, c.brand, size = 44.dp, corner = 11.dp, glow = false)
        Spacer(Modifier.size(10.dp))
        Column(Modifier.weight(1f)) {
            Text(item.title, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(CatalogSearch.formatVersion(item.version, item.minIos), color = c.brandSoft, style = MaterialTheme.typography.bodySmall)
            if (item.installedOnDevice) {
                Text(stringResource(R.string.cat_uzhe_na_iphone) + (item.installedVersion?.let { " · v$it" } ?: ""), color = c.info, style = MaterialTheme.typography.labelMedium)
            }
            if (item.deviceCompatible == false) {
                Text(stringResource(R.string.cat_ne_zapustitsya_na_ios, deviceIos ?: stringResource(R.string.cat_ustroystva)), color = c.warning, style = MaterialTheme.typography.labelMedium)
            }
            Spacer(Modifier.height(4.dp))
            Row(
                Modifier.horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                StatusChip(if (item.inStore) "App Store" else stringResource(R.string.cat_ne_v_store), if (item.inStore) c.success else c.muted)
                if (item.installedOnDevice) StatusChip(stringResource(R.string.inst_ustanovleno), c.info)
                if (item.deviceCompatible == true) StatusChip(stringResource(R.string.cat_podhodit), c.success)
                if (item.deviceCompatible == false) StatusChip(stringResource(R.string.cat_ne_zapustitsya), c.warning)
            }
        }
    }
}

/** Строка версии: радиокнопка, номер и подпись; несовместимая — с предупреждением. */
@Composable
private fun VersionRow(
    title: String,
    subtitle: String,
    selected: Boolean,
    incompatible: Boolean = false,
    iosLoading: Boolean = false,
    onClick: () -> Unit,
) {
    val c = signumColors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) c.brand.copy(0.14f) else Color.Transparent)
            .selectable(selected = selected, role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(20.dp)
                .border(2.dp, if (selected) c.brandSoft else c.muted, CircleShape)
                .padding(4.dp),
        ) {
            if (selected) {
                Box(Modifier.fillMaxSize().clip(CircleShape).background(c.brandSoft))
            }
        }
        Spacer(Modifier.size(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            if (incompatible) {
                Text(stringResource(R.string.cat_ne_zapustitsya_na_etom), color = c.warning, style = MaterialTheme.typography.labelMedium)
            }
        }
        if (iosLoading) {
            // Совместимость ещё уточняется — как «iOS…» на ПК.
            Spacer(Modifier.size(8.dp))
            CircularProgressIndicator(Modifier.size(12.dp), color = c.muted, strokeWidth = 1.5.dp)
            Spacer(Modifier.size(4.dp))
            Text("iOS…", color = c.muted, style = MaterialTheme.typography.labelMedium)
        }
    }
}

private val RU_COLLATOR: java.text.Collator = java.text.Collator.getInstance(java.util.Locale.forLanguageTag("ru"))

/** Тон чипа фильтра: обычный, «подходит» (зелёный), «не подходит» (янтарный) — как на ПК. */
private enum class ChipTone { Brand, Good, Warn }

private fun toneColor(c: SignumColors, tone: ChipTone): Color = when (tone) {
    ChipTone.Brand -> c.brandSoft
    ChipTone.Good -> c.success
    ChipTone.Warn -> c.warning
}

/**
 * Чип фильтра. Видимая высота 36 dp, зона касания — 48 dp; выбранный чип
 * отмечен галочкой, чтобы его было видно и без цвета.
 */
@Composable
private fun FilterChip(label: String, selected: Boolean, tone: ChipTone = ChipTone.Brand, onClick: () -> Unit) {
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    val shape = RoundedCornerShape(12.dp)
    val accent = toneColor(c, tone)
    Row(
        Modifier
            .minimumInteractiveComponentSize()
            .heightIn(min = 36.dp)
            .clip(shape)
            .background(if (selected) accent.copy(alpha = 0.15f) else c.inset)
            .border(1.dp, if (selected) accent.copy(alpha = 0.4f) else c.border, shape)
            .selectable(selected = selected, role = Role.Tab) {
                if (!selected) {
                    haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                    onClick()
                }
            }
            .padding(horizontal = 12.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (selected) {
            Icon(Icons.Filled.Check, contentDescription = null, tint = accent, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(4.dp))
        }
        Text(
            label,
            color = if (selected) accent else c.muted,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
        )
    }
}

@Composable
private fun GridSectionHeader(title: String, count: Int, star: Boolean = false) {
    val c = signumColors
    Row(
        Modifier.fillMaxWidth().padding(top = 12.dp, bottom = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (star) {
            Icon(Icons.Filled.Star, contentDescription = null, tint = c.star, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(
            title,
            color = c.text,
            style = MaterialTheme.typography.titleLarge,
            modifier = Modifier
                .weight(1f)
                .semantics { heading() },
        )
        CountPill(count)
    }
}

/** Заглушка карточки, пока грузится каталог или идёт поиск. */
@Composable
private fun SkeletonCard(reduceMotion: Boolean) {
    Panel {
        Column(Modifier.fillMaxWidth().heightIn(min = CARD_MIN_HEIGHT)) {
            SkeletonBlock(Modifier.size(ICON_SIZE), height = ICON_SIZE, corner = ICON_CORNER, reduceMotion = reduceMotion)
            Spacer(Modifier.height(22.dp))
            SkeletonBlock(Modifier.fillMaxWidth(0.8f), height = 14.dp, corner = 6.dp, reduceMotion = reduceMotion)
            Spacer(Modifier.height(8.dp))
            SkeletonBlock(Modifier.fillMaxWidth(0.5f), height = 10.dp, corner = 6.dp, reduceMotion = reduceMotion)
        }
    }
}

@Composable
private fun EmptyState(
    title: String,
    text: String,
    icon: ImageVector = Icons.Outlined.Search,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    val c = signumColors
    Panel {
        Column(Modifier.fillMaxWidth().padding(vertical = 14.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Box(
                Modifier
                    .size(56.dp)
                    .clip(CircleShape)
                    .background(c.brand.copy(alpha = 0.12f)),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(26.dp))
            }
            Spacer(Modifier.height(12.dp))
            Text(title, color = c.text, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
            Spacer(Modifier.height(6.dp))
            Text(text, color = c.muted, style = MaterialTheme.typography.bodyMedium, textAlign = TextAlign.Center)
            extra()
        }
    }
}

private val ICON_SIZE = 72.dp
private val ICON_CORNER = 18.dp
private val CARD_MIN_HEIGHT = 196.dp

/** `#5b6cf0` из каталога → цвет; без цвета — фирменный, как на ПК. */
private fun accentColor(raw: String?, fallback: Color): Color {
    val hex = raw?.trim()?.removePrefix("#").orEmpty()
    val value = when (hex.length) {
        6 -> hex.toLongOrNull(16)?.let { 0xFF000000 or it }
        8 -> hex.toLongOrNull(16)
        else -> null
    } ?: return fallback
    return Color(value)
}

/**
 * Значок приложения со скруглением и мягкой подсветкой цвета приложения.
 * Не загрузился — первая буква на фирменном градиенте, как на ПК.
 */
@Composable
private fun AppIcon(url: String?, title: String, accent: Color, size: Dp = ICON_SIZE, corner: Dp = ICON_CORNER, glow: Boolean = true) {
    val c = signumColors
    var broken by remember(url) { mutableStateOf(false) }
    Box(contentAlignment = Alignment.Center) {
        if (glow) {
            Box(
                Modifier
                    .size(size + 18.dp)
                    .background(Brush.radialGradient(listOf(accent.copy(alpha = if (c.isDark) 0.35f else 0.22f), Color.Transparent))),
            )
        }
        val shape = RoundedCornerShape(corner)
        if (url.isNullOrBlank() || broken) {
            Box(
                Modifier.size(size).clip(shape).background(c.brandBrush),
                contentAlignment = Alignment.Center,
            ) {
                Text(title.take(1), color = c.onBrand, fontWeight = FontWeight.Black, fontSize = (size.value * 0.36f).sp)
            }
        } else {
            AsyncImage(
                url,
                contentDescription = null,
                onError = { broken = true },
                modifier = Modifier
                    .size(size)
                    .clip(shape)
                    .background(c.track)
                    .border(1.dp, c.border, shape),
                contentScale = ContentScale.Crop,
            )
        }
    }
}

private enum class BadgeTone { Good, Warn, Violet }

@Composable
private fun CardBadge(text: String, icon: ImageVector, tone: BadgeTone) {
    val c = signumColors
    val color = when (tone) {
        BadgeTone.Good -> c.success
        BadgeTone.Warn -> c.warning
        BadgeTone.Violet -> c.violet
    }
    val shape = RoundedCornerShape(8.dp)
    Row(
        Modifier
            .clip(shape)
            .background(color.copy(alpha = 0.12f))
            .border(1.dp, color.copy(alpha = 0.22f), shape)
            .padding(horizontal = 7.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(12.dp))
        Spacer(Modifier.width(4.dp))
        Text(
            text.uppercase(),
            color = color,
            style = MaterialTheme.typography.labelSmall,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Квадратная кнопка в углу карточки: избранное, выбор, «открыть».
 * Нажимаемая — с зоной касания 48 dp; декоративная — не фокусируется.
 */
@Composable
private fun CornerButton(
    icon: ImageVector,
    tint: Color,
    background: Color,
    contentDescription: String?,
    onClick: (() -> Unit)? = null,
) {
    Box(
        Modifier
            .then(if (onClick != null) Modifier.minimumInteractiveComponentSize() else Modifier)
            .size(36.dp)
            .clip(RoundedCornerShape(11.dp))
            .background(background)
            .then(if (onClick != null) Modifier.clickable(role = Role.Button, onClick = onClick) else Modifier),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = contentDescription, tint = tint, modifier = Modifier.size(18.dp))
    }
}

/**
 * Карточка приложения каталога — та же, что `AppCard` на ПК: значок с
 * подсветкой, метка «App Store» / «Из покупок», «Активация», название,
 * версия, звезда избранного и стрелка (или отметка в режиме выбора).
 */
@Composable
private fun CatalogAppCard(
    app: CatalogApp,
    modifier: Modifier = Modifier,
    favorite: Boolean = false,
    selectable: Boolean = false,
    selected: Boolean = false,
    onAccount: Boolean = false,
    onToggleFavorite: (() -> Unit)? = null,
    onClick: () -> Unit,
) {
    val c = signumColors
    val store = app.in_store == true
    val accent = remember(app.color, c.brand) { accentColor(app.color, c.brand) }
    val ring = if (selected) Modifier.border(2.dp, c.brand, CardShape) else Modifier
    Panel(
        modifier = modifier.then(ring),
        onClick = onClick,
        onClickLabel = if (selectable) (if (selected) stringResource(R.string.cat_snyat_otmetku) else stringResource(R.string.cat_otmetit)) else stringResource(R.string.cat_otkryt),
    ) {
        Column(Modifier.fillMaxWidth().heightIn(min = CARD_MIN_HEIGHT)) {
            Row(verticalAlignment = Alignment.Top) {
                AppIcon(app.icon_url, app.title, accent)
                Spacer(Modifier.weight(1f))
                Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    if (store) CardBadge("App Store", Icons.Outlined.Storefront, BadgeTone.Good)
                    else CardBadge(stringResource(R.string.cat_iz_pokupok), Icons.Outlined.Restore, BadgeTone.Warn)
                    if (app.activation != null) CardBadge(stringResource(R.string.cat_aktivatsiya), Icons.Outlined.QrCode2, BadgeTone.Violet)
                    if (onAccount) CardBadge(stringResource(R.string.cat_est_na_apple_id), Icons.Outlined.Restore, BadgeTone.Good)
                }
            }
            Spacer(Modifier.height(16.dp))
            Text(
                app.title,
                color = c.text,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(3.dp))
            Text(
                CatalogSearch.formatVersion(app.version, app.min_ios),
                color = c.muted,
                style = MaterialTheme.typography.bodySmall,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.weight(1f))
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                if (onToggleFavorite != null) {
                    CornerButton(
                        icon = if (favorite) Icons.Filled.Star else Icons.Outlined.StarBorder,
                        tint = if (favorite) c.star else c.muted,
                        background = if (favorite) c.star.copy(alpha = 0.15f) else c.inset,
                        contentDescription = if (favorite) stringResource(R.string.cat_ubrat_iz_izbrannogo, app.title) else stringResource(R.string.cat_dobavit_v_izbrannoe, app.title),
                        onClick = onToggleFavorite,
                    )
                }
                Spacer(Modifier.weight(1f))
                if (selectable) {
                    CornerButton(
                        icon = if (selected) Icons.Filled.Check else Icons.Outlined.CheckBoxOutlineBlank,
                        tint = if (selected) c.onBrand else c.muted,
                        background = if (selected) c.brand else c.inset,
                        contentDescription = null,
                    )
                } else {
                    CornerButton(
                        icon = Icons.Outlined.NorthEast,
                        tint = c.brandSoft,
                        background = c.brand.copy(alpha = 0.10f),
                        contentDescription = null,
                    )
                }
            }
        }
    }
}

/**
 * Результат App Store без карточки в каталоге — как `StoreHitCard` на ПК:
 * значок, «Есть на Apple ID» / «Нет в App Store», название и разработчик.
 */
@Composable
private fun StoreHitCard(hit: AppStoreSearchHit, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = signumColors
    Panel(modifier = modifier, onClick = onClick, onClickLabel = stringResource(R.string.cat_otkryt)) {
        Column(Modifier.fillMaxWidth().heightIn(min = CARD_MIN_HEIGHT)) {
            Row(verticalAlignment = Alignment.Top) {
                AppIcon(hit.artwork, hit.name, c.brand)
                Spacer(Modifier.weight(1f))
                when {
                    hit.foundOnAccount -> CardBadge(stringResource(R.string.cat_est_na_apple_id), Icons.Outlined.Restore, BadgeTone.Good)
                    hit.removedFromStore -> CardBadge(stringResource(R.string.cat_net_v_app_store), Icons.Outlined.Storefront, BadgeTone.Warn)
                }
            }
            Spacer(Modifier.height(16.dp))
            Text(
                hit.name,
                color = c.text,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            val sub = hit.artist?.trim().orEmpty()
            if (sub.isNotEmpty()) {
                Spacer(Modifier.height(3.dp))
                Text(sub, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            val meta = listOfNotNull(
                hit.version?.takeIf { it.isNotBlank() }?.let { "v$it" },
                hit.minIos?.takeIf { it.isNotBlank() }?.let { "iOS $it+" },
            ).joinToString(" · ")
            if (meta.isNotEmpty()) {
                Text(meta, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.weight(1f))
            Spacer(Modifier.height(12.dp))
            Row {
                Spacer(Modifier.weight(1f))
                CornerButton(
                    icon = Icons.Outlined.NorthEast,
                    tint = c.brandSoft,
                    background = c.brand.copy(alpha = 0.10f),
                    contentDescription = null,
                )
            }
        }
    }
}

/** Три значка приложений разработчика внахлёст. */
@Composable
private fun StackedIcons(icons: List<String>, name: String, size: Dp = 32.dp) {
    val c = signumColors
    val list = icons.ifEmpty { listOf("") }.take(3)
    Box(Modifier.width(size + (size * 0.6f) * (list.size - 1)).height(size)) {
        list.forEachIndexed { index, icon ->
            Box(
                Modifier
                    .padding(start = (size * 0.6f) * index)
                    .clip(RoundedCornerShape(9.dp))
                    .border(2.dp, c.surface, RoundedCornerShape(9.dp)),
            ) {
                AppIcon(icon.ifBlank { null }, name, c.brand, size = size, corner = 9.dp, glow = false)
            }
        }
    }
}

@Composable
private fun DeveloperRow(dev: StoreDeveloper, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = signumColors
    Panel(modifier = modifier, onClick = onClick, onClickLabel = stringResource(R.string.cat_otkryt_razrabotchika)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StackedIcons(dev.icons, dev.name)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(dev.name, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Text(stringResource(R.string.cat_v_app_store, dev.appCount, pluralApps(dev.appCount)), color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
            Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = c.muted)
        }
    }
}

/**
 * Страница разработчика: все его приложения, отметка для пакетной загрузки
 * и «Скачать отмеченные» — как на ПК.
 */
@Composable
private fun DeveloperDialog(
    dev: StoreDeveloper,
    apps: List<AppStoreSearchHit>,
    loading: Boolean,
    error: String,
    picked: Set<String>,
    batchBusy: Boolean,
    onTogglePick: (String) -> Unit,
    onToggleAll: () -> Unit,
    onDownloadPicked: () -> Unit,
    onOpen: (AppStoreSearchHit) -> Unit,
    onClose: () -> Unit,
) {
    val c = signumColors
    val list = remember(apps) { apps.distinctBy { it.adamId } }
    DialogSurface(Modifier.heightIn(max = 700.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            StackedIcons(dev.icons.ifEmpty { list.mapNotNull { it.artwork }.take(3) }, dev.name, size = 36.dp)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    dev.name,
                    color = c.text,
                    style = MaterialTheme.typography.titleLarge,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.semantics { heading() },
                )
                Text(
                    if (loading) stringResource(R.string.cat_sprashivaem_apple) else stringResource(R.string.cat_v_app_store, list.size, pluralApps(list.size)),
                    color = c.muted,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        StatusLine(error, error = true)
        if (!loading && list.isNotEmpty()) {
            Spacer(Modifier.height(12.dp))
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton(if (picked.size == list.size) stringResource(R.string.cat_snyat_vse) else stringResource(R.string.acc_vybrat_vse), onClick = onToggleAll)
                PrimaryButton(
                    if (batchBusy) stringResource(R.string.cat_stavim_v_ochered) else stringResource(R.string.acc_skachat) + if (picked.isEmpty()) "" else " · ${picked.size}",
                    onClick = onDownloadPicked,
                    loading = batchBusy,
                    enabled = picked.isNotEmpty() && !batchBusy,
                    icon = Icons.Outlined.Download,
                    modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.cat_apple_otdaet_tolko_to),
                color = c.muted,
                style = MaterialTheme.typography.bodySmall,
            )
        }
        Spacer(Modifier.height(12.dp))
        if (loading) {
            repeat(4) {
                SkeletonBlock(Modifier.fillMaxWidth().padding(vertical = 4.dp), height = 56.dp, corner = 12.dp)
            }
        }
        // Высота ограничена: у крупной студии сотня приложений.
        LazyColumn(Modifier.weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            items(list, key = { "d${it.adamId}" }) { hit ->
                val on = hit.adamId in picked
                // Лямбда semantics — не @Composable: подпись берём заранее.
                val pickLabel = stringResource(R.string.cat_otmetit_app, hit.name)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(if (on) c.brand.copy(alpha = 0.14f) else c.inset)
                        .border(1.dp, if (on) c.brand.copy(alpha = 0.4f) else Color.Transparent, RoundedCornerShape(14.dp))
                        .padding(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // Отметка отдельной кнопкой: нажатие на строку открывает
                    // приложение, а не молча его отмечает.
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .toggleable(value = on, role = Role.Checkbox) { onTogglePick(hit.adamId) }
                            .semantics { contentDescription = pickLabel },
                        contentAlignment = Alignment.Center,
                    ) {
                        Box(
                            Modifier
                                .size(22.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .background(if (on) c.brand else Color.Transparent)
                                .border(1.5.dp, if (on) c.brand else c.muted.copy(alpha = 0.6f), RoundedCornerShape(6.dp)),
                            contentAlignment = Alignment.Center,
                        ) {
                            if (on) Icon(Icons.Filled.Check, contentDescription = null, tint = c.onBrand, modifier = Modifier.size(15.dp))
                        }
                    }
                    Row(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 52.dp)
                            .clip(RoundedCornerShape(10.dp))
                            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cat_otkryt)) { onOpen(hit) }
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AppIcon(hit.artwork, hit.name, c.brand, size = 44.dp, corner = 11.dp, glow = false)
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(hit.name, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOfNotNull(
                                    hit.version?.let { "v$it" },
                                    hit.minIos?.let { "iOS $it+" },
                                ).joinToString(" · ").ifEmpty { hit.adamId },
                                color = c.muted,
                                style = MaterialTheme.typography.bodySmall,
                                maxLines = 1,
                            )
                        }
                        Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = c.muted, modifier = Modifier.size(20.dp))
                    }
                }
            }
        }
        Spacer(Modifier.height(12.dp))
        SecondaryButton(stringResource(R.string.cat_zakryt), onClick = onClose, modifier = Modifier.fillMaxWidth(), enabled = !batchBusy)
    }
}

/** «1 разработчик», «2 разработчика», «5 разработчиков». */
@Composable
private fun pluralDevs(count: Int): String = plural(count, stringResource(R.string.cat_razrabotchik), stringResource(R.string.cat_razrabotchika), stringResource(R.string.cat_razrabotchikov))

/** «1 приложение», «2 приложения», «5 приложений». */
@Composable
private fun pluralApps(count: Int): String = plural(count, stringResource(R.string.cat_prilozhenie), stringResource(R.string.cat_prilozheniya), stringResource(R.string.cat_prilozheniy))

private fun plural(count: Int, one: String, few: String, many: String): String {
    val tail = count % 100
    if (tail in 11..14) return many
    return when (count % 10) {
        1 -> one
        2, 3, 4 -> few
        else -> many
    }
}

/** Строка «подпись — значение» с копированием: вводить это придётся на iPhone. */
@Composable
private fun CopyRow(label: String, value: String) {
    val c = signumColors
    val copy = rememberCopyText()
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(c.inset)
            .clickable(role = Role.Button, onClickLabel = stringResource(R.string.cat_skopirovat)) { copy(value) }
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, color = c.muted, style = MaterialTheme.typography.labelMedium)
            Text(
                value,
                color = c.text,
                style = MaterialTheme.typography.titleMedium,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(Icons.Outlined.ContentCopy, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
    }
}

/**
 * Баннер каталога.
 *
 * Оттенки те же, что на ПК: янтарный — предупреждение, фиолетовый — новость,
 * синий по умолчанию.
 */
@Composable
private fun CatalogBannerCard(banner: CatalogBanner) {
    val brush = when (banner.style?.lowercase()) {
        "amber" -> Brush.linearGradient(listOf(Color(0xFFF5B72F), Color(0xFFDF7D14)))
        "violet" -> Brush.linearGradient(listOf(Color(0xFF7C3AED), Color(0xFF4338CA)))
        else -> Brush.linearGradient(listOf(Color(0xFF1686FF), Color(0xFF1556D7)))
    }
    Column(
        Modifier
            .fillMaxWidth()
            .clip(CardShape)
            .background(brush)
            .padding(16.dp),
    ) {
        Text(
            banner.title,
            color = Color.White,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
        )
        val text = banner.text?.trim().orEmpty()
        if (text.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text,
                color = Color.White.copy(alpha = 0.86f),
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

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
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Cable
import androidx.compose.material.icons.outlined.Checklist
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.ExpandLess
import androidx.compose.material.icons.outlined.ExpandMore
import androidx.compose.material.icons.outlined.Flight
import androidx.compose.material.icons.outlined.InstallMobile
import androidx.compose.material.icons.outlined.QrCode2
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Restore
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material.icons.outlined.ShoppingBag
import androidx.compose.material.icons.outlined.StarBorder
import androidx.compose.material.icons.outlined.Storefront
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material3.Checkbox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import coil.compose.AsyncImage
import com.appbank.signum.R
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
import pw.appbank.signum.ui.UiState
import pw.appbank.signum.ui.components.CardShape
import pw.appbank.signum.ui.components.ControlShape
import pw.appbank.signum.ui.components.DialogSurface
import pw.appbank.signum.ui.components.EmptyState
import pw.appbank.signum.ui.components.FilterPills
import pw.appbank.signum.ui.components.LoadingIndicator
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.SearchField
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SignumField
import pw.appbank.signum.ui.components.SkeletonBlock
import pw.appbank.signum.ui.components.StatusChip
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.StoreRegions
import pw.appbank.signum.ui.components.TestFlightSheet
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.components.rememberCopyText
import pw.appbank.signum.ui.theme.LocalReduceMotion
import pw.appbank.signum.ui.theme.LocalStaticLoaders
import pw.appbank.signum.ui.theme.signumColors

/**
 * Каталог — витрина Signum: баннеры, поиск, разделы карточек, результаты
 * App Store и разработчики, а поверх — окна приложения, версий и разработчика.
 */
@Composable
fun CatalogScreen(vm: SignumViewModel, goInstalls: () -> Unit, goAccount: () -> Unit = {}) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = signumColors
    val focus = LocalFocusManager.current
    val haptic = LocalHapticFeedback.current
    val reduceMotion = LocalReduceMotion.current
    val staticLoaders = LocalStaticLoaders.current
    // Поиск по каталогу и разбиение на разделы — только когда меняются их
    // входные данные. Раньше они пересчитывались на каждую перекомпоновку
    // экрана: любой процент загрузки в очереди или тик OTA гонял поиск заново.
    val apps = remember(s.catalog, s.groupFilter, s.search) { vm.visibleApps().distinctBy { it.id } }
    val sections = remember(s.catalog, s.groups, s.groupFilter, s.search) { vm.catalogSections() }
    var catalogSort by rememberSaveable { mutableStateOf("default") }
    var compatibility by rememberSaveable { mutableStateOf("all") }
    val deviceIos = s.selectedDevice?.productVersion?.takeIf { it.isNotBlank() }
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
    // У окон из SignumRoot свои обработчики «Назад». Не перехватываем
    // отмену способа установки и закрытие QR в режиме выбора.
    val rootSheetOpen = s.installMethodOpen || s.activation != null
    BackHandler(enabled = s.selectMode && s.offer == null && !rootSheetOpen) { vm.setSelectMode(false) }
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
    val favoriteApps = remember(favorites, displayedSections, displayedApps) {
        if (displayedSections != null && favorites.isNotEmpty()) displayedApps.filter { it.id in favorites }
        else emptyList()
    }
    val typedQuery = s.search.trim().length >= 2
    val alternativeBank = remember(s.search) { detectBankAlt(s.search) }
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
            focus.clearFocus()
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
    val catalogCard: @Composable LazyGridItemScope.(CatalogApp, Boolean) -> Unit = { app, onAccount ->
        CatalogAppCard(
            app = app,
            favorite = app.id in favorites,
            selectable = s.selectMode,
            selected = app.id in s.selectedAppIds,
            onAccount = onAccount,
            onToggleFavorite = { onFavorite(app) },
            onClick = { onCatalogCard(app) },
            modifier = itemMotion(),
        )
    }
    val gridState = rememberLazyGridState()
    val cardWidth = 300.dp * LocalDensity.current.fontScale.coerceIn(1f, 1.6f)

    CatalogViewport(
        refreshing = s.catalogLoading && s.catalog.isNotEmpty() && !staticLoaders,
        onRefresh = vm::loadCatalog,
        selectMode = s.selectMode,
        selectedCount = s.selectedAppIds.size,
        bulkBusy = s.bulkBusy,
        error = s.catalogError,
        onInstallSelected = {
            focus.clearFocus()
            vm.installSelected(goInstalls)
        },
        onCancel = { vm.setSelectMode(false) },
    ) {
        LazyVerticalGrid(
            columns = GridCells.Adaptive(cardWidth),
            state = gridState,
            modifier = Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 24.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // Баннеры — первым делом, как на ПК: предупреждение должно попасться
            // на глаза раньше, чем человек полезет ставить приложение.
            if (s.banners.isNotEmpty()) {
                item(key = "banners", span = { GridItemSpan(maxLineSpan) }) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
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
                    onSelectMode = { vm.setSelectMode(true) },
                )
            }
            when {
                s.catalogLoading && s.catalog.isEmpty() && !typedQuery -> {
                    // Скелет вместо одинокого спиннера: сетка не прыгает, когда
                    // карточки приходят.
                    items(6, key = { "skeleton-$it" }) { SkeletonCard(reduceMotion = staticLoaders) }
                }
                s.catalog.isEmpty() && s.catalogError.isBlank() && !typedQuery -> {
                    item(key = "catalog-empty", span = { GridItemSpan(maxLineSpan) }) {
                        EmptyState(
                            title = stringResource(R.string.cat_katalog_poka_pust),
                            text = stringResource(R.string.cat_potyanite_ekran_vniz_ili),
                            icon = Icons.Outlined.Storefront,
                        )
                    }
                }
                // При общем поиске отсутствие локального совпадения —
                // обычный случай. Показываем сразу выдачу магазина.
                s.catalog.isNotEmpty() && displayedApps.isEmpty() && displayedSections == null &&
                    (!typedQuery || alternativeBank != null) -> {
                    item(key = "catalog-nothing", span = { GridItemSpan(maxLineSpan) }) {
                        if (alternativeBank != null) {
                            Notice(
                                title = alternativeBank.displayName(),
                                text = stringResource(R.string.cat_v_kataloge_net_podhodyaschey, alternativeBank.displayName()),
                            ) {
                                PrimaryButton(stringResource(R.string.cat_alternativnyy_sposob_ustanovki), onClick = vm::openBankAlt)
                            }
                        } else if (s.search.isBlank()) {
                            EmptyState(
                                title = stringResource(R.string.cat_v_kataloge_nichego_ne),
                                text = "Выберите другую категорию или измените фильтр совместимости.",
                                icon = Icons.Outlined.SearchOff,
                            ) {
                                SecondaryButton("Сбросить фильтры", onClick = {
                                    vm.setGroup("all")
                                    compatibility = "all"
                                })
                            }
                        } else {
                            EmptyState(
                                title = stringResource(R.string.cat_v_kataloge_nichego_ne),
                                text = stringResource(R.string.cat_poprobuyte_polnoe_nazvanie_sokraschenie),
                                icon = Icons.Outlined.SearchOff,
                            )
                        }
                    }
                }
            }
            if (favoriteApps.isNotEmpty()) {
                item(key = "favorites-title", span = { GridItemSpan(maxLineSpan) }) {
                    GridSectionHeader(stringResource(R.string.cat_izbrannoe), favoriteApps.size, star = true)
                }
                items(favoriteApps, key = { "fav-${it.id}" }) { app -> catalogCard(app, false) }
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
                    items(sectionApps, key = { "catalog-app-${it.id}" }) { app -> catalogCard(app, false) }
                }
            } else {
                if (typedQuery && displayedApps.isNotEmpty()) {
                    item(key = "catalog-title", span = { GridItemSpan(maxLineSpan) }) {
                        GridSectionHeader(stringResource(R.string.cat_katalog), displayedApps.size)
                    }
                }
                items(displayedApps, key = { "catalog-app-${it.id}" }) { app -> catalogCard(app, false) }
            }
            // ── Результаты App Store ─────────────────────────────────────────
            // Раздел есть всегда, когда введено от двух символов, — как на ПК:
            // со спиннером «Ищем…», ошибкой или пустым состоянием.
            if (typedQuery) {
                item(key = "store-title", span = { GridItemSpan(maxLineSpan) }) {
                    Column(Modifier.fillMaxWidth().padding(top = 4.dp)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Outlined.Storefront, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
                            Spacer(Modifier.width(8.dp))
                            Text(
                                stringResource(R.string.cat_rezultaty_app_store),
                                color = c.text,
                                style = MaterialTheme.typography.titleLarge,
                                modifier = Modifier
                                    .weight(1f, fill = false)
                                    .semantics { heading() },
                            )
                            Spacer(Modifier.width(8.dp))
                            if (s.storeSearching || s.devSearching) {
                                LoadingIndicator(Modifier.size(16.dp))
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
                            Spacer(Modifier.height(8.dp))
                            PurchaseButton { vm.openStoreAction(direct, direct, false) }
                        } else if (s.storeSearchError.isNotBlank()) {
                            StatusLine(s.storeSearchError, error = true)
                        }
                    }
                }
                if (s.storeSearching && s.storeHits.isEmpty()) {
                    items(4, key = { "store-skeleton-$it" }) { SkeletonCard(reduceMotion = staticLoaders) }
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
                items(mergedStore, key = { m -> m.catalog?.let { "sc-${it.id}" } ?: "store-hit-${m.hit.adamId}" }) { m ->
                    val catalogApp = m.catalog
                    if (catalogApp != null) {
                        catalogCard(catalogApp, m.hit.foundOnAccount)
                    } else {
                        StoreHitCard(m.hit, modifier = itemMotion()) {
                            focus.clearFocus()
                            vm.openStoreHit(m.hit)
                        }
                    }
                }
                // Разработчики — под приложениями, как на ПК: сначала то, что
                // искали, потом «а кто это сделал и что ещё у него есть».
                if (devHits.isNotEmpty()) {
                    item(key = "dev-title", span = { GridItemSpan(maxLineSpan) }) {
                        GridSectionHeader(stringResource(R.string.cat_razrabotchiki), devHits.size)
                    }
                    items(devHits, key = { "dev-${it.artistId}" }) { dev ->
                        DeveloperRow(dev, modifier = itemMotion()) {
                            focus.clearFocus()
                            vm.openDeveloper(dev)
                        }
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
                    LoadingIndicator(Modifier.size(24.dp), strokeWidth = 2.5.dp)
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

    val openAccount: () -> Unit = {
        vm.closeOffer()
        goAccount()
    }
    s.offer?.let { offer ->
        OfferWindow(offer.appId, visible = !rootSheetOpen, onDismiss = vm::closeOffer) {
            val offerActivation = remember(offer.appId, s.catalog) { vm.activationFor(offer.appId) }
            OfferDialog(
                offer = offer,
                versions = s.versions,
                versionsLoading = s.versionsLoading,
                versionsError = s.versionsError,
                versionsSearch = s.versionsSearch,
                versionsVisibleCount = s.versionsVisibleCount,
                versionsExpanded = s.versionsExpanded,
                onExpandVersions = vm::setVersionsExpanded,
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
                onAccount = openAccount,
                onClose = vm::closeOffer,
            )
        }
    }

    s.storeAction?.let { action ->
        StoreActionDialog(action, vm::editStoreAction, onAccount = {
            vm.editStoreAction(null)
            openAccount()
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
            properties = DialogProperties(usePlatformDefaultWidth = false),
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
            properties = DialogProperties(usePlatformDefaultWidth = false),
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

/** Во время выбора кнопки остаются под рукой даже в конце длинной выдачи. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CatalogViewport(
    refreshing: Boolean,
    onRefresh: () -> Unit,
    selectMode: Boolean,
    selectedCount: Int,
    bulkBusy: Boolean,
    error: String,
    onInstallSelected: () -> Unit,
    onCancel: () -> Unit,
    content: @Composable () -> Unit,
) {
    val c = signumColors
    Column(Modifier.fillMaxSize(), horizontalAlignment = Alignment.CenterHorizontally) {
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = onRefresh,
            modifier = Modifier.widthIn(max = 1320.dp).fillMaxWidth().weight(1f),
        ) { content() }
        if (selectMode) {
            // Например, при попытке установки без входа в Apple ID ошибка
            // нужна рядом с кнопкой, даже если шапка уже за краем экрана.
            if (error.isNotBlank()) {
                Box(
                    Modifier.widthIn(max = 600.dp).fillMaxWidth().padding(horizontal = 16.dp)
                        .heightIn(max = 96.dp).verticalScroll(rememberScrollState()),
                ) {
                    StatusLine(error, error = true)
                }
            }
            Row(
                Modifier.widthIn(max = 600.dp).fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PrimaryButton(
                    text = when {
                        bulkBusy -> stringResource(R.string.inst_stavim)
                        selectedCount == 0 -> "Выберите приложения"
                        else -> stringResource(R.string.acc_ustanovit) + " · $selectedCount"
                    },
                    onClick = onInstallSelected,
                    enabled = selectedCount > 0,
                    loading = bulkBusy,
                    icon = Icons.Outlined.InstallMobile,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = onCancel) {
                    Icon(Icons.Outlined.Close, stringResource(R.string.acc_otmena), tint = c.text)
                }
            }
        }
    }
}

@Composable
private fun CatalogHeader(
    s: UiState,
    deviceIos: String?,
    catalogSort: String,
    onSort: (String) -> Unit,
    compatibility: String,
    onCompatibility: (String) -> Unit,
    onRefresh: () -> Unit,
    onSearch: (String) -> Unit,
    onGroup: (String) -> Unit,
    onDismissRegion: () -> Unit,
    onSelectMode: () -> Unit,
) {
    val c = signumColors
    val all = stringResource(R.string.dev_vse)
    val groups: List<Triple<String, String, Int?>> = remember(s.groups, all) {
        listOf(Triple("all", all, null)) + s.groups.sortedByDescending { it.priority ?: 0 }.map {
            Triple(it.id, it.title.ifBlank { it.id }, null)
        }
    }
    var filtersOpen by rememberSaveable { mutableStateOf(false) }
    val sortOptions = listOf(
        "default" to stringResource(R.string.cat_po_katalogu),
        "name" to stringResource(R.string.cat_po_nazvaniyu),
        "ios" to stringResource(R.string.cat_po_minimalnoy_ios),
    )
    val compatibilityOptions = if (deviceIos == null) emptyList() else listOf(
        "all" to all,
        "yes" to stringResource(R.string.cat_podhodit_dlya_ios, deviceIos),
        "no" to stringResource(R.string.cat_ne_podhodit),
    )
    val activeOptions = listOfNotNull(
        sortOptions.firstOrNull { it.first == catalogSort && catalogSort != "default" }?.second,
        compatibilityOptions.firstOrNull { it.first == compatibility && compatibility != "all" }?.second,
    )
    Column(Modifier.fillMaxWidth()) {
        CatalogToolbar(
            s = s,
            onSearch = onSearch,
            filtered = activeOptions.isNotEmpty(),
            onFilters = { filtersOpen = true },
            onRefresh = onRefresh,
            onSelectMode = onSelectMode,
        )
        if (groups.size > 1) {
            FilterPills(groups, s.groupFilter, onGroup, modifier = Modifier.padding(top = 6.dp))
        }
        if (activeOptions.isNotEmpty()) {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    activeOptions.joinToString(" · "),
                    style = MaterialTheme.typography.labelMedium,
                    color = c.brandSoft,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = {
                    onSort("default")
                    onCompatibility("all")
                }) {
                    Icon(Icons.Outlined.Close, "Сбросить сортировку и совместимость", tint = c.muted, modifier = Modifier.size(20.dp))
                }
            }
        }
        if (!s.selectMode) StatusLine(s.catalogError, error = true)
        if (s.regionNotice.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Notice(title = stringResource(R.string.set_strana_magazina), text = s.regionNotice, tone = NoticeTone.Warning) {
                TextAction(stringResource(R.string.cat_ponyatno), onClick = onDismissRegion)
            }
        }
    }
    if (filtersOpen) {
        Dialog(onDismissRequest = { filtersOpen = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
            DialogSurface(CatalogDialogBounds, scroll = true) {
                CatalogOptions(stringResource(R.string.cat_sortirovka), sortOptions, catalogSort, onSort)
                Spacer(Modifier.height(16.dp))
                if (deviceIos != null) {
                    CatalogOptions(stringResource(R.string.cat_sovmestimost), compatibilityOptions, compatibility, onCompatibility)
                } else {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Icon(Icons.Outlined.Cable, null, tint = c.brandSoft)
                        Column {
                            Text(stringResource(R.string.cat_sovmestimost), color = c.text, style = MaterialTheme.typography.titleSmall)
                            Spacer(Modifier.height(4.dp))
                            DialogBody(stringResource(R.string.cat_podklyuchite_kabel_razblokiruyte_iphone))
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                PrimaryButton("Готово", onClick = { filtersOpen = false }, modifier = Modifier.fillMaxWidth())
            }
        }
    }
}

@Composable
private fun CatalogToolbar(
    s: UiState,
    onSearch: (String) -> Unit,
    filtered: Boolean,
    onFilters: () -> Unit,
    onRefresh: () -> Unit,
    onSelectMode: () -> Unit,
) {
    val c = signumColors
    val focus = LocalFocusManager.current
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val fontScale = LocalDensity.current.fontScale
        val compact = maxWidth < 320.dp * fontScale
        val fullSelectLabel = maxWidth >= 352.dp * fontScale
        val inlineSearch = maxWidth >= 672.dp * fontScale.coerceAtLeast(1f)
        val search: @Composable (Modifier) -> Unit = { modifier ->
            Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SearchField(
                    s.search,
                    onSearch,
                    placeholder = if (compact) stringResource(R.string.w_poisk) else "Название, ссылка или ID",
                    modifier = Modifier.weight(1f).semantics {
                        contentDescription = "Поиск по названию, разработчику, ссылке, App Store ID или Bundle ID"
                    },
                )
                Box(
                    Modifier.size(56.dp).clip(ControlShape)
                        .background(if (filtered) c.selection else c.surface)
                        .border(1.dp, if (filtered) c.brandSoft else c.border, ControlShape)
                        .clickable(role = Role.Button) {
                            focus.clearFocus()
                            onFilters()
                        },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Outlined.Tune, "Сортировка и совместимость", tint = if (filtered) c.brandSoft else c.text)
                }
            }
        }
        Column {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Text(
                    stringResource(R.string.cat_katalog),
                    style = if (compact) MaterialTheme.typography.headlineMedium else MaterialTheme.typography.headlineLarge,
                    color = c.text,
                    modifier = (if (inlineSearch) Modifier.padding(end = 24.dp) else Modifier.weight(1f)).semantics { heading() },
                )
                if (inlineSearch) search(Modifier.weight(1f).padding(end = 8.dp))
                IconButton(onClick = onRefresh, enabled = !s.catalogLoading) {
                    if (s.catalogLoading) LoadingIndicator(Modifier.size(20.dp))
                    else Icon(Icons.Outlined.Refresh, stringResource(R.string.dev_obnovit), tint = c.muted)
                }
                if (!s.selectMode) {
                    val selectLabel = stringResource(R.string.cat_vybrat_neskolko)
                    Row(
                        Modifier.clip(ControlShape).clickable(role = Role.Button, onClickLabel = selectLabel) {
                            focus.clearFocus()
                            onSelectMode()
                        }.minimumInteractiveComponentSize().padding(horizontal = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Icon(Icons.Outlined.Checklist, if (compact) selectLabel else null, tint = c.brandSoft)
                        if (!compact) {
                            Text(
                                if (fullSelectLabel) selectLabel else stringResource(R.string.acc_vybrat),
                                color = c.brandSoft,
                                style = MaterialTheme.typography.labelLarge,
                            )
                        }
                    }
                }
            }
            if (!inlineSearch) search(Modifier.fillMaxWidth().padding(top = 8.dp))
        }
    }
}

@Composable
private fun CatalogOptions(title: String, options: List<Pair<String, String>>, selected: String, onPick: (String) -> Unit) {
    val c = signumColors
    DialogTitle(title)
    Spacer(Modifier.height(8.dp))
    Column(Modifier.selectableGroup()) {
        options.forEach { (value, label) ->
            val checked = value == selected
            Row(
                Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(ControlShape)
                    .background(if (checked) c.selection else Color.Transparent)
                    .selectable(selected = checked, role = Role.RadioButton) { onPick(value) }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                RadioButton(selected = checked, onClick = null)
                Text(label, color = c.text, style = MaterialTheme.typography.bodyLarge)
            }
        }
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

private val CatalogDialogBounds = Modifier
    .padding(horizontal = 16.dp, vertical = 12.dp)
    .widthIn(max = 520.dp)
    .heightIn(max = 720.dp)

@Composable
private fun CountPill(count: Int) {
    val c = signumColors
    Box(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(c.selection)
            .padding(horizontal = 8.dp, vertical = 3.dp),
    ) {
        Text("$count", color = c.brandSoft, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun PurchaseButton(onClick: () -> Unit) {
    val c = signumColors
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(ControlShape)
            .background(c.selection)
            .clickable(role = Role.Button, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Outlined.ShoppingBag, null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
        Text("Купить для Apple ID", color = c.brandSoft, style = MaterialTheme.typography.labelLarge)
    }
}

@Composable
private fun StoreActionDialog(
    action: StoreAction,
    edit: (StoreAction?) -> Unit,
    onAccount: () -> Unit,
    submit: () -> Unit,
) {
    val c = signumColors
    val back = {
        if (action.confirming && !action.started) edit(action.copy(confirming = false)) else edit(null)
    }
    Dialog(onDismissRequest = back, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        DialogSurface(CatalogDialogBounds, scroll = true) {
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
                DialogBody("Чтобы продолжить, войдите в Apple ID на вкладке «Аккаунт».")
                Spacer(Modifier.height(16.dp))
                PrimaryButton(stringResource(R.string.cat_otkryt_akkaunt), onAccount, Modifier.fillMaxWidth())
            } else if (choosing) {
                Column(if (action.download) Modifier.selectableGroup() else Modifier) {
                    action.accounts.forEach { email ->
                        val checked = email in action.selected
                        val pick = if (action.download) {
                            Modifier.selectable(selected = checked, role = Role.RadioButton) {
                                edit(action.copy(selected = setOf(email)))
                            }
                        } else {
                            Modifier.toggleable(value = checked, role = Role.Checkbox) { include ->
                                edit(action.copy(selected = if (include) action.selected + email else action.selected - email))
                            }
                        }
                        Row(
                            Modifier.fillMaxWidth().heightIn(min = 48.dp).clip(ControlShape)
                                .background(if (checked) c.selection else Color.Transparent)
                                .then(pick).padding(horizontal = 12.dp, vertical = 8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            if (action.download) RadioButton(checked, null) else Checkbox(checked, null)
                            Text(email, color = c.text, style = MaterialTheme.typography.bodyMedium)
                        }
                    }
                }
                Spacer(Modifier.height(16.dp))
                PrimaryButton("Далее", { edit(action.copy(confirming = true)) }, Modifier.fillMaxWidth(),
                    enabled = action.selected.isNotEmpty())
            } else {
                if (!action.started) DialogBody(if (action.download) "Если нужно, приложение будет куплено бесплатно."
                    else "Добавить в покупки выбранных Apple ID?")
                val selected = action.accounts.filter { it in action.selected }
                selected.forEachIndexed { index, email ->
                    Spacer(Modifier.height(12.dp))
                    Text(email, color = c.text, style = MaterialTheme.typography.titleSmall)
                    if (action.started) DialogBody(action.results[email] ?: if (index == action.results.size) "Покупаем…" else "В очереди")
                }
                Spacer(Modifier.height(16.dp))
                if (!action.started) PrimaryButton(verb, submit, Modifier.fillMaxWidth())
                if (action.running) LoadingIndicator(Modifier.size(24.dp).align(Alignment.CenterHorizontally))
            }
            if (!action.running) {
                if (!action.started) Spacer(Modifier.height(8.dp))
                SecondaryButton(when {
                    action.started -> "Готово"
                    choosing -> stringResource(R.string.acc_otmena)
                    else -> stringResource(R.string.cat_nazad)
                }, back, Modifier.fillMaxWidth())
            }
        }
    }
}

/** Dialog расположен поверх Activity. На время выбора способа установки
 * или активации убираем его окно, сохраняя прокрутку и раскрытый список версий. */
@Composable
private fun OfferWindow(appId: String, visible: Boolean, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    val state = rememberSaveableStateHolder()
    if (visible) {
        Dialog(
            onDismissRequest = onDismiss,
            properties = DialogProperties(usePlatformDefaultWidth = false),
        ) {
            state.SaveableStateProvider(appId, content)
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
    versionsExpanded: Boolean,
    onExpandVersions: (Boolean) -> Unit,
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
    val focus = LocalFocusManager.current
    val hasVersions = versions.isNotEmpty() && !versionsLoading && versionsError.isBlank()
    val filtered = remember(versions, versionsSearch, versionsExpanded) {
        if (!versionsExpanded) emptyList() else versions
            .filter { CatalogResolve.versionMatchesSearch(it.version, it.externalVersionId, versionsSearch) }
            .distinctBy { it.externalVersionId }
    }
    DialogSurface(CatalogDialogBounds, scroll = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            AppIcon(offer.iconUrl, offer.appTitle)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                DialogTitle(offer.appTitle)
                Spacer(Modifier.height(2.dp))
                Text(
                    listOfNotNull(
                        offer.title.takeIf { it.isNotBlank() && it != offer.appTitle },
                        CatalogSearch.formatVersion(offer.version, offer.minIos),
                    ).joinToString(" · "),
                    color = c.muted,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
        val store = offer.source == "app_store"
        if (!store || offer.message.isNotBlank()) {
            Spacer(Modifier.height(16.dp))
            Notice(
                title = if (store) "App Store" else stringResource(R.string.cat_vosstanovlenie_iz_pokupok),
                text = offer.message,
                tone = if (store) NoticeTone.Success else NoticeTone.Warning,
            )
        }
        val requiredIos = chosenStore?.minIos ?: offer.minIos.takeIf { chosenStore == null || chosenStore.isLatest }
        if (!requiredIos.isNullOrBlank() && !offer.deviceIos.isNullOrBlank() &&
            CatalogResolve.compareIos(offer.deviceIos, requiredIos) < 0) {
            Spacer(Modifier.height(10.dp))
            Notice(
                title = stringResource(R.string.cat_iphone_ne_podderzhivaet_eto),
                text = stringResource(
                    R.string.cat_nuzhna_ios_ustanovit_mozhno,
                    requiredIos,
                    stringResource(R.string.cat_u_vas, offer.deviceIos),
                ),
                tone = NoticeTone.Warning,
            )
        }
        StatusLine(error, error = true)
        if (StoreSearch.isAdamId(offer.appStoreId.orEmpty())) {
            Spacer(Modifier.height(12.dp))
            PurchaseButton(onPurchase)
        }
        Spacer(Modifier.height(12.dp))
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(c.inset)
                .border(1.dp, c.border, RoundedCornerShape(16.dp))
                .padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                val toggle = if (hasVersions) {
                    Modifier.clip(ControlShape).clickable(
                        role = Role.Button, onClickLabel = if (versionsExpanded) "Свернуть версии" else "Выбрать версию",
                    ) {
                        focus.clearFocus()
                        onExpandVersions(!versionsExpanded)
                    }
                } else Modifier
                Row(
                    Modifier.weight(1f).heightIn(min = 48.dp).then(toggle),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(stringResource(R.string.cat_versiya_dlya_skachivaniya), color = c.text, style = MaterialTheme.typography.titleSmall)
                        if (hasVersions && !versionsExpanded && chosenStore != null) {
                            val need = chosenStore.minIos?.trim().orEmpty()
                            val have = offer.deviceIos?.trim().orEmpty()
                            Text(
                                CatalogResolve.formatAppStoreVersionLabel(chosenStore.version, chosenStore.externalVersionId) +
                                    (if (need.isNotEmpty()) " · iOS $need+" else ""),
                                color = c.brandSoft,
                                style = MaterialTheme.typography.labelMedium,
                            )
                            if (need.isNotEmpty() && have.isNotEmpty() && CatalogResolve.compareIos(have, need) < 0) {
                                Text(stringResource(R.string.cat_ne_zapustitsya_na_etom), color = c.warning, style = MaterialTheme.typography.labelMedium)
                            }
                        } else if (hasVersions && versionsExpanded) {
                            val shown = minOf(versionsVisibleCount, filtered.size)
                            Text(
                                if (versionsSearch.isNotBlank()) stringResource(R.string.cat_iz_vsego, shown, filtered.size, versions.size)
                                else stringResource(R.string.cat_iz, shown, versions.size),
                                color = c.muted,
                                style = MaterialTheme.typography.labelMedium,
                            )
                        }
                    }
                    if (hasVersions) {
                        Icon(
                            if (versionsExpanded) Icons.Outlined.ExpandLess else Icons.Outlined.ExpandMore,
                            contentDescription = null, tint = c.brandSoft,
                        )
                    }
                }
                if (!offer.appStoreId.isNullOrBlank()) {
                    IconButton(onClick = onRefreshVersions, enabled = !versionsLoading) {
                        if (versionsLoading) LoadingIndicator(Modifier.size(20.dp))
                        else Icon(Icons.Outlined.Refresh, stringResource(R.string.cat_obnovit_spisok), tint = c.muted)
                    }
                }
            }
            if (!offer.deviceIos.isNullOrBlank() && !offer.appStoreId.isNullOrBlank()) {
                TextAction(
                    if (versionFitBusy) stringResource(R.string.cat_podbiraem) else stringResource(R.string.cat_podobrat),
                    onClick = onPickForDevice,
                    enabled = !versionFitBusy && !versionsLoading,
                )
            }
            when {
                versionsLoading -> Unit
                versionsError == stringResource(R.string.vm_voydite_v_apple_id) -> {
                    DialogBody(versionsError)
                    TextAction(stringResource(R.string.cat_otkryt_akkaunt), onClick = onAccount)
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
                versionsExpanded -> {
                    Spacer(Modifier.height(8.dp))
                    SearchField(versionsSearch, onSearchVersions, placeholder = stringResource(R.string.cat_nomer_versii_ili_sborki))
                    Spacer(Modifier.height(6.dp))
                    val page = filtered.take(versionsVisibleCount)
                    if (page.isEmpty()) {
                        Text(
                            if (iosPending.isNotEmpty()) "Проверяем названия версий…"
                            else stringResource(R.string.cat_nichego_ne_naydeno_po, versionsSearch.trim()),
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
                                    onClick = {
                                        focus.clearFocus()
                                        onChooseStore(version)
                                        onExpandVersions(false)
                                    },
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
                else -> Unit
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
            if (offer.inStore && !offer.appStoreId.isNullOrBlank()) {
                StoreRegions(offer.appStoreId)
            }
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
    DialogSurface(CatalogDialogBounds, scroll = true) {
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
        AppIcon(item.iconUrl, item.appTitle, size = 44.dp, corner = 11.dp)
        Spacer(Modifier.size(10.dp))
        Column(Modifier.weight(1f)) {
            Text(item.title, color = c.text, style = MaterialTheme.typography.titleSmall)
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
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall)
            Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall)
            if (incompatible) {
                Text(stringResource(R.string.cat_ne_zapustitsya_na_etom), color = c.warning, style = MaterialTheme.typography.labelMedium)
            }
        }
        if (iosLoading) {
            // Совместимость ещё уточняется — как «iOS…» на ПК.
            Spacer(Modifier.size(8.dp))
            LoadingIndicator(Modifier.size(14.dp), color = c.muted, strokeWidth = 1.5.dp)
            Spacer(Modifier.size(4.dp))
            Text("iOS…", color = c.muted, style = MaterialTheme.typography.labelMedium)
        }
    }
}

private val RU_COLLATOR: java.text.Collator = java.text.Collator.getInstance(java.util.Locale.forLanguageTag("ru"))

@Composable
private fun GridSectionHeader(title: String, count: Int, star: Boolean = false) {
    val c = signumColors
    Row(
        Modifier.fillMaxWidth().padding(top = 4.dp),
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
                .weight(1f, fill = false)
                .semantics { heading() },
        )
        Spacer(Modifier.width(8.dp))
        CountPill(count)
    }
}

/** Заглушка карточки, пока грузится каталог или идёт поиск. */
@Composable
private fun SkeletonCard(reduceMotion: Boolean) {
    val c = signumColors
    Row(
        Modifier.fillMaxWidth().background(c.surface, CardShape).border(1.dp, c.border, CardShape).padding(16.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        SkeletonBlock(Modifier.size(ICON_SIZE), height = ICON_SIZE, corner = ICON_CORNER, reduceMotion = reduceMotion)
        Column(Modifier.weight(1f)) {
            SkeletonBlock(Modifier.fillMaxWidth(0.68f), height = 16.dp, reduceMotion = reduceMotion)
            Spacer(Modifier.height(8.dp))
            SkeletonBlock(Modifier.fillMaxWidth(0.46f), height = 12.dp, reduceMotion = reduceMotion)
        }
    }
}

private val ICON_SIZE = 60.dp
private val ICON_CORNER = 15.dp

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

/** Не загрузился значок — оставляем на его месте первую букву названия. */
@Composable
private fun AppIcon(url: String?, title: String, size: Dp = ICON_SIZE, corner: Dp = ICON_CORNER) {
    val c = signumColors
    var broken by remember(url) { mutableStateOf(false) }
    val shape = RoundedCornerShape(corner)
    if (url.isNullOrBlank() || broken) {
        Box(
            Modifier.size(size).clip(shape).background(c.brandBrush).clearAndSetSemantics { },
            contentAlignment = Alignment.Center,
        ) {
            Text(title.take(1), color = c.onBrand, fontWeight = FontWeight.Black, fontSize = (size.value * 0.36f).sp)
        }
    } else {
        AsyncImage(
            url,
            contentDescription = null,
            onError = { broken = true },
            modifier = Modifier.size(size).clip(shape).background(c.track).border(1.dp, c.border, shape),
            contentScale = ContentScale.Crop,
        )
    }
}

@Composable
private fun CardBadge(text: String, icon: ImageVector, color: Color) {
    Row(
        Modifier
            .padding(top = 6.dp)
            .background(color.copy(alpha = 0.09f), RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 3.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(14.dp))
        Text(text, color = color, style = MaterialTheme.typography.labelMedium)
    }
}

@Composable
private fun CatalogAppCard(
    app: CatalogApp,
    modifier: Modifier,
    favorite: Boolean,
    selectable: Boolean,
    selected: Boolean,
    onAccount: Boolean,
    onToggleFavorite: () -> Unit,
    onClick: () -> Unit,
) {
    val c = signumColors
    val accent = remember(app.color, c.brand) { accentColor(app.color, c.brand) }
    val testFlight = !app.testflight?.url.isNullOrBlank()
    AppResultCard(
        title = app.title,
        url = app.icon_url,
        meta = if (testFlight && app.version.isNullOrBlank() && app.min_ios.isNullOrBlank()) ""
        else CatalogSearch.formatVersion(app.version, app.min_ios),
        modifier = modifier,
        accent = accent,
        checked = if (selectable) selected else null,
        favorite = favorite,
        onToggleFavorite = onToggleFavorite,
        onClick = onClick,
    ) {
        when {
            testFlight -> CardBadge("TestFlight", Icons.Outlined.Flight, c.info)
            app.in_store == true -> CardBadge("App Store", Icons.Outlined.Storefront, c.success)
            else -> CardBadge(stringResource(R.string.cat_iz_pokupok), Icons.Outlined.Restore, c.warning)
        }
        if (app.activation != null) CardBadge(stringResource(R.string.cat_aktivatsiya), Icons.Outlined.QrCode2, c.violet)
        if (onAccount) CardBadge(stringResource(R.string.cat_est_na_apple_id), Icons.Outlined.Restore, c.success)
    }
}

@Composable
private fun StoreHitCard(hit: AppStoreSearchHit, modifier: Modifier = Modifier, onClick: () -> Unit) {
    val c = signumColors
    AppResultCard(
        title = hit.name,
        url = hit.artwork,
        artist = hit.artist?.trim().orEmpty(),
        meta = if (hit.version.isNullOrBlank() && hit.minIos.isNullOrBlank()) ""
        else CatalogSearch.formatVersion(hit.version, hit.minIos),
        modifier = modifier,
        accent = c.brand,
        onClick = onClick,
    ) {
        when {
            hit.foundOnAccount -> CardBadge(stringResource(R.string.cat_est_na_apple_id), Icons.Outlined.Restore, c.success)
            hit.removedFromStore -> CardBadge(stringResource(R.string.cat_net_v_app_store), Icons.Outlined.Storefront, c.warning)
            else -> Unit
        }
    }
}

/** На узкой плитке или с крупным шрифтом подписи занимают всю ширину. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AppResultCard(
    title: String,
    url: String?,
    meta: String,
    modifier: Modifier,
    accent: Color,
    artist: String = "",
    checked: Boolean? = null,
    favorite: Boolean = false,
    onToggleFavorite: (() -> Unit)? = null,
    onClick: () -> Unit,
    badges: @Composable () -> Unit,
) {
    val c = signumColors
    val selected = checked == true
    val action = if (checked != null) {
        Modifier.toggleable(value = checked, role = Role.Checkbox) { onClick() }
    } else {
        Modifier.clickable(role = Role.Button, onClickLabel = stringResource(R.string.cat_otkryt), onClick = onClick)
    }
    val wash = remember(accent, c.isDark) {
        Brush.horizontalGradient(
            0f to accent.copy(alpha = if (c.isDark) 0.12f else 0.07f),
            0.55f to accent.copy(alpha = 0f),
            1f to accent.copy(alpha = 0f),
        )
    }
    BoxWithConstraints(
        modifier.fillMaxWidth().clip(CardShape).background(c.surface)
            .then(if (selected) Modifier.background(c.selection) else Modifier.background(wash))
            .border(if (selected) 2.dp else 1.dp, if (selected) c.brandSoft else c.border, CardShape)
            .then(action)
            .padding(start = 16.dp, end = 8.dp, top = 14.dp, bottom = 14.dp),
    ) {
        val artwork: @Composable () -> Unit = {
            Box {
                AppIcon(url, title)
                if (checked != null) {
                    Box(
                        Modifier.align(Alignment.BottomEnd).offset(4.dp, 4.dp).size(24.dp)
                            .background(if (selected) c.brand else c.surface, CircleShape)
                            .border(2.dp, if (selected) c.surface else c.muted, CircleShape),
                        contentAlignment = Alignment.Center,
                    ) {
                        if (selected) Icon(Icons.Filled.Check, null, tint = c.onBrand, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
        val trailing: @Composable () -> Unit = {
            if (onToggleFavorite != null) {
                IconButton(onClick = onToggleFavorite) {
                    Icon(
                        if (favorite) Icons.Filled.Star else Icons.Outlined.StarBorder,
                        contentDescription = stringResource(
                            if (favorite) R.string.cat_ubrat_iz_izbrannogo else R.string.cat_dobavit_v_izbrannoe,
                            title,
                        ),
                        tint = if (favorite) c.star else c.muted,
                    )
                }
            } else {
                Icon(Icons.Outlined.ChevronRight, null, tint = c.muted, modifier = Modifier.padding(horizontal = 8.dp))
            }
        }
        val details: @Composable () -> Unit = {
            Column {
                Text(
                    title, color = c.text, style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.Bold, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                if (artist.isNotEmpty()) {
                    Text(artist, color = c.muted, style = MaterialTheme.typography.bodyMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (meta.isNotEmpty()) {
                    Spacer(Modifier.height(2.dp))
                    Text(meta, color = c.muted, style = MaterialTheme.typography.bodySmall)
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) { badges() }
            }
        }
        if (maxWidth < ICON_SIZE + 60.dp + 136.dp * LocalDensity.current.fontScale) {
            Column(Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(Modifier.fillMaxWidth(), Arrangement.SpaceBetween, Alignment.CenterVertically) {
                    artwork()
                    trailing()
                }
                details()
            }
        } else {
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                artwork()
                Spacer(Modifier.width(12.dp))
                Box(Modifier.weight(1f)) { details() }
                trailing()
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
                AppIcon(icon.ifBlank { null }, name, size = size, corner = 9.dp)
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
    DialogSurface(CatalogDialogBounds) {
        // На низком экране шапка прокручивается со списком, а действия
        // остаются доступны после выбора даже последнего приложения.
        LazyColumn(Modifier.weight(1f, fill = false), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            item(key = "developer-header") {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StackedIcons(dev.icons.ifEmpty { list.mapNotNull { it.artwork }.take(3) }, dev.name, size = 36.dp)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        DialogTitle(dev.name)
                        Text(
                            if (loading) stringResource(R.string.cat_sprashivaem_apple) else stringResource(R.string.cat_v_app_store, list.size, pluralApps(list.size)),
                            color = c.muted,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                }
            }
            if (loading) {
                items(4) {
                    SkeletonBlock(Modifier.fillMaxWidth().padding(vertical = 4.dp), height = 56.dp, corner = 12.dp)
                }
            } else if (list.isNotEmpty()) {
                item(key = "developer-options") {
                    Column {
                        Text(
                            stringResource(R.string.cat_apple_otdaet_tolko_to),
                            color = c.muted,
                            style = MaterialTheme.typography.bodySmall,
                        )
                        TextAction(
                            if (picked.size == list.size) stringResource(R.string.cat_snyat_vse) else stringResource(R.string.acc_vybrat_vse),
                            onClick = onToggleAll,
                            enabled = !batchBusy,
                        )
                    }
                }
            }
            items(list, key = { "d${it.adamId}" }) { hit ->
                val on = hit.adamId in picked
                // Лямбда semantics — не @Composable: подпись берём заранее.
                val pickLabel = stringResource(R.string.cat_otmetit_app, hit.name)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(if (on) c.selection else c.inset)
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
                            .toggleable(value = on, enabled = !batchBusy, role = Role.Checkbox) { onTogglePick(hit.adamId) }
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
                            .clickable(enabled = !batchBusy, role = Role.Button, onClickLabel = stringResource(R.string.cat_otkryt)) { onOpen(hit) }
                            .padding(horizontal = 4.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        AppIcon(hit.artwork, hit.name, size = 44.dp, corner = 11.dp)
                        Spacer(Modifier.width(10.dp))
                        Column(Modifier.weight(1f)) {
                            Text(hit.name, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
                            Text(
                                listOfNotNull(
                                    hit.version?.let { "v$it" },
                                    hit.minIos?.let { "iOS $it+" },
                                ).joinToString(" · ").ifEmpty { hit.adamId },
                                color = c.muted,
                                style = MaterialTheme.typography.bodySmall,
                            )
                        }
                        Icon(Icons.Outlined.ChevronRight, contentDescription = null, tint = c.muted, modifier = Modifier.size(20.dp))
                    }
                }
            }
        }
        StatusLine(error, error = true)
        Spacer(Modifier.height(12.dp))
        if (!loading && list.isNotEmpty()) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PrimaryButton(
                    if (batchBusy) stringResource(R.string.cat_stavim_v_ochered) else stringResource(R.string.acc_skachat) + if (picked.isEmpty()) "" else " · ${picked.size}",
                    onClick = onDownloadPicked,
                    loading = batchBusy,
                    enabled = picked.isNotEmpty() && !batchBusy,
                    icon = Icons.Outlined.Download,
                    modifier = Modifier.weight(1f),
                )
                IconButton(onClick = onClose, enabled = !batchBusy) {
                    Icon(Icons.Outlined.Close, stringResource(R.string.cat_zakryt), tint = c.text)
                }
            }
        } else {
            SecondaryButton(stringResource(R.string.cat_zakryt), onClick = onClose, modifier = Modifier.fillMaxWidth(), enabled = !batchBusy)
        }
    }
}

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
    val c = signumColors
    val accent = when (banner.style?.lowercase()) {
        "amber" -> c.warning
        "violet" -> c.violet
        else -> c.info
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(accent.copy(alpha = 0.1f), ControlShape)
            .border(1.dp, accent.copy(alpha = 0.25f), ControlShape)
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        Text(
            banner.title,
            color = accent,
            style = MaterialTheme.typography.titleSmall,
        )
        val text = banner.text?.trim().orEmpty()
        if (text.isNotEmpty()) {
            Spacer(Modifier.height(4.dp))
            Text(
                text,
                color = c.text,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
    }
}

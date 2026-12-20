package pw.appbank.signum.ui.navigation

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.AnimationSpec
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AccountCircle
import androidx.compose.material.icons.filled.Apps
import androidx.compose.material.icons.filled.Downloading
import androidx.compose.material.icons.filled.FileOpen
import androidx.compose.material.icons.filled.PhoneIphone
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.AccountCircle
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Downloading
import androidx.compose.material.icons.outlined.FileOpen
import androidx.compose.material.icons.outlined.PhoneIphone
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material.icons.outlined.SystemUpdate
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.view.WindowCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.appbank.signum.R
import pw.appbank.signum.data.engine.SignumEngine
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import pw.appbank.signum.data.jobs.QueueService
import pw.appbank.signum.data.models.APP_VERSION
import pw.appbank.signum.data.models.JobStatus
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.components.ActivationSheet
import pw.appbank.signum.ui.components.AccountSwitcher
import pw.appbank.signum.ui.components.InstallMethodSheet
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.WifiServerSheet
import pw.appbank.signum.ui.screens.AboutScreen
import pw.appbank.signum.ui.screens.AccountScreen
import pw.appbank.signum.ui.screens.CatalogScreen
import pw.appbank.signum.ui.screens.DevicesScreen
import pw.appbank.signum.ui.screens.InstallsScreen
import pw.appbank.signum.ui.screens.OnboardingScreen
import pw.appbank.signum.ui.screens.SettingsScreen
import pw.appbank.signum.ui.screens.SigningScreen
import pw.appbank.signum.ui.theme.SignumTheme
import pw.appbank.signum.ui.theme.LocalReduceMotion
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import androidx.annotation.StringRes

private data class Dest(
    val route: String,
    @StringRes val label: Int,
    val icon: ImageVector,
    val selectedIcon: ImageVector,
)

// Подписи короткие и однотипные: в пять колонок длинное слово обрезалось.
// Выбранная вкладка рисуется залитым значком — так её видно и без цвета.
private val dests = listOf(
    Dest("catalog", R.string.cat_katalog, Icons.Outlined.Apps, Icons.Filled.Apps),
    Dest("signing", R.string.root_fayl, Icons.Outlined.FileOpen, Icons.Filled.FileOpen),
    Dest("devices", R.string.root_iphone, Icons.Outlined.PhoneIphone, Icons.Filled.PhoneIphone),
    Dest("account", R.string.acc_akkaunt, Icons.Outlined.AccountCircle, Icons.Filled.AccountCircle),
    Dest("installs", R.string.root_ochered, Icons.Outlined.Downloading, Icons.Filled.Downloading),
)

private val tabRoutes: Set<String> = dests.map { it.route }.toSet()

private fun isTabSwitch(from: String?, to: String?): Boolean = from in tabRoutes && to in tabRoutes

@Composable
fun SignumRoot(engine: SignumEngine) {
    val vm: SignumViewModel = viewModel(factory = SignumViewModel.Factory(engine))
    val state by vm.state.collectAsStateWithLifecycle()
    SignumTheme(
        themePref = state.settings.theme,
        dynamicColor = state.settings.dynamicColor,
        reduceMotion = state.settings.motionReduced,
        staticLoaders = state.settings.staticLoaders,
    ) {
        val c = signumColors
        SystemBarsAppearance(dark = c.isDark)
        // rememberSaveable: после поворота экрана незаконченное обучение не
        // должно ни пропасть, ни открыться заново поверх уже пройденного.
        var showOnboarding by rememberSaveable { mutableStateOf(!engine.settings.onboardingSeen()) }
        val reduceMotion = LocalReduceMotion.current
        var introPending by rememberSaveable { mutableStateOf(!reduceMotion) }
        val launching = introPending && !reduceMotion
        LaunchedEffect(reduceMotion) { if (reduceMotion) introPending = false }
        Box(Modifier.fillMaxSize()) {
            val nav = rememberNavController()
            val haptic = LocalHapticFeedback.current
            val back by nav.currentBackStackEntryAsState()
            val route = back?.destination?.route ?: "catalog"
            val density = LocalDensity.current
            // Высоту клавиатуры читаем через derivedStateOf: сама вставка меняется
            // каждый кадр анимации клавиатуры, и прямое чтение перекомпоновывало
            // весь корень (с NavHost и панелью вкладок) по 30–60 раз за открытие.
            val ime = WindowInsets.ime
            val imeVisible by remember(ime, density) { derivedStateOf { ime.getBottom(density) > 0 } }
            val jobs by engine.jobs.jobsFlow.collectAsStateWithLifecycle()
            // Прогресс загрузки обновляет список дел много раз в секунду, а
            // наверху нужно лишь число активных — считаем его отдельно, чтобы
            // верхняя строка и бейдж не перерисовывались на каждый процент.
            val activeJobs by remember {
                derivedStateOf { jobs.count { it.status == JobStatus.running || it.status == JobStatus.queued } }
            }
            // Поверх экрана открыто окно, которое закрывает его целиком: всё,
            // что под ним, не должно ни нажиматься, ни читаться TalkBack.
            val wifiServing by vm.wifiServer.collectAsStateWithLifecycle()
            val overlayOpen = launching || showOnboarding || state.clientOutdated != null ||
                state.installMethodOpen || wifiServing != null

            // Вкладки сохраняют своё состояние (прокрутку, сортировку, фильтры),
            // как в любом Android-приложении: раньше каждое переключение
            // сбрасывало каталог наверх, а выбранный фильтр очереди — на «Все».
            // Настройки и «О приложении» в стек вкладки не входят: их снимаем
            // до перехода, иначе возврат на вкладку снова открывал бы настройки.
            fun goTab(target: String) {
                while (nav.currentBackStackEntry?.destination?.route?.let { it !in tabRoutes } == true &&
                    nav.previousBackStackEntry != null
                ) {
                    if (!nav.popBackStack()) break
                }
                nav.navigate(target) {
                    popUpTo(nav.graph.findStartDestination().id) {
                        saveState = true
                    }
                    launchSingleTop = true
                    restoreState = true
                }
            }

            Column(
                Modifier
                    .fillMaxSize()
                    .then(
                        if (state.settings.flatBackground) Modifier.background(c.background)
                        else Modifier.background(c.spaceBrush),
                    )
                    .statusBarsPadding()
                    // В альбомной ориентации панель навигации и вырез камеры —
                    // сбоку: без этого содержимое и вкладки уходили под них.
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal))
                    .imePadding()
                    .then(if (overlayOpen) Modifier.clearAndSetSemantics { } else Modifier),
            ) {
                val inSettings = route == "settings" || route == "about"
                SignumTopBar(
                    activeJobs = activeJobs,
                    account = {
                        AccountSwitcher(
                            auth = state.auth,
                            busy = activeJobs > 0 || state.accountBusy,
                            onLogin = { email ->
                                vm.startRelogin(email)
                                goTab("account")
                            },
                            onSwitch = vm::switchAccount,
                            modifier = Modifier.weight(1.4f),
                        )
                    },
                    inSettings = inSettings,
                    onSettings = {
                        if (inSettings) nav.popBackStack()
                        else nav.navigate("settings") { launchSingleTop = true }
                    },
                    onQueue = { goTab("installs") },
                )
                // Баннер обновления над содержимым — там же, где он на ПК.
                //
                // Установку запускает экран, а не модель: системному установщику
                // нужен Context и разрешение, которого может не быть.
                val ctx = LocalContext.current
                AnimatedVisibility(
                    visible = state.ota != null && state.clientOutdated == null,
                    enter = if (reduceMotion) EnterTransition.None else fadeIn(tween(200)) + expandVertically(tween(240)),
                    exit = if (reduceMotion) ExitTransition.None else fadeOut(tween(140)) + shrinkVertically(tween(200)),
                ) {
                    UpdateBanner(
                        version = state.ota?.version.orEmpty(),
                        notes = state.ota?.notes.orEmpty(),
                        busy = state.otaBusy,
                        percent = state.otaPercent,
                        message = state.otaMessage,
                        mandatory = state.ota?.mandatory == true,
                        onAction = vm::downloadOta,
                        onDismiss = vm::dismissOta,
                    )
                }
                // Файл скачан — зовём системный установщик.
                LaunchedEffect(state.otaFile) {
                    val path = state.otaFile
                    if (path.isBlank()) return@LaunchedEffect
                    val error = installApk(ctx, java.io.File(path))
                    if (error == null) vm.otaInstallStarted() else vm.otaInstallFailed(error)
                }

                // Между вкладками — только короткое растворение: экран не
                // «едет», и телефону не нужно двигать два полных слоя. Сдвиг
                // оставлен для перехода вглубь (настройки, «О приложении»).
                NavHost(
                    navController = nav,
                    startDestination = "catalog",
                    modifier = Modifier
                        .weight(1f)
                        .clipToBounds(),
                    enterTransition = {
                        when {
                            reduceMotion -> EnterTransition.None
                            isTabSwitch(initialState.destination.route, targetState.destination.route) ->
                                fadeIn(tween(170, easing = FastOutSlowInEasing))
                            else -> fadeIn(tween(200)) + slideInHorizontally(
                                initialOffsetX = { it / 6 },
                                animationSpec = tween(240, easing = FastOutSlowInEasing),
                            )
                        }
                    },
                    exitTransition = {
                        when {
                            reduceMotion -> ExitTransition.None
                            isTabSwitch(initialState.destination.route, targetState.destination.route) ->
                                fadeOut(tween(110))
                            else -> fadeOut(tween(160)) + slideOutHorizontally(
                                targetOffsetX = { -it / 8 },
                                animationSpec = tween(220, easing = FastOutSlowInEasing),
                            )
                        }
                    },
                    popEnterTransition = {
                        when {
                            reduceMotion -> EnterTransition.None
                            isTabSwitch(initialState.destination.route, targetState.destination.route) ->
                                fadeIn(tween(170, easing = FastOutSlowInEasing))
                            else -> fadeIn(tween(200)) + slideInHorizontally(
                                initialOffsetX = { -it / 8 },
                                animationSpec = tween(240, easing = FastOutSlowInEasing),
                            )
                        }
                    },
                    popExitTransition = {
                        when {
                            reduceMotion -> ExitTransition.None
                            isTabSwitch(initialState.destination.route, targetState.destination.route) ->
                                fadeOut(tween(110))
                            else -> fadeOut(tween(160)) + slideOutHorizontally(
                                targetOffsetX = { it / 6 },
                                animationSpec = tween(220, easing = FastOutSlowInEasing),
                            )
                        }
                    },
                ) {
                    composable("catalog") { CatalogScreen(vm, { goTab("installs") }, { goTab("account") }) }
                    composable("signing") { SigningScreen(vm) { goTab("installs") } }
                    composable("devices") { DevicesScreen(vm) }
                    composable("account") { AccountScreen(vm, jobsBusy = activeJobs > 0) { goTab("installs") } }
                    composable("installs") { InstallsScreen(vm) }
                    composable("settings") {
                        SettingsScreen(
                            vm,
                            onOpenAbout = { nav.navigate("about") { launchSingleTop = true } },
                            onReplayOnboarding = {
                                engine.settings.resetOnboarding()
                                goTab("catalog")
                                showOnboarding = true
                            },
                        )
                    }
                    composable("about") { AboutScreen(onBack = { nav.popBackStack() }) }
                }
                // Нажали на уведомление о ходе установки — показываем очередь.
                val openQueue by QueueService.openQueueRequested.collectAsStateWithLifecycle()
                LaunchedEffect(openQueue) {
                    if (openQueue) {
                        QueueService.openQueueRequested.value = false
                        goTab("installs")
                    }
                }
                // Пока открыта клавиатура, нижнюю панель прячем: иначе она
                // поднималась над клавиатурой и съедала половину экрана с полем.
                if (!imeVisible) {
                    SignumBottomBar(
                        route = route,
                        activeJobs = activeJobs,
                        reduceMotion = reduceMotion,
                        onSelect = { target ->
                            if (target != route) {
                                haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                                goTab(target)
                            }
                        },
                    )
                }
            }
            state.activation?.let { view ->
                ActivationSheet(
                    view = view,
                    onRefresh = vm::refreshActivation,
                    onClose = vm::closeActivation,
                )
            }
            wifiServing?.takeUnless { state.installMethodOpen }?.let { serving ->
                WifiServerSheet(serving = serving, onStop = { vm.stopWifiServer(serving) },
                    onInstall = { vm.chooseSharedInstall(serving) { goTab("installs") } })
            }
            if (state.installMethodOpen) {
                // После ошибки поиска в состоянии остаётся прежний список устройств.
                val selectedId = state.selectedDevice?.udid
                val devices = state.devices
                val target = remember(devices, selectedId) {
                    devices.sortedByDescending { it.udid == selectedId }
                        .firstOrNull()?.takeIf { it.udid.isNotBlank() && it.udid == selectedId }
                }
                InstallMethodSheet(
                    device = target?.takeIf { state.deviceMessage.isBlank() },
                    deviceMessage = state.deviceMessage,
                    detecting = state.devicesLoading,
                    shared = wifiServing != null,
                    wifiDevice = state.settings.wifiDeviceName.takeIf {
                        !state.settings.wifiDeviceUdid.isNullOrBlank() && state.settings.wifiDeviceUdid == state.settings.selectedDeviceUdid
                    },
                    wifiHost = state.settings.wifiHost,
                    mode = state.settings.installMode,
                    onPick = { method, host, mode ->
                        val latest = vm.state.value
                        val sameDevice = target != null && latest.selectedDevice?.udid == target.udid && target in latest.devices
                        if (method == "server" || method == "wifi" || (sameDevice && !latest.devicesLoading && latest.deviceMessage.isBlank())) {
                            vm.pickInstallMethod(method, host, mode)
                        }
                    },
                    onRetry = vm::retryInstallDeviceSearch,
                    onCancel = vm::cancelInstallMethod,
                )
            }
            if (showOnboarding && !launching) {
                OnboardingScreen(
                    reduceMotion = reduceMotion,
                    onFinish = {
                        engine.settings.markOnboardingSeen()
                        showOnboarding = false
                    },
                )
            }
            state.clientOutdated?.let { info ->
                ClientOutdatedGate(
                    message = info.message,
                    minVersion = info.minClientVersion,
                    latestVersion = state.ota?.version,
                    busy = state.otaBusy || state.otaChecking,
                    percent = state.otaPercent,
                    error = state.otaMessage,
                    onUpdate = vm::updateFromOutdatedGate,
                )
            }
            if (launching) {
                LaunchMark(ready = !state.catalogLoading || state.clientOutdated != null) { introPending = false }
            }
        }
    }
}

/**
 * Верхняя строка: значок, имя и живой статус.
 *
 * Вместо голого номера версии под именем показываем, занят ли Signum: если в
 * очереди есть дела, строка становится кнопкой и ведёт в «Очередь».
 */
@Composable
private fun SignumTopBar(
    activeJobs: Int,
    account: @Composable RowScope.() -> Unit,
    inSettings: Boolean,
    onSettings: () -> Unit,
    onQueue: () -> Unit,
) {
    val c = signumColors
    val busy = activeJobs > 0
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(painterResource(R.drawable.signum_icon), contentDescription = null, modifier = Modifier.size(40.dp))
        Spacer(Modifier.width(12.dp))
        Column(
            Modifier.weight(1f).heightIn(min = 48.dp).clip(RoundedCornerShape(12.dp))
                .then(
                    if (busy) Modifier.clickable(
                        role = Role.Button, onClickLabel = stringResource(R.string.root_otkryt_ochered), onClick = onQueue,
                    ) else Modifier,
                ),
            verticalArrangement = Arrangement.Center,
        ) {
            Text(
                "Signum",
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                color = c.text,
                fontWeight = FontWeight.Bold,
                fontSize = 18.sp,
                lineHeight = 22.sp,
                letterSpacing = (-0.3).sp,
            )
            Row(
                Modifier.padding(vertical = 2.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier
                        .size(6.dp)
                        .clip(CircleShape)
                        .background(if (busy) c.brandSoft else c.success),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    if (busy) stringResource(R.string.root_v_rabote, activeJobs) else stringResource(R.string.root_gotov, APP_VERSION),
                    color = if (busy) c.brandSoft else c.muted,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                    fontWeight = FontWeight.Medium,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        account()
        val btnShape = RoundedCornerShape(14.dp)
        // Лямбда semantics — не @Composable: подпись берём заранее.
        val settingsLabel = stringResource(if (inSettings) R.string.cat_nazad else R.string.about_nastroyki)
        Box(
            Modifier
                .size(48.dp)
                .clip(btnShape)
                .background(if (inSettings) c.selection else c.inset)
                .border(1.dp, if (inSettings) c.brand.copy(alpha = 0.4f) else c.border, btnShape)
                .clickable(role = Role.Button, onClick = onSettings)
                .semantics { contentDescription = settingsLabel },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                if (inSettings) Icons.AutoMirrored.Outlined.ArrowBack else Icons.Outlined.Settings,
                contentDescription = null,
                tint = if (inSettings) c.brandSoft else c.muted,
                modifier = Modifier.size(21.dp),
            )
        }
    }
}

/**
 * Плавающая нижняя панель вкладок.
 *
 * Своя, а не Material NavigationBar: у того индикатор-«пилюля» анимирует
 * ширину и пересчитывает раскладку всех пяти пунктов на каждом кадре. Здесь
 * меняется только цвет фона и значка — это одна перерисовка без раскладки.
 * Отступ под жесты даёт navigationBarsPadding.
 */
@Composable
private fun SignumBottomBar(
    route: String,
    activeJobs: Int,
    reduceMotion: Boolean,
    onSelect: (String) -> Unit,
) {
    val c = signumColors
    val shape = RoundedCornerShape(24.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(start = 12.dp, end = 12.dp, top = 6.dp, bottom = 10.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .shadow(
                    elevation = if (c.isDark) 14.dp else 8.dp,
                    shape = shape,
                    ambientColor = Color.Black.copy(alpha = if (c.isDark) 0.45f else 0.12f),
                    spotColor = Color.Black.copy(alpha = if (c.isDark) 0.4f else 0.12f),
                )
                .clip(shape)
                .background(c.surfaceStrong)
                .border(1.dp, c.border, shape)
                .selectableGroup()
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(2.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            dests.forEach { d ->
                BottomBarItem(
                    dest = d,
                    selected = route == d.route,
                    badge = if (d.route == "installs") activeJobs else 0,
                    reduceMotion = reduceMotion,
                    onClick = { onSelect(d.route) },
                )
            }
        }
    }
}

@Composable
private fun RowScope.BottomBarItem(
    dest: Dest,
    selected: Boolean,
    badge: Int,
    reduceMotion: Boolean,
    onClick: () -> Unit,
) {
    val c = signumColors
    val spec: AnimationSpec<Color> = if (reduceMotion) snap() else tween(180, easing = FastOutSlowInEasing)
    val bg by animateColorAsState(
        if (selected) c.selection else Color.Transparent,
        spec,
        label = "tab-bg",
    )
    val tint by animateColorAsState(if (selected) c.brandSoft else c.muted, spec, label = "tab-tint")
    // Лямбда semantics — не @Composable: подпись берём заранее.
    val badgeLabel = stringResource(R.string.root_v_rabote_badge, badge)
    Column(
        Modifier
            .weight(1f)
            .heightIn(min = 60.dp)
            .clip(RoundedCornerShape(20.dp))
            .selectable(selected = selected, role = Role.Tab, onClick = onClick)
            .semantics(mergeDescendants = true) {
                if (badge > 0) stateDescription = badgeLabel
            }
            .padding(vertical = 4.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Box(
            Modifier.width(48.dp).height(32.dp).background(bg, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                if (selected) dest.selectedIcon else dest.icon,
                contentDescription = null,
                tint = tint,
                modifier = Modifier.size(22.dp),
            )
            if (badge > 0) {
                Box(
                    Modifier
                        .align(Alignment.TopEnd)
                        .offset(x = 2.dp, y = (-2).dp)
                        .clearAndSetSemantics { }
                        .heightIn(min = 16.dp)
                        .widthIn(min = 16.dp)
                        .clip(RoundedCornerShape(50))
                        .background(c.brand)
                        .border(1.5.dp, c.surfaceStrong, RoundedCornerShape(50))
                        .padding(horizontal = 4.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        if (badge > 9) "9+" else badge.toString(),
                        color = c.onBrand,
                        fontSize = 10.sp,
                        lineHeight = 12.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
        Spacer(Modifier.height(3.dp))
        Text(
            stringResource(dest.label),
            color = tint,
            fontSize = 11.sp,
            lineHeight = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium,
        )
    }
}

/**
 * Цвет значков в строке состояния и панели навигации под текущую тему.
 * Раньше активность раз и навсегда ставила светлые значки, и в светлой теме
 * часы и батарея пропадали на белом фоне.
 */
@Composable
private fun SystemBarsAppearance(dark: Boolean) {
    val view = LocalView.current
    if (view.isInEditMode) return
    SideEffect {
        val window = (view.context as? android.app.Activity)?.window ?: return@SideEffect
        WindowCompat.getInsetsController(window, view).apply {
            isAppearanceLightStatusBars = !dark
            isAppearanceLightNavigationBars = !dark
        }
    }
}

/**
 * Сервер больше не принимает эту версию — как ClientOutdatedGate на ПК.
 * Окно не закрывается: без обновления любой шаг упрётся в отказ.
 */
@Composable
private fun ClientOutdatedGate(
    message: String,
    minVersion: String?,
    latestVersion: String?,
    busy: Boolean,
    percent: Float,
    error: String,
    onUpdate: () -> Unit,
) {
    val c = signumColors
    Box(
        Modifier
            .fillMaxSize()
            .background(c.background.copy(alpha = 0.97f))
            // Касания не должны проходить к экрану под окном.
            .pointerInput(Unit) { awaitPointerEventScope { while (true) awaitPointerEvent() } }
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Panel {
            Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    Modifier.size(60.dp).clip(RoundedCornerShape(18.dp)).background(c.danger.copy(alpha = 0.12f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = c.danger, modifier = Modifier.size(30.dp))
                }
                Spacer(Modifier.height(16.dp))
                Text(stringResource(R.string.root_prilozhenie_nedostupno), color = c.text, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(8.dp))
                Text(message, color = c.muted, fontSize = 14.sp, lineHeight = 20.sp, textAlign = TextAlign.Center)
                val versions = listOfNotNull(
                    minVersion?.takeIf { it.isNotBlank() }?.let { stringResource(R.string.root_nuzhna_versiya_ili_novee, it) },
                    latestVersion?.takeIf { it.isNotBlank() }?.let { stringResource(R.string.root_aktualnaya, it) },
                ).joinToString(" · ")
                if (versions.isNotEmpty()) {
                    Spacer(Modifier.height(8.dp))
                    Text(versions, color = c.muted, fontSize = 12.sp, textAlign = TextAlign.Center)
                }
                Spacer(Modifier.height(10.dp))
                Text(
                    stringResource(R.string.root_upravlenie_prilozheniem_zablokirovano_poka),
                    color = c.muted.copy(alpha = 0.8f),
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                    textAlign = TextAlign.Center,
                )
                StatusLine(error, error = true)
                Spacer(Modifier.height(16.dp))
                PrimaryButton(
                    if (busy && percent > 0f) stringResource(R.string.root_zagruzka, percent.toInt()) else stringResource(R.string.root_obnovit_signum),
                    onClick = onUpdate,
                    loading = busy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

/**
 * Баннер «вышла новая версия».
 *
 * Обязательное обновление нельзя закрыть: старый клиент API уже не примет,
 * и без обновления человек упрётся в отказ на каждом шаге.
 */
@Composable
private fun UpdateBanner(
    version: String,
    notes: String,
    busy: Boolean,
    percent: Float,
    message: String,
    mandatory: Boolean,
    onAction: () -> Unit,
    onDismiss: () -> Unit,
) {
    val c = signumColors
    val shape = RoundedCornerShape(18.dp)
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 14.dp, vertical = 6.dp)
            .clip(shape)
            .background(c.brand.copy(alpha = if (c.isDark) 0.16f else 0.08f))
            .border(1.dp, c.brand.copy(alpha = 0.32f), shape)
            .padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(36.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(c.brandBrush),
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Outlined.SystemUpdate, contentDescription = null, tint = c.onBrand, modifier = Modifier.size(19.dp))
            }
            Spacer(Modifier.width(11.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    if (version.isBlank()) stringResource(R.string.root_novaya_versiya_signum) else "Signum $version",
                    color = c.text,
                    fontWeight = FontWeight.Bold,
                    fontSize = 14.sp,
                    lineHeight = 19.sp,
                )
                Text(
                    if (mandatory) stringResource(R.string.root_obyazatelnoe_obnovlenie) else stringResource(R.string.root_dostupno_obnovlenie),
                    color = if (mandatory) c.warning else c.muted,
                    fontSize = 12.sp,
                    lineHeight = 16.sp,
                )
            }
        }
        if (notes.isNotBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(notes, color = c.muted, fontSize = 12.sp, lineHeight = 17.sp, maxLines = 4, overflow = TextOverflow.Ellipsis)
        }
        if (message.isNotBlank()) {
            Spacer(Modifier.height(6.dp))
            Text(message, color = c.danger, fontSize = 12.sp, lineHeight = 17.sp)
        }
        Spacer(Modifier.height(12.dp))
        Row(verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton(
                if (busy) stringResource(R.string.root_zagruzka, percent.toInt()) else stringResource(R.string.dev_obnovit),
                onClick = onAction,
                loading = busy,
                modifier = Modifier.weight(1f),
            )
            if (!mandatory && !busy) {
                Spacer(Modifier.width(8.dp))
                SecondaryButton(stringResource(R.string.root_pozzhe), onClick = onDismiss)
            }
        }
    }
}

/**
 * Открыть системный установщик для скачанного файла.
 *
 * Возвращает текст ошибки или null. Отдельно ведём человека в настройки, если
 * установка из этого источника ещё не разрешена: без этого системное окно
 * просто не появится, и выглядит это как «кнопка не работает».
 */
private suspend fun installApk(ctx: android.content.Context, file: java.io.File): String? {
    if (!withContext(Dispatchers.IO) { file.isFile }) return ctx.getString(R.string.root_fayl_obnovleniya_ne_nayden)
    if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O &&
        !ctx.packageManager.canRequestPackageInstalls()
    ) {
        return runCatching {
            ctx.startActivity(
                android.content.Intent(
                    android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    android.net.Uri.parse("package:" + ctx.packageName),
                ).addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK),
            )
            ctx.getString(R.string.root_razreshite_ustanovku_iz_signum)
        }.getOrElse { ctx.getString(R.string.root_razreshite_ustanovku_prilozheniy_iz) }
    }
    val uri = withContext(Dispatchers.IO) {
        runCatching { androidx.core.content.FileProvider.getUriForFile(ctx, ctx.packageName + ".files", file) }.getOrNull()
    } ?: return ctx.getString(R.string.root_ne_udalos_otkryt_fayl)
    return runCatching {
        ctx.startActivity(
            android.content.Intent(android.content.Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(
                    android.content.Intent.FLAG_ACTIVITY_NEW_TASK or
                        android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION,
                ),
        )
        null
    }.getOrElse { ctx.getString(R.string.root_ne_udalos_zapustit_ustanovku) }
}

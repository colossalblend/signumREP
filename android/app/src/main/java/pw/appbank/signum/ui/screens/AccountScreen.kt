package pw.appbank.signum.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.InstallMobile
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.outlined.SearchOff
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.ui.semantics.Role
import pw.appbank.signum.ui.components.SearchField
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import pw.appbank.signum.data.models.AppleAccountInfo
import pw.appbank.signum.data.models.HISTORY_SOURCE_LIBRARY
import pw.appbank.signum.data.models.PurchaseHistoryApp
import pw.appbank.signum.data.models.SessionState
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.UiState
import pw.appbank.signum.ui.components.CheckBox
import pw.appbank.signum.ui.components.ConfirmDialog
import pw.appbank.signum.ui.components.DangerButton
import pw.appbank.signum.ui.components.EmptyState
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.RowDivider
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SectionHeader
import pw.appbank.signum.ui.components.SectionTitle
import pw.appbank.signum.ui.components.SignumField
import pw.appbank.signum.ui.components.SkeletonRow
import pw.appbank.signum.ui.components.StatusChip
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.theme.signumColors
import java.text.Normalizer
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AccountScreen(vm: SignumViewModel, goInstalls: () -> Unit) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = signumColors
    var confirmLogout by rememberSaveable { mutableStateOf(false) }
    var confirmRemove by rememberSaveable { mutableStateOf<String?>(null) }
    LaunchedEffect(s.auth.authenticated, s.auth.email) {
        val current = vm.state.value
        if (current.auth.authenticated && !current.loginBusy && !current.addingAccount &&
            !current.historyLoading && !current.historyLibraryLoading && !current.historyNeeds2fa &&
            current.history.isEmpty() && current.historyMessage.isBlank()
        ) vm.loadHistory(false)
        val email = current.auth.email
        if (!current.auth.authenticated && !email.isNullOrBlank() && !current.addingAccount &&
            !current.loginBusy && current.loginStep == "credentials" && current.loginEmail.isBlank() &&
            current.loginPassword.isEmpty()
        ) vm.setLoginEmail(email)
    }
    // Вход в добавленный аккаунт завершился — форму закрываем.
    LaunchedEffect(s.auth.authenticated, s.auth.email, s.loginStep, s.loginBusy) { vm.finishAddAccountIfDone() }

    val showLogin = !s.auth.authenticated || s.addingAccount
    // Фильтр истории (нормализация Unicode по каждой строке) — только при смене
    // списка или запроса, а не на каждой перекомпоновке экрана.
    val historyAll = remember(s.history) { s.history.distinctBy { it.adamId } }
    val historyRows = remember(historyAll, s.historySearch) { historyAll.filter { historyMatches(it, s.historySearch) } }
    val canRefresh = s.auth.authenticated && !s.addingAccount
    PullToRefreshBox(
        isRefreshing = canRefresh && s.historyLoading && s.history.isNotEmpty(),
        onRefresh = { if (canRefresh) vm.loadHistory(true) },
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                PageHeader(
                    stringResource(R.string.acc_akkaunt),
                    if (s.auth.authenticated) stringResource(R.string.acc_apple_id_istoriya_pokupok) else stringResource(R.string.acc_vhod_v_apple_id),
                )
            }
            if (s.auth.authenticated) {
                item {
                    ActiveAccountCard(
                        s = s,
                        onRefresh = { vm.loadHistory(true) },
                        onAdd = vm::startAddAccount,
                        onLogout = { confirmLogout = true },
                    )
                }
                val others = s.auth.accounts.filter { !it.active }
                if (others.isNotEmpty()) {
                    item {
                        Panel {
                            SectionTitle(stringResource(R.string.acc_drugie_apple_id))
                            Spacer(Modifier.height(6.dp))
                            others.forEachIndexed { index, acc ->
                                if (index > 0) RowDivider()
                                OtherAccountRow(
                                    acc = acc,
                                    onSelect = { vm.switchAccount(acc.email) },
                                    onRelogin = { vm.startRelogin(acc.email) },
                                    onRemove = { confirmRemove = acc.email },
                                )
                            }
                        }
                    }
                }
            }
            if (showLogin) {
                item { LoginCard(vm, s) }
            } else if (s.loginMessage.isNotBlank()) {
                item { StatusLine(s.loginMessage) }
            }
            if (s.auth.authenticated && !s.addingAccount) {
                historySection(vm, s, historyAll, historyRows, goInstalls)
            }
        }
    }

    if (confirmLogout) {
        ConfirmDialog(
            title = stringResource(R.string.acc_vyyti_iz_apple_id),
            text = stringResource(R.string.acc_sohranennyy_vhod_budet_udalen),
            confirm = stringResource(R.string.acc_vyyti),
            onConfirm = {
                confirmLogout = false
                vm.logout()
            },
            onDismiss = { confirmLogout = false },
        )
    }
    confirmRemove?.let { email ->
        ConfirmDialog(
            title = stringResource(R.string.acc_ubrat, email),
            text = stringResource(R.string.acc_sohranennyy_vhod_istoriya_pokupok),
            confirm = stringResource(R.string.sign_ubrat),
            onConfirm = {
                confirmRemove = null
                vm.removeAccount(email)
            },
            onDismiss = { confirmRemove = null },
        )
    }
}

@Composable
private fun ActiveAccountCard(s: UiState, onRefresh: () -> Unit, onAdd: () -> Unit, onLogout: () -> Unit) {
    val c = signumColors
    val email = s.auth.email.orEmpty()
    val state = s.auth.accounts.firstOrNull { it.active }?.sessionState
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(email, 48)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    email,
                    color = c.text,
                    fontWeight = FontWeight.Bold,
                    fontSize = 16.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusChip(stringResource(R.string.acc_aktivnyy), c.success)
                    if (state != null && state != SessionState.active && state != SessionState.saved) {
                        Spacer(Modifier.width(6.dp))
                        StatusChip(sessionLabel(state), c.warning)
                    }
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        Text(
            when {
                s.historyLoading -> stringResource(R.string.acc_zagruzhaem_istoriyu_pokupok)
                s.history.isNotEmpty() -> stringResource(R.string.acc_v_istorii_pokupok, s.history.size) + if (s.historyHasMore) "+" else ""
                s.auth.historySessionSaved -> stringResource(R.string.acc_vhod_v_istoriyu_pokupok)
                else -> stringResource(R.string.acc_istoriyu_pokupok_mozhno_zagruzit)
            },
            color = c.muted,
            fontSize = 13.sp,
        )
        Spacer(Modifier.height(12.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            SecondaryButton(
                stringResource(R.string.dev_obnovit),
                onClick = onRefresh,
                icon = Icons.Outlined.Refresh,
                loading = s.historyLoading,
                modifier = Modifier.weight(1f),
            )
            SecondaryButton(stringResource(R.string.acc_dobavit), onClick = onAdd, icon = Icons.Outlined.Add, modifier = Modifier.weight(1f))
        }
        Spacer(Modifier.height(8.dp))
        DangerButton(stringResource(R.string.acc_vyyti), onClick = onLogout, icon = Icons.AutoMirrored.Outlined.Logout, modifier = Modifier.fillMaxWidth())
    }
}

@Composable
private fun OtherAccountRow(acc: AppleAccountInfo, onSelect: () -> Unit, onRelogin: () -> Unit, onRemove: () -> Unit) {
    val c = signumColors
    val ready = acc.sessionSaved && (acc.sessionState == SessionState.active || acc.sessionState == SessionState.saved)
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Avatar(acc.email, 36)
        Spacer(Modifier.width(10.dp))
        Column(Modifier.weight(1f)) {
            Text(acc.email, color = c.text, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(
                if (ready) stringResource(R.string.acc_gotov_k_pereklyucheniyu) else sessionLabel(acc.sessionState),
                color = if (ready) c.muted else c.warning,
                fontSize = 11.sp,
            )
        }
        if (ready) {
            TextAction(stringResource(R.string.acc_vybrat), onClick = onSelect)
        } else {
            TextAction(stringResource(R.string.acc_voyti), onClick = onRelogin)
        }
        TextAction(stringResource(R.string.sign_ubrat), onClick = onRemove, color = c.muted)
    }
}

@Composable
private fun Avatar(email: String, size: Int) {
    val c = signumColors
    Box(
        Modifier
            .size(size.dp)
            .clip(CircleShape)
            .background(c.brandBrush),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            email.trim().firstOrNull()?.uppercaseChar()?.toString() ?: "?",
            color = c.onBrand,
            fontWeight = FontWeight.Bold,
            fontSize = (size * 0.42f).sp,
        )
    }
}

@Composable
private fun LoginCard(vm: SignumViewModel, s: UiState) {
    val c = signumColors
    var showPw by rememberSaveable { mutableStateOf(false) }
    val submit = { if (!vm.state.value.loginBusy) vm.submitLogin() }
    Panel {
        if (s.loginStep == "two_factor") {
            SectionTitle(stringResource(R.string.acc_kod_podtverzhdeniya_apple))
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.acc_vvedite_6_znachnyy_kod),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Spacer(Modifier.height(10.dp))
            SignumField(
                s.loginCode,
                vm::setLoginCode,
                placeholder = stringResource(R.string.acc_6_tsifr),
                keyboard = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                // «Готово» на клавиатуре сразу отправляет код, если он полный.
                actions = KeyboardActions(onDone = { if (s.loginCode.length == 6) submit() }),
            )
            Spacer(Modifier.height(10.dp))
            PrimaryButton(
                stringResource(R.string.acc_podtverdit),
                onClick = submit,
                loading = s.loginBusy,
                enabled = s.loginCode.length == 6,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.acc_zaprosit_novyy_kod), onClick = {
                if (!vm.state.value.loginBusy) vm.resendLoginCode()
            }, enabled = !s.loginBusy, modifier = Modifier.fillMaxWidth())
        } else {
            val relogin = s.auth.accounts.any { !it.sessionSaved && it.email.equals(s.loginEmail.trim(), ignoreCase = true) }
            SectionTitle(stringResource(when {
                relogin -> R.string.acc_sign_in_again
                s.addingAccount -> R.string.acc_dobavit_apple_id
                else -> R.string.acc_voyti_v_apple_id
            }))
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.acc_parol_hranitsya_tolko_na),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Spacer(Modifier.height(10.dp))
            SignumField(
                s.loginEmail,
                vm::setLoginEmail,
                placeholder = "email@icloud.com",
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
            )
            Spacer(Modifier.height(8.dp))
            SignumField(
                s.loginPassword,
                vm::setLoginPassword,
                placeholder = stringResource(R.string.acc_parol),
                visual = if (showPw) VisualTransformation.None else PasswordVisualTransformation(),
                keyboard = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                actions = KeyboardActions(
                    onDone = {
                        if (s.loginEmail.isNotBlank() && s.loginPassword.isNotBlank()) submit()
                    },
                ),
                trailing = {
                    IconButton(onClick = { showPw = !showPw }) {
                        Icon(
                            if (showPw) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (showPw) stringResource(R.string.acc_skryt_parol) else stringResource(R.string.acc_pokazat_parol),
                            tint = c.muted,
                        )
                    }
                },
            )
            Spacer(Modifier.height(12.dp))
            PrimaryButton(
                stringResource(R.string.acc_voyti),
                onClick = submit,
                loading = s.loginBusy,
                enabled = s.loginEmail.isNotBlank() && s.loginPassword.isNotBlank(),
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (s.addingAccount) {
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.acc_otmena), onClick = vm::cancelAddAccount, enabled = !s.loginBusy, modifier = Modifier.fillMaxWidth())
        }
        StatusLine(s.loginMessage)
    }
}

private fun androidx.compose.foundation.lazy.LazyListScope.historySection(
    vm: SignumViewModel,
    s: UiState,
    all: List<PurchaseHistoryApp>,
    rows: List<PurchaseHistoryApp>,
    goInstalls: () -> Unit,
) {
    item(key = "history-title") {
        SectionHeader(stringResource(R.string.acc_istoriya_pokupok)) {
            if (s.history.isNotEmpty()) {
                Text("${s.history.size}", color = signumColors.muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }
    item(key = "history-search") {
        SearchField(
            s.historySearch,
            vm::setHistorySearch,
            placeholder = stringResource(R.string.acc_nazvanie_razrabotchik_ili_bundle),
        )
    }
    if (s.historyNeeds2fa) {
        item {
            Panel {
                SectionTitle(stringResource(R.string.acc_kod_dlya_istorii_pokupok))
                Spacer(Modifier.height(4.dp))
                Text(
                    stringResource(R.string.acc_polnaya_istoriya_beretsya_s),
                    color = signumColors.muted,
                    fontSize = 12.sp,
                    lineHeight = 17.sp,
                )
                Spacer(Modifier.height(8.dp))
                SignumField(
                    s.history2fa,
                    vm::setHistory2fa,
                    placeholder = stringResource(R.string.acc_6_tsifr),
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                )
                Spacer(Modifier.height(8.dp))
                PrimaryButton(
                    stringResource(R.string.acc_zagruzit_istoriyu),
                    onClick = { vm.loadHistory(true) },
                    loading = s.historyLoading,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                SecondaryButton(
                    stringResource(R.string.acc_poprobovat_bez_koda),
                    onClick = vm::loadHistoryViaLibrary,
                    loading = s.historyLibraryLoading,
                    enabled = !s.historyLoading,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
    if (s.historyMessage.isNotBlank()) {
        item { StatusLine(s.historyMessage) }
    }
    if (!s.historyNeeds2fa && s.historyMessage.isNotBlank() && s.history.isEmpty() &&
        s.historySource != HISTORY_SOURCE_LIBRARY && !s.historyLoading
    ) {
        item {
            SecondaryButton(
                stringResource(R.string.acc_poprobovat_bez_koda),
                onClick = vm::loadHistoryViaLibrary,
                loading = s.historyLibraryLoading,
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
    if (!s.historyNeeds2fa && s.historySource == HISTORY_SOURCE_LIBRARY && s.history.isNotEmpty()) {
        item {
            Notice(
                title = stringResource(R.string.acc_ne_vse_prilozheniya_mogut),
                text = stringResource(R.string.acc_spisok_poluchen_bez_koda),
                tone = NoticeTone.Warning,
            ) {
                SecondaryButton(
                    stringResource(R.string.acc_povtorit_s_kodom),
                    onClick = vm::retryHistoryWithCode,
                    loading = s.historyLoading,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
    if (s.historyLoading && s.history.isEmpty()) {
        items(4, key = { "history-skeleton-$it" }) { SkeletonRow(reduceMotion = s.settings.staticLoaders) }
        return
    }
    // Дубли по adamId бывали в ответе Apple (повторная покупка) — с ними
    // LazyColumn падал с «Key was already used»; all уже без дублей.
    if (all.isEmpty() && !s.historyNeeds2fa && s.historyMessage.isBlank()) {
        item {
            EmptyState(
                icon = Icons.Outlined.History,
                title = stringResource(R.string.acc_istoriya_poka_pusta),
                text = stringResource(R.string.acc_nazhmite_obnovit_chtoby_zagruzit),
            )
        }
        return
    }
    if (all.isNotEmpty() && rows.isEmpty()) {
        item(key = "history-nothing") {
            EmptyState(
                icon = Icons.Outlined.SearchOff,
                title = stringResource(R.string.dev_nichego_ne_naydeno),
                text = stringResource(R.string.acc_v_istorii_pokupok_net, s.historySearch.trim()),
            )
        }
    }
    val visibleIds = rows.map { it.adamId }
    if (rows.isNotEmpty()) {
        item {
            val allSelected = visibleIds.isNotEmpty() && visibleIds.all { s.historySelected.contains(it) }
            Panel {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .heightIn(min = 48.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .toggleable(value = allSelected, role = Role.Checkbox) { vm.toggleHistorySelectAll(visibleIds) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    CheckBox(allSelected)
                    Spacer(Modifier.width(10.dp))
                    Text(
                        if (s.historySelected.isEmpty()) stringResource(R.string.acc_vybrat_vse) else stringResource(R.string.acc_vybrano, s.historySelected.size),
                        color = signumColors.text,
                        fontSize = 14.sp,
                        modifier = Modifier.weight(1f),
                    )
                    if (s.historySelected.isNotEmpty()) {
                        TextAction(stringResource(R.string.acc_snyat), onClick = vm::clearHistorySelection, color = signumColors.muted)
                    }
                }
                if (s.historySelected.isNotEmpty()) {
                    Spacer(Modifier.height(10.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        PrimaryButton(
                            stringResource(R.string.acc_na_iphone),
                            onClick = {
                                vm.enqueueSelectedHistory(true)
                                goInstalls()
                            },
                            icon = Icons.Outlined.InstallMobile,
                            loading = s.historyBusy,
                            modifier = Modifier.weight(1f),
                        )
                        SecondaryButton(
                            stringResource(R.string.acc_skachat),
                            onClick = { vm.enqueueSelectedHistory(false) },
                            icon = Icons.Outlined.Download,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
    items(rows, key = { "h-" + it.adamId }) { item ->
        HistoryRow(
            item = item,
            selected = s.historySelected.contains(item.adamId),
            onToggle = { vm.toggleHistorySelected(item.adamId) },
            onInstall = { vm.installFromHistory(item, true) },
            onExport = { vm.installFromHistory(item, false) },
        )
    }
    if (s.historyHasMore && s.historySearch.isBlank()) {
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton(
                    stringResource(R.string.acc_zagruzit_esche),
                    onClick = { vm.loadMoreHistory(false) },
                    loading = s.historyLoadingMore,
                    modifier = Modifier.weight(1f),
                )
                SecondaryButton(
                    stringResource(R.string.acc_do_kontsa),
                    onClick = { vm.loadMoreHistory(true) },
                    enabled = !s.historyLoadingMore,
                    modifier = Modifier.weight(1f),
                )
            }
        }
    }
}

@Composable
private fun HistoryRow(
    item: PurchaseHistoryApp,
    selected: Boolean,
    onToggle: () -> Unit,
    onInstall: () -> Unit,
    onExport: () -> Unit,
) {
    val c = signumColors
    Panel {
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(10.dp))
                .toggleable(value = selected, role = Role.Checkbox) { onToggle() },
            verticalAlignment = Alignment.CenterVertically,
        ) {
            CheckBox(selected)
            Spacer(Modifier.width(12.dp))
            if (!item.artwork.isNullOrBlank()) {
                AsyncImage(
                    model = item.artwork,
                    contentDescription = null,
                    modifier = Modifier.size(44.dp).clip(RoundedCornerShape(11.dp)).background(c.track),
                )
            } else {
                Box(
                    Modifier
                        .size(44.dp)
                        .clip(RoundedCornerShape(11.dp))
                        .background(c.track),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(item.name.firstOrNull()?.toString() ?: "?", color = c.muted, fontWeight = FontWeight.Bold)
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    item.name,
                    color = c.text,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                val meta = listOfNotNull(
                    item.artist?.takeIf { it.isNotBlank() },
                    item.date?.takeIf { it.isNotBlank() }?.take(10),
                ).joinToString(" · ").ifBlank { item.adamId }
                Text(meta, color = c.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.height(10.dp))
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PrimaryButton(stringResource(R.string.acc_ustanovit), onClick = onInstall, icon = Icons.Outlined.InstallMobile, modifier = Modifier.weight(1f))
            SecondaryButton(stringResource(R.string.acc_tolko_fayl), onClick = onExport, icon = Icons.Outlined.Download, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun sessionLabel(state: SessionState): String = when (state) {
    SessionState.active, SessionState.saved -> stringResource(R.string.acc_gotov_k_vosstanovleniyu)
    SessionState.expired -> stringResource(R.string.acc_vhod_istek)
    SessionState.needs_2fa -> stringResource(R.string.acc_nuzhen_kod)
    SessionState.damaged -> stringResource(R.string.acc_vhod_povrezhden)
    SessionState.not_saved -> stringResource(R.string.acc_nuzhno_podklyuchit)
}

private fun normalize(value: String): String =
    Normalizer.normalize(value, Normalizer.Form.NFKD)
        .replace(Regex("\\p{M}+"), "")
        .lowercase()

/** Поиск как на ПК: все слова запроса, без учёта регистра и диакритики. */
private fun historyMatches(item: PurchaseHistoryApp, query: String): Boolean {
    val q = normalize(query).trim()
    if (q.isEmpty()) return true
    val hay = normalize(listOfNotNull(item.name, item.artist, item.bundleId, item.adamId).joinToString(" "))
    return q.split(Regex("\\s+")).filter { it.isNotEmpty() }.all { hay.contains(it) }
}

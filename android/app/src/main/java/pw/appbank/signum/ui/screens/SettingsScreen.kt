package pw.appbank.signum.ui.screens

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CleaningServices
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.School
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.data.models.APP_BUILD
import pw.appbank.signum.data.models.APP_VERSION
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.components.NavRow
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PickerDialog
import pw.appbank.signum.ui.components.PickerOption
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.RowDivider
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SectionTitle
import pw.appbank.signum.ui.components.SegmentedControl
import pw.appbank.signum.ui.components.SelectField
import pw.appbank.signum.ui.components.SettingsTextField
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.ToggleRow
import pw.appbank.signum.ui.components.formatBytes
import pw.appbank.signum.ui.theme.dynamicColorAvailable
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Сколько нажатий на версию открывают меню разработчика — как на ПК. */
private const val DEV_MENU_TAPS = 7

@Composable
fun SettingsScreen(
    vm: SignumViewModel,
    onOpenAbout: () -> Unit,
    onReplayOnboarding: () -> Unit,
) {
    val full by vm.state.collectAsStateWithLifecycle()
    val s = full.settings
    val c = signumColors
    val ctx = LocalContext.current
    LaunchedEffect(Unit) {
        vm.loadStoreRegion()
        // Размер кэша считаем в фоне: обход папок с IPA на главном потоке
        // подвешивал открытие экрана.
        vm.refreshCacheSize()
    }
    // Читаем через стор, а не через AppSettings: там лежит сырой uri, а показать
    // надо имя папки, и оно же должно исчезнуть, если доступ к папке отозвали.
    var folderRevision by remember { mutableIntStateOf(0) }
    var folderLabel by remember { mutableStateOf("") }
    var canExport by remember { mutableStateOf(false) }
    LaunchedEffect(folderRevision) {
        val settings = vm.engine.settings
        val (label, available) = withContext(Dispatchers.IO) {
            settings.downloadsTreeLabel() to settings.canExportToDownloads()
        }
        folderLabel = label
        canExport = available
    }
    val folderPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocumentTree(),
    ) { uri ->
        if (uri != null) {
            vm.engine.settings.setDownloadsTree(uri)
            folderRevision++
        }
    }
    var devUnlocked by rememberSaveable { mutableStateOf(vm.engine.settings.devMenuUnlocked()) }
    var versionTaps by remember { mutableIntStateOf(0) }
    var devNote by remember { mutableStateOf("") }

    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PageHeader(stringResource(R.string.about_nastroyki), stringResource(R.string.set_oformlenie_zagruzki_i_obsluzhivanie))

        Panel {
            SectionTitle(stringResource(R.string.set_obuchenie))
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.set_pokazhem_kak_polzovatsya_signum),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Spacer(Modifier.height(10.dp))
            SecondaryButton(
                stringResource(R.string.set_proyti_zanovo),
                onClick = onReplayOnboarding,
                icon = Icons.Outlined.School,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        Panel {
            SectionTitle(stringResource(R.string.set_oformlenie))
            Spacer(Modifier.height(10.dp))
            SegmentedControl(
                options = listOf("light" to stringResource(R.string.set_svetlaya), "dark" to stringResource(R.string.set_temnaya), "system" to stringResource(R.string.set_sistemnaya)),
                selected = s.theme,
                onSelect = { vm.saveSettings(s.copy(theme = it)) },
            )
            Spacer(Modifier.height(6.dp))
            // Material You есть только с Android 12; на старых системах
            // переключатель не показываем — там всегда фирменные цвета.
            if (dynamicColorAvailable) {
                ToggleRow(
                    stringResource(R.string.set_tsveta_oboev),
                    s.dynamicColor,
                    hint = stringResource(R.string.set_material_you_aktsent_i),
                ) { vm.saveSettings(s.copy(dynamicColor = it)) }
                RowDivider()
            }
            ToggleRow(
                stringResource(R.string.set_uproschennoe_oformlenie),
                s.liteDesign,
                hint = stringResource(R.string.set_menshe_animatsiy_i_effektov),
            ) { vm.saveSettings(s.copy(liteDesign = it)) }
            if (s.liteDesign) {
                RowDivider()
                ToggleRow(
                    stringResource(R.string.set_bez_animatsiy),
                    s.liteReduceMotion,
                    hint = stringResource(R.string.set_ekrany_i_okna_otkryvayutsya),
                ) { vm.saveSettings(s.copy(liteReduceMotion = it)) }
                ToggleRow(
                    stringResource(R.string.set_statichnye_zaglushki),
                    s.liteStaticLoaders,
                    hint = stringResource(R.string.set_serye_bloki_na_vremya),
                ) { vm.saveSettings(s.copy(liteStaticLoaders = it)) }
                ToggleRow(
                    stringResource(R.string.set_odnotonnyy_fon),
                    s.liteFlatBackgrounds,
                    hint = stringResource(R.string.set_rovnyy_tsvet_vmesto_myagkogo),
                ) { vm.saveSettings(s.copy(liteFlatBackgrounds = it)) }
            }
        }

        Panel {
            SectionTitle("Установка IPA")
            Spacer(Modifier.height(8.dp))
            SegmentedControl(
                options = listOf("normal" to "Обычный", "3u" to "Новый метод · бета"),
                selected = s.installMode,
                onSelect = { vm.saveSettings(vm.state.value.settings.copy(installMode = it)) },
            )
            Spacer(Modifier.height(6.dp))
            Text(
                if (s.installMode == "3u") {
                    "3uFPSync (бета): iPhone считает приложение купленным — переустановка каждые 7 дней не нужна. Нужны интернет и серверы 3u; подходят только зашифрованные IPA из App Store."
                } else {
                    "Обычная установка IPA с текущей подписью. Режим также можно выбрать в окне выбора способа установки."
                },
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            if (s.installMode == "3u") {
                Spacer(Modifier.height(8.dp))
                SettingsTextField(
                    value = s.threeUSourceCredential,
                    onCommit = { vm.saveSettings(vm.state.value.settings.copy(threeUSourceCredential = it.trim())) },
                    label = "FairPlay-ключ исходного Apple ID (необязательно, 32 hex)",
                    placeholder = "только если IPA не из 3uTools",
                    filter = { raw -> raw.filter { it.isDigit() || it in 'a'..'f' || it in 'A'..'F' }.take(32) },
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    if (s.threeUAuthorizedUdid.isNullOrBlank()) {
                        "Устройство ещё не авторизовано 3u — это произойдёт при первой установке новым методом."
                    } else {
                        "3u-авторизация выполнена для iPhone ${s.threeUAuthorizedUdid}."
                    },
                    color = c.muted,
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                )
            }
        }

        Panel {
            SectionTitle(stringResource(R.string.set_obnovleniya_signum))
            Spacer(Modifier.height(2.dp))
            ToggleRow(
                stringResource(R.string.set_avtoproverka_obnovleniy),
                s.autoUpdate,
                hint = stringResource(R.string.set_pri_zapuske_signum_sam),
            ) { vm.saveSettings(s.copy(autoUpdate = it)) }
            Spacer(Modifier.height(6.dp))
            SecondaryButton(
                stringResource(R.string.set_proverit_seychas),
                onClick = vm::checkUpdatesNow,
                icon = Icons.Outlined.Refresh,
                loading = full.otaChecking,
                modifier = Modifier.fillMaxWidth(),
            )
            StatusLine(full.otaCheckMessage)
        }

        Panel {
            ToggleRow(
                stringResource(R.string.set_proksi_dlya_apple),
                s.proxyEnabled,
                hint = stringResource(R.string.set_nuzhen_tam_gde_apple),
            ) { vm.saveSettings(s.copy(proxyEnabled = it)) }
            if (s.proxyEnabled) {
                Spacer(Modifier.height(8.dp))
                SegmentedControl(
                    options = listOf("socks5" to "SOCKS5", "socks4" to "SOCKS4", "http" to "HTTP"),
                    selected = s.proxyKind,
                    onSelect = { vm.saveSettings(s.copy(proxyKind = it)) },
                )
                Spacer(Modifier.height(8.dp))
                SettingsTextField(
                    value = s.proxyHost,
                    onCommit = { vm.saveSettings(vm.state.value.settings.copy(proxyHost = it.trim())) },
                    label = stringResource(R.string.set_adres),
                    placeholder = stringResource(R.string.set_naprimer_127_0_0),
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.Uri),
                )
                Spacer(Modifier.height(6.dp))
                SettingsTextField(
                    value = if (s.proxyPort == 0) "" else s.proxyPort.toString(),
                    onCommit = { text ->
                        val port = text.toIntOrNull()?.takeIf { it in 1..65535 } ?: 0
                        vm.saveSettings(vm.state.value.settings.copy(proxyPort = port))
                    },
                    label = stringResource(R.string.set_port),
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.Number),
                    filter = { raw -> raw.filter { it.isDigit() }.take(5) },
                )
                Spacer(Modifier.height(6.dp))
                SettingsTextField(
                    value = s.proxyUser,
                    onCommit = { vm.saveSettings(vm.state.value.settings.copy(proxyUser = it.trim())) },
                    label = stringResource(R.string.set_login_esli_nuzhen),
                )
                Spacer(Modifier.height(6.dp))
                SettingsTextField(
                    value = s.proxyPassword,
                    onCommit = { vm.saveSettings(vm.state.value.settings.copy(proxyPassword = it)) },
                    label = stringResource(R.string.set_parol_esli_nuzhen),
                    visual = PasswordVisualTransformation(),
                    keyboard = KeyboardOptions(keyboardType = KeyboardType.Password),
                )
                Spacer(Modifier.height(6.dp))
                Text(
                    stringResource(R.string.set_login_i_parol_zapolnyayte),
                    color = c.muted,
                    fontSize = 11.sp,
                    lineHeight = 15.sp,
                )
            }
        }

        Panel {
            SectionTitle(stringResource(R.string.set_strana_magazina))
            Spacer(Modifier.height(6.dp))
            Text(
                when {
                    full.regionBusy -> stringResource(R.string.set_proveryaem)
                    full.regionName.isNotBlank() -> stringResource(R.string.set_seychas, full.regionName)
                    full.auth.authenticated -> "Страна пока не определена"
                    else -> stringResource(R.string.set_voydite_v_apple_id)
                },
                color = c.muted,
                fontSize = 13.sp,
            )
            if (full.regionMessage.isNotBlank()) {
                Spacer(Modifier.height(6.dp))
                Text(full.regionMessage, color = c.warning, fontSize = 12.sp, lineHeight = 17.sp)
            }
            Spacer(Modifier.height(6.dp))
            Text(
                stringResource(R.string.set_menyayte_stranu_tolko_esli),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            if (full.regionPendingRestore) {
                Spacer(Modifier.height(8.dp))
                SecondaryButton(
                    stringResource(R.string.set_vernut_moyu_stranu),
                    onClick = { vm.restoreStoreRegion() },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            Spacer(Modifier.height(8.dp))
            val regions = remember { vm.storeRegions() }
            val currentRegion = regions.firstOrNull { it.code.equals(full.regionCode, ignoreCase = true) }
            var regionsOpen by rememberSaveable { mutableStateOf(false) }
            SelectField(
                value = currentRegion?.name.orEmpty(),
                placeholder = stringResource(R.string.set_vybrat_druguyu_stranu),
                hint = if (currentRegion != null) stringResource(R.string.set_seychas_2) else null,
                enabled = !full.regionBusy,
                onClick = { regionsOpen = true },
            )
            if (regionsOpen) {
                PickerDialog(
                    title = stringResource(R.string.set_strana_magazina),
                    searchPlaceholder = stringResource(R.string.set_nayti_stranu),
                    options = regions.map {
                        PickerOption(
                            it.code,
                            it.name,
                            if (it.code == currentRegion?.code) stringResource(R.string.set_seychas_2) else null,
                        )
                    },
                    selected = currentRegion?.code,
                    onPick = { code ->
                        regionsOpen = false
                        if (!code.equals(full.regionCode, ignoreCase = true)) vm.changeStoreRegion(code)
                    },
                    onDismiss = { regionsOpen = false },
                )
            }
        }

        Panel {
            SectionTitle(stringResource(R.string.set_papka_dlya_skachannyh_faylov))
            Spacer(Modifier.height(6.dp))
            Text(
                if (folderLabel.isBlank()) {
                    if (canExport) stringResource(R.string.set_downloads_signum_papka_po)
                    else stringResource(R.string.set_vyberite_papku_chtoby_sohranyat)
                } else {
                    folderLabel
                },
                color = if (folderLabel.isBlank()) c.muted else c.text,
                fontSize = 13.sp,
                lineHeight = 18.sp,
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(
                if (folderLabel.isBlank()) stringResource(R.string.set_vybrat_papku) else stringResource(R.string.set_drugaya_papka),
                onClick = { folderPicker.launch(null) },
                icon = Icons.Outlined.FolderOpen,
                modifier = Modifier.fillMaxWidth(),
            )
            if (android.os.Build.VERSION.SDK_INT >= 29 && (folderLabel.isNotBlank() || !canExport)) {
                pw.appbank.signum.ui.components.TextAction("Вернуть Downloads/Signum", onClick = {
                    vm.engine.settings.setDownloadsTree(null)
                    folderRevision++
                })
            }
        }

        Panel {
            SectionTitle(stringResource(R.string.set_obsluzhivanie))
            Spacer(Modifier.height(6.dp))
            Text(stringResource(R.string.set_vremennye_fayly), color = c.muted, fontSize = 12.sp)
            Text(
                if (full.cacheBytes < 0) stringResource(R.string.set_schitaem) else formatBytes(full.cacheBytes),
                color = c.text,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
            )
            Spacer(Modifier.height(4.dp))
            Text(
                stringResource(R.string.set_skachannye_i_podgotovlennye_ipa),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Spacer(Modifier.height(8.dp))
            SecondaryButton(
                stringResource(R.string.inst_ochistit),
                onClick = vm::clearCacheNow,
                icon = Icons.Outlined.CleaningServices,
                enabled = full.cacheBytes != 0L,
                modifier = Modifier.fillMaxWidth(),
            )
        }

        Panel {
            SectionTitle(stringResource(R.string.set_zapis_dlya_podderzhki))
            Spacer(Modifier.height(2.dp))
            ToggleRow(
                stringResource(R.string.set_otpravlyat_zhurnal_raboty),
                full.diagAuto,
                hint = stringResource(R.string.set_zapis_idet_vse_vremya),
            ) { vm.setDiagAuto(it) }
            ToggleRow(
                stringResource(R.string.set_zapisyvat_pryamo_seychas),
                full.diagRecording,
                hint = stringResource(R.string.set_vklyuchite_povtorite_problemu_i),
            ) { vm.setDiagRecording(it) }
            if (full.diagRecording || full.diagMessage.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                PrimaryButton(
                    stringResource(R.string.set_otpravit_otchet),
                    onClick = vm::sendDiagReport,
                    loading = full.diagBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                SecondaryButton(
                    stringResource(R.string.set_ochistit_zapis),
                    onClick = vm::clearDiagLog,
                    enabled = !full.diagBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            StatusLine(full.diagMessage)
        }

        Panel {
            NavRow(
                icon = Icons.Outlined.Info,
                title = stringResource(R.string.set_o_prilozhenii),
                subtitle = stringResource(R.string.set_telegram_kanal_sayt_i),
                onClick = onOpenAbout,
            )
            RowDivider()
            Text(
                "Signum $APP_VERSION · build $APP_BUILD",
                color = c.muted.copy(alpha = 0.7f),
                fontSize = 11.sp,
                modifier = Modifier
                    .fillMaxWidth()
                    .clickable(
                        interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                        indication = null,
                    ) {
                        if (devUnlocked) return@clickable
                        versionTaps++
                        val left = DEV_MENU_TAPS - versionTaps
                        when {
                            left <= 0 -> {
                                devUnlocked = true
                                vm.engine.settings.setDevMenuUnlocked(true)
                                devNote = ctx.getString(R.string.set_menyu_razrabotchika_otkryto)
                            }
                            left <= 3 -> devNote = ctx.getString(R.string.set_esche_i_otkroetsya_menyu, left)
                        }
                    }
                    .padding(vertical = 8.dp),
            )
            if (devNote.isNotBlank() && !devUnlocked) StatusLine(devNote)
        }

        if (devUnlocked || s.detailedErrors) {
            Panel {
                SectionTitle(stringResource(R.string.set_menyu_razrabotchika))
                Spacer(Modifier.height(8.dp))
                Notice(
                    title = stringResource(R.string.set_dlya_diagnostiki),
                    text = stringResource(R.string.set_podrobnye_oshibki_pokazyvayut_sluzhebnye),
                    tone = NoticeTone.Warning,
                )
                Spacer(Modifier.height(4.dp))
                ToggleRow(stringResource(R.string.set_podrobnye_oshibki), s.detailedErrors) { vm.saveSettings(s.copy(detailedErrors = it)) }
                Spacer(Modifier.height(4.dp))
                SecondaryButton(
                    stringResource(R.string.set_skryt_menyu_razrabotchika),
                    onClick = {
                        if (s.detailedErrors) vm.saveSettings(s.copy(detailedErrors = false))
                        vm.engine.settings.setDevMenuUnlocked(false)
                        devUnlocked = false
                        versionTaps = 0
                        devNote = ""
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

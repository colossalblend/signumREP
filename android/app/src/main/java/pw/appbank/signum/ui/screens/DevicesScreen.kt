package pw.appbank.signum.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PhoneIphone
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.Usb
import androidx.compose.material.icons.outlined.VerifiedUser
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.remember
import pw.appbank.signum.ui.components.SearchField
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.foundation.Image
import pw.appbank.signum.data.device.DeviceService
import android.graphics.BitmapFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.data.models.InstalledApp
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.components.EmptyState
import pw.appbank.signum.ui.components.FilterPills
import pw.appbank.signum.ui.components.InfoRow
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.SectionHeader
import pw.appbank.signum.ui.components.SignumField
import pw.appbank.signum.ui.components.SkeletonRow
import pw.appbank.signum.ui.components.StatusChip
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DevicesScreen(vm: SignumViewModel) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = signumColors
    var appSearch by rememberSaveable { mutableStateOf("") }
    var appFilter by rememberSaveable { mutableStateOf("all") }
    LaunchedEffect(Unit) { vm.refreshDevices() }

    val offloadedCount = remember(s.installed) { s.installed.count { it.isPlaceholder } }
    // Список приложений на iPhone бывает в сотни строк: фильтр и сортировка —
    // только при смене списка, запроса или фильтра.
    val apps = remember(s.installed, appSearch, appFilter) {
        val q = appSearch.trim().lowercase()
        s.installed
            .distinctBy { it.bundleId }
            .filter { app ->
                (appFilter != "offloaded" || app.isPlaceholder) &&
                    (q.isEmpty() || "${app.name.orEmpty()} ${app.bundleId} ${app.version.orEmpty()} ${app.appStoreId.orEmpty()}".lowercase().contains(q))
            }
            .sortedBy { (it.name ?: it.bundleId).lowercase() }
    }

    PullToRefreshBox(
        isRefreshing = s.devicesLoading && s.devices.isNotEmpty(),
        onRefresh = { vm.refreshDevices() },
        modifier = Modifier.fillMaxSize(),
    ) {
        LazyColumn(
            Modifier.fillMaxSize(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            item {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        PageHeader(stringResource(R.string.dev_ustroystva), if (s.devices.isEmpty()) "" else stringResource(R.string.dev_iphone_i_ipad_podklyuchennye))
                    }
                    IconButton(onClick = { vm.refreshDevices() }, enabled = !s.devicesLoading) {
                        Icon(Icons.Outlined.Refresh, stringResource(R.string.dev_obnovit), tint = c.brandSoft)
                    }
                }
            }
            if (s.deviceMessage.isNotBlank()) {
                item { StatusLine(s.deviceMessage) }
            }

            if (s.devicesLoading && s.devices.isEmpty()) {
                item { SkeletonRow(reduceMotion = s.settings.staticLoaders) }
            } else if (s.devices.isEmpty()) {
                item {
                    EmptyState(
                        icon = Icons.Outlined.Usb,
                        title = stringResource(R.string.dev_iphone_ne_nayden),
                        text = "Подключите разблокированный iPhone кабелем USB или через OTG. Разрешите доступ на Android, затем нажмите «Доверять» на iPhone.",
                    ) {
                        PrimaryButton("Повторить поиск", onClick = { vm.refreshDevices() }, icon = Icons.Outlined.Refresh, modifier = Modifier.fillMaxWidth())
                    }
                    Text("Для скачивания IPA подключать iPhone не нужно.", color = c.muted,
                        style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(12.dp))
                }
            } else {
                item { SectionHeader(stringResource(R.string.dev_podklyuchennye, s.devices.size)) }
                items(s.devices.distinctBy { it.udid }, key = { "d-" + it.udid }) { d ->
                    DeviceCard(
                        d = d,
                        selected = s.selectedDevice?.udid == d.udid,
                        multiple = s.devices.size > 1,
                        onSelect = { vm.selectDevice(d) },
                        onTrust = { vm.selectDevice(d); vm.trust() },
                        onAccess = { vm.selectDevice(d); vm.requestUsb() },
                        onEnableWifi = { vm.enableWifiSync(d) },
                        wifiBusy = s.wifiSyncBusy,
                        previewService = vm.engine.devices,
                    )
                }
            }

            if (s.selectedDevice != null) {
                item {
                    SectionHeader(stringResource(R.string.dev_ustanovlennye_prilozheniya)) {
                        if (s.installed.isNotEmpty()) {
                            TextAction(stringResource(R.string.dev_obnovit), onClick = vm::loadInstalled, enabled = !s.installedLoading)
                        }
                    }
                }
                if (s.installed.isEmpty()) {
                    item {
                        if (s.installedLoading) {
                            SkeletonRow(reduceMotion = s.settings.staticLoaders)
                        } else {
                            Panel {
                                Text(
                                    stringResource(R.string.dev_spisok_prilozheniy_ne_zagruzhaetsya),
                                    color = c.muted,
                                    fontSize = 13.sp,
                                    lineHeight = 18.sp,
                                )
                                Spacer(Modifier.height(10.dp))
                                SecondaryButton(
                                    stringResource(R.string.dev_pokazat_prilozheniya),
                                    onClick = vm::loadInstalled,
                                    icon = Icons.Outlined.Apps,
                                    modifier = Modifier.fillMaxWidth(),
                                )
                            }
                        }
                    }
                } else {
                    item(key = "apps-search") {
                        SearchField(
                            appSearch,
                            { appSearch = it },
                            placeholder = stringResource(R.string.dev_poisk_po_ustanovlennym_prilozheniyam),
                        )
                    }
                    item {
                        Column {
                            FilterPills(
                                options = listOf(
                                    Triple("all", stringResource(R.string.dev_vse), s.installed.size),
                                    Triple("offloaded", stringResource(R.string.dev_sgruzhennye), offloadedCount),
                                ),
                                selected = appFilter,
                                onSelect = { appFilter = it },
                            )
                            // Отдельной строкой: рядом с фильтрами при крупном шрифте
                            // кнопка сжимала их до нечитаемого.
                            if (offloadedCount > 0) {
                                TextAction(stringResource(R.string.dev_vosstanovit_vse), onClick = vm::restoreAllOffloaded)
                            }
                        }
                    }
                    if (apps.isEmpty()) {
                        item(key = "apps-nothing") {
                            Text(
                                stringResource(R.string.dev_nichego_ne_naydeno),
                                color = c.muted,
                                style = MaterialTheme.typography.bodyMedium,
                                modifier = Modifier.padding(vertical = 8.dp),
                            )
                        }
                    }
                    items(apps, key = { "a-" + it.bundleId }) { app ->
                        InstalledRow(app, onRestore = { vm.restoreOffloaded(app) })
                    }
                }
            }
        }
    }
}

@Composable
private fun DeviceCard(
    d: DeviceInfo,
    selected: Boolean,
    multiple: Boolean,
    onSelect: () -> Unit,
    onTrust: () -> Unit,
    onAccess: () -> Unit,
    onEnableWifi: () -> Unit,
    wifiBusy: Boolean,
    previewService: DeviceService,
) {
    val c = signumColors
    val shape = RoundedCornerShape(18.dp)
    val scope = rememberCoroutineScope()
    val canPreview = d.paired && d.connection == "usb" && (selected || !multiple)
    var preview by remember(d.udid, canPreview) { mutableStateOf<ImageBitmap?>(null) }
    var previewLoading by remember(d.udid, canPreview) { mutableStateOf(false) }
    var failed by remember(d.udid, canPreview) { mutableStateOf(false) }
    val action = when {
        previewLoading -> "Получаем обои…"
        preview != null -> "Обновить обои"
        failed -> "Обои недоступны. Повторить"
        else -> "Показать обои"
    }
    val refresh: () -> Unit = {
        if (!previewLoading) {
            previewLoading = true
            scope.launch {
                try {
                    preview = withContext(Dispatchers.IO) { previewService.preview(d.udid)?.let(::thumbnail) }
                    failed = preview == null
                } finally {
                    previewLoading = false
                }
            }
        }
    }
    Panel(
        modifier = if (selected && multiple) Modifier.border(1.5.dp, c.brand.copy(alpha = 0.6f), shape) else Modifier,
        onClick = if (multiple) onSelect else null,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(52.dp, if (canPreview) 104.dp else 52.dp)
                    .clip(RoundedCornerShape(13.dp))
                    .background(c.brand.copy(alpha = 0.12f))
                    .then(if (canPreview) Modifier.border(2.dp, c.muted, RoundedCornerShape(13.dp))
                        .clickable(enabled = !previewLoading, onClickLabel = action, onClick = refresh) else Modifier),
                contentAlignment = Alignment.Center,
            ) {
                val bitmap = preview
                if (bitmap != null) {
                    Image(
                        bitmap = bitmap,
                        contentDescription = "Обои устройства",
                        modifier = Modifier.fillMaxSize(),
                        contentScale = ContentScale.Crop,
                    )
                } else {
                    Icon(if (canPreview) Icons.Outlined.Refresh else Icons.Outlined.PhoneIphone,
                        contentDescription = if (canPreview) action else null, tint = c.brandSoft, modifier = Modifier.size(26.dp))
                }
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    d.deviceName ?: "iPhone",
                    color = c.text,
                    fontWeight = FontWeight.Bold,
                    fontSize = 17.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(4.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    StatusChip(if (d.paired) stringResource(R.string.dev_doverie_est) else stringResource(R.string.dev_net_doveriya), if (d.paired) c.success else c.warning)
                    if (selected && multiple) {
                        Spacer(Modifier.width(6.dp))
                        StatusChip(stringResource(R.string.dev_vybrano), c.brandSoft)
                    }
                }
                if (canPreview) TextAction(action, onClick = refresh, enabled = !previewLoading)
            }
        }
        Spacer(Modifier.height(10.dp))
        d.productVersion?.let { InfoRow(stringResource(R.string.dev_sistema), "iOS $it") }
        d.productType?.takeIf { it.isNotBlank() }?.let { InfoRow(stringResource(R.string.dev_model), it) }
        d.battery?.let { InfoRow(stringResource(R.string.dev_zaryad), "$it%") }
        d.freeStorage?.let { InfoRow("Свободно", String.format(java.util.Locale.forLanguageTag("ru"), "%.1f ГБ", it / 1e9)) }
        InfoRow(stringResource(R.string.dev_podklyuchenie), if (d.connection == "usb") stringResource(R.string.dev_kabel) else d.connection)
        if (!selected) {
            Spacer(Modifier.height(8.dp))
            SecondaryButton("Выбрать этот iPhone", onClick = onSelect, modifier = Modifier.fillMaxWidth())
        }
        if (!d.paired) {
            Spacer(Modifier.height(10.dp))
            Text(
                stringResource(R.string.dev_razblokiruyte_iphone_i_nazhmite),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
            Spacer(Modifier.height(10.dp))
            PrimaryButton(stringResource(R.string.dev_doveryat_ustroystvu), onClick = onTrust, icon = Icons.Outlined.VerifiedUser, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.dev_razreshit_dostup_k_usb), onClick = onAccess, modifier = Modifier.fillMaxWidth())
        } else {
            Spacer(Modifier.height(4.dp))
            if (d.connection == "usb") {
                SecondaryButton("Включить синхронизацию по Wi-Fi", onClick = onEnableWifi,
                    enabled = !wifiBusy, modifier = Modifier.fillMaxWidth())
            }
            TextAction(stringResource(R.string.dev_perepodklyuchit_doverie), onClick = onTrust, color = c.muted)
        }
    }
}

private fun thumbnail(png: ByteArray): ImageBitmap? {
    val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
    BitmapFactory.decodeByteArray(png, 0, png.size, opts)
    if (opts.outWidth !in 1..8192 || opts.outHeight !in 1..8192) return null
    opts.inJustDecodeBounds = false
    opts.inSampleSize = 1
    while (maxOf(opts.outWidth, opts.outHeight) / opts.inSampleSize > 768) opts.inSampleSize *= 2
    return BitmapFactory.decodeByteArray(png, 0, png.size, opts)?.asImageBitmap()
}

@Composable
private fun InstalledRow(app: InstalledApp, onRestore: () -> Unit) {
    val c = signumColors
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(
                Modifier
                    .size(40.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(c.track),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    (app.name ?: app.bundleId).firstOrNull()?.uppercaseChar()?.toString() ?: "?",
                    color = c.muted,
                    fontWeight = FontWeight.Bold,
                )
            }
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(
                    app.name ?: app.bundleId,
                    color = c.text,
                    fontWeight = FontWeight.SemiBold,
                    fontSize = 14.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    listOfNotNull(app.version?.let { "v$it" }, app.bundleId).joinToString(" · "),
                    color = c.muted,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (app.isPlaceholder) {
                Spacer(Modifier.width(8.dp))
                Column(horizontalAlignment = Alignment.End) {
                    StatusChip(stringResource(R.string.dev_sgruzheno), c.warning)
                    TextAction(stringResource(R.string.dev_vosstanovit), onClick = onRestore)
                }
            }
        }
    }
}

package pw.appbank.signum.ui.screens

import android.content.Intent
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.FolderOpen
import androidx.compose.material.icons.outlined.InstallMobile
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.data.catalog.CatalogResolve
import pw.appbank.signum.ui.SignumViewModel
import pw.appbank.signum.ui.components.InfoRow
import pw.appbank.signum.ui.components.Notice
import pw.appbank.signum.ui.components.NoticeTone
import pw.appbank.signum.ui.components.PageHeader
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.PrimaryButton
import pw.appbank.signum.ui.components.SecondaryButton
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.theme.signumColors
import java.io.File
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

@Composable
fun SigningScreen(vm: SignumViewModel, goInstalls: () -> Unit) {
    val s by vm.state.collectAsStateWithLifecycle()
    val c = signumColors
    val ctx = LocalContext.current
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        runCatching {
            ctx.contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        // Копирование и разбор — в модели, в фоне: файл бывает в гигабайт.
        vm.pickIpa(ctx.applicationContext, uri)
    }
    val meta = s.signMeta
    val file = remember(s.signPath) { s.signPath.takeIf { it.isNotBlank() }?.let(::File) }
    // Размер файла — обращение к диску; читаем один раз на выбранный файл.
    val fileSize = remember(file) { file?.length() ?: 0L }
    val deviceIos = s.selectedDevice?.productVersion
    val tooOld = meta?.minIos != null && deviceIos != null &&
        runCatching { CatalogResolve.compareIos(deviceIos, meta.minIos) < 0 }.getOrDefault(false)

    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 18.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        PageHeader(stringResource(R.string.sign_svoy_fayl), stringResource(R.string.sign_ustanovka_ipa_fayla_na))

        Panel {
            if (file == null || meta == null) {
                Column(Modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
                    Box(
                        Modifier
                            .size(56.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(c.brand.copy(alpha = 0.12f)),
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(Icons.Outlined.Description, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(28.dp))
                    }
                    Spacer(Modifier.height(12.dp))
                    Text(stringResource(R.string.sign_fayl_ne_vybran), color = c.text, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        stringResource(R.string.sign_vyberite_ipa_iz_zagruzok),
                        color = c.muted,
                        fontSize = 13.sp,
                    )
                    Spacer(Modifier.height(14.dp))
                    PrimaryButton(
                        if (s.signBusy) stringResource(R.string.sign_kopiruem) else stringResource(R.string.sign_vybrat_fayl),
                        onClick = { picker.launch(arrayOf("application/octet-stream", "application/x-itunes-ipa", "*/*")) },
                        loading = s.signBusy,
                        icon = Icons.Outlined.FolderOpen,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier
                            .size(48.dp)
                            .clip(RoundedCornerShape(14.dp))
                            .background(c.brandBrush),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            meta.name.firstOrNull()?.uppercaseChar()?.toString() ?: "A",
                            color = c.onBrand,
                            fontWeight = FontWeight.Bold,
                            fontSize = 20.sp,
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(meta.name, color = c.text, fontWeight = FontWeight.Bold, fontSize = 16.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(file.name.substringAfter('-'), color = c.muted, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    TextAction(stringResource(R.string.sign_ubrat), onClick = vm::clearPickedIpa, enabled = !s.signBusy, color = c.muted)
                }
                Spacer(Modifier.height(10.dp))
                InfoRow("Bundle ID", meta.bundleId)
                meta.version?.let { InfoRow(stringResource(R.string.sign_versiya), it) }
                meta.minIos?.let { InfoRow(stringResource(R.string.sign_minimalnaya_ios), it) }
                InfoRow(stringResource(R.string.sign_razmer), formatSize(fileSize))
                Spacer(Modifier.height(12.dp))
                PrimaryButton(
                    stringResource(R.string.sign_ustanovit_na_iphone),
                    onClick = {
                        vm.queueLocal(s.signPath, sign = false, install = true, onQueued = goInstalls)
                    },
                    icon = Icons.Outlined.InstallMobile,
                    enabled = !s.signBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
                Spacer(Modifier.height(8.dp))
                SecondaryButton(
                    stringResource(R.string.sign_vybrat_drugoy_fayl),
                    onClick = { picker.launch(arrayOf("application/octet-stream", "application/x-itunes-ipa", "*/*")) },
                    loading = s.signBusy,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            StatusLine(s.signMessage, error = s.signMessage.isNotBlank() && !s.signBusy && meta == null)
        }

        if (tooOld) {
            Notice(
                title = stringResource(R.string.sign_prilozheniyu_nuzhna_ios_ili, meta?.minIos.orEmpty()),
                text = stringResource(R.string.sign_na_podklyuchennom_iphone_ios, deviceIos.orEmpty()),
                tone = NoticeTone.Warning,
            )
        }
        if (s.selectedDevice == null) {
            Notice(
                title = stringResource(R.string.sign_iphone_ne_podklyuchen),
                text = stringResource(R.string.sign_fayl_mozhno_vybrat_zaranee),
            )
        }
        Notice(
            title = stringResource(R.string.sign_tolko_uzhe_podpisannye_fayly),
            text = stringResource(R.string.sign_android_stavit_ipa_kak),
        )
    }
}

@Composable
private fun formatSize(bytes: Long): String = when {
    bytes < 1024 -> stringResource(R.string.size_bytes, bytes)
    bytes < 1024 * 1024 -> stringResource(R.string.size_kb, bytes / 1024)
    bytes < 1024L * 1024 * 1024 ->
        stringResource(R.string.size_mb, String.format(java.util.Locale.ROOT, "%.1f", bytes / 1048576.0))
    else -> stringResource(R.string.size_gb, String.format(java.util.Locale.ROOT, "%.2f", bytes / 1073741824.0))
}

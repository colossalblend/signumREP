package pw.appbank.signum.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.isTraversalGroup
import androidx.compose.ui.semantics.semantics
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.QrCode2
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Usb
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/**
 * Красивый выбор способа установки на iPhone: USB/Wi-Fi или Wi-Fi сервер.
 * Показывается перед постановкой установки в очередь. Устройство найдено —
 * кабель уже под рукой; не найдено — Wi-Fi сервер. Способ всегда можно
 * переключить вручную.
 */
@Composable
fun InstallMethodSheet(
    devices: List<DeviceInfo>,
    detecting: Boolean,
    onPick: (method: String) -> Unit,
    onRetry: () -> Unit,
    onCancel: () -> Unit,
) {
    val c = signumColors
    val device = devices.firstOrNull()
    val found = device != null
    // «Назад» закрывает окно, а не листает экран под ним.
    BackHandler(onBack = onCancel)
    Box(
        Modifier
            .fillMaxSize()
            .background(c.scrim)
            // Раньше здесь стоял clickable(enabled = false): выключенный
            // clickable касаний не забирает, и они проходили к вкладкам под окном.
            // Нажатие мимо окна — отмена, как у обычного диалога.
            .pointerInput(Unit) { detectTapGestures { onCancel() } }
            .semantics { isTraversalGroup = true }
            .statusBarsPadding()
            .navigationBarsPadding(),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier
                .padding(20.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(28.dp))
                .background(c.dialog)
                .border(1.dp, c.border, RoundedCornerShape(28.dp))
                // Касания внутри окна не считаются нажатием мимо него.
                .pointerInput(Unit) { detectTapGestures { } }
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
        ) {
            Text(
                stringResource(R.string.im_ustanovka_na_iphone),
                color = c.text,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(6.dp))
            Text(
                when {
                    detecting -> stringResource(R.string.im_ischem_iphone)
                    found -> stringResource(R.string.im_iphone_nayden_vyberite_kak)
                    else -> stringResource(R.string.im_iphone_ne_nayden_dostupen)
                },
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
            Spacer(Modifier.height(14.dp))
            MethodCard(
                title = "USB / Wi-Fi",
                hint = when {
                    detecting -> stringResource(R.string.im_proveryaem_podklyuchenie)
                    found -> (device.deviceName ?: "iPhone") + " · " + connectionLabel(device.connection)
                    else -> stringResource(R.string.im_iphone_ne_nayden_podklyuchite)
                },
                recommended = found && !detecting,
                badge = if (found && !detecting) stringResource(R.string.im_iphone_nayden) else "",
                icon = {
                    Icon(Icons.Filled.Usb, contentDescription = null, tint = c.brand, modifier = Modifier.size(20.dp))
                },
                enabled = found && !detecting,
                onClick = { onPick("usb") },
            )
            Spacer(Modifier.height(10.dp))
            MethodCard(
                title = stringResource(R.string.im_wi_fi_server),
                hint = stringResource(R.string.im_qr_kod_i_ssylka),
                recommended = !found && !detecting,
                badge = if (!found && !detecting) stringResource(R.string.im_kabel_ne_nuzhen) else "",
                icon = {
                    Icon(Icons.Filled.QrCode2, contentDescription = null, tint = c.brand, modifier = Modifier.size(20.dp))
                },
                onClick = { onPick("server") },
            )
            Spacer(Modifier.height(6.dp))
            Row(
                Modifier
                    .align(Alignment.CenterHorizontally)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .clickable(enabled = !detecting, role = Role.Button, onClick = onRetry)
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(
                    Icons.Filled.Refresh,
                    contentDescription = null,
                    tint = c.muted,
                    modifier = Modifier.size(14.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text(
                    if (detecting) stringResource(R.string.im_ischem_iphone) else stringResource(R.string.im_povtorit_poisk),
                    color = c.muted,
                    fontSize = 12.sp,
                )
            }
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.acc_otmena), onClick = onCancel, modifier = Modifier.fillMaxWidth())
        }
    }
}

private fun connectionLabel(connection: String): String = when (connection.lowercase()) {
    "wifi" -> "Wi-Fi"
    "both" -> "USB + Wi-Fi"
    else -> "USB"
}

@Composable
private fun MethodCard(
    title: String,
    hint: String,
    recommended: Boolean,
    badge: String,
    enabled: Boolean = true,
    icon: @Composable () -> Unit,
    onClick: () -> Unit,
) {
    val c = signumColors
    // Рекомендованный способ — тонированная карточка с фирменной рамкой.
    // Раньше фоном была сплошная brandSoft: в тёмной теме светлый текст на
    // светло-сиреневом фоне почти не читался, в светлой — тёмный на индиго.
    Column(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 64.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(if (recommended) c.brand.copy(alpha = if (c.isDark) 0.18f else 0.10f) else c.inset)
            .border(if (recommended) 1.5.dp else 1.dp, if (recommended) c.brand.copy(alpha = 0.7f) else c.border, RoundedCornerShape(16.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .then(if (enabled) Modifier else Modifier.alpha(0.45f))
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            icon()
            Spacer(Modifier.width(8.dp))
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall)
            if (badge.isNotEmpty()) {
                Spacer(Modifier.weight(1f))
                StatusChip(badge, if (recommended) c.brandSoft else c.muted)
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(hint, color = c.muted, style = MaterialTheme.typography.bodySmall)
    }
}

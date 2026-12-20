package pw.appbank.signum.ui.components

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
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
import androidx.compose.material.icons.filled.Wifi
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import pw.appbank.signum.data.device.wifiAddress
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import pw.appbank.signum.data.models.DeviceInfo
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/** Установка по кабелю или передача файла через локальный сервер. */
@Composable
fun InstallMethodSheet(
    device: DeviceInfo?,
    detecting: Boolean,
    onPick: (method: String, host: String, mode: String) -> Unit,
    shared: Boolean,
    wifiDevice: String?,
    wifiHost: String,
    mode: String = "normal",
    onRetry: () -> Unit,
    onCancel: () -> Unit,
    deviceMessage: String = "",
) {
    val c = signumColors
    val connection = device?.connection?.lowercase()
    val usbReady = !detecting && (connection == "usb" || connection == "both")
    val name = device?.deviceName?.takeIf { it.isNotBlank() } ?: "iPhone"
    var ip by remember(wifiDevice, wifiHost) { mutableStateOf(wifiHost) }
    var selectedMode by remember(mode) { mutableStateOf(if (mode == "3u") "3u" else "normal") }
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
                .imePadding()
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
                if (shared) "Установка готового IPA" else "Как передать приложение?",
                color = c.text,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(6.dp))
            Text(
                when {
                    detecting -> stringResource(R.string.im_ischem_iphone)
                    deviceMessage.isNotBlank() -> deviceMessage
                    usbReady -> "Выбрано устройство: $name"
                    device != null -> "$name не подключён по USB."
                    shared -> "Подключите iPhone по USB. При отмене вы вернётесь к QR-коду."
                    else -> "Подключение по USB не подтверждено. Можно передать файл по Wi-Fi."
                },
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
            )
            Spacer(Modifier.height(10.dp))
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = androidx.compose.foundation.layout.Arrangement.spacedBy(8.dp),
            ) {
                ModeChip("Обычный", selectedMode == "normal", beta = false, modifier = Modifier.weight(1f)) {
                    selectedMode = "normal"
                }
                ModeChip("Новый метод", selectedMode == "3u", beta = true, modifier = Modifier.weight(1f)) {
                    selectedMode = "3u"
                }
            }
            Spacer(Modifier.height(6.dp))
            Text(
                if (selectedMode == "3u") {
                    "3uFPSync (бета): iPhone считает приложение купленным — переустановка каждые 7 дней не нужна. " +
                        "Нужны интернет и серверы 3u; только зашифрованные IPA из App Store."
                } else {
                    "Обычная установка IPA с текущей подписью."
                },
                color = if (selectedMode == "3u") c.warning else c.muted,
                style = MaterialTheme.typography.bodySmall,
            )
            Spacer(Modifier.height(14.dp))
            MethodCard(
                title = "Установка по USB",
                hint = when {
                    detecting -> stringResource(R.string.im_proveryaem_podklyuchenie)
                    usbReady -> "Не отсоединяйте кабель. Разблокируйте устройство и подтвердите доверие, если появится запрос."
                    else -> "Подключите iPhone кабелем, разблокируйте его и повторите поиск."
                },
                recommended = usbReady,
                badge = if (usbReady) stringResource(R.string.im_iphone_nayden) else "",
                icon = {
                    Icon(Icons.Filled.Usb, contentDescription = null, tint = if (usbReady) c.brandSoft else c.muted, modifier = Modifier.size(20.dp))
                },
                enabled = usbReady,
                onClick = { onPick("usb", "", selectedMode) },
            )
            if (wifiDevice != null) {
                Spacer(Modifier.height(14.dp))
                Text("На iPhone: Настройки → Wi-Fi → ⓘ рядом с вашей сетью → IP-адрес.",
                    style = MaterialTheme.typography.bodyMedium, color = c.muted)
                SignumField(ip, { ip = it.trim().take(64) }, label = "IP-адрес iPhone", placeholder = "192.168.1.25",
                    isError = ip.isNotEmpty() && wifiAddress(ip) == null)
                Spacer(Modifier.height(8.dp))
                MethodCard(
                    title = "Установка по Wi-Fi",
                    hint = "${wifiDevice.ifBlank { "iPhone" }} · Разблокируйте устройство и подключите его к той же сети." +
                        if (shared) " При выборе способа ссылка на файл закроется." else "",
                    recommended = false, badge = "", enabled = wifiAddress(ip) != null,
                    icon = { Icon(Icons.Filled.Wifi, null, tint = c.brandSoft, modifier = Modifier.size(20.dp)) },
                    onClick = { onPick("wifi", ip, selectedMode) },
                )
            }
            if (!shared) {
                Spacer(Modifier.height(10.dp))
                MethodCard(
                    title = "Передача IPA по Wi-Fi",
                    hint = "QR-код для скачивания файла в Safari. Приложение при этом не устанавливается.",
                    recommended = false,
                    badge = "",
                    icon = {
                        Icon(Icons.Filled.QrCode2, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
                    },
                    onClick = { onPick("server", "", "normal") },
                )
            }
            if (wifiDevice == null) {
                Spacer(Modifier.height(12.dp))
                Text("Чтобы устанавливать без кабеля, один раз подключите iPhone по USB и включите синхронизацию по Wi-Fi на вкладке «iPhone».",
                    style = MaterialTheme.typography.bodyMedium, color = c.muted)
            }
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
                if (detecting) LoadingIndicator(Modifier.size(16.dp)) else Icon(
                    Icons.Filled.Refresh,
                    contentDescription = null,
                    tint = c.muted,
                    modifier = Modifier.size(14.dp),
                )
                Spacer(Modifier.width(5.dp))
                Text(
                    if (detecting) stringResource(R.string.im_ischem_iphone) else stringResource(R.string.im_povtorit_poisk),
                    color = if (detecting) c.muted else c.brandSoft,
                    style = MaterialTheme.typography.labelLarge,
                )
            }
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.acc_otmena), onClick = onCancel, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun ModeChip(
    title: String,
    selected: Boolean,
    beta: Boolean,
    modifier: Modifier = Modifier,
    onClick: () -> Unit,
) {
    val c = signumColors
    Row(
        modifier
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(12.dp))
            .background(if (selected) c.selection else c.inset)
            .border(if (selected) 1.5.dp else 1.dp, if (selected) c.brand.copy(alpha = 0.7f) else c.border, RoundedCornerShape(12.dp))
            .clickable(role = Role.RadioButton, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = androidx.compose.foundation.layout.Arrangement.Center,
    ) {
        Text(title, color = if (selected) c.text else c.muted, style = MaterialTheme.typography.labelLarge)
        if (beta) {
            Spacer(Modifier.width(6.dp))
            StatusChip("бета", c.warning)
        }
    }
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
            .background(if (recommended) c.selection else c.inset)
            .border(if (recommended) 1.5.dp else 1.dp, if (recommended) c.brand.copy(alpha = 0.7f) else c.border, RoundedCornerShape(16.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            icon()
            Spacer(Modifier.width(8.dp))
            Text(title, color = if (enabled) c.text else c.muted, style = MaterialTheme.typography.titleMedium)
        }
        if (badge.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            StatusChip(badge, c.success)
        }
        Spacer(Modifier.height(4.dp))
        Text(hint, color = c.muted, style = MaterialTheme.typography.bodyMedium)
    }
}

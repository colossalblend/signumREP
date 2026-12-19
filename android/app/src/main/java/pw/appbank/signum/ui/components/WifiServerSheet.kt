package pw.appbank.signum.ui.components

import android.graphics.Bitmap
import android.graphics.Color
import androidx.compose.foundation.Image
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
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
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import pw.appbank.signum.data.device.InstallServer
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/**
 * Оверлей «Wi-Fi сервер установки»: QR-код, ссылка, подсказка и кнопка
 * остановки сервера. Показывается, пока сервер жив (метод «server»).
 */
@Composable
fun WifiServerSheet(
    serving: InstallServer.Serving,
    onStop: () -> Unit,
    onInstall: () -> Unit,
) {
    val c = signumColors
    val copy = rememberCopyText()
    // Размер файла читаем один раз, а не на каждой перекомпоновке.
    val size = remember(serving.ipa) { serving.ipa.length() }
    // «Назад» останавливает сервер — то же, что крестик: иначе окно оставалось
    // висеть, а «Назад» уводил экран под ним.
    BackHandler(onBack = onStop)
    Box(
        Modifier
            .fillMaxSize()
            .background(c.scrim)
            // Касания не проходят к экрану под окном (выключенный clickable
            // их не забирал).
            .pointerInput(Unit) { awaitEachGesture { awaitFirstDown(requireUnconsumed = false) } }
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
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Row(
                Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Передача IPA по Wi-Fi",
                    color = c.text,
                    style = MaterialTheme.typography.titleLarge,
                    modifier = Modifier.weight(1f).semantics { heading() },
                )
                IconButton(onClick = onStop) {
                    Icon(Icons.Filled.Close, contentDescription = stringResource(R.string.wifi_ostanovit_server), tint = c.muted)
                }
            }
            Spacer(Modifier.height(10.dp))
            Text(
                serving.title,
                color = c.text,
                fontWeight = FontWeight.SemiBold,
                fontSize = 15.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
            Text(
                stringResource(R.string.wifi_version_size, serving.version, formatBytes(size)),
                color = c.muted,
                fontSize = 12.sp,
                textAlign = TextAlign.Center,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(16.dp))
            QrImage(content = serving.url, sizeDp = 192.dp)
            Spacer(Modifier.height(16.dp))
            Text(
                "Подключите iPhone к той же сети Wi-Fi. Отсканируйте QR-код камерой iPhone или скопируйте в Safari всю ссылку, включая код после порта.",
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            Row(
                Modifier
                    .fillMaxWidth()
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(c.inset)
                    .clickable(role = Role.Button, onClickLabel = stringResource(R.string.wifi_skopirovat_ssylku)) { copy(serving.url) }
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    serving.url,
                    color = c.brandSoft,
                    style = MaterialTheme.typography.bodyMedium,
                    modifier = Modifier.weight(1f),
                )
                Icon(Icons.Filled.ContentCopy, contentDescription = null, tint = c.brandSoft, modifier = Modifier.padding(start = 8.dp).size(20.dp))
            }
            Spacer(Modifier.height(12.dp))
            Text(
                "QR-код — для скачивания. Для установки используйте USB или сопряжённый iPhone по Wi-Fi.",
                color = c.text, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(12.dp))
            PrimaryButton("Перейти к установке", onClick = onInstall, modifier = Modifier.fillMaxWidth())
            Spacer(Modifier.height(12.dp))
            Text(
                stringResource(R.string.wifi_ne_zakryvayte_signum_i),
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(16.dp))
            SecondaryButton(stringResource(R.string.wifi_ostanovit_server), onClick = onStop, modifier = Modifier.fillMaxWidth())
        }
    }
}

@Composable
private fun QrImage(content: String, sizeDp: androidx.compose.ui.unit.Dp) {
    val qr = remember(content) { qrBitmap(content) }
    qr?.let {
        Image(
            bitmap = it.asImageBitmap(),
            contentDescription = stringResource(R.string.wifi_qr_kod_so_ssylkoy),
            modifier = Modifier
                .size(sizeDp)
                .clip(RoundedCornerShape(18.dp))
                .background(androidx.compose.ui.graphics.Color.White)
                .padding(10.dp),
        )
    }
}

private fun qrBitmap(content: String): Bitmap? {
    return runCatching {
        val hints = mapOf(EncodeHintType.MARGIN to 1, EncodeHintType.CHARACTER_SET to "UTF-8")
        val matrix = QRCodeWriter().encode(content, BarcodeFormat.QR_CODE, 512, 512, hints)
        // Один массив и один createBitmap вместо 262 тысяч вызовов setPixel —
        // окно сервера открывалось с заметным подвисанием.
        val pixels = IntArray(matrix.width * matrix.height)
        for (y in 0 until matrix.height) {
            val row = y * matrix.width
            for (x in 0 until matrix.width) {
                pixels[row + x] = if (matrix[x, y]) Color.BLACK else Color.WHITE
            }
        }
        Bitmap.createBitmap(pixels, matrix.width, matrix.height, Bitmap.Config.ARGB_8888)
    }.getOrNull()
}

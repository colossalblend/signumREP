package pw.appbank.signum.ui.components

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color as AndroidColor
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import com.google.zxing.qrcode.decoder.ErrorCorrectionLevel
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/**
 * Установка приложения, которое раздаётся через TestFlight.
 *
 * Такие приложения нельзя ни купить, ни скачать как IPA — Apple отдаёт их
 * только по приглашению, и открыть его должен сам iPhone. Поэтому здесь нет
 * кнопки «установить»: телефон сканирует код с экрана Android либо получает
 * ссылку любым мессенджером.
 */
@Composable
fun TestFlightSheet(
    title: String,
    inviteUrl: String,
    testFlightOnPhone: Boolean?,
    onClose: () -> Unit,
) {
    val c = signumColors
    val ctx = LocalContext.current
    // Код не меняется, пока открыта карточка, — строим один раз.
    val qr = remember(inviteUrl) { qrBitmap(inviteUrl) }

    Dialog(onDismissRequest = onClose) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(20.dp))
                .background(c.dialog)
                .verticalScroll(rememberScrollState())
                .padding(18.dp),
        ) {
            Text(title, color = c.text, fontSize = 18.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            Text(stringResource(R.string.tf_ustanovka_cherez_testflight), color = c.muted, fontSize = 12.sp)

            if (testFlightOnPhone == false) {
                Spacer(Modifier.height(12.dp))
                Box(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(c.warning.copy(alpha = 0.12f))
                        .padding(10.dp),
                ) {
                    Text(
                        stringResource(R.string.tf_na_iphone_net_testflight),
                        color = c.warning,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                }
            }

            Spacer(Modifier.height(14.dp))
            if (qr != null) {
                Box(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(14.dp))
                        .background(Color.White)
                        .padding(12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Image(qr, contentDescription = stringResource(R.string.tf_qr_kod_priglasheniya_testflight), Modifier.size(230.dp))
                }
            }

            Spacer(Modifier.height(14.dp))
            listOf(
                stringResource(R.string.tf_navedite_kameru_iphone_na),
                stringResource(R.string.tf_otkroyte_vsplyvshuyu_ssylku_zapustitsya),
                stringResource(R.string.tf_nazhmite_prinyat_zatem_ustanovit),
                stringResource(R.string.tf_gotovo_poyavitsya_na_ekrane, title),
            ).forEachIndexed { index, step ->
                Row(Modifier.fillMaxWidth().padding(vertical = 3.dp)) {
                    Text(
                        "${index + 1}",
                        color = c.brandSoft,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.size(16.dp),
                    )
                    Text(step, color = c.text, fontSize = 12.sp, lineHeight = 17.sp)
                }
            }

            Spacer(Modifier.height(12.dp))
            Text(inviteUrl, color = c.muted, fontSize = 11.sp, lineHeight = 15.sp)

            Spacer(Modifier.height(12.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                SecondaryButton(
                    stringResource(R.string.inst_kopirovat),
                    onClick = { copyToClipboard(ctx, title, inviteUrl) },
                    modifier = Modifier.weight(1f),
                )
                SecondaryButton(
                    stringResource(R.string.tf_podelitsya),
                    onClick = { shareLink(ctx, inviteUrl) },
                    modifier = Modifier.weight(1f),
                )
            }
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.cat_zakryt), onClick = onClose, modifier = Modifier.fillMaxWidth())
        }
    }
}

private fun copyToClipboard(ctx: Context, label: String, text: String) {
    val clip = ctx.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager ?: return
    clip.setPrimaryClip(ClipData.newPlainText(label, text))
}

private fun shareLink(ctx: Context, url: String) {
    val intent = Intent(Intent.ACTION_SEND).apply {
        type = "text/plain"
        putExtra(Intent.EXTRA_TEXT, url)
    }
    runCatching { ctx.startActivity(Intent.createChooser(intent, ctx.getString(R.string.tf_otpravit_ssylku))) }
}

/**
 * QR из ссылки-приглашения.
 *
 * Уровень коррекции M, а не H: ссылки TestFlight короткие, запаса хватает, а
 * модули остаются крупными — камера телефона ловит код с экрана увереннее.
 */
internal fun qrBitmap(text: String, size: Int = 512): ImageBitmap? = runCatching {
    val hints = mapOf(
        EncodeHintType.ERROR_CORRECTION to ErrorCorrectionLevel.M,
        EncodeHintType.MARGIN to 1,
        EncodeHintType.CHARACTER_SET to "UTF-8",
    )
    val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, hints)
    val pixels = IntArray(matrix.width * matrix.height)
    for (y in 0 until matrix.height) {
        val row = y * matrix.width
        for (x in 0 until matrix.width) {
            pixels[row + x] = if (matrix.get(x, y)) AndroidColor.BLACK else AndroidColor.WHITE
        }
    }
    Bitmap.createBitmap(pixels, matrix.width, matrix.height, Bitmap.Config.ARGB_8888).asImageBitmap()
}.getOrNull()

package pw.appbank.signum.ui.screens

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.compose.foundation.Image
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.automirrored.outlined.Send
import androidx.compose.material.icons.outlined.Code
import androidx.compose.material.icons.outlined.Language
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.semantics.Role
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.appbank.signum.R
import pw.appbank.signum.data.models.APP_BUILD
import pw.appbank.signum.data.models.APP_VERSION
import pw.appbank.signum.ui.components.NavRow
import pw.appbank.signum.ui.components.Panel
import pw.appbank.signum.ui.components.RowDivider
import pw.appbank.signum.ui.components.SectionHeader
import pw.appbank.signum.ui.components.StatusLine
import pw.appbank.signum.ui.components.TextAction
import pw.appbank.signum.ui.theme.signumColors
import androidx.compose.ui.res.stringResource
import androidx.annotation.StringRes

private const val TELEGRAM_URL = "https://t.me/appbankRU"
private const val SITE_URL = "https://appbank.pw"
private const val IPA_DOWNLOADER_URL = "https://github.com/kda2495/IPA_Downloader"

private data class Library(val name: String, @StringRes val role: Int, val url: String)

/**
 * Что лежит под капотом Android-версии. Порядок — от того, что видит
 * пользователь, к инфраструктуре; список свой, не настольный: здесь нет ни
 * Tauri, ни libimobiledevice.
 */
private val LIBRARY_GROUPS = listOf(
    R.string.about_apple_id_i_app to listOf(
        Library("ipatool", R.string.about_protokol_vhoda_pokupki_i, "https://github.com/majd/ipatool"),
        Library("sapsigner", R.string.about_fairplay_i_podpis_zaprosov, "https://github.com/t0rr3sp3dr0/sapsigner"),
        Library("Unicorn Engine", R.string.about_emulyatsiya_dlya_sapsigner, "https://github.com/unicorn-engine/unicorn"),
        Library("appleseum-store", R.string.about_narabotki_app_store, "https://github.com/hyperion-cs/appleseum-store"),
    ),
    R.string.about_iphone_po_usb to listOf(
        Library("libimobiledevice", R.string.about_protokoly_usbmux_lockdown_i, "https://github.com/libimobiledevice/libimobiledevice"),
        Library("Bouncy Castle", R.string.about_tls_sopryazhenie_s_iphone, "https://github.com/bcgit/bc-java"),
        Library("dd-plist", R.string.about_chtenie_i_zapis_plist, "https://github.com/3breadt/dd-plist"),
    ),
    R.string.about_prilozhenie to listOf(
        Library("Jetpack Compose", R.string.about_interfeys, "https://developer.android.com/compose"),
        Library("OkHttp", R.string.about_set_i_proksi, "https://github.com/square/okhttp"),
        Library("Coil", R.string.about_znachki_prilozheniy, "https://github.com/coil-kt/coil"),
        Library("ZXing", R.string.about_qr_kody, "https://github.com/zxing/zxing"),
        Library("kotlinx.serialization", R.string.about_razbor_otvetov_servera, "https://github.com/Kotlin/kotlinx.serialization"),
    ),
)

@Composable
fun AboutScreen(onBack: () -> Unit) {
    val c = signumColors
    val ctx = LocalContext.current
    var linkError by remember { mutableStateOf("") }
    fun open(url: String) {
        linkError = openExternal(ctx, url) ?: ""
    }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Кнопка «Назад» целиком (стрелка и подпись), 48 dp: раньше нажималась
        // только подпись, а стрелка рядом была просто картинкой.
        Row(
            Modifier
                .heightIn(min = 48.dp)
                .clip(RoundedCornerShape(12.dp))
                .clickable(role = Role.Button, onClickLabel = stringResource(R.string.about_vernutsya_v_nastroyki), onClick = onBack)
                .padding(start = 4.dp, end = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = null, tint = c.text, modifier = Modifier.size(20.dp))
            Spacer(Modifier.width(8.dp))
            Text(stringResource(R.string.about_nastroyki), color = c.text, style = MaterialTheme.typography.labelLarge)
        }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Image(
                painterResource(R.drawable.signum_icon),
                contentDescription = null,
                modifier = Modifier.size(64.dp).clip(RoundedCornerShape(18.dp)),
            )
            Spacer(Modifier.width(14.dp))
            Column {
                Text("Signum", color = c.text, fontSize = 24.sp, fontWeight = FontWeight.Bold)
                Text(stringResource(R.string.about_ustanovka_prilozheniy_na_iphone), color = c.muted, fontSize = 13.sp)
                Text("$APP_VERSION · build $APP_BUILD", color = c.muted.copy(alpha = 0.75f), fontSize = 11.sp)
            }
        }

        Panel {
            NavRow(
                icon = Icons.AutoMirrored.Outlined.Send,
                title = stringResource(R.string.about_telegram_kanal),
                subtitle = stringResource(R.string.about_appbankru_novosti_i_pomosch),
                trailingIcon = Icons.AutoMirrored.Outlined.OpenInNew,
                onClick = { open(TELEGRAM_URL) },
            )
            RowDivider()
            NavRow(
                icon = Icons.Outlined.Language,
                title = stringResource(R.string.about_sayt),
                subtitle = stringResource(R.string.about_appbank_pw_zagruzki_dlya),
                trailingIcon = Icons.AutoMirrored.Outlined.OpenInNew,
                onClick = { open(SITE_URL) },
            )
            StatusLine(linkError, error = true)
        }

        Panel {
            SectionHeader(stringResource(R.string.about_v_osnove), Modifier.padding(bottom = 4.dp))
            NavRow(
                icon = Icons.Outlined.Code,
                title = "IPA Downloader",
                subtitle = stringResource(R.string.about_signum_vyros_iz_ipa),
                trailingIcon = Icons.AutoMirrored.Outlined.OpenInNew,
                onClick = { open(IPA_DOWNLOADER_URL) },
            )
        }

        Column {
            Text(stringResource(R.string.about_biblioteki_i_komponenty), color = c.text, fontSize = 15.sp, fontWeight = FontWeight.Bold)
            Spacer(Modifier.height(2.dp))
            Text(
                stringResource(R.string.about_otkrytye_proekty_bez_kotoryh),
                color = c.muted,
                fontSize = 12.sp,
                lineHeight = 17.sp,
            )
        }
        LIBRARY_GROUPS.forEach { (title, items) ->
            SectionHeader(stringResource(title))
            Panel {
                items.forEachIndexed { index, lib ->
                    if (index > 0) RowDivider()
                    LibraryRow(lib) { open(lib.url) }
                }
            }
        }

        Panel {
            NavRow(
                icon = Icons.Outlined.PhoneAndroid,
                title = stringResource(R.string.about_signum_v_nastroykah_android),
                subtitle = stringResource(R.string.about_razresheniya_ochistka_dannyh_i),
                trailingIcon = Icons.AutoMirrored.Outlined.OpenInNew,
                onClick = { linkError = openAppDetails(ctx) ?: "" },
            )
        }

        Text(
            stringResource(R.string.about_signum_ne_svyazan_s),
            color = c.muted.copy(alpha = 0.7f),
            fontSize = 11.sp,
            lineHeight = 16.sp,
            textAlign = TextAlign.Center,
            modifier = Modifier.fillMaxWidth().padding(vertical = 12.dp),
        )
    }
}

@Composable
private fun LibraryRow(lib: Library, onClick: () -> Unit) {
    val c = signumColors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(lib.name, color = c.text, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
            Text(stringResource(lib.role), color = c.muted, fontSize = 12.sp, lineHeight = 16.sp)
        }
        Spacer(Modifier.width(8.dp))
        Icon(Icons.AutoMirrored.Outlined.OpenInNew, contentDescription = null, tint = c.muted, modifier = Modifier.size(16.dp))
    }
}

/** Открыть ссылку во внешнем приложении. Возвращает текст ошибки или null. */
private fun openExternal(ctx: Context, url: String): String? = try {
    ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    null
} catch (_: ActivityNotFoundException) {
    ctx.getString(R.string.about_ne_nashlos_prilozheniya_chtoby, url)
} catch (e: Exception) {
    ctx.getString(R.string.about_ne_udalos_otkryt_ssylku, e.message ?: url)
}

/**
 * Карточка Signum в системных настройках. Удаляет приложение и стирает его
 * данные на Android сама система — своё окно удаления, как на ПК, здесь не нужно.
 */
private fun openAppDetails(ctx: Context): String? = try {
    ctx.startActivity(
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + ctx.packageName))
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    null
} catch (_: Exception) {
    ctx.getString(R.string.about_ne_udalos_otkryt_nastroyki)
}

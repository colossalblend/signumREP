package pw.appbank.signum.ui.theme

import android.os.Build
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.ColorScheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.dynamicDarkColorScheme
import androidx.compose.material3.dynamicLightColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp

/**
 * Цвета Signum поверх Material-схемы.
 *
 * Экраны рисуют через эти токены, а не через Color(0x…): так одна и та же
 * карточка правильно выглядит в тёмной и светлой теме и в цветах обоев
 * (Material You). Раньше половина окон каталога была «навсегда тёмной» —
 * в светлой теме это давало тёмные диалоги со светлыми полями внутри.
 */
@Immutable
data class SignumColors(
    val background: Color,
    val text: Color,
    val muted: Color,
    val border: Color,
    val surface: Color,
    val surfaceStrong: Color,
    val header: Color,
    val brand: Color,
    val brandSoft: Color,
    val isDark: Boolean,
    val success: Color = if (isDark) SuccessDark else SuccessLight,
    val warning: Color = if (isDark) WarningDark else WarningLight,
    val danger: Color = if (isDark) DangerDark else DangerLight,
    val inset: Color = if (isDark) Color(0xFF0D1421) else Color(0xFFF0F3F8),
    val divider: Color = if (isDark) Color(0x295D6B82) else Color(0x14344054),
    val track: Color = if (isDark) Color(0xFF202C40) else Color(0xFFE2E7EF),
    /** Текст и значки поверх фирменной заливки (кнопки, бейджи). */
    val onBrand: Color = Color.White,
    /** Начало и конец фирменного градиента кнопок и значков. */
    val brandStart: Color = Color(0xFF5064DD),
    val brandEnd: Color = Color(0xFF3945C4),
    val selection: Color = brand.copy(alpha = if (isDark) 0.22f else 0.10f),
    val controlOutline: Color = if (isDark) Color(0xFF657693) else Color(0xFF818B9F),
    /** Избранное и «звёзды». */
    val star: Color = if (isDark) Color(0xFFFCD34D) else Color(0xFFB45309),
    /** Информационный голубой: «уже на iPhone», камера iPhone. */
    val info: Color = if (isDark) Color(0xFF7DD3FC) else Color(0xFF0369A1),
    /** Фиолетовый акцент: активация, «в приложении». */
    val violet: Color = if (isDark) Color(0xFFC4B5FD) else Color(0xFF6D28D9),
    /** Затемнение под окнами поверх экрана. */
    val scrim: Color = Color(0x99000000),
    /** Фон модальных окон: на тон выше карточек. */
    val dialog: Color = if (isDark) Color(0xFF162033) else Color.White,
) {
    /** Static background: visually deep, but free of continuous GPU work. */
    val spaceBrush: Brush
        get() = if (isDark) {
            Brush.verticalGradient(
                0f to brand.copy(alpha = 0.10f).compositeOver(background),
                0.42f to background,
                1f to background,
            )
        } else {
            Brush.verticalGradient(
                0f to brand.copy(alpha = 0.04f).compositeOver(background),
                0.55f to background,
                1f to background,
            )
        }

    val brandBrush: Brush
        get() = Brush.linearGradient(listOf(brandStart, brandEnd))

    val blueBrush: Brush
        get() = Brush.linearGradient(listOf(Color(0xFF1463C7), Color(0xFF3447BC)))

    val amberBrush: Brush
        get() = Brush.linearGradient(listOf(Color(0xFFA75408), Color(0xFF8F380D)))
}

private val SuccessDark = Color(0xFF6CE9A6)
private val SuccessLight = Color(0xFF067647)
private val WarningDark = Color(0xFFFEC84B)
private val WarningLight = Color(0xFFB54708)
private val DangerDark = Color(0xFFFDA29B)
private val DangerLight = Color(0xFFB42318)

private val DarkColors = SignumColors(
    background = Space950,
    text = TextDark,
    muted = Color(0xFFA8B5CB),
    border = BorderDark,
    surface = Space850,
    surfaceStrong = Space900,
    header = Color(0xF20E1522),
    brand = Brand500,
    brandSoft = Brand300,
    isDark = true,
)

private val LightColors = SignumColors(
    background = LightBg,
    text = TextLight,
    muted = Color(0xFF52617A),
    border = BorderLight,
    surface = Color.White,
    surfaceStrong = Color(0xFFFAFBFD),
    header = LightHeader,
    brand = Brand600,
    brandSoft = Brand600,
    isDark = false,
)

/**
 * Токены Signum из системной (Material You) схемы. Статусные цвета —
 * успех, предупреждение, ошибка — остаются фирменными: они должны значить
 * одно и то же при любых обоях.
 */
private fun signumColorsFrom(scheme: ColorScheme, dark: Boolean): SignumColors = SignumColors(
    background = scheme.background,
    text = scheme.onSurface,
    muted = scheme.onSurfaceVariant,
    border = scheme.outlineVariant.copy(alpha = if (dark) 0.6f else 0.8f),
    surface = scheme.surfaceContainerLow,
    surfaceStrong = scheme.surfaceContainer,
    header = scheme.surface,
    brand = scheme.primary,
    brandSoft = scheme.primary,
    isDark = dark,
    inset = scheme.surfaceContainerHighest.copy(alpha = if (dark) 0.7f else 1f),
    divider = scheme.outlineVariant.copy(alpha = 0.5f),
    track = scheme.surfaceVariant,
    onBrand = scheme.onPrimary,
    brandStart = scheme.primary,
    brandEnd = scheme.primary,
    controlOutline = scheme.outline,
    danger = scheme.error,
    dialog = scheme.surfaceContainerHigh,
)

val LocalSignumColors = staticCompositionLocalOf { DarkColors }
val LocalReduceMotion = staticCompositionLocalOf { false }
val LocalStaticLoaders = staticCompositionLocalOf { false }

private val DarkScheme = darkColorScheme(
    primary = Brand400,
    onPrimary = Color(0xFF07102E),
    primaryContainer = Color(0xFF293465),
    onPrimaryContainer = Color(0xFFDDE1FF),
    secondary = Color(0xFF84CAFF),
    onSecondary = Color(0xFF06233A),
    secondaryContainer = Color(0xFF173A55),
    onSecondaryContainer = Color(0xFFD1E9FF),
    tertiary = Color(0xFF6CE9A6),
    onTertiary = Color(0xFF053321),
    background = Space950,
    onBackground = TextDark,
    surface = Space900,
    onSurface = TextDark,
    surfaceVariant = Space800,
    onSurfaceVariant = Color(0xFFB4BECE),
    surfaceContainerLowest = Color(0xFF070B13),
    surfaceContainerLow = Space900,
    surfaceContainer = Space850,
    surfaceContainerHigh = Space800,
    surfaceContainerHighest = Color(0xFF202D43),
    outline = Color(0xFF526078),
    outlineVariant = Color(0xFF2A374C),
    error = DangerDark,
    onError = Color(0xFF55110D),
    errorContainer = Color(0xFF5C211D),
    onErrorContainer = Color(0xFFFFDAD6),
    inverseSurface = Color(0xFFE9ECF2),
    inverseOnSurface = Color(0xFF18202D),
    scrim = Color(0xD9000000),
)

private val LightScheme = lightColorScheme(
    primary = Brand600,
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE1E5FF),
    onPrimaryContainer = Color(0xFF202B85),
    secondary = Color(0xFF1570EF),
    onSecondary = Color.White,
    secondaryContainer = Color(0xFFD1E9FF),
    onSecondaryContainer = Color(0xFF0B4A6F),
    tertiary = Color(0xFF079455),
    onTertiary = Color.White,
    background = LightBg,
    onBackground = TextLight,
    surface = Color.White,
    onSurface = TextLight,
    surfaceVariant = Color(0xFFEEF1F6),
    onSurfaceVariant = Color(0xFF667085),
    surfaceContainerLowest = Color.White,
    surfaceContainerLow = Color(0xFFF9FAFB),
    surfaceContainer = Color(0xFFF2F4F7),
    surfaceContainerHigh = Color(0xFFEAECF0),
    surfaceContainerHighest = Color(0xFFE4E7EC),
    outline = Color(0xFF98A2B3),
    outlineVariant = Color(0xFFD0D5DD),
    error = DangerLight,
    onError = Color.White,
    errorContainer = Color(0xFFFEE4E2),
    onErrorContainer = Color(0xFF912018),
    inverseSurface = Color(0xFF1D2939),
    inverseOnSurface = Color.White,
    scrim = Color(0xA6000000),
)

/**
 * Шкала скруглений: 8 — метки, 12 — поля и кнопки, 16 — строки списков,
 * 20 — карточки, 28 — окна. Экраны берут значения отсюда, чтобы карточки
 * каталога, очереди и аккаунта выглядели одной системой.
 */
val SignumShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(16.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

/** Есть ли на устройстве цвета обоев (Android 12+). */
val dynamicColorAvailable: Boolean
    get() = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S

@Composable
fun SignumTheme(
    themePref: String = "dark",
    dynamicColor: Boolean = false,
    reduceMotion: Boolean = false,
    staticLoaders: Boolean = false,
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val dark = when (themePref) {
        "light" -> false
        "system" -> systemDark
        else -> true
    }
    val context = LocalContext.current
    val useDynamic = dynamicColor && dynamicColorAvailable
    val scheme = remember(dark, useDynamic, context) {
        if (useDynamic && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (dark) dynamicDarkColorScheme(context) else dynamicLightColorScheme(context)
        } else if (dark) {
            DarkScheme
        } else {
            LightScheme
        }
    }
    val signum = remember(scheme, dark, useDynamic) {
        when {
            useDynamic -> signumColorsFrom(scheme, dark)
            dark -> DarkColors
            else -> LightColors
        }
    }
    val reduced = reduceMotion || !android.animation.ValueAnimator.areAnimatorsEnabled()
    CompositionLocalProvider(
        LocalSignumColors provides signum,
        LocalReduceMotion provides reduced,
        LocalStaticLoaders provides (reduced || staticLoaders),
    ) {
        MaterialTheme(
            colorScheme = scheme,
            typography = SignumTypography,
            shapes = SignumShapes,
            content = content,
        )
    }
}

val signumColors: SignumColors
    @Composable get() = LocalSignumColors.current

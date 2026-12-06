package pw.appbank.signum.ui.theme

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp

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
) {
    /** Static background: visually deep, but free of continuous GPU work. */
    val spaceBrush: Brush
        get() = if (isDark) {
            Brush.verticalGradient(
                0f to Color(0xFF10182A),
                0.42f to Space950,
                1f to Color(0xFF080C14),
            )
        } else {
            Brush.verticalGradient(
                0f to Color(0xFFF8F9FD),
                0.55f to LightBg,
                1f to Color(0xFFEDF1F7),
            )
        }

    val brandBrush: Brush
        get() = Brush.linearGradient(listOf(Color(0xFF7080FF), Color(0xFF4F60E8)))

    val blueBrush: Brush
        get() = Brush.linearGradient(listOf(Color(0xFF2E90FA), Color(0xFF1570EF)))

    val amberBrush: Brush
        get() = Brush.linearGradient(listOf(Color(0xFFFDB022), Color(0xFFF79009)))
}

private val SuccessDark = Color(0xFF6CE9A6)
private val SuccessLight = Color(0xFF067647)
private val WarningDark = Color(0xFFFEC84B)
private val WarningLight = Color(0xFFB54708)
private val DangerDark = Color(0xFFFDA29B)
private val DangerLight = Color(0xFFD92D20)

private val DarkColors = SignumColors(
    background = Space950,
    text = TextDark,
    muted = Color(0xFF98A2B3),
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
    muted = Color(0xFF667085),
    border = BorderLight,
    surface = Color.White,
    surfaceStrong = Color(0xFFFAFBFD),
    header = LightHeader,
    brand = Brand600,
    brandSoft = Brand600,
    isDark = false,
)

val LocalSignumColors = staticCompositionLocalOf { DarkColors }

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

/** Consistent radius scale for controls, cards and modal surfaces. */
val SignumShapes = Shapes(
    extraSmall = RoundedCornerShape(8.dp),
    small = RoundedCornerShape(12.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(28.dp),
)

@Composable
fun SignumTheme(
    themePref: String = "dark",
    content: @Composable () -> Unit,
) {
    val systemDark = isSystemInDarkTheme()
    val dark = when (themePref) {
        "light" -> false
        "system" -> systemDark
        else -> true
    }
    CompositionLocalProvider(LocalSignumColors provides if (dark) DarkColors else LightColors) {
        MaterialTheme(
            colorScheme = if (dark) DarkScheme else LightScheme,
            typography = SignumTypography,
            shapes = SignumShapes,
            content = content,
        )
    }
}

val signumColors: SignumColors
    @Composable get() = LocalSignumColors.current

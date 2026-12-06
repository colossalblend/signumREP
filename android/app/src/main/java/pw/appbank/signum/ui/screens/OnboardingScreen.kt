package pw.appbank.signum.ui.screens

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.EaseInOutSine
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDp
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.core.updateTransition
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Apps
import androidx.compose.material.icons.outlined.AutoAwesome
import androidx.compose.material.icons.outlined.Check
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.History
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import pw.appbank.signum.ui.theme.signumColors

private data class OnbSlide(
    val icon: ImageVector,
    val tag: String,
    val title: String,
    val text: String,
)

private val ONB_SLIDES = listOf(
    OnbSlide(
        Icons.Outlined.AutoAwesome,
        "ДОБРО ПОЖАЛОВАТЬ",
        "Добро пожаловать в Signum",
        "Устанавливай приложения из App Store на iPhone и iPad прямо с телефона — быстро и без лишних шагов.",
    ),
    OnbSlide(
        Icons.Outlined.Lock,
        "АККАУНТ Apple ID",
        "Вход через Apple ID",
        "Перейди в вкладку «Аккаунт» и нажми «Войти в Apple ID». Если включена двухфакторная аутентификация, на твоём iPhone появится запрос кода — введи его в Signum.",
    ),
    OnbSlide(
        Icons.Outlined.Apps,
        "ВКЛАДКА «КАТАЛОГ»",
        "Начни с Каталога",
        "Популярные приложения — банки, сервисы и другие — уже собраны в Каталоге. Выбери нужное и нажми «Установить».",
    ),
    OnbSlide(
        Icons.Outlined.Search,
        "ВКЛАДКА «ПОИСК»",
        "Нет в Каталоге? Найди в Поиске",
        "Если приложения нет в каталоге, введи название в строке поиска: Signum автоматически проверит AppMagic и iTunes и предложит установку.",
    ),
    OnbSlide(
        Icons.Outlined.History,
        "АККАУНТ → ИСТОРИЯ ПОКУПОК",
        "Не помнишь название?",
        "Загляни в «Аккаунт» → «История покупок». Все ранее скачанные приложения показаны с иконками и метками — выбирай и ставь.",
    ),
)

@Composable
fun OnboardingScreen(reduceMotion: Boolean, onFinish: () -> Unit) {
    var index by rememberSaveable { mutableIntStateOf(0) }
    val isLast = index == ONB_SLIDES.size - 1
    val colors = signumColors
    val brand = MaterialTheme.colorScheme.primary
    val brandOnPrimary = MaterialTheme.colorScheme.onPrimary

    // Плавное поднятие/опускание иконки. Линейный easing заменён на EaseInOutSine:
    // подъём и спуск стали симметричны.
    val floatY = if (reduceMotion) {
        0f
    } else {
        val infinite = rememberInfiniteTransition(label = "onb-float")
        val v by infinite.animateFloat(
            initialValue = -7f,
            targetValue = 7f,
            animationSpec = infiniteRepeatable(
                tween(1800, easing = EaseInOutSine),
                RepeatMode.Reverse,
            ),
            label = "onb-floatY",
        )
        v
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(colors.spaceBrush),
    ) {
        // Декоративные световые пятна (без blur, только radial-градиент).
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(brand.copy(alpha = 0.28f), brand.copy(alpha = 0f)),
                        center = androidx.compose.ui.geometry.Offset(160f, 240f),
                        radius = 820f,
                    ),
                ),
        )
        Box(
            Modifier
                .fillMaxSize()
                .background(
                    Brush.radialGradient(
                        colors = listOf(brand.copy(alpha = 0.18f), brand.copy(alpha = 0f)),
                        center = androidx.compose.ui.geometry.Offset(1200f, 1900f),
                        radius = 900f,
                    ),
                ),
        )

        // Кнопка «Пропустить»
        Text(
            "Пропустить",
            color = colors.muted,
            fontSize = 13.sp,
            fontWeight = FontWeight.SemiBold,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .statusBarsPadding()
                .padding(top = 8.dp, end = 12.dp)
                .clip(RoundedCornerShape(10.dp))
                .clickable(onClick = onFinish)
                .padding(horizontal = 14.dp, vertical = 8.dp),
        )

        // Слайд
        Column(
            Modifier
                .align(Alignment.CenterStart)
                .padding(horizontal = 28.dp)
                .padding(bottom = 40.dp),
            verticalArrangement = Arrangement.Center,
        ) {
            if (reduceMotion) {
                // Без анимации: простой fade подходит лучше, чем полное отсутствие перехода.
                AnimatedContent(
                    targetState = index,
                    transitionSpec = { fadeIn(tween(200)) togetherWith fadeOut(tween(150)) },
                    label = "onb-slide-reduced",
                ) { i -> SlideContent(ONB_SLIDES[i], 0f) }
            } else {
                AnimatedContent(
                    targetState = index,
                    transitionSpec = {
                        (slideInHorizontally { it / 3 } + fadeIn(tween(320))) togetherWith
                            (slideOutHorizontally { -it / 3 } + fadeOut(tween(220)))
                    },
                    label = "onb-slide",
                ) { i -> SlideContent(ONB_SLIDES[i], floatY) }
            }
        }

        // Нижняя панель: точки + кнопка
        Row(
            Modifier
                .align(Alignment.BottomCenter)
                .navigationBarsPadding()
                .padding(horizontal = 28.dp, vertical = 26.dp)
                .fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            val dots = updateTransition(index, label = "onb-dots")
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                ONB_SLIDES.indices.forEach { i ->
                    val w by dots.animateDp(label = "onb-dot-$i") { cur -> if (cur == i) 26.dp else 8.dp }
                    val active = index == i
                    Box(
                        Modifier
                            .height(8.dp)
                            .width(w)
                            .clip(RoundedCornerShape(99.dp))
                            // Нажатие по точке переключает на нужный слайд.
                            .clickable(enabled = !active) { index = i }
                            .background(
                                if (active) {
                                    colors.brandBrush
                                } else {
                                    SolidColor(brand.copy(alpha = if (i < index) 0.4f else 0.2f))
                                },
                            ),
                    )
                }
            }
            Button(
                onClick = { if (isLast) onFinish() else index += 1 },
                colors = ButtonDefaults.buttonColors(containerColor = brand, contentColor = brandOnPrimary),
                shape = RoundedCornerShape(13.dp),
            ) {
                Text(if (isLast) "Начать" else "Далее", fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(4.dp))
                Icon(
                    if (isLast) Icons.Outlined.Check else Icons.Outlined.ChevronRight,
                    contentDescription = null,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
    }
}

@Composable
private fun SlideContent(slide: OnbSlide, floatY: Float) {
    val colors = signumColors
    Column {
        Box(
            Modifier
                .size(84.dp)
                .graphicsLayer { translationY = floatY }
                .clip(RoundedCornerShape(22.dp))
                .background(colors.brandBrush),
            contentAlignment = Alignment.Center,
        ) {
            Icon(slide.icon, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimary, modifier = Modifier.size(40.dp))
        }
        Spacer(Modifier.height(22.dp))
        Text(
            slide.tag,
            color = colors.brandSoft,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.2.sp,
        )
        Spacer(Modifier.height(10.dp))
        Text(
            slide.title,
            color = colors.text,
            fontSize = 25.sp,
            fontWeight = FontWeight.ExtraBold,
            lineHeight = 29.sp,
        )
        Spacer(Modifier.height(12.dp))
        Text(
            slide.text,
            color = colors.text.copy(alpha = 0.72f),
            fontSize = 15.sp,
            lineHeight = 23.sp,
        )
    }
}

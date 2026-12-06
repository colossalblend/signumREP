package pw.appbank.signum.ui.screens

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.EaseInOutSine
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch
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
        // Отдельной вкладки «Поиск» нет: строка поиска — вверху «Каталога».
        "КАТАЛОГ → ПОИСК",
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

/**
 * Обучение поверх приложения.
 *
 * Слайды листаются свайпом (HorizontalPager) и кнопкой; «Назад» ведёт на
 * предыдущий слайд, а не уводит экран под обучением. Касания и TalkBack до
 * экрана под обучением не доходят. Раскладка — колонка с прокручиваемой
 * серединой: при крупном шрифте текст больше не наезжает на кнопку.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
fun OnboardingScreen(reduceMotion: Boolean, onFinish: () -> Unit) {
    val pager = rememberPagerState { ONB_SLIDES.size }
    val scope = rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val index = pager.currentPage
    val isLast = index == ONB_SLIDES.size - 1
    val colors = signumColors
    val brand = MaterialTheme.colorScheme.primary

    fun goTo(page: Int) {
        scope.launch {
            if (reduceMotion) pager.scrollToPage(page) else pager.animateScrollToPage(page)
        }
    }

    BackHandler(enabled = index > 0) { goTo(index - 1) }

    // Плавное поднятие/опускание иконки. Значение читается в graphicsLayer —
    // анимация идёт без перекомпоновки слайдов.
    val floatY = if (reduceMotion) {
        null
    } else {
        val infinite = rememberInfiniteTransition(label = "onb-float")
        infinite.animateFloat(
            initialValue = -7f,
            targetValue = 7f,
            animationSpec = infiniteRepeatable(
                tween(1800, easing = EaseInOutSine),
                RepeatMode.Reverse,
            ),
            label = "onb-floatY",
        )
    }

    Box(
        Modifier
            .fillMaxSize()
            .background(colors.spaceBrush)
            // Пустые места окна не пропускают касания к экрану под ним.
            .pointerInput(Unit) {
                awaitEachGesture { awaitFirstDown(requireUnconsumed = false) }
            },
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
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            // Кнопка «Пропустить»
            Box(Modifier.fillMaxWidth().padding(top = 4.dp, end = 8.dp), contentAlignment = Alignment.CenterEnd) {
                Text(
                    "Пропустить",
                    color = colors.muted,
                    style = MaterialTheme.typography.labelLarge,
                    modifier = Modifier
                        .minimumInteractiveComponentSize()
                        .clip(RoundedCornerShape(12.dp))
                        .clickable(role = Role.Button, onClick = onFinish)
                        .padding(horizontal = 14.dp, vertical = 10.dp),
                )
            }

            HorizontalPager(
                state = pager,
                modifier = Modifier.weight(1f),
                key = { it },
                beyondViewportPageCount = 0,
            ) { page ->
                Column(
                    Modifier
                        .fillMaxSize()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 28.dp, vertical = 24.dp),
                    verticalArrangement = Arrangement.Center,
                ) {
                    SlideContent(ONB_SLIDES[page], floatY?.let { state -> { state.value } })
                }
            }

            // Нижняя панель: точки + кнопка
            Row(
                Modifier
                    .padding(horizontal = 28.dp, vertical = 20.dp)
                    .fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.semantics(mergeDescendants = true) {
                        contentDescription = "Шаг ${index + 1} из ${ONB_SLIDES.size}"
                    },
                ) {
                    ONB_SLIDES.indices.forEach { i ->
                        val active = index == i
                        val w by animateDpAsState(
                            if (active) 26.dp else 8.dp,
                            animationSpec = if (reduceMotion) tween(0) else tween(220),
                            label = "onb-dot-$i",
                        )
                        Box(
                            Modifier
                                .height(8.dp)
                                .width(w)
                                .clip(RoundedCornerShape(99.dp))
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
                    onClick = {
                        haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                        if (isLast) onFinish() else goTo(index + 1)
                    },
                    modifier = Modifier.heightIn(min = 48.dp),
                    colors = ButtonDefaults.buttonColors(containerColor = brand, contentColor = MaterialTheme.colorScheme.onPrimary),
                    shape = RoundedCornerShape(14.dp),
                ) {
                    Text(if (isLast) "Начать" else "Далее", style = MaterialTheme.typography.labelLarge, fontWeight = FontWeight.Bold)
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
}

@Composable
private fun SlideContent(slide: OnbSlide, floatY: (() -> Float)?) {
    val colors = signumColors
    Column {
        Box(
            Modifier
                .size(88.dp)
                .graphicsLayer { translationY = floatY?.invoke() ?: 0f }
                .clip(RoundedCornerShape(24.dp))
                .background(colors.brandBrush),
            contentAlignment = Alignment.Center,
        ) {
            Icon(slide.icon, contentDescription = null, tint = colors.onBrand, modifier = Modifier.size(40.dp))
        }
        Spacer(Modifier.height(24.dp))
        Text(
            slide.tag,
            color = colors.brandSoft,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            letterSpacing = 1.2.sp,
        )
        Spacer(Modifier.height(8.dp))
        Text(
            slide.title,
            color = colors.text,
            style = MaterialTheme.typography.headlineLarge,
            fontWeight = FontWeight.ExtraBold,
            modifier = Modifier.semantics { heading() },
        )
        Spacer(Modifier.height(12.dp))
        Text(
            slide.text,
            color = colors.text.copy(alpha = 0.76f),
            style = MaterialTheme.typography.bodyLarge,
            lineHeight = 23.sp,
        )
    }
}

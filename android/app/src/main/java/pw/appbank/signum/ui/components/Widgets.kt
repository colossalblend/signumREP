package pw.appbank.signum.ui.components

import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.snap
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.interaction.collectIsPressedAsState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.KeyboardArrowRight
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.minimumInteractiveComponentSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import kotlinx.coroutines.launch
import pw.appbank.signum.data.api.suspendRunCatching
import pw.appbank.signum.ui.theme.signumColors
import pw.appbank.signum.ui.theme.LocalReduceMotion
import pw.appbank.signum.ui.theme.LocalStaticLoaders
import androidx.compose.ui.res.stringResource
import com.appbank.signum.R

/** Радиус карточек — один на все экраны (см. SignumShapes.large). */
val CardShape = RoundedCornerShape(20.dp)

/** Радиус кнопок и полей ввода. */
val ControlShape = RoundedCornerShape(12.dp)

/** Минимальная высота кнопок: 48 dp — рекомендованная зона касания. */
private val ButtonMinHeight = 48.dp

/**
 * Основная карточка.
 *
 * Тень только в тёмной теме и совсем мягкая: в светлой панель отделяется от
 * фона белым цветом и рамкой, а тень на белом превращала список в «грязные»
 * полосы. Нажимаемая карточка слегка проседает под пальцем — так видно, что
 * она отзывается, без отдельной кнопки. Масштаб читается в фазе отрисовки,
 * поэтому нажатие не перекомпоновывает содержимое карточки.
 */
@Composable
fun Panel(
    modifier: Modifier = Modifier,
    onClick: (() -> Unit)? = null,
    onClickLabel: String? = null,
    content: @Composable () -> Unit,
) {
    val c = signumColors
    val shape = CardShape
    val reduced = LocalReduceMotion.current
    val interaction = remember { MutableInteractionSource() }
    val pressed by interaction.collectIsPressedAsState()
    val scale by animateFloatAsState(
        targetValue = if (!reduced && pressed && onClick != null) 0.985f else 1f,
        animationSpec = if (reduced) snap() else spring(dampingRatio = 0.9f, stiffness = 900f),
        label = "panel-press",
    )
    Column(
        modifier
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .then(
                if (c.isDark) {
                    Modifier.shadow(4.dp, shape, ambientColor = Color.Black.copy(0.25f), spotColor = Color.Black.copy(0.2f))
                } else {
                    Modifier.shadow(1.dp, shape, ambientColor = Color(0x140F172A), spotColor = Color(0x140F172A))
                },
            )
            .then(if (reduced) Modifier else Modifier.animateContentSize(tween(200)))
            .clip(shape)
            .background(c.surface)
            .border(1.dp, c.border, shape)
            .then(
                if (onClick != null) {
                    Modifier.clickable(
                        interactionSource = interaction,
                        indication = androidx.compose.material3.ripple(),
                        onClickLabel = onClickLabel,
                        role = Role.Button,
                        onClick = onClick,
                    )
                } else {
                    Modifier
                },
            )
            .padding(16.dp)
            .fillMaxWidth(),
    ) { content() }
}

@Composable
fun PageHeader(title: String, subtitle: String, actions: (@Composable RowScope.() -> Unit)? = null) {
    val c = signumColors
    Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 4.dp)) {
        Text(
            title,
            color = c.text,
            style = MaterialTheme.typography.headlineLarge,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.semantics { heading() },
        )
        if (subtitle.isNotBlank()) {
            Spacer(Modifier.height(4.dp))
            Text(
                subtitle,
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
            )
        }
        if (actions != null) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
                content = actions,
            )
        }
    }
}

@Composable
fun PrimaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    loading: Boolean = false,
    icon: ImageVector? = null,
) {
    val active = enabled && !loading
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    // Градиент вместо плоской заливки — как brand-gradient на ПК. Material
    // Button умеет только сплошной цвет, поэтому кнопка собрана вручную.
    Row(
        modifier
            .heightIn(min = ButtonMinHeight)
            .clip(ControlShape)
            .then(if (active || loading) Modifier.background(c.brandBrush) else Modifier.background(c.track))
            .clickable(enabled = active, role = Role.Button) {
                haptic.performHapticFeedback(HapticFeedbackType.Confirm)
                onClick()
            }
            .padding(horizontal = 18.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        ButtonContent(text, icon, loading, if (active || loading) c.onBrand else c.muted)
    }
}

@Composable
fun LoadingIndicator(modifier: Modifier = Modifier, color: Color = signumColors.brandSoft, strokeWidth: Dp = 2.dp) {
    if (LocalStaticLoaders.current) {
        Icon(
            Icons.Outlined.HourglassEmpty,
            contentDescription = stringResource(R.string.vm_zagruzka),
            tint = color,
            modifier = modifier.semantics { progressBarRangeInfo = ProgressBarRangeInfo.Indeterminate },
        )
    } else {
        CircularProgressIndicator(modifier, color = color, strokeWidth = strokeWidth)
    }
}

@Composable
private fun ButtonContent(text: String, icon: ImageVector?, loading: Boolean, tint: Color) {
    if (loading) {
        LoadingIndicator(Modifier.size(18.dp), color = tint)
        Spacer(Modifier.size(8.dp))
    } else if (icon != null) {
        Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
        Spacer(Modifier.size(8.dp))
    }
    Text(
        text,
        color = tint,
        style = MaterialTheme.typography.labelLarge,
        maxLines = 2,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center,
    )
}

@Composable
fun SecondaryButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    loading: Boolean = false,
) {
    val c = signumColors
    OutlinedButton(
        onClick = onClick,
        enabled = enabled && !loading,
        modifier = modifier.heightIn(min = ButtonMinHeight),
        shape = ControlShape,
        border = androidx.compose.foundation.BorderStroke(1.dp, if (enabled) c.controlOutline else c.border),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = c.inset.copy(alpha = if (c.isDark) 0.6f else 1f),
            contentColor = c.text,
            disabledContainerColor = c.inset.copy(alpha = if (c.isDark) 0.35f else 0.6f),
            disabledContentColor = c.muted.copy(0.6f),
        ),
    ) {
        ButtonContent(text, icon, loading, if (enabled || loading) c.text else c.muted)
    }
}

/** Опасное действие: выход, удаление, сброс. */
@Composable
fun DangerButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    icon: ImageVector? = null,
    loading: Boolean = false,
) {
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    OutlinedButton(
        onClick = {
            haptic.performHapticFeedback(HapticFeedbackType.Reject)
            onClick()
        },
        enabled = enabled && !loading,
        modifier = modifier.heightIn(min = ButtonMinHeight),
        shape = ControlShape,
        border = androidx.compose.foundation.BorderStroke(1.dp, c.danger.copy(alpha = 0.35f)),
        colors = ButtonDefaults.outlinedButtonColors(
            containerColor = c.danger.copy(alpha = 0.08f),
            contentColor = c.danger,
            disabledContentColor = c.danger.copy(0.4f),
        ),
    ) {
        ButtonContent(text, icon, loading, if (enabled || loading) c.danger else c.muted)
    }
}

/**
 * Короткое текстовое действие в строке («Обновить», «Выбрать»).
 *
 * Раньше такие действия были голым Text с clickable: область нажатия — ровно
 * буквы, и попасть пальцем было трудно. Видимая «таблетка» компактная, а
 * зона касания добирается до 48 dp.
 */
@Composable
fun TextAction(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    color: Color? = null,
) {
    val c = signumColors
    Box(
        modifier
            .minimumInteractiveComponentSize()
            .heightIn(min = 36.dp)
            .clip(RoundedCornerShape(10.dp))
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text,
            color = if (!enabled) c.muted.copy(alpha = 0.6f) else color ?: c.brandSoft,
            style = MaterialTheme.typography.labelLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Выбор одного из нескольких коротких вариантов.
 *
 * Заменяет стопку кнопок во всю ширину: три варианта темы занимали треть
 * экрана и читались как три независимых действия, хотя это один переключатель.
 * Для TalkBack это группа радиокнопок.
 */
@Composable
fun SegmentedControl(
    options: List<Pair<String, String>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    val shape = ControlShape
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.inset)
            .border(1.dp, c.border, shape)
            .padding(4.dp)
            .selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        options.forEach { (id, label) ->
            val active = id == selected
            Box(
                Modifier
                    .weight(1f)
                    .heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(if (active) c.brand else Color.Transparent)
                    .selectable(selected = active, role = Role.RadioButton) {
                        if (!active) {
                            haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            onSelect(id)
                        }
                    }
                    .padding(horizontal = 6.dp, vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    color = if (active) c.onBrand else c.muted,
                    style = MaterialTheme.typography.labelLarge,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/**
 * Фильтры-«таблетки» над списком. Ряд прокручивается вбок: при крупном шрифте
 * четыре фильтра с числами не помещались и обрезались по краю экрана.
 * У каждого может быть счётчик — сколько записей под ним.
 */
@Composable
fun FilterPills(
    options: List<Triple<String, String, Int?>>,
    selected: String,
    onSelect: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    Row(
        modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .selectableGroup(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEach { (id, label, count) ->
            val active = id == selected
            val shape = RoundedCornerShape(50)
            Row(
                Modifier
                    .minimumInteractiveComponentSize()
                    .heightIn(min = 34.dp)
                    .clip(shape)
                    .background(if (active) c.selection else c.inset)
                    .border(1.dp, if (active) c.brand.copy(alpha = 0.45f) else c.border, shape)
                    .selectable(selected = active, role = Role.Tab) {
                        if (!active) {
                            haptic.performHapticFeedback(HapticFeedbackType.SegmentTick)
                            onSelect(id)
                        }
                    }
                    .padding(horizontal = 14.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                if (active) {
                    Icon(Icons.Filled.Check, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(14.dp))
                    Spacer(Modifier.width(4.dp))
                }
                Text(
                    label,
                    color = if (active) c.brandSoft else c.muted,
                    style = MaterialTheme.typography.labelMedium,
                    maxLines = 1,
                )
                if (count != null && count > 0) {
                    Spacer(Modifier.width(6.dp))
                    Text(
                        count.toString(),
                        color = if (active) c.brandSoft else c.muted,
                        style = MaterialTheme.typography.labelMedium,
                        fontWeight = FontWeight.Bold,
                    )
                }
            }
        }
    }
}

/** Заголовок раздела внутри панели — один стиль на все экраны. */
@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier, trailing: (@Composable RowScope.() -> Unit)? = null) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        Text(
            text,
            color = signumColors.text,
            style = MaterialTheme.typography.titleMedium,
            fontWeight = FontWeight.Bold,
            modifier = Modifier
                .weight(1f)
                .semantics { heading() },
        )
        trailing?.invoke(this)
    }
}

/**
 * Подпись над группой карточек в ленте (вне панели): «ИСТОРИЯ», «ОБНОВЛЕНИЯ».
 */
@Composable
fun SectionHeader(text: String, modifier: Modifier = Modifier, trailing: (@Composable RowScope.() -> Unit)? = null) {
    val c = signumColors
    Row(
        modifier
            .fillMaxWidth()
            .padding(top = 8.dp, start = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text.uppercase(),
            color = c.muted,
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.9.sp,
            modifier = Modifier
                .weight(1f)
                .semantics { heading() },
        )
        trailing?.invoke(this)
    }
}

@Composable
fun SignumField(
    value: String,
    onValueChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    singleLine: Boolean = true,
    visual: VisualTransformation = VisualTransformation.None,
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    trailing: @Composable (() -> Unit)? = null,
    leading: @Composable (() -> Unit)? = null,
    label: String? = null,
    enabled: Boolean = true,
    actions: KeyboardActions = KeyboardActions.Default,
    isError: Boolean = false,
) {
    val c = signumColors
    OutlinedTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier.fillMaxWidth(),
        placeholder = { Text(placeholder, color = c.muted, maxLines = 1, overflow = TextOverflow.Ellipsis) },
        label = label?.let { { Text(it) } },
        singleLine = singleLine,
        enabled = enabled,
        isError = isError,
        visualTransformation = visual,
        keyboardOptions = keyboard,
        keyboardActions = actions,
        trailingIcon = trailing,
        leadingIcon = leading,
        shape = ControlShape,
        textStyle = MaterialTheme.typography.bodyLarge,
        colors = OutlinedTextFieldDefaults.colors(
            focusedTextColor = c.text,
            unfocusedTextColor = c.text,
            disabledTextColor = c.muted,
            focusedBorderColor = c.brandSoft,
            unfocusedBorderColor = c.controlOutline,
            disabledBorderColor = c.border,
            errorBorderColor = c.danger,
            cursorColor = c.brandSoft,
            focusedLabelColor = c.brandSoft,
            unfocusedLabelColor = c.muted,
            focusedLeadingIconColor = c.brandSoft,
            unfocusedLeadingIconColor = c.muted,
            focusedTrailingIconColor = c.muted,
            unfocusedTrailingIconColor = c.muted,
            focusedContainerColor = c.inset,
            unfocusedContainerColor = c.inset,
            disabledContainerColor = c.inset,
            errorContainerColor = c.inset,
        ),
    )
}

/**
 * Поле поиска: значок лупы, крестик очистки и «Найти» на клавиатуре, которое
 * просто прячет её — результаты и так обновляются на ходу.
 */
@Composable
fun SearchField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
) {
    val focus = LocalFocusManager.current
    SignumField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier,
        placeholder = placeholder,
        keyboard = KeyboardOptions(imeAction = ImeAction.Search),
        actions = KeyboardActions(onSearch = { focus.clearFocus() }),
        leading = { Icon(Icons.Outlined.Search, contentDescription = null) },
        trailing = if (value.isNotEmpty()) {
            {
                IconButton(onClick = { onValueChange("") }) {
                    Icon(Icons.Outlined.Close, contentDescription = stringResource(R.string.w_ochistit_poisk))
                }
            }
        } else {
            null
        },
    )
}

@Composable
fun PromoBanner(title: String, text: String, amber: Boolean = false, action: @Composable (() -> Unit)? = null) {
    val c = signumColors
    val brush = if (amber) c.amberBrush else c.blueBrush
    Box(
        Modifier
            .fillMaxWidth()
            .clip(CardShape)
            .background(brush)
            .padding(16.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f, fill = false).fillMaxWidth()) {
                Text(title, color = Color.White, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(4.dp))
                Text(text, color = Color.White, style = MaterialTheme.typography.bodySmall)
            }
            action?.invoke()
        }
    }
}

enum class NoticeTone { Info, Warning, Danger, Success }

/**
 * Плашка-предупреждение внутри ленты: заголовок, текст и необязательное
 * действие. Одна для всех экранов, чтобы жёлтое и красное выглядели одинаково.
 */
@Composable
fun Notice(
    title: String,
    text: String = "",
    tone: NoticeTone = NoticeTone.Info,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
) {
    val c = signumColors
    val accent = when (tone) {
        NoticeTone.Info -> c.brandSoft
        NoticeTone.Warning -> c.warning
        NoticeTone.Danger -> c.danger
        NoticeTone.Success -> c.success
    }
    val icon = when (tone) {
        NoticeTone.Info -> Icons.Outlined.Info
        NoticeTone.Success -> Icons.Outlined.CheckCircle
        NoticeTone.Warning -> Icons.Outlined.WarningAmber
        NoticeTone.Danger -> Icons.Outlined.ErrorOutline
    }
    val shape = RoundedCornerShape(16.dp)
    Row(
        modifier
            .fillMaxWidth()
            .clip(shape)
            .background(accent.copy(alpha = 0.09f))
            .border(1.dp, accent.copy(alpha = 0.3f), shape)
            .semantics(mergeDescendants = true) {
                if (tone == NoticeTone.Danger) liveRegion = LiveRegionMode.Polite
            }
            .padding(16.dp),
    ) {
        Icon(icon, contentDescription = null, tint = accent, modifier = Modifier.size(20.dp))
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall)
            if (text.isNotBlank()) {
                Spacer(Modifier.height(4.dp))
                Text(text, color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
            if (action != null) {
                Spacer(Modifier.height(12.dp))
                action()
            }
        }
    }
}

/**
 * Пустое состояние: значок в круге, заголовок, пояснение и действие.
 * Раньше пустые списки показывали голую строку текста в карточке.
 */
@Composable
fun EmptyState(
    icon: ImageVector,
    title: String,
    text: String,
    modifier: Modifier = Modifier,
    action: (@Composable () -> Unit)? = null,
) {
    val c = signumColors
    Panel(modifier) {
        Column(
            Modifier.fillMaxWidth().padding(vertical = 12.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(
                Modifier
                    .size(64.dp)
                    .clip(CardShape)
                    .background(Brush.linearGradient(listOf(c.selection, c.inset)))
                    .border(1.dp, c.selection, CardShape),
                contentAlignment = Alignment.Center,
            ) {
                Icon(icon, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(28.dp))
            }
            Spacer(Modifier.height(16.dp))
            Text(
                title,
                color = c.text,
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Bold,
                textAlign = TextAlign.Center,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(8.dp))
            Text(
                text,
                color = c.muted,
                style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.Center,
            )
            if (action != null) {
                Spacer(Modifier.height(16.dp))
                action()
            }
        }
    }
}

/**
 * Заглушка, пока грузятся данные: по серому блоку проходит мягкий блик.
 *
 * Анимируемое значение читается только в drawBehind — блик двигается без
 * перекомпоновки и без пересчёта раскладки. При reduceMotion блик не бежит.
 */
@Composable
fun SkeletonBlock(
    modifier: Modifier = Modifier,
    height: Dp = 14.dp,
    corner: Dp = 7.dp,
    reduceMotion: Boolean = false,
) {
    val c = signumColors
    val base = c.track
    val highlight = if (c.isDark) Color.White.copy(alpha = 0.06f) else Color.White.copy(alpha = 0.55f)
    if (reduceMotion || LocalStaticLoaders.current) {
        Box(
            modifier
                .height(height)
                .clip(RoundedCornerShape(corner))
                .background(base),
        )
        return
    }
    val transition = rememberInfiniteTransition(label = "skeleton")
    val progress by transition.animateFloat(
        initialValue = 0f,
        targetValue = 1f,
        animationSpec = infiniteRepeatable(tween(1300, easing = LinearEasing), RepeatMode.Restart),
        label = "skeleton-shimmer",
    )
    Box(
        modifier
            .height(height)
            .clip(RoundedCornerShape(corner))
            .drawBehind {
                drawRoundRect(base, cornerRadius = CornerRadius(corner.toPx()))
                val band = size.width * 0.6f
                val x = -band + (size.width + band * 2) * progress
                drawRect(
                    Brush.linearGradient(
                        listOf(Color.Transparent, highlight, Color.Transparent),
                        start = Offset(x - band / 2, 0f),
                        end = Offset(x + band / 2, size.height),
                    ),
                )
            },
    )
}

/** Карточка-заглушка списка: значок и две строки. */
@Composable
fun SkeletonRow(reduceMotion: Boolean = false) {
    Panel {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SkeletonBlock(Modifier.size(44.dp), height = 44.dp, corner = 12.dp, reduceMotion = reduceMotion)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                SkeletonBlock(Modifier.fillMaxWidth(0.6f), reduceMotion = reduceMotion)
                Spacer(Modifier.height(8.dp))
                SkeletonBlock(Modifier.fillMaxWidth(0.35f), height = 10.dp, reduceMotion = reduceMotion)
            }
        }
    }
}

/** Небольшая цветная метка статуса: «Установлено», «Ошибка», «Сгружено». */
@Composable
fun StatusChip(text: String, color: Color, modifier: Modifier = Modifier) {
    Box(
        modifier
            .clip(RoundedCornerShape(50))
            .background(color.copy(alpha = 0.14f))
            .padding(horizontal = 10.dp, vertical = 3.dp),
    ) {
        Text(text, color = color, style = MaterialTheme.typography.labelMedium, maxLines = 1)
    }
}

/**
 * Плавная полоса прогресса со скруглёнными концами.
 *
 * Заполнение рисуется в drawBehind: раньше ширина внутреннего блока менялась
 * через fillMaxWidth(animated), и каждый кадр анимации перекладывал раскладку.
 */
@Composable
fun ProgressBar(progress: Float, modifier: Modifier = Modifier, color: Color? = null) {
    val c = signumColors
    val animated by animateFloatAsState(
        progress.coerceIn(0f, 1f), if (LocalReduceMotion.current) snap() else tween(220), label = "progress",
    )
    val brush = color?.let { androidx.compose.ui.graphics.SolidColor(it) } ?: c.brandBrush
    val track = c.track
    Box(
        modifier
            .fillMaxWidth()
            .height(6.dp)
            .semantics(mergeDescendants = true) {
                progressBarRangeInfo = ProgressBarRangeInfo(progress.coerceIn(0f, 1f), 0f..1f)
            }
            .drawBehind {
                val r = CornerRadius(size.height / 2)
                drawRoundRect(track, cornerRadius = r)
                val w = size.width * animated
                if (w > 0f) {
                    drawRoundRect(brush, size = size.copy(width = w), cornerRadius = r)
                }
            },
    )
}

@Composable
internal fun formatBytes(bytes: Long): String = when {
    bytes < 1024 -> stringResource(R.string.size_bytes, bytes)
    bytes < 1024 * 1024 -> stringResource(R.string.size_kb, bytes / 1024)
    bytes < 1024L * 1024 * 1024 ->
        stringResource(R.string.size_mb, String.format(java.util.Locale.forLanguageTag("ru"), "%.1f", bytes / 1048576.0))
    else -> stringResource(R.string.size_gb, String.format(java.util.Locale.forLanguageTag("ru"), "%.2f", bytes / 1073741824.0))
}

/** Строка «название — значение» для сведений об устройстве и файле. */
@Composable
fun InfoRow(label: String, value: String, modifier: Modifier = Modifier) {
    val c = signumColors
    Row(
        modifier
            .fillMaxWidth()
            .padding(vertical = 6.dp)
            .semantics(mergeDescendants = true) {},
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, color = c.muted, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
        Spacer(Modifier.width(12.dp))
        Text(
            value,
            color = c.text,
            style = MaterialTheme.typography.bodyMedium,
            fontWeight = FontWeight.Medium,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            textAlign = TextAlign.End,
            modifier = Modifier.weight(1.4f, fill = false),
        )
    }
}

/**
 * Переключатель с подписью и необязательным пояснением.
 *
 * Вся строка — один переключатель (toggleable с ролью Switch), а сам Switch
 * не принимает нажатий: раньше и строка, и Switch были отдельными целями, и
 * TalkBack озвучивал одну настройку дважды.
 */
@Composable
fun ToggleRow(
    label: String,
    checked: Boolean,
    hint: String? = null,
    enabled: Boolean = true,
    onChange: (Boolean) -> Unit,
) {
    val c = signumColors
    val haptic = LocalHapticFeedback.current
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(RoundedCornerShape(10.dp))
            .toggleable(value = checked, enabled = enabled, role = Role.Switch) {
                haptic.performHapticFeedback(if (it) HapticFeedbackType.ToggleOn else HapticFeedbackType.ToggleOff)
                onChange(it)
            }
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f)) {
            Text(label, color = if (enabled) c.text else c.muted, style = MaterialTheme.typography.bodyLarge)
            if (!hint.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(hint, color = c.muted, style = MaterialTheme.typography.bodySmall)
            }
        }
        Spacer(Modifier.width(12.dp))
        Switch(
            checked = checked,
            onCheckedChange = null,
            enabled = enabled,
            colors = SwitchDefaults.colors(
                checkedTrackColor = c.brand,
                checkedThumbColor = c.onBrand,
                checkedBorderColor = c.brand,
                uncheckedTrackColor = c.track,
                uncheckedBorderColor = c.border,
                uncheckedThumbColor = c.muted,
            ),
        )
    }
}

/** Тонкая линия между строками внутри панели. */
@Composable
fun RowDivider(modifier: Modifier = Modifier) {
    Box(
        modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp)
            .height(1.dp)
            .background(signumColors.divider),
    )
}

/** Квадратная галочка выбора — видна в обеих темах. */
@Composable
fun CheckBox(checked: Boolean, modifier: Modifier = Modifier) {
    val c = signumColors
    val shape = RoundedCornerShape(6.dp)
    Box(
        modifier
            .size(22.dp)
            .clip(shape)
            .background(if (checked) c.brand else Color.Transparent)
            .border(1.5.dp, if (checked) c.brand else c.muted.copy(alpha = 0.6f), shape),
        contentAlignment = Alignment.Center,
    ) {
        if (checked) {
            Icon(Icons.Filled.Check, contentDescription = null, tint = c.onBrand, modifier = Modifier.size(15.dp))
        }
    }
}

data class PickerOption(val value: String, val label: String, val hint: String? = null)

/** Поле-триггер: выглядит как SignumField, но открывает PickerDialog. */
@Composable
fun SelectField(
    value: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    placeholder: String = stringResource(R.string.w_vyberite),
    enabled: Boolean = true,
    hint: String? = null,
) {
    val c = signumColors
    val shape = ControlShape
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 52.dp)
            .clip(shape)
            .background(c.inset)
            .border(1.dp, if (enabled) c.controlOutline else c.border, shape)
            .clickable(enabled = enabled, role = Role.DropdownList, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            value.ifBlank { placeholder },
            color = if (value.isBlank() || !enabled) c.muted else c.text,
            style = MaterialTheme.typography.bodyLarge,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        if (!hint.isNullOrBlank()) {
            Text(hint, color = c.muted, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(start = 8.dp))
        }
        Icon(
            Icons.Filled.ExpandMore,
            contentDescription = null,
            tint = c.muted,
            modifier = Modifier.padding(start = 8.dp).size(20.dp),
        )
    }
}

/**
 * Поверхность модального окна: один фон, рамка и радиус для всех окон.
 * Цвета берутся из темы — окно светлое в светлой теме и тёмное в тёмной.
 */
@Composable
fun DialogSurface(
    modifier: Modifier = Modifier,
    scroll: Boolean = false,
    content: @Composable androidx.compose.foundation.layout.ColumnScope.() -> Unit,
) {
    val c = signumColors
    val shape = RoundedCornerShape(28.dp)
    Column(
        modifier
            .fillMaxWidth()
            .shadow(if (c.isDark) 16.dp else 10.dp, shape, ambientColor = Color.Black.copy(0.3f), spotColor = Color.Black.copy(0.3f))
            .clip(shape)
            .background(c.dialog)
            .border(1.dp, c.border, shape)
            .then(if (scroll) Modifier.verticalScroll(rememberScrollState()) else Modifier)
            .padding(20.dp),
        content = content,
    )
}

@Composable
fun PickerDialog(
    title: String,
    options: List<PickerOption>,
    selected: String?,
    onPick: (String) -> Unit,
    onDismiss: () -> Unit,
    searchPlaceholder: String = stringResource(R.string.w_poisk),
) {
    val c = signumColors
    var query by remember { mutableStateOf("") }
    val filtered = remember(query, options) {
        val q = query.trim()
        val base = options.distinctBy { it.value }
        if (q.isBlank()) base
        else base.filter {
            it.label.contains(q, ignoreCase = true) || it.hint?.contains(q, ignoreCase = true) == true
        }
    }
    Dialog(onDismissRequest = onDismiss) {
        DialogSurface(Modifier.heightIn(max = 560.dp)) {
            Text(
                title,
                color = c.text,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() },
            )
            if (options.size > 8) {
                Spacer(Modifier.height(12.dp))
                SearchField(query, { query = it }, placeholder = searchPlaceholder)
            }
            Spacer(Modifier.height(12.dp))
            LazyColumn(
                Modifier
                    .weight(1f, fill = false)
                    .selectableGroup(),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                if (filtered.isEmpty()) {
                    item(key = "empty") {
                        Text(
                            stringResource(R.string.dev_nichego_ne_naydeno),
                            color = c.muted,
                            style = MaterialTheme.typography.bodyMedium,
                            modifier = Modifier.padding(vertical = 12.dp),
                        )
                    }
                }
                items(filtered, key = { it.value }) { option ->
                    val isSelected = option.value == selected
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .heightIn(min = 48.dp)
                            .clip(RoundedCornerShape(12.dp))
                            .background(if (isSelected) c.brand.copy(0.14f) else Color.Transparent)
                            .selectable(selected = isSelected, role = Role.RadioButton) { onPick(option.value) }
                            .padding(horizontal = 12.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                option.label,
                                color = if (isSelected) c.brandSoft else c.text,
                                style = MaterialTheme.typography.bodyLarge,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (!option.hint.isNullOrBlank()) {
                                Text(option.hint, color = c.muted, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                        if (isSelected) {
                            Icon(
                                Icons.Filled.Check,
                                contentDescription = null,
                                tint = c.brandSoft,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }
            }
            Spacer(Modifier.height(12.dp))
            SecondaryButton(stringResource(R.string.cat_zakryt), onClick = onDismiss, modifier = Modifier.fillMaxWidth())
        }
    }
}

/**
 * Простое окно подтверждения для необратимых действий.
 */
@Composable
fun ConfirmDialog(
    title: String,
    text: String,
    confirm: String,
    onConfirm: () -> Unit,
    onDismiss: () -> Unit,
    danger: Boolean = true,
) {
    val c = signumColors
    Dialog(onDismissRequest = onDismiss) {
        DialogSurface {
            Text(
                title,
                color = c.text,
                style = MaterialTheme.typography.titleLarge,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.height(8.dp))
            Text(text, color = c.muted, style = MaterialTheme.typography.bodyMedium)
            Spacer(Modifier.height(20.dp))
            if (danger) {
                DangerButton(confirm, onClick = onConfirm, modifier = Modifier.fillMaxWidth())
            } else {
                PrimaryButton(confirm, onClick = onConfirm, modifier = Modifier.fillMaxWidth())
            }
            Spacer(Modifier.height(8.dp))
            SecondaryButton(stringResource(R.string.acc_otmena), onClick = onDismiss, modifier = Modifier.fillMaxWidth())
        }
    }
}

/**
 * Строка статуса под формой. Объявляется TalkBack сама (live region): иначе
 * незрячий человек не узнавал, что вход не удался или код неверный.
 */
@Composable
fun StatusLine(text: String, error: Boolean = false) {
    if (text.isBlank()) return
    val c = signumColors
    val shape = ControlShape
    Row(
        Modifier
            .padding(top = 8.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(if (error) c.danger.copy(alpha = 0.1f) else c.inset)
            .border(1.dp, if (error) c.danger.copy(alpha = 0.35f) else c.border, shape)
            .semantics(mergeDescendants = true) {
                liveRegion = if (error) LiveRegionMode.Assertive else LiveRegionMode.Polite
            }
            .padding(horizontal = 12.dp, vertical = 10.dp),
        verticalAlignment = Alignment.Top,
    ) {
        if (error) {
            Icon(Icons.Outlined.ErrorOutline, contentDescription = null, tint = c.danger, modifier = Modifier.size(18.dp))
            Spacer(Modifier.width(8.dp))
        }
        Text(text, color = if (error) c.danger else c.muted, style = MaterialTheme.typography.bodyMedium)
    }
}

/**
 * Копирование текста в буфер обмена.
 *
 * Новый LocalClipboard работает через suspend-функцию, поэтому возвращаем
 * обычную лямбду, которая сама запускает запись в области экрана.
 */
@Composable
fun rememberCopyText(): (String) -> Unit {
    val clipboard = androidx.compose.ui.platform.LocalClipboard.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val haptic = LocalHapticFeedback.current
    val context = androidx.compose.ui.platform.LocalContext.current
    return remember(clipboard, scope, haptic, context) {
        { text: String ->
            haptic.performHapticFeedback(HapticFeedbackType.Confirm)
            // С Android 13 система сама показывает, что скопировано; на старых
            // версиях без подсказки было непонятно, сработало ли нажатие.
            if (android.os.Build.VERSION.SDK_INT < 33) {
                android.widget.Toast.makeText(context, context.getString(R.string.w_skopirovano), android.widget.Toast.LENGTH_SHORT).show()
            }
            scope.launch {
                suspendRunCatching {
                    clipboard.setClipEntry(
                        androidx.compose.ui.platform.ClipEntry(
                            android.content.ClipData.newPlainText("Signum", text),
                        ),
                    )
                }
            }
            Unit
        }
    }
}

/**
 * Строка-переход внутри панели: значок, заголовок, пояснение и стрелка.
 * Для «О приложении», ссылок и прочего, что открывает другой экран.
 */
@Composable
fun NavRow(
    icon: ImageVector,
    title: String,
    subtitle: String? = null,
    trailingIcon: ImageVector = Icons.AutoMirrored.Outlined.KeyboardArrowRight,
    onClick: () -> Unit,
) {
    val c = signumColors
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 56.dp)
            .clip(RoundedCornerShape(12.dp))
            .clickable(role = Role.Button, onClick = onClick)
            .padding(vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier
                .size(40.dp)
                .clip(RoundedCornerShape(12.dp))
                .background(c.brand.copy(alpha = 0.12f)),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, contentDescription = null, tint = c.brandSoft, modifier = Modifier.size(20.dp))
        }
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(title, color = c.text, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (!subtitle.isNullOrBlank()) {
                Spacer(Modifier.height(2.dp))
                Text(subtitle, color = c.muted, style = MaterialTheme.typography.bodySmall, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
        }
        Spacer(Modifier.width(8.dp))
        Icon(trailingIcon, contentDescription = null, tint = c.muted, modifier = Modifier.size(20.dp))
    }
}

/**
 * Поле настроек, которое держит текст у себя.
 *
 * Если отдавать полю значение прямо из StateFlow настроек, оно приходит
 * с опозданием на кадр: при быстром наборе буквы терялись, а курсор прыгал
 * в конец. Здесь набор идёт в локальное состояние, а наружу уходит копия.
 */
@Composable
fun SettingsTextField(
    value: String,
    onCommit: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    visual: VisualTransformation = VisualTransformation.None,
    keyboard: KeyboardOptions = KeyboardOptions.Default,
    filter: (String) -> String = { it },
) {
    var text by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(value) }
    // Что мы сами недавно отдали наружу. Запоздавшее эхо любого из этих
    // значений пропускаем, иначе оно стирало бы только что набранные буквы.
    val recent = remember { ArrayDeque<String>() }
    // Значение поменялось снаружи (сброс, другая учётка) — подхватываем.
    androidx.compose.runtime.LaunchedEffect(value) {
        if (value != text && value !in recent) {
            text = value
            recent.clear()
        }
    }
    SignumField(
        value = text,
        onValueChange = { raw ->
            val next = filter(raw)
            text = next
            recent.addLast(next)
            while (recent.size > 32) recent.removeFirst()
            onCommit(next)
        },
        modifier = modifier,
        placeholder = placeholder,
        label = label,
        visual = visual,
        keyboard = keyboard,
    )
}

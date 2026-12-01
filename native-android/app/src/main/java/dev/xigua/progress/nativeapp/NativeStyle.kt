package dev.xigua.progress.nativeapp

import androidx.compose.foundation.background
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AlertDialog as MaterialAlertDialog
import androidx.compose.material3.Button as MaterialButton
import androidx.compose.material3.Card as MaterialCard
import androidx.compose.material3.DropdownMenu as MaterialDropdownMenu
import androidx.compose.material3.DropdownMenuItem as MaterialDropdownMenuItem
import androidx.compose.material3.Icon as MaterialIcon
import androidx.compose.material3.IconButton as MaterialIconButton
import androidx.compose.material3.ListItem as MaterialListItem
import androidx.compose.material3.MaterialTheme as MaterialTheme
import androidx.compose.material3.OutlinedTextField as MaterialOutlinedTextField
import androidx.compose.material3.Text as MaterialText
import androidx.compose.material3.TextButton as MaterialTextButton
import androidx.compose.material3.darkColorScheme as MaterialDarkColorScheme
import androidx.compose.material3.lightColorScheme as MaterialLightColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import io.github.suqi8.coui.kmp.basic.Button as CouiButton
import io.github.suqi8.coui.kmp.basic.ButtonDefaults as CouiButtonDefaults
import io.github.suqi8.coui.kmp.basic.Card as CouiCard
import io.github.suqi8.coui.kmp.basic.CardListGroup
import io.github.suqi8.coui.kmp.basic.CardListGroupScope
import io.github.suqi8.coui.kmp.basic.BasicComponent
import io.github.suqi8.coui.kmp.basic.DropdownItem as CouiDropdownItem
import io.github.suqi8.coui.kmp.basic.Icon as CouiIcon
import io.github.suqi8.coui.kmp.basic.IconButton as CouiIconButton
import io.github.suqi8.coui.kmp.basic.Text as CouiText
import io.github.suqi8.coui.kmp.basic.TextButton as CouiTextButton
import io.github.suqi8.coui.kmp.basic.TextField as CouiTextField
import io.github.suqi8.coui.kmp.basic.TextFieldMode as CouiTextFieldMode
import io.github.suqi8.coui.kmp.layout.DialogButtonBar
import io.github.suqi8.coui.kmp.layout.DialogButtonBarAction
import io.github.suqi8.coui.kmp.preference.ArrowPreference
import io.github.suqi8.coui.kmp.preference.PreferenceCategory
import io.github.suqi8.coui.kmp.preference.WindowSpinnerPreference
import io.github.suqi8.coui.kmp.theme.COUITheme
import io.github.suqi8.coui.kmp.theme.darkColorScheme
import io.github.suqi8.coui.kmp.theme.lightColorScheme
import io.github.suqi8.coui.kmp.window.WindowDialog

internal enum class UiStyle(val label: String) { COUI("COUI"), Material3("Material 3") }
internal enum class Appearance(val label: String) { System("跟随系统"), Light("浅色"), Dark("深色") }

private val localStyle = staticCompositionLocalOf { UiStyle.COUI }
internal val isCoui: Boolean @Composable get() = localStyle.current == UiStyle.COUI
internal val pageColor: Color @Composable get() = if (isCoui) COUITheme.colorScheme.backgroundWithCard else MaterialTheme.colorScheme.surface
private val secondaryColor: Color @Composable get() =
    if (isCoui) COUITheme.colorScheme.labelSecondary else MaterialTheme.colorScheme.onSurfaceVariant
private val mainColor: Color @Composable get() =
    if (isCoui) COUITheme.colorScheme.labelPrimary else MaterialTheme.colorScheme.onSurface

@Composable
internal fun ProgressTheme(style: UiStyle, appearance: Appearance, content: @Composable (Boolean) -> Unit) {
    val dark = appearance == Appearance.Dark || appearance == Appearance.System && isSystemInDarkTheme()
    val deepBlue = Color(0xFF0878B8)
    val brightCyan = Color(0xFF66E3EF)
    CompositionLocalProvider(localStyle provides style) {
        if (style == UiStyle.COUI) {
            val colors = remember(dark) {
                if (dark) darkColorScheme(primary = brightCyan, onPrimary = Color(0xFF002A32))
                else lightColorScheme(primary = deepBlue, onPrimary = Color.White)
            }
            COUITheme(colors = colors) { content(dark) }
        } else {
            val colors = if (dark) MaterialDarkColorScheme(
                primary = brightCyan, onPrimary = Color(0xFF002F35), primaryContainer = Color(0xFF18454B),
                onPrimaryContainer = Color(0xFFC2F1F0),
            ) else MaterialLightColorScheme(
                primary = deepBlue, primaryContainer = Color(0xFFC2F1F0), onPrimaryContainer = Color(0xFF002F35),
                secondaryContainer = Color(0xFFD7EEEF), onSecondaryContainer = Color(0xFF14393D),
            )
            MaterialTheme(colorScheme = colors) { content(dark) }
        }
    }
}

internal enum class LabelSize { Body, Detail, Heading, Value }

@Composable
internal fun Label(text: String, modifier: Modifier = Modifier, size: LabelSize = LabelSize.Body, error: Boolean = false) {
    val color = when {
        error -> if (isCoui) COUITheme.colorScheme.error else MaterialTheme.colorScheme.error
        size == LabelSize.Detail -> secondaryColor
        else -> mainColor
    }
    if (isCoui) {
        val styles = COUITheme.textStyles
        CouiText(text, modifier, color = color, style = when (size) {
            LabelSize.Body -> styles.bodyXL
            LabelSize.Detail -> styles.bodyM
            LabelSize.Heading -> styles.headlineS
            LabelSize.Value -> styles.headlineL
        })
    } else {
        val styles = MaterialTheme.typography
        MaterialText(text, modifier, color = color, style = when (size) {
            LabelSize.Body -> styles.bodyLarge
            LabelSize.Detail -> styles.bodyMedium
            LabelSize.Heading -> styles.titleMedium
            LabelSize.Value -> styles.headlineSmall
        })
    }
}

@Composable
internal fun Action(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    prominent: Boolean = false,
    enabled: Boolean = true,
) {
    if (isCoui) {
        if (prominent) CouiButton(
            onClick = onClick, enabled = enabled, modifier = modifier,
            colors = CouiButtonDefaults.buttonColors(color = COUITheme.colorScheme.primary, contentColor = COUITheme.colorScheme.onPrimary),
        ) {
            CouiText(text, style = COUITheme.textStyles.buttonL)
        } else CouiTextButton(text, onClick, modifier = modifier, enabled = enabled)
    } else if (prominent) {
        MaterialButton(onClick, modifier = modifier, enabled = enabled) { MaterialText(text) }
    } else MaterialTextButton(onClick, modifier = modifier, enabled = enabled) { MaterialText(text) }
}

@Composable
internal fun IconAction(
    icon: ImageVector,
    description: String,
    modifier: Modifier = Modifier,
    prominent: Boolean = false,
    enabled: Boolean = true,
    size: Dp = 48.dp,
    onClick: () -> Unit,
) {
    val target = modifier.size(size).semantics { contentDescription = description }
    if (isCoui) {
        val colors = COUITheme.colorScheme
        CouiIconButton(
            onClick, modifier = target, enabled = enabled, minWidth = size, minHeight = size,
            cornerRadius = size / 2,
            backgroundColor = if (prominent && enabled) colors.primary else Color.Unspecified,
        ) {
            if (prominent && enabled) CouiIcon(icon, null, tint = colors.onPrimary)
            else CouiIcon(icon, null)
        }
    } else {
        val colors = MaterialTheme.colorScheme
        val shape = target.clip(CircleShape)
        val background = if (prominent && enabled) shape.background(colors.primary) else shape
        MaterialIconButton(onClick, modifier = background, enabled = enabled) {
            if (prominent && enabled) MaterialIcon(icon, null, tint = colors.onPrimary)
            else MaterialIcon(icon, null)
        }
    }
}

@Composable
internal fun Input(label: String, value: String, onChange: (String) -> Unit, type: KeyboardType = KeyboardType.Text, secret: Boolean = false) {
    val transformation = if (secret) PasswordVisualTransformation() else VisualTransformation.None
    if (isCoui) {
        CouiTextField(value, onChange, Modifier.fillMaxWidth(), backgroundMode = CouiTextFieldMode.Rectangle,
            label = label, useLabelAsPlaceholder = false, singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = type),
            visualTransformation = transformation)
    } else MaterialOutlinedTextField(value, onChange, Modifier.fillMaxWidth(), label = { MaterialText(label) },
        singleLine = true, keyboardOptions = KeyboardOptions(keyboardType = type), visualTransformation = transformation)
}

@Composable
internal fun Panel(modifier: Modifier = Modifier, content: @Composable ColumnScope.() -> Unit) {
    if (isCoui) CouiCard(modifier = modifier, content = content)
    else MaterialCard(modifier = modifier, content = content)
}

@Composable
internal fun RowAction(
    title: String,
    summary: String? = null,
    value: String? = null,
    enabled: Boolean = true,
    onClick: (() -> Unit)? = null,
) {
    if (isCoui) {
        val trailing: @Composable RowScope.() -> Unit = {
            if (value != null) CouiText(
                value, modifier = Modifier.weight(1f, fill = false), style = COUITheme.textStyles.bodyS,
                color = secondaryColor, maxLines = 1, overflow = TextOverflow.Ellipsis, textAlign = TextAlign.End,
            )
        }
        if (onClick != null) {
            ArrowPreference(title = title, summary = summary, endActions = trailing, onClick = onClick, enabled = enabled)
        } else BasicComponent(title = title, summary = summary, endActions = trailing)
    } else MaterialListItem(
        supportingContent = summary?.let { { MaterialText(it) } },
        trailingContent = value?.let { { MaterialText(it, maxLines = 1, overflow = TextOverflow.Ellipsis) } },
        modifier = if (onClick != null) Modifier.clickable(enabled = enabled, onClick = onClick) else Modifier,
    ) { MaterialText(title) }
}

@Composable
internal fun SelectRow(title: String, options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    if (isCoui) WindowSpinnerPreference(
        items = options.map { CouiDropdownItem(text = it) },
        selectedIndex = selected, title = title, onSelectedIndexChange = onSelect,
    ) else {
        var open by remember { mutableStateOf(false) }
        Box {
            MaterialListItem(
                supportingContent = { MaterialText(options[selected]) },
                trailingContent = { MaterialIcon(Icons.Default.KeyboardArrowDown, null) },
                modifier = Modifier.clickable { open = true },
            ) { MaterialText(title) }
            MaterialDropdownMenu(open, { open = false }) {
                options.forEachIndexed { index, item ->
                    MaterialDropdownMenuItem(
                        text = { MaterialText(item) },
                        onClick = { open = false; onSelect(index) },
                        modifier = Modifier.semantics { this.selected = index == selected },
                        trailingIcon = if (index == selected) ({ MaterialIcon(Icons.Default.Check, null) }) else null,
                    )
                }
            }
        }
    }
}

@Composable
internal fun SettingsGroup(title: String? = null, content: CardListGroupScope.() -> Unit) {
    Column {
        if (title != null) {
            if (isCoui) PreferenceCategory(title = title)
            else Label(title, modifier = Modifier.padding(start = 12.dp, top = 12.dp, bottom = 8.dp), size = LabelSize.Detail)
        }
        Panel(Modifier.fillMaxWidth()) { CardListGroup(content = content) }
    }
}

@Composable
internal fun Confirm(title: String, text: String, action: String, cancel: () -> Unit, confirm: () -> Unit) {
    if (isCoui) WindowDialog(show = true, title = title, summary = text, onDismissRequest = cancel, materialStroke = true) {
        val colors = COUITheme.colorScheme
        DialogButtonBar(
            negative = DialogButtonBarAction("取消", onClick = cancel),
            positive = DialogButtonBarAction(action, recommended = true, onClick = confirm),
            recommendedColors = CouiButtonDefaults.textButtonColors(color = colors.primary, textColor = colors.onPrimary),
        )
    } else MaterialAlertDialog(
        onDismissRequest = cancel, title = { MaterialText(title) }, text = { MaterialText(text) },
        confirmButton = { Action(action, confirm) }, dismissButton = { Action("取消", cancel) },
    )
}

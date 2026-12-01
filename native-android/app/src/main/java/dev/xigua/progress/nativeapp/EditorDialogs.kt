package dev.xigua.progress.nativeapp

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DatePicker
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TimeInput
import androidx.compose.material3.isInputValid
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.unit.dp
import io.github.suqi8.coui.kmp.basic.DatePicker as CouiDatePicker
import io.github.suqi8.coui.kmp.basic.DateValue
import io.github.suqi8.coui.kmp.basic.TabRowWithContour
import io.github.suqi8.coui.kmp.basic.TextField as CouiTextField
import io.github.suqi8.coui.kmp.basic.TextFieldMode
import io.github.suqi8.coui.kmp.basic.TimePicker as CouiTimePicker
import io.github.suqi8.coui.kmp.basic.TimeValue
import io.github.suqi8.coui.kmp.layout.DialogButtonBar
import io.github.suqi8.coui.kmp.layout.DialogButtonBarAction
import io.github.suqi8.coui.kmp.window.WindowDialog
import java.time.Instant
import java.time.LocalDate
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.ZoneOffset
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import java.time.temporal.ChronoUnit

private val editTimeFormat = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm")

internal fun formattedEditTime(value: String, zone: ZoneId): String =
    instant(value)?.atZone(zone)?.format(editTimeFormat).orEmpty()

@Composable
internal fun TextEditDialog(
    title: String,
    initial: String,
    keyboardType: KeyboardType,
    maxLength: Int,
    visible: Boolean,
    validate: (String) -> String?,
    close: () -> Unit,
    finished: () -> Unit,
    apply: (String) -> Unit,
) {
    var draft by rememberSaveable(stateSaver = TextFieldValue.Saver) {
        mutableStateOf(TextFieldValue(initial, selection = TextRange(0, initial.length)))
    }
    var submitted by rememberSaveable { mutableStateOf(false) }
    val error = validate(draft.text)
    val submit = {
        submitted = true
        if (error == null) apply(draft.text)
    }
    EditorModal(title, visible, "确定", submit, close, finished) {
        val focus = remember { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        LaunchedEffect(visible) {
            if (visible) {
                focus.requestFocus()
                keyboard?.show()
            } else keyboard?.hide()
        }
        val fieldModifier = Modifier.fillMaxWidth().focusRequester(focus)
        val update: (TextFieldValue) -> Unit = {
            if (it.text.length <= maxLength || it.text.length < draft.text.length) draft = it
        }
        val options = KeyboardOptions(keyboardType = keyboardType, imeAction = ImeAction.Done)
        val actions = KeyboardActions(onDone = { submit() })
        val hasError = submitted && error != null
        Column(Modifier.padding(horizontal = if (isCoui) 24.dp else 0.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (isCoui) {
                CouiTextField(
                    draft, update, fieldModifier, backgroundMode = TextFieldMode.Line, minHeight = 44.dp,
                    singleLine = true, showClearButton = true, isError = hasError,
                    keyboardOptions = options, keyboardActions = actions,
                )
                if (hasError) Label(checkNotNull(error), size = LabelSize.Detail, error = true)
            } else {
                OutlinedTextField(
                    draft, update, fieldModifier, singleLine = true, isError = hasError,
                    keyboardOptions = options, keyboardActions = actions,
                    supportingText = if (hasError) ({ Text(checkNotNull(error)) }) else null,
                    trailingIcon = if (draft.text.isNotEmpty()) ({ IconAction(Icons.Default.Close, "清除文本") { draft = TextFieldValue("") } }) else null,
                )
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun DateTimeEditDialog(
    title: String,
    original: String,
    zone: ZoneId,
    optional: Boolean,
    visible: Boolean,
    close: () -> Unit,
    finished: () -> Unit,
    apply: (String) -> Unit,
) {
    val existing = remember { instant(original)?.atZone(zone) }
    val initial = remember { (existing?.toLocalDateTime() ?: LocalDateTime.now(zone)).truncatedTo(ChronoUnit.MINUTES) }
    var selectedTab by rememberSaveable { mutableIntStateOf(0) }
    var date by rememberSaveable { mutableLongStateOf(initial.toLocalDate().toEpochDay()) }
    var hour by rememberSaveable { mutableIntStateOf(initial.hour) }
    var minute by rememberSaveable { mutableIntStateOf(initial.minute) }
    var submitted by rememberSaveable { mutableStateOf(false) }
    val is24Hour = DateFormat.is24HourFormat(LocalContext.current)
    val coui = isCoui
    val dateState = if (coui) null else rememberDatePickerState(
        initialSelectedDateMillis = initial.toLocalDate().atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        yearRange = minOf(1900, initial.year)..maxOf(2100, initial.year),
    )
    val timeState = if (coui) null else rememberTimePickerState(initial.hour, initial.minute, is24Hour)
    val selectedDay = if (coui) LocalDate.ofEpochDay(date) else dateState?.selectedDateMillis?.let {
        Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC).toLocalDate()
    }
    val local = selectedDay?.atTime(timeState?.hour ?: hour, timeState?.minute ?: minute)
    val issue = when {
        local == null -> "请选择日期。"
        timeState?.isInputValid == false -> "请输入有效时间。"
        (local != initial || existing == null) && zone.rules.getValidOffsets(local).isEmpty() ->
            "此时间因夏令时调整不存在，请选择其他时间。"
        else -> null
    }
    val submit = {
        submitted = true
        if (issue == null && local != null) {
            val instant = if (local == initial && existing != null) existing.toInstant()
            else ZonedDateTime.ofLocal(local, zone, existing?.offset).toInstant()
            apply(instant.toString())
        }
    }

    EditorModal(title, visible, "确定", submit, close, finished) {
        val tabs = listOf("日期", "时间")
        Column(
            Modifier.fillMaxWidth().padding(horizontal = if (coui) 16.dp else 0.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (coui) {
                TabRowWithContour(tabs, selectedTab, { selectedTab = it })
                if (selectedTab == 0 && selectedDay != null) {
                    CouiDatePicker(
                        DateValue(selectedDay.year, selectedDay.monthValue, selectedDay.dayOfMonth),
                        onValueChange = { date = LocalDate.of(it.year, it.month, it.day).toEpochDay() },
                        minDate = DateValue(minOf(1900, initial.year), 1, 1),
                        maxDate = DateValue(maxOf(2100, initial.year), 12, 31),
                        yearLabel = { "${it}年" }, monthLabel = { "${it}月" }, dayLabel = { "${it}日" },
                        yearColumnWidth = 72.dp, monthColumnWidth = 64.dp, dayColumnWidth = 60.dp,
                    )
                } else if (selectedTab == 1) {
                    CouiTimePicker(TimeValue(hour, minute), { hour = it.hour; minute = it.minute }, is24Hour = is24Hour)
                }
            } else {
                SingleChoiceSegmentedButtonRow {
                    tabs.forEachIndexed { index, name ->
                        SegmentedButton(
                            selected = index == selectedTab, onClick = { selectedTab = index },
                            shape = SegmentedButtonDefaults.itemShape(index, tabs.size),
                        ) { Text(name) }
                    }
                }
                if (selectedTab == 0 && dateState != null) DatePicker(dateState, title = null, headline = null)
                if (selectedTab == 1 && timeState != null) TimeInput(timeState)
            }
            if (issue == null) local?.let { Label(it.format(editTimeFormat), size = LabelSize.Detail) }
            if (submitted && issue != null) Label(issue, size = LabelSize.Detail, error = true)
            if (optional && existing != null) Action("清除时间", { apply("") })
        }
    }
}

@Composable
private fun EditorModal(
    title: String,
    visible: Boolean,
    positive: String,
    apply: () -> Unit,
    close: () -> Unit,
    finished: () -> Unit,
    content: @Composable () -> Unit,
) {
    if (isCoui) {
        WindowDialog(
            show = visible, title = title, onDismissRequest = close, onDismissFinished = finished,
            materialStroke = true, customContent = content,
        ) {
            DialogButtonBar(
                negative = DialogButtonBarAction("取消", onClick = close),
                positive = DialogButtonBarAction(positive, onClick = apply),
            )
        }
    } else if (visible) {
        AlertDialog(onDismissRequest = close, title = { Text(title) }, text = content,
            confirmButton = { Action(positive, apply) }, dismissButton = { Action("取消", close) })
    } else {
        LaunchedEffect(Unit) { finished() }
    }
}

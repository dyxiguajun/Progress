package dev.xigua.progress.nativeapp

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import java.time.ZoneId

private val renderers = linkedMapOf("bar" to "进度条", "ring" to "圆环", "number" to "数值", "fill" to "填充")

private enum class Field(val title: String) {
    Name("卡片名称"), Current("当前值"), Target("目标值"), Unit("单位"),
    Start("开始时间"), End("结束时间"), Reset("重置时间");

    val isTime get() = this == Start || this == End || this == Reset
    val keyboardType get() = if (this == Current || this == Target) KeyboardType.Decimal else KeyboardType.Text

    fun title(preset: Preset): String = when {
        this == Current && preset == Preset.Quota -> "剩余额度"
        this == Target && preset == Preset.Quota -> "总额度"
        else -> title
    }

    fun validate(value: String): String? = when (this) {
        Name -> if (value.isBlank()) "请输入卡片名称。" else null
        Current -> if (value.toNumber()?.let { it >= 0 } != true) "请输入非负数。" else null
        Target -> if (value.toNumber()?.let { it >= 0.000001 } != true) "目标值至少为 0.000001。" else null
        else -> null
    }
}

@Composable
internal fun CardEditor(
    preset: Preset,
    existing: CardEntry?,
    modifier: Modifier,
    busy: Boolean,
    onSave: (CardDraft) -> Unit,
    onDelete: (() -> Unit)?,
) {
    val config = existing?.config
    var name by rememberSaveable { mutableStateOf(existing?.title ?: preset.title) }
    var current by rememberSaveable { mutableStateOf(config?.optString("value") ?: if (preset == Preset.Quota) "37" else "0") }
    var target by rememberSaveable { mutableStateOf(config?.optString("max") ?: "100") }
    var unit by rememberSaveable { mutableStateOf(config?.optString("unit") ?: "%") }
    var meaning by rememberSaveable { mutableStateOf(config?.optString("meaning") ?: "completed") }
    var start by rememberSaveable { mutableStateOf(config?.optString("start").orEmpty()) }
    var end by rememberSaveable { mutableStateOf(config?.optString("end").orEmpty()) }
    var reset by rememberSaveable { mutableStateOf(config?.optString("reset").orEmpty()) }
    var renderer by rememberSaveable { mutableStateOf(existing?.renderer ?: preset.initialRenderer) }
    var submitted by rememberSaveable { mutableStateOf(false) }
    var activeField by rememberSaveable { mutableStateOf<Field?>(null) }
    var closingField by remember { mutableStateOf<Field?>(null) }
    val shownField = activeField ?: closingField
    val zone = ZoneId.systemDefault()
    val startAt = instant(start)
    val endAt = instant(end)
    val availableRenderers = if (preset == Preset.Countdown && startAt == null) listOf("number") else renderers.keys.toList()
    val selectedRenderer = renderer.takeIf { it in availableRenderers } ?: availableRenderers.first()
    val problem = when {
        Field.Name.validate(name) != null -> Field.Name to "请输入卡片名称。"
        preset == Preset.DateRange && startAt == null -> Field.Start to "请选择开始时间。"
        preset.isTime && endAt == null -> Field.End to "请选择结束时间。"
        preset.isTime && startAt != null && endAt != null && startAt >= endAt ->
            Field.End to "结束时间必须晚于开始时间。"
        !preset.isTime && Field.Current.validate(current) != null -> Field.Current to "请输入非负的当前值。"
        !preset.isTime && Field.Target.validate(target) != null -> Field.Target to "目标值至少为 0.000001。"
        else -> null
    }
    fun fieldValue(field: Field) = when (field) {
        Field.Name -> name
        Field.Current -> current
        Field.Target -> target
        Field.Unit -> unit
        Field.Start -> start
        Field.End -> end
        Field.Reset -> reset
    }
    val fieldRow: @Composable (Field) -> Unit = { field ->
        val raw = fieldValue(field)
        val value = if (field.isTime) formattedEditTime(raw, zone) else raw
        val optional = field == Field.Reset || (field == Field.Start && preset == Preset.Countdown)
        RowAction(
            title = field.title(preset),
            summary = problem?.second?.takeIf { submitted && problem.first == field },
            value = value.ifBlank { if (optional || field == Field.Unit) "未设置" else "请选择" },
            enabled = !busy && shownField == null,
        ) {
            activeField = field
        }
    }

    Column(
        modifier.fillMaxSize().imePadding().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        if (existing?.shared == true) Label("数值设置会应用到使用该组件实例的卡片。", size = LabelSize.Detail)
        SettingsGroup {
            item("name") { fieldRow(Field.Name) }
        }
        if (preset.isTime) {
            SettingsGroup("时间") {
                item("start") { fieldRow(Field.Start) }
                item("end") { fieldRow(Field.End) }
            }
        } else {
            SettingsGroup(if (preset == Preset.Quota) "额度" else "进度") {
                item("value") { fieldRow(Field.Current) }
                item("target") { fieldRow(Field.Target) }
                item("unit") { fieldRow(Field.Unit) }
                if (preset == Preset.Quota) item("reset") { fieldRow(Field.Reset) }
                else item("meaning") {
                    SelectRow("数值含义", meanings.values.toList(), meanings.keys.indexOf(meaning).coerceAtLeast(0)) {
                        meaning = meanings.keys.elementAt(it)
                    }
                }
            }
        }
        SettingsGroup {
            item("renderer") {
                if (availableRenderers.size == 1) RowAction("卡片显示", value = renderers.getValue(selectedRenderer))
                else SelectRow("卡片显示", availableRenderers.map { renderers.getValue(it) }, availableRenderers.indexOf(selectedRenderer)) {
                    renderer = availableRenderers[it]
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(top = 4.dp), horizontalArrangement = Arrangement.End) {
            Action("保存卡片", onClick = {
                submitted = true
                if (problem == null) {
                    val updated = if (preset.isTime) json("start" to start, "end" to end)
                    else json("value" to checkNotNull(current.toNumber()), "max" to checkNotNull(target.toNumber()), "unit" to unit).apply {
                        if (preset == Preset.Quota) put("reset", reset)
                        else put("meaning", meaning.takeIf { it in meanings } ?: "completed")
                    }
                    onSave(CardDraft(name.trim(), updated, selectedRenderer))
                }
            }, prominent = true, enabled = !busy && shownField == null)
        }
        if (onDelete != null) Action("删除卡片", onDelete, enabled = !busy && shownField == null)
    }

    shownField?.let { field ->
        key(field) {
            val dialogVisible = activeField == field
            val close = {
                if (activeField == field) {
                    closingField = field
                    activeField = null
                }
            }
            val finished = { closingField = null }
            val apply: (String) -> Unit = { updated ->
                when (field) {
                    Field.Name -> name = updated
                    Field.Current -> current = updated
                    Field.Target -> target = updated
                    Field.Unit -> unit = updated
                    Field.Start -> start = updated
                    Field.End -> end = updated
                    Field.Reset -> reset = updated
                }
                close()
            }
            if (field.isTime) {
                val optional = field == Field.Reset || (field == Field.Start && preset == Preset.Countdown)
                DateTimeEditDialog(
                    field.title(preset), fieldValue(field), zone, optional, dialogVisible,
                    close, finished, apply,
                )
            } else {
                val maxLength = when (field) { Field.Name -> 120; Field.Unit -> 20; else -> 24 }
                TextEditDialog(field.title(preset), fieldValue(field), field.keyboardType, maxLength,
                    dialogVisible, field::validate, close, finished, apply)
            }
        }
    }
}

private fun String.toNumber(): Double? = trim().replace(',', '.').toDoubleOrNull()?.takeIf(Double::isFinite)

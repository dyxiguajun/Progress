package dev.xigua.progress.nativeapp

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.border
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.CircularProgressIndicator as MaterialRing
import androidx.compose.material3.LinearProgressIndicator as MaterialLine
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import io.github.suqi8.coui.kmp.basic.CircularProgressIndicator as CouiRing
import io.github.suqi8.coui.kmp.basic.LinearProgressIndicator as CouiLine
import io.github.suqi8.coui.kmp.theme.COUITheme
import kotlinx.coroutines.delay
import java.time.Instant

@Composable
internal fun WorkspaceScreen(
    workspace: Workspace,
    folder: Folder,
    onFolder: (String) -> Unit,
    search: Boolean,
    query: String,
    modifier: Modifier,
    focusedCardId: String?,
    onFocusFinished: (String) -> Unit,
    onPickResult: (CardEntry) -> Unit,
    onAdd: () -> Unit,
    onEdit: (CardEntry) -> Unit,
) {
    var now by remember { mutableStateOf(Instant.now()) }
    LaunchedEffect(Unit) {
        while (true) {
            delay(15_000)
            now = Instant.now()
        }
    }

    val folderGrid = rememberLazyGridState()
    val searchGrid = rememberLazyGridState()
    val cards = remember(workspace, folder, search, query) {
        val needle = query.trim()
        if (search) workspace.entries.filter { entry ->
            entry.title.contains(needle, ignoreCase = true) || entry.instance.optString("name").contains(needle, ignoreCase = true)
        } else workspace.inFolder(folder.id)
    }
    LaunchedEffect(search, query) {
        if (search) searchGrid.scrollToItem(0)
    }
    LaunchedEffect(search, folder.id, focusedCardId) {
        if (!search && focusedCardId != null) {
            val index = cards.indexOfFirst { it.id == focusedCardId }
            if (index >= 0) folderGrid.scrollToItem(index + 1)
            delay(1_400)
            onFocusFinished(focusedCardId)
        }
    }
    LazyVerticalGrid(
        columns = GridCells.Adaptive(160.dp),
        modifier = modifier.fillMaxWidth().imePadding(),
        state = if (search) searchGrid else folderGrid,
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (!search) item(span = { GridItemSpan(maxLineSpan) }) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                if (workspace.folders.size > 1) {
                    Panel {
                        SelectRow("文件夹", workspace.folders.map { it.name }, workspace.folders.indexOf(folder)) {
                            onFolder(workspace.folders[it].id)
                        }
                    }
                } else Label(folder.name, Modifier.padding(horizontal = 4.dp), size = LabelSize.Detail)
            }
        }
        if (cards.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(Modifier.padding(horizontal = 4.dp, vertical = 22.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Label(when {
                        !search -> "暂无卡片"
                        query.isBlank() -> "没有可搜索的卡片"
                        else -> "没有匹配的卡片"
                    }, size = LabelSize.Heading)
                    if (!search) Action("添加卡片", onAdd, prominent = true)
                }
            }
        }
        items(cards, key = { it.id }) { card ->
            val edit = card.preset?.let { { onEdit(card) } }
            ProgressCard(
                card, now,
                highlighted = !search && card.id == focusedCardId,
                onActivate = if (search) ({ onPickResult(card) }) else edit,
                onEdit = if (search) null else edit,
            )
        }
    }
}

@Composable
private fun ProgressCard(
    entry: CardEntry, now: Instant, highlighted: Boolean, onActivate: (() -> Unit)?, onEdit: (() -> Unit)?,
) {
    val reading = remember(entry, now) { entry.reading(now) }
    val click = if (onActivate == null) Modifier else Modifier.combinedClickable(
        onClick = onActivate, onLongClick = onEdit, onLongClickLabel = onEdit?.let { "编辑卡片" },
    )
    val primary = if (isCoui) COUITheme.colorScheme.primary else MaterialTheme.colorScheme.primary
    val highlight by animateColorAsState(
        targetValue = if (highlighted) primary else Color.Transparent, animationSpec = tween(220), label = "搜索结果高亮",
    )
    Panel(Modifier.fillMaxWidth().border(2.dp, highlight, RoundedCornerShape(if (isCoui) 24.dp else 12.dp))) {
        Column(click.fillMaxWidth().heightIn(min = 132.dp).padding(start = 14.dp, end = 10.dp, top = 8.dp, bottom = 14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(Modifier.fillMaxWidth().heightIn(min = 40.dp), verticalAlignment = Alignment.CenterVertically) {
                Label(entry.title, Modifier.weight(1f), size = LabelSize.Heading)
                if (onEdit != null) IconAction(Icons.Default.MoreVert, "编辑 ${entry.title}", onClick = onEdit)
            }
            Label(reading.value, size = if (reading.fraction != null) LabelSize.Value else LabelSize.Body)
            reading.detail?.let { Label(it, size = LabelSize.Detail) }
            reading.fraction?.let { progress ->
                when (entry.renderer) {
                    "ring" -> if (isCoui) CouiRing(progress = progress, size = 38.dp, strokeWidth = 4.dp)
                        else MaterialRing(progress = { progress }, modifier = Modifier.size(38.dp), strokeWidth = 4.dp)
                    "bar" -> if (isCoui) CouiLine(Modifier.fillMaxWidth().padding(top = 4.dp), progress = progress)
                        else MaterialLine(progress = { progress }, modifier = Modifier.fillMaxWidth().padding(top = 4.dp))
                    "fill" -> FillProgress(progress, entry.card.optString("fillDirection") == "left-right")
                }
            }
        }
    }
}

@Composable
private fun FillProgress(progress: Float, horizontal: Boolean) {
    val primary = if (isCoui) COUITheme.colorScheme.primary else MaterialTheme.colorScheme.primary
    Canvas(Modifier.fillMaxWidth().height(28.dp).semantics { progressBarRangeInfo = ProgressBarRangeInfo(progress, 0f..1f) }) {
        drawRect(primary.copy(alpha = 0.14f))
        if (horizontal) drawRect(primary, size = Size(size.width * progress, size.height))
        else drawRect(primary, topLeft = Offset(0f, size.height * (1 - progress)), size = Size(size.width, size.height * progress))
    }
}

@Composable
internal fun LoadingLine() {
    if (isCoui) CouiLine(Modifier.fillMaxWidth()) else MaterialLine(Modifier.fillMaxWidth())
}

@Composable
internal fun LibraryScreen(modifier: Modifier, enabled: Boolean, onAdd: (Preset) -> Unit) {
    LazyColumn(
        modifier.fillMaxWidth(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        item {
            SettingsGroup("手动记录") {
                item { RowAction(Preset.Manual.title, Preset.Manual.description, enabled = enabled) { onAdd(Preset.Manual) } }
                item { RowAction(Preset.Quota.title, Preset.Quota.description, enabled = enabled) { onAdd(Preset.Quota) } }
            }
        }
        item {
            SettingsGroup("时间") {
                item { RowAction(Preset.Countdown.title, Preset.Countdown.description, enabled = enabled) { onAdd(Preset.Countdown) } }
                item { RowAction(Preset.DateRange.title, Preset.DateRange.description, enabled = enabled) { onAdd(Preset.DateRange) } }
            }
        }
    }
}

package dev.xigua.progress.nativeapp

import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar as MaterialTopBar
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.hideFromAccessibility
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import io.github.suqi8.coui.kmp.basic.ToolbarFloatingSearchBar
import io.github.suqi8.coui.kmp.basic.ToolbarSearchAnchor
import io.github.suqi8.coui.kmp.basic.TopAppBar as CouiTopBar
import io.github.suqi8.coui.kmp.basic.TopAppBarSearchBar
import io.github.suqi8.coui.kmp.basic.ScrollBehavior
import io.github.suqi8.coui.kmp.basic.rememberToolbarSearchState
import io.github.suqi8.coui.kmp.basic.toolbarSearchEntry
import io.github.suqi8.coui.kmp.basic.toolbarSearchItem
import io.github.suqi8.coui.kmp.theme.COUITheme
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WorkspaceToolbar(
    search: Boolean,
    query: String,
    onQuery: (String) -> Unit,
    onSearchChange: (Boolean) -> Unit,
    onAdd: () -> Unit,
    enabled: Boolean,
    scrollBehavior: ScrollBehavior?,
) {
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    fun closeSearch() {
        keyboard?.hide()
        focusManager.clearFocus()
        onSearchChange(false)
    }

    if (isCoui) {
        val state = rememberToolbarSearchState(search)
        val changeFromBar by rememberUpdatedState(onSearchChange)
        LaunchedEffect(search, state) {
            if (search) state.expand() else state.collapse()
        }
        LaunchedEffect(state) {
            snapshotFlow { state.expanded }.distinctUntilChanged().drop(1).collect { expanded ->
                changeFromBar(expanded)
            }
        }
        ToolbarSearchAnchor(state) {
            val colors = COUITheme.colorScheme
            CouiTopBar(
                "进度", color = pageColor, titleColor = colors.labelPrimary.copy(alpha = state.toolbarTitleAlpha),
                scrollBehavior = scrollBehavior, showDivider = false,
                actions = {
                    IconAction(
                        Icons.Default.Search, "搜索卡片",
                        modifier = Modifier.toolbarSearchEntry(state).hideWhile(search),
                        enabled = enabled && !search,
                    ) { onSearchChange(true) }
                    IconAction(
                        Icons.Default.Add, "添加卡片",
                        modifier = Modifier.toolbarSearchItem(state).hideWhile(search),
                        prominent = true, enabled = enabled && !search, onClick = onAdd,
                    )
                },
            )
            ToolbarFloatingSearchBar(
                state = state,
                modifier = Modifier.windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal)),
            ) {
                TopAppBarSearchBar(
                    query = query, onQueryChange = onQuery, expanded = search,
                    onExpandedChange = { expanded -> if (expanded) onSearchChange(true) else closeSearch() },
                    cancelText = "取消", label = "搜索卡片", onSearch = { keyboard?.hide(); focusManager.clearFocus() },
                )
            }
        }
    } else {
        Crossfade(targetState = search, animationSpec = tween(190), label = "搜索栏") { expanded ->
            if (expanded) {
                val requester = remember { FocusRequester() }
                LaunchedEffect(Unit) { requester.requestFocus(); keyboard?.show() }
                Row(
                    Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                        .padding(horizontal = 12.dp, vertical = 6.dp).hideWhile(!search),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    OutlinedTextField(
                        value = query, onValueChange = onQuery,
                        modifier = Modifier.weight(1f).focusRequester(requester),
                        placeholder = { Text("搜索卡片") }, singleLine = true, shape = CircleShape,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                        keyboardActions = KeyboardActions(onSearch = { keyboard?.hide(); focusManager.clearFocus() }),
                        trailingIcon = if (query.isNotEmpty()) ({ IconAction(Icons.Default.Close, "清空搜索") { onQuery("") } }) else null,
                    )
                    Action("取消", ::closeSearch)
                }
            } else {
                MaterialTopBar(
                    title = { Text("进度") },
                    modifier = Modifier.hideWhile(search),
                    actions = {
                        IconAction(Icons.Default.Search, "搜索卡片", enabled = enabled) { onSearchChange(true) }
                        IconAction(Icons.Default.Add, "添加卡片", prominent = true, enabled = enabled, onClick = onAdd)
                    },
                )
            }
        }
    }
}

private fun Modifier.hideWhile(hidden: Boolean) = if (hidden) semantics { hideFromAccessibility() } else this

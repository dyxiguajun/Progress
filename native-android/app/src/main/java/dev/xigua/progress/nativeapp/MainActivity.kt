package dev.xigua.progress.nativeapp

import android.content.Context
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon as MaterialIcon
import androidx.compose.material3.NavigationBar as MaterialNav
import androidx.compose.material3.NavigationBarItem as MaterialNavItem
import androidx.compose.material3.Scaffold as MaterialScaffold
import androidx.compose.material3.Text as MaterialText
import androidx.compose.material3.TopAppBar as MaterialTopBar
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.core.content.edit
import androidx.core.view.WindowCompat
import io.github.suqi8.coui.kmp.basic.COUIScrollBehavior
import io.github.suqi8.coui.kmp.basic.FloatingNavigationBar
import io.github.suqi8.coui.kmp.basic.FloatingNavigationBarDefaults
import io.github.suqi8.coui.kmp.basic.ScrollBehavior
import io.github.suqi8.coui.kmp.basic.FloatingNavigationBarItem
import io.github.suqi8.coui.kmp.basic.Scaffold as CouiScaffold
import io.github.suqi8.coui.kmp.basic.SmallTopAppBar as CouiSmallTopBar
import io.github.suqi8.coui.kmp.basic.TopAppBar as CouiTopBar
import io.github.suqi8.coui.kmp.theme.COUITheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            ProgressApp { dark ->
                SideEffect {
                    WindowCompat.getInsetsController(window, window.decorView).apply {
                        isAppearanceLightStatusBars = !dark
                        isAppearanceLightNavigationBars = !dark
                    }
                }
            }
        }
    }
}

private enum class Page(val title: String) {
    Workspace("进度"), Library("组件"), Settings("设置"), Editor(""), Server("服务器备份");
}

@Composable
private fun ProgressApp(systemBars: @Composable (Boolean) -> Unit) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("preferences", Context.MODE_PRIVATE) }
    val files = remember { WorkspaceFiles(context.applicationContext) }
    val scope = rememberCoroutineScope()
    val keyboard = LocalSoftwareKeyboardController.current
    val focusManager = LocalFocusManager.current
    val pageState = rememberSaveableStateHolder()
    var workspace by remember { mutableStateOf<Workspace?>(null) }
    var style by remember { mutableStateOf(UiStyle.entries.find { it.name == prefs.getString("style", "") } ?: UiStyle.COUI) }
    var appearance by remember { mutableStateOf(Appearance.entries.find { it.name == prefs.getString("appearance", "") } ?: Appearance.System) }
    var address by remember { mutableStateOf(prefs.getString("origin", "").orEmpty()) }
    var tab by rememberSaveable { mutableStateOf(Page.Workspace) }
    var page by rememberSaveable { mutableStateOf(Page.Workspace) }
    var folderId by rememberSaveable { mutableStateOf("") }
    var preset by rememberSaveable { mutableStateOf<Preset?>(null) }
    var editId by rememberSaveable { mutableStateOf<String?>(null) }
    var editorSession by rememberSaveable { mutableIntStateOf(0) }
    var search by rememberSaveable { mutableStateOf(false) }
    var query by rememberSaveable { mutableStateOf("") }
    var focusedCardId by remember { mutableStateOf<String?>(null) }
    var pendingRestore by remember { mutableStateOf<Workspace?>(null) }
    var deleteCard by remember { mutableStateOf<CardEntry?>(null) }
    var failure by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }

    fun runIo(work: suspend () -> Unit) {
        if (busy) return
        failure = null
        notice = null
        busy = true
        scope.launch {
            try {
                work()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                failure = workspaceError(error)
            } finally {
                busy = false
            }
        }
    }
    fun open(next: Page) {
        notice = null
        failure = null
        page = next
    }
    fun openEditor(component: Preset, existingId: String? = null) {
        preset = component
        editId = existingId
        editorSession++
        open(Page.Editor)
    }
    fun updateSearch(expanded: Boolean) {
        if (search == expanded) return
        search = expanded
        if (!expanded) {
            keyboard?.hide()
            focusManager.clearFocus()
            query = ""
        }
    }
    fun selectTab(next: Page) {
        if (next != Page.Workspace) updateSearch(false)
        tab = next
        open(next)
    }
    fun persist(next: Workspace, after: () -> Unit = {}) {
        runIo {
            withContext(Dispatchers.IO) { files.save(next) }
            workspace = next
            after()
        }
    }

    LaunchedEffect(files) { runIo { workspace = withContext(Dispatchers.IO) { files.load() } } }

    val importer = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) runIo { pendingRestore = withContext(Dispatchers.IO) { files.import(uri) } }
    }
    val exporter = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri ->
        val current = workspace
        if (uri != null && current != null) runIo {
            withContext(Dispatchers.IO) { files.export(uri, current) }
            notice = "已导出工作区"
        }
    }

    BackHandler(page != Page.Workspace || search) {
        when {
            busy -> Unit
            page == Page.Editor || page == Page.Server -> open(tab)
            search && page == Page.Workspace -> updateSearch(false)
            else -> selectTab(Page.Workspace)
        }
    }

    ProgressTheme(style, appearance) { dark ->
        systemBars(dark)
        val workspaceNow = workspace
        val selectedFolder = workspaceNow?.folders?.find { it.id == folderId } ?: workspaceNow?.folders?.firstOrNull()
        val editing = workspaceNow?.entries?.find { it.id == editId }
        val editorPreset = preset
        val pageTitle = if (page == Page.Editor) {
            if (editId == null) editorPreset?.title.orEmpty() else "编辑卡片"
        } else page.title
        val subpage = page == Page.Editor || page == Page.Server
        val workspacePage = page == Page.Workspace
        val useSearch = workspacePage && search
        val scrollBehavior = if (isCoui && !subpage) {
            key(page) { COUIScrollBehavior(canScroll = { !useSearch }) }
        } else null
        ProgressScaffold(
            title = pageTitle, current = tab, subpage = subpage, showNavigation = !useSearch,
            onTab = { if (!busy) selectTab(it) }, onBack = { if (!busy) open(tab) },
            scrollBehavior = scrollBehavior,
            workspaceToolbar = if (workspacePage) ({
                WorkspaceToolbar(search, query, { query = it.take(160) }, ::updateSearch,
                    onAdd = { selectTab(Page.Library) }, enabled = workspaceNow != null && !busy, scrollBehavior = scrollBehavior)
            }) else null,
        ) { padding ->
            val nestedScroll = if (scrollBehavior != null) Modifier.nestedScroll(scrollBehavior.nestedScrollConnection) else Modifier
            Column(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding).then(nestedScroll)) {
                if (busy) LoadingLine()
                (failure ?: notice)?.let {
                    Label(it, Modifier.padding(horizontal = 16.dp, vertical = 8.dp), error = failure != null)
                }
                Crossfade(targetState = page, modifier = Modifier.weight(1f), animationSpec = tween(185), label = "页面切换") { shown ->
                    Column(Modifier.fillMaxSize()) {
                        when (shown) {
                            Page.Workspace -> if (workspaceNow != null && selectedFolder != null) {
                                pageState.SaveableStateProvider(Page.Workspace) {
                                    WorkspaceScreen(
                                        workspaceNow, selectedFolder, { folderId = it }, search, query, Modifier.weight(1f),
                                        focusedCardId = focusedCardId,
                                        onFocusFinished = { if (focusedCardId == it) focusedCardId = null },
                                        onPickResult = { card ->
                                            folderId = card.card.optString("folderId", workspaceNow.folders.first().id)
                                            focusedCardId = card.id
                                            updateSearch(false)
                                        },
                                        onAdd = { if (!busy && page == Page.Workspace) selectTab(Page.Library) },
                                        onEdit = { entry -> if (!busy && page == Page.Workspace) {
                                            keyboard?.hide()
                                            focusManager.clearFocus()
                                            entry.preset?.let { openEditor(it, entry.id) }
                                        } },
                                    )
                                }
                            } else if (!busy) {
                                Action("重新读取工作区", { runIo { workspace = withContext(Dispatchers.IO) { files.load() } } },
                                    modifier = Modifier.padding(16.dp))
                            }
                            Page.Library -> LibraryScreen(Modifier.weight(1f), page == Page.Library && workspaceNow != null && !busy) {
                                openEditor(it)
                            }
                            Page.Settings -> Column(
                                Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp),
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                SettingsGroup("外观") {
                                    item("style") {
                                        SelectRow("界面风格", UiStyle.entries.map { it.label }, style.ordinal) {
                                            style = UiStyle.entries[it]
                                            prefs.edit { putString("style", style.name) }
                                        }
                                    }
                                    item("appearance") {
                                        SelectRow("配色模式", Appearance.entries.map { it.label }, appearance.ordinal) {
                                            appearance = Appearance.entries[it]
                                            prefs.edit { putString("appearance", appearance.name) }
                                        }
                                    }
                                }
                                SettingsGroup("数据") {
                                    item("import") {
                                        RowAction("导入工作区", enabled = !busy) { importer.launch(arrayOf("*/*")) }
                                    }
                                    if (workspaceNow != null) item("export") {
                                        RowAction("导出工作区", enabled = !busy) { exporter.launch("workspace.progress") }
                                    }
                                    item("server") {
                                        RowAction("服务器备份", value = address.ifBlank { "未配置" }, enabled = !busy) { open(Page.Server) }
                                    }
                                }
                            }
                            Page.Editor -> if (workspaceNow != null && selectedFolder != null && editorPreset != null &&
                                (editId == null || editing != null)) {
                                key(editorSession) {
                                    CardEditor(editorPreset, editing, Modifier.weight(1f), busy || page != Page.Editor, onSave = { draft ->
                                        val cardId = editing?.id
                                        runIo {
                                            val next = withContext(Dispatchers.IO) {
                                                workspaceNow.save(editorPreset, selectedFolder.id, draft, cardId).also(files::save)
                                            }
                                            workspace = next
                                            selectTab(Page.Workspace)
                                        }
                                    }, onDelete = editing?.let { { deleteCard = it } })
                                }
                            }
                            Page.Server -> ServerScreen(
                                address, workspaceNow, busy, Modifier.weight(1f), runIo = ::runIo,
                                updateAddress = { saved -> address = saved; prefs.edit { putString("origin", saved) } },
                                inform = { notice = it }, restore = { pendingRestore = it },
                            )
                        }
                    }
                }
            }
        }

        pendingRestore?.let { imported ->
            Confirm("恢复工作区", "用「${imported.name}」的 ${imported.entries.size} 张卡片替换本机工作区？",
                "恢复", { pendingRestore = null }) {
                pendingRestore = null
                persist(imported) {
                    folderId = ""
                    search = false
                    query = ""
                    selectTab(Page.Workspace)
                    notice = "已恢复工作区"
                }
            }
        }
        deleteCard?.let { entry ->
            Confirm("删除卡片", "删除「${entry.title}」？", "删除", { deleteCard = null }) {
                deleteCard = null
                runIo {
                    val next = withContext(Dispatchers.IO) { checkNotNull(workspaceNow).delete(entry.id).also(files::save) }
                    workspace = next
                    selectTab(Page.Workspace)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ProgressScaffold(
    title: String,
    current: Page,
    subpage: Boolean,
    showNavigation: Boolean,
    onTab: (Page) -> Unit,
    onBack: () -> Unit,
    scrollBehavior: ScrollBehavior?,
    workspaceToolbar: (@Composable () -> Unit)?,
    content: @Composable (PaddingValues) -> Unit,
) {
    val tabs: List<Pair<Page, ImageVector>> = listOf(
        Page.Workspace to Icons.Default.Home, Page.Library to Icons.AutoMirrored.Filled.List, Page.Settings to Icons.Default.Settings,
    )
    val back: @Composable () -> Unit = {
        if (subpage) IconAction(Icons.AutoMirrored.Filled.ArrowBack, "返回", size = if (isCoui) 40.dp else 48.dp, onClick = onBack)
    }
    if (isCoui) {
        CouiScaffold(
            containerColor = pageColor,
            topBar = {
                if (workspaceToolbar != null) workspaceToolbar()
                else if (subpage) CouiSmallTopBar(title, color = pageColor, navigationIcon = back, showDivider = false)
                else CouiTopBar(title, color = pageColor, scrollBehavior = scrollBehavior, showDivider = false)
            },
            bottomBar = {
                if (!subpage) FloatingNavigationBar(visible = showNavigation) {
                    val colors = FloatingNavigationBarDefaults.itemColors(selectedColor = COUITheme.colorScheme.primary)
                    tabs.forEach { (tab, icon) ->
                        FloatingNavigationBarItem(current == tab, { onTab(tab) }, icon,
                            label = if (tab == Page.Workspace) "工作区" else tab.title, colors = colors)
                    }
                }
            },
            content = content,
        )
    } else MaterialScaffold(
        containerColor = pageColor,
        topBar = { if (workspaceToolbar != null) workspaceToolbar() else MaterialTopBar(title = { MaterialText(title) }, navigationIcon = back) },
        bottomBar = {
            if (!subpage && showNavigation) MaterialNav {
                tabs.forEach { (tab, icon) ->
                    MaterialNavItem(current == tab, { onTab(tab) }, icon = { MaterialIcon(icon, null) },
                        label = { MaterialText(if (tab == Page.Workspace) "工作区" else tab.title) })
                }
            }
        },
        content = content,
    )
}

@Composable
private fun ServerScreen(
    origin: String,
    workspace: Workspace?,
    busy: Boolean,
    modifier: Modifier,
    runIo: (suspend () -> Unit) -> Unit,
    updateAddress: (String) -> Unit,
    inform: (String) -> Unit,
    restore: (Workspace) -> Unit,
) {
    var address by rememberSaveable { mutableStateOf(origin) }
    var token by remember { mutableStateOf("") }
    var pending by remember { mutableStateOf<Pair<java.net.URI, ServerBackup>?>(null) }
    Column(
        modifier.fillMaxWidth().imePadding().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Input("HTTPS 服务器地址", address, { address = it.take(2048) }, KeyboardType.Uri)
        Action("测试并保存地址", {
            runIo {
                val server = serverOrigin(address)
                withContext(Dispatchers.IO) { checkServer(server) }
                updateAddress(server.toString())
                inform("Progress API v1 已连接")
            }
        }, enabled = !busy)
        Input("Progress 访问令牌", token, { token = it.trim().take(128) }, KeyboardType.Password, secret = true)
        Action("从服务器恢复", {
            runIo {
                val server = serverOrigin(address)
                val backup = withContext(Dispatchers.IO) { readServer(server, token) }
                if (backup.workspace != null) restore(backup.workspace) else inform("服务器暂无备份")
            }
        }, prominent = true, enabled = !busy, modifier = Modifier.fillMaxWidth())
        if (workspace != null) Action("保存到服务器", {
            runIo {
                val server = serverOrigin(address)
                val backup = withContext(Dispatchers.IO) { readServer(server, token) }
                pending = server to backup
            }
        }, enabled = !busy, modifier = Modifier.fillMaxWidth())
    }
    pending?.let { (server, backup) ->
        Confirm("保存工作区", backup.workspace?.let { "用本机工作区替换服务器上的「${it.name}」？" } ?: "将本机工作区保存到服务器？",
            "保存", { pending = null }) {
            pending = null
            runIo {
                withContext(Dispatchers.IO) { writeServer(server, token, backup.revision, checkNotNull(workspace)) }
                inform("已保存到服务器")
            }
        }
    }
}

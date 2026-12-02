package dev.xigua.progress.nativeapp

import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.Box
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasContentDescription
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.unit.dp
import org.junit.Rule
import org.junit.Test

class WorkspaceToolbarTest {
    @get:Rule val compose = createComposeRule()

    @Test fun couiSearchReopensWithoutStaleTextOrDuplicateFields() = verifySearch(UiStyle.COUI)

    @Test fun materialSearchReopensWithoutStaleTextOrDuplicateFields() = verifySearch(UiStyle.Material3)

    @Test fun couiAddDragOutsideDoesNotTriggerItsAction() {
        compose.setContent {
            var count by remember { mutableIntStateOf(0) }
            ProgressTheme(UiStyle.COUI, Appearance.Dark) {
                Box(Modifier.fillMaxWidth()) {
                    WorkspaceToolbar(false, "", {}, {}, { count++ }, enabled = true, scrollBehavior = null)
                    Label("触发次数 $count")
                }
            }
        }
        val add = compose.onNode(hasContentDescription("添加卡片") and hasClickAction())
        add.performTouchInput {
            down(center)
            advanceEventTime(160)
            moveTo(center - Offset(width * 2f, 0f))
            up()
        }
        compose.onNodeWithText("触发次数 0").assertExists()
        add.performClick()
        compose.onNodeWithText("触发次数 1").assertExists()
    }

    private fun verifySearch(style: UiStyle) {
        compose.setContent {
            var search by remember { mutableStateOf(false) }
            var query by remember { mutableStateOf("") }
            var added by remember { mutableIntStateOf(0) }
            ProgressTheme(style, Appearance.Dark) {
                Box(Modifier.fillMaxWidth()) {
                    WorkspaceToolbar(
                        search, query, { query = it }, {
                            search = it
                            if (!it) query = ""
                        }, { added++ }, enabled = true, scrollBehavior = null,
                    )
                    if (added > 0) Label("添加已触发")
                }
            }
        }
        val add = compose.onNode(hasContentDescription("添加卡片") and hasClickAction())
        add.assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        repeat(3) {
            compose.onNode(hasContentDescription("搜索卡片") and hasClickAction()).performClick()
            compose.onAllNodes(hasSetTextAction()).assertCountEquals(1)
            compose.onNode(hasSetTextAction()).performTextInput("reading")
            compose.onNode(hasSetTextAction() and hasText("reading")).assertExists()
            compose.onNodeWithText("取消").performClick()
            compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
            compose.onNode(hasContentDescription("搜索卡片") and hasClickAction()).assertExists()
        }
        compose.onNode(hasContentDescription("搜索卡片") and hasClickAction()).performClick()
        compose.onAllNodes(hasSetTextAction() and hasText("reading")).assertCountEquals(0)
        compose.onNodeWithText("取消").performClick()
        add.performClick()
        compose.onNodeWithText("添加已触发").assertExists()
    }
}

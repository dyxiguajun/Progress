package dev.xigua.progress.nativeapp

import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performImeAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.text.TextRange
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test

class CardEditorTest {
    @get:Rule val compose = createComposeRule()

    @Test fun couiNameSelectionCancelAndImeDone() = verifyNameDialog(UiStyle.COUI)

    @Test fun materialNameSelectionCancelAndImeDone() = verifyNameDialog(UiStyle.Material3)

    private fun verifyNameDialog(style: UiStyle) {
        render(style = style)
        compose.onAllNodes(hasText("卡片名称"), useUnmergedTree = true).assertCountEquals(1)
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
        click("卡片名称")
        val input = compose.onNode(hasSetTextAction())
        input.assertIsFocused()
        assertEquals(TextRange(0, 3), input.fetchSemanticsNode().config[SemanticsProperties.TextSelectionRange])
        input.performTextInput("放弃修改")
        click("取消")
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
        compose.onNodeWithText("倒计时").assertExists()
        click("卡片名称")
        val reopened = compose.onNode(hasSetTextAction() and hasText("倒计时"))
        reopened.performTextInput("旅行")
        compose.onNode(hasSetTextAction() and hasText("旅行")).performImeAction()
        compose.onNodeWithText("旅行").assertExists()
        compose.onAllNodes(hasSetTextAction()).assertCountEquals(0)
    }

    @Test fun countdownDateAndTimeStayInOneDialogAndOnlyConfirmUpdatesDraft() {
        var saved: CardDraft? = null
        render { saved = it }
        click("保存卡片")
        compose.onNodeWithText("请选择结束时间。").assertExists()
        click("结束时间")
        click("时间")
        click("日期")
        click("取消")
        compose.onNodeWithText("请选择结束时间。").assertExists()
        click("结束时间")
        click("时间")
        click("确定")
        compose.onNodeWithText("请选择结束时间。").assertDoesNotExist()
        assertNull(saved)
        click("保存卡片")
        compose.runOnIdle {
            assertNotNull(instant(saved?.config?.optString("end").orEmpty()))
            assertEquals("", saved?.config?.optString("start"))
            assertEquals("number", saved?.renderer)
        }
    }

    @Test fun materialDateAndTimeConfirmIntoTheSameDraft() {
        var saved: CardDraft? = null
        render(style = UiStyle.Material3) { saved = it }
        click("结束时间")
        click("时间")
        click("日期")
        click("时间")
        click("确定")
        assertNull(saved)
        click("保存卡片")
        compose.runOnIdle {
            assertNotNull(instant(saved?.config?.optString("end").orEmpty()))
        }
    }

    @Test fun dateRangeReportsEndBeforeStartAtTheEndField() {
        val workspace = Workspace.empty().save(
            Preset.DateRange,
            "default",
            CardDraft("项目", json("start" to "2030-05-06T00:00:00Z", "end" to "2030-05-05T00:00:00Z"), "bar"),
            null,
        )
        var saved: CardDraft? = null
        render(Preset.DateRange, existing = workspace.entries.single()) { saved = it }
        click("保存卡片")
        compose.onNode(hasText("结束时间") and hasText("结束时间必须晚于开始时间。")).assertExists()
        assertNull(saved)
    }

    private fun click(text: String) {
        compose.onNode(hasText(text) and hasClickAction()).performClick()
    }

    private fun render(
        preset: Preset = Preset.Countdown,
        style: UiStyle = UiStyle.COUI,
        existing: CardEntry? = null,
        save: (CardDraft) -> Unit = {},
    ) {
        compose.setContent {
            ProgressTheme(style, Appearance.Dark) {
                CardEditor(preset, existing, Modifier, false, onSave = save, onDelete = null)
            }
        }
    }
}

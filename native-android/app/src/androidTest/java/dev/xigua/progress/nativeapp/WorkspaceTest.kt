package dev.xigua.progress.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayOutputStream
import java.time.Instant
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class WorkspaceTest {
    private val draft = CardDraft("Reading", json("value" to 7, "max" to 12, "unit" to "books", "meaning" to "completed"), "bar")

    @Test fun editsAndDeletionPreserveTheOtherCardSharingAnInstance() {
        val original = Workspace.empty().save(Preset.Manual, "default", draft, null)
        val root = JSONObject(original.encode())
        val cards = root.getJSONArray("cards")
        val other = JSONObject(cards.getJSONObject(0).toString())
            .put("id", "second").put("title", "Other")
            .put("layout", json("variant" to "wide", "mobile" to json("variant" to "tall")))
        cards.put(other)
        root.put("cardGroups", JSONArray(listOf(json("id" to "group", "cardIds" to JSONArray(listOf(original.entries.first().id, "second"))))))
        val shared = Workspace.parse(root.toString())
        val first = shared.entries.first()
        val edit = shared.save(Preset.Manual, "default", draft.copy(title = "Renamed"), first.id)
        assertEquals("Other", edit.entries.last().title)
        assertEquals("tall", edit.entries.last().card.getJSONObject("layout").getJSONObject("mobile").getString("variant"))
        val remaining = edit.delete(first.id)
        assertEquals("second", remaining.entries.single().id)
        assertEquals("7 books", remaining.entries.single().reading(Instant.now()).value)
        assertEquals(0, JSONObject(remaining.encode()).getJSONArray("cardGroups").length())
    }

    @Test fun portableImportForgetsDevicePermissionsAndKeepsLayout() {
        val original = Workspace.empty().save(Preset.Manual, "default", draft, null)
        val root = JSONObject(original.encode())
        val instance = root.getJSONArray("instances").getJSONObject(0)
        instance.put("networkConsent", true).put("backgroundCollection", true)
        root.getJSONArray("cards").getJSONObject(0).put("layout", json("variant" to "wide", "mobile" to json("variant" to "tall")))
        val imported = readPortable(String(readPackage(zipped("workspace.json", root.toString())), Charsets.UTF_8))
        assertFalse(imported.entries.single().instance.has("networkConsent"))
        assertFalse(imported.entries.single().instance.has("backgroundCollection"))
        assertEquals("tall", imported.entries.single().card.getJSONObject("layout").getJSONObject("mobile").getString("variant"))
    }

    @Test fun invalidArchivePathsAndMissingWorkspaceAreRejected() {
        assertThrows(WorkspaceProblem::class.java) { readPackage(zipped("../workspace.json", "{}")) }
        assertThrows(WorkspaceProblem::class.java) { readPackage(zipped("data.json", "{}")) }
    }

    private fun zipped(name: String, content: String): ByteArray {
        val bytes = ByteArrayOutputStream()
        ZipOutputStream(bytes).use { zip ->
            zip.putNextEntry(ZipEntry(name))
            zip.write(content.toByteArray(Charsets.UTF_8))
            zip.closeEntry()
        }
        return bytes.toByteArray()
    }
}

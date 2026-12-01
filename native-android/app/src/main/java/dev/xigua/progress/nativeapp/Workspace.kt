package dev.xigua.progress.nativeapp

import org.json.JSONArray
import org.json.JSONObject
import java.text.NumberFormat
import java.time.Duration
import java.time.Instant
import java.time.LocalDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.UUID

internal const val WORKSPACE_SCHEMA = "progress/workspace/v1"
private const val DEFAULT_FOLDER = "default"

internal enum class Preset(
    val slug: String,
    val title: String,
    val description: String,
    val runtime: String,
    val icon: String,
    val initialRenderer: String,
) {
    Manual("manual", "手动进度", "记录可度量的目标", "manual", "target", "bar"),
    Quota("quota", "手动配额", "记录剩余额度和重置时间", "quota", "layers", "ring"),
    Countdown("countdown", "倒计时", "查看距离目标时间还有多久", "time_range", "timer", "number"),
    DateRange("date-range", "时间进度", "查看开始与结束之间的进展", "time_range", "calendar", "bar");

    val id get() = "dev.progress.$slug"
    val isTime get() = runtime == "time_range"

    fun component(): JSONObject {
        val fields = when (this) {
            Manual -> json(
                "value" to field("number", "当前值", "minimum" to 0, "default" to 0),
                "max" to field("number", "目标 / 总量", "minimum" to 0.000001, "default" to 100),
                "unit" to field("string", "单位", "maxLength" to 20, "default" to "%"),
                "meaning" to field("string", "数值含义", "enum" to arrayOfStrings(meanings.keys), "default" to "completed"),
            )
            Quota -> json(
                "value" to field("number", "剩余额度", "minimum" to 0, "default" to 37),
                "max" to field("number", "总额度", "minimum" to 0.000001, "default" to 100),
                "unit" to field("string", "单位", "maxLength" to 20, "default" to "%"),
                "reset" to field("string", "重置时间", "format" to "date-time"),
            )
            Countdown, DateRange -> json(
                "start" to field("string", "开始时间", "format" to "date-time"),
                "end" to field("string", "结束时间", "format" to "date-time"),
            )
        }
        val optional = when (this) {
            Quota -> "reset"
            Countdown -> "start"
            else -> null
        }
        return json(
            "manifest" to json(
                "schema" to "progress/module/v1", "id" to id,
                "name" to if (this == Quota) "配额" else title, "version" to "0.1.0",
                "description" to description, "author" to "Progress",
                "runtime" to json("type" to runtime), "configuration" to json("schema" to "config.schema.json"),
                "renderer" to initialRenderer,
            ),
            "configSchema" to json(
                "type" to "object", "properties" to fields, "additionalProperties" to false,
                "required" to arrayOfStrings(fields.keys().asSequence().filter { it != optional }.toList()),
            ),
            "category" to if (isTime) "time" else "manual",
            "icon" to icon, "builtin" to true,
        )
    }
}

internal val meanings = linkedMapOf("completed" to "已完成", "used" to "已使用", "remaining" to "剩余", "available" to "可用")

internal data class Folder(val id: String, val name: String)
internal data class CardEntry(val card: JSONObject, val instance: JSONObject, val component: JSONObject, val shared: Boolean) {
    val id get() = card.getString("id")
    val title get() = card.optString("title", instance.getString("name"))
    val runtime get() = component.getJSONObject("manifest").getJSONObject("runtime").getString("type")
    val preset get() = Preset.entries.find { it.id == instance.getString("componentId") && it.runtime == runtime }
    val config get() = instance.getJSONObject("config")
    val renderer get() = card.getString("renderer")
}

internal data class CardDraft(val title: String, val config: JSONObject, val renderer: String)
internal data class CardReading(val value: String, val detail: String? = null, val fraction: Float? = null)

internal class Workspace private constructor(private val data: JSONObject) {
    private val components = data.getJSONArray("components").objects().associateBy { it.getJSONObject("manifest").getString("id") }
    private val instances = data.getJSONArray("instances").objects().associateBy { it.getString("id") }
    private val storedCards = data.getJSONArray("cards").objects()
    private val instanceCounts = storedCards.groupingBy { it.getString("instanceId") }.eachCount()

    val name get() = data.getString("name")
    val folders = data.optJSONArray("folders")?.objects()?.map { Folder(it.getString("id"), it.getString("name")) }
        ?: listOf(Folder(DEFAULT_FOLDER, "日常"))
    val entries = storedCards.map { card ->
        val instance = instances.getValue(card.getString("instanceId"))
        CardEntry(card, instance, components.getValue(instance.getString("componentId")), instanceCounts.getValue(instance.getString("id")) > 1)
    }

    fun inFolder(folder: String) = entries.filter { it.card.optString("folderId", folders.first().id) == folder }
    fun encode(): String = data.toString()

    fun save(preset: Preset, folder: String, draft: CardDraft, existingId: String?): Workspace = alter { next ->
        val cards = next.getJSONArray("cards")
        val nextInstances = next.getJSONArray("instances")
        if (existingId != null) {
            val card = cards.objects().first { it.getString("id") == existingId }
            val instance = nextInstances.objects().first { it.getString("id") == card.getString("instanceId") }
            val config = instance.getJSONObject("config")
            draft.config.keys().forEach { key -> config.put(key, draft.config.get(key)) }
            if (instanceCounts.getValue(instance.getString("id")) == 1) instance.put("name", draft.title)
            card.put("title", draft.title).put("renderer", draft.renderer)
        } else {
            require(cards.length() < 1000 && nextInstances.length() < 500) { "工作区已达到卡片或实例上限。" }
            if (preset.id !in components) {
                val nextComponents = next.getJSONArray("components")
                require(nextComponents.length() < 100) { "工作区已达到组件上限。" }
                nextComponents.put(preset.component())
            } else {
                require(components.getValue(preset.id).getJSONObject("manifest").getJSONObject("runtime").getString("type") == preset.runtime) {
                    "工作区中同名组件的类型不匹配。"
                }
            }
            val instanceId = UUID.randomUUID().toString()
            nextInstances.put(json(
                "id" to instanceId, "componentId" to preset.id, "name" to draft.title,
                "createdAt" to Instant.now().toString(), "config" to draft.config,
            ))
            val card = json(
                "id" to UUID.randomUUID().toString(), "instanceId" to instanceId, "metricId" to "main",
                "renderer" to draft.renderer, "color" to "#0878b8",
            )
            if (data.has("folders")) card.put("folderId", folder)
            cards.put(card)
        }
    }

    fun delete(id: String): Workspace = alter { next ->
        val entry = entries.first { it.id == id }
        next.put("cards", JSONArray(storedCards.filter { it.getString("id") != id }))
        if (!entry.shared) {
            val instanceId = entry.instance.getString("id")
            val remaining = instances.values.filter { it.getString("id") != instanceId }
            next.put("instances", JSONArray(remaining))
            val removedConnections = entry.instance.optJSONArray("connectionIds")?.let { (0 until it.length()).map(it::getString) }.orEmpty()
            val existingConnections = next.optJSONArray("connections")
            if (removedConnections.isNotEmpty() && existingConnections != null) {
                val referenced = remaining.flatMap { instance ->
                    instance.optJSONArray("connectionIds")?.let { (0 until it.length()).map(it::getString) }.orEmpty()
                }.toSet()
                next.put("connections", JSONArray(existingConnections.objects().filter {
                    val connectionId = it.getString("id")
                    connectionId !in removedConnections || connectionId in referenced
                }))
            }
        }
        val groups = next.optJSONArray("cardGroups")
        if (groups != null) {
            next.put("cardGroups", JSONArray(groups.objects().mapNotNull { group ->
                val members = group.getJSONArray("cardIds")
                val remaining = (0 until members.length()).map(members::getString).filter { it != id }
                group.put("cardIds", arrayOfStrings(remaining)).takeIf { remaining.size >= 2 }
            }))
        }
    }

    private fun alter(mutate: (JSONObject) -> Unit) = parse(JSONObject(encode()).apply(mutate).toString())

    companion object {
        fun empty() = parse(json(
            "schema" to WORKSPACE_SCHEMA, "name" to "我的工作区", "theme" to "system",
            "components" to JSONArray(), "instances" to JSONArray(), "cards" to JSONArray(),
            "folders" to JSONArray(listOf(json("id" to DEFAULT_FOLDER, "name" to "日常", "icon" to "folder", "color" to "#197b65"))),
        ).toString())

        fun parse(encoded: String): Workspace {
            val root = JSONObject(encoded)
            require(root.getString("schema") == WORKSPACE_SCHEMA && root.getString("name").isNotBlank() &&
                root.getString("theme") in listOf("light", "dark", "system")) { "工作区格式或版本无效。" }
            val components = root.getJSONArray("components").objects(100)
            val instances = root.getJSONArray("instances").objects(500)
            val cards = root.getJSONArray("cards").objects(1000)
            val folders = if (root.has("folders")) root.getJSONArray("folders").objects(100).also { require(it.isNotEmpty()) } else emptyList()
            val folderIds = uniqueIds(folders) { it.getString("name"); it.getString("id") }
            val componentIds = uniqueIds(components) {
                val manifest = it.getJSONObject("manifest")
                manifest.getJSONObject("runtime").getString("type")
                manifest.getString("id")
            }
            val instanceIds = uniqueIds(instances) {
                it.getString("name")
                it.getJSONObject("config")
                require(it.getString("componentId") in componentIds)
                it.getString("id")
            }
            uniqueIds(cards) {
                require(it.getString("instanceId") in instanceIds)
                require(!it.has("folderId") || it.getString("folderId") in folderIds)
                it.getString("renderer")
                it.getString("metricId")
                it.getString("id")
            }
            root.optJSONArray("cardGroups")?.objects(500)?.forEach { it.getJSONArray("cardIds") }
            return Workspace(root)
        }
    }
}

internal fun CardEntry.reading(now: Instant): CardReading = when (runtime) {
    "manual", "quota" -> {
        val value = config.optDouble("value")
        val max = config.optDouble("max")
        if (!value.isFinite() || !max.isFinite() || max <= 0) CardReading("数据无效")
        else {
            val unit = config.optString("unit")
            val meaning = if (runtime == "quota") "剩余" else meanings[config.optString("meaning")]
            val reset = if (runtime == "quota") formatDate(config.optString("reset"))?.let { "$it 重置" } else null
            CardReading(measure(value, unit), listOfNotNull(meaning, "目标 ${measure(max, unit)}", reset).joinToString(" · "), fraction(value, 0.0, max))
        }
    }
    "time_range" -> timeReading(now, config.optString("start"), config.optString("end"), preset == Preset.Countdown)
    "static" -> {
        val metric = component.optJSONArray("metrics")?.objects()?.find { it.optString("id") == card.optString("metricId") }
        when {
            metric == null -> CardReading("没有数据")
            metric.optString("kind") == "time_range" -> timeReading(now, metric.optString("start"), metric.optString("end"), false)
            else -> {
                val value = metric.opt("value")
                val unit = metric.optString("unit")
                val progress = if (metric.optString("kind") == "range" && value is Number) {
                    fraction(value.toDouble(), metric.optDouble("min", 0.0), metric.optDouble("max"))
                } else null
                CardReading(if (value is Number) measure(value.toDouble(), unit) else value?.toString()?.takeIf { value != JSONObject.NULL } ?: metric.optString("status", "暂无数值"), fraction = progress)
            }
        }
    }
    "http", "codex_usage", "provider_quota" -> CardReading("此预览版暂未连接", "可在 Web 端查看")
    else -> CardReading("此预览版暂不支持")
}

private fun timeReading(now: Instant, startText: String, endText: String, countdown: Boolean): CardReading {
    val end = instant(endText) ?: return CardReading("时间无效")
    val start = instant(startText)
    val progress = start?.let { fraction(now.epochSecond.toDouble(), it.epochSecond.toDouble(), end.epochSecond.toDouble()) }
    val remaining = Duration.between(now, end)
    val value = when {
        !now.isBefore(end) -> "已结束"
        start != null && now.isBefore(start) && !countdown -> "未开始"
        countdown || progress == null -> when {
            remaining.toDays() > 0 -> "${remaining.toDays()} 天 ${remaining.toHours() % 24} 小时"
            remaining.toHours() > 0 -> "${remaining.toHours()} 小时 ${remaining.toMinutes() % 60} 分钟"
            remaining.toMinutes() > 0 -> "${remaining.toMinutes()} 分钟"
            else -> "不足 1 分钟"
        }
        else -> NumberFormat.getPercentInstance().format(progress)
    }
    return CardReading(value, formatDate(end.toString())?.let { "$it 结束" }, progress)
}

private fun fraction(value: Double, min: Double, max: Double): Float? =
    if (value.isFinite() && min.isFinite() && max.isFinite() && max > min) ((value - min) / (max - min)).coerceIn(0.0, 1.0).toFloat() else null

private fun measure(value: Double, unit: String): String {
    val number = NumberFormat.getNumberInstance().apply { maximumFractionDigits = 8 }.format(value)
    return if (unit.isBlank()) number else if (unit == "%") "$number%" else "$number $unit"
}

internal fun instant(value: String): Instant? = runCatching { Instant.parse(value) }.getOrElse {
    runCatching { LocalDateTime.parse(value).atZone(ZoneId.systemDefault()).toInstant() }.getOrNull()
}
private fun formatDate(value: String): String? = instant(value)?.atZone(ZoneId.systemDefault())
    ?.format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm"))
private fun uniqueIds(items: List<JSONObject>, idOf: (JSONObject) -> String): Set<String> {
    val ids = items.map(idOf)
    return ids.toSet().also { require(ids.none(String::isBlank) && it.size == ids.size) }
}
private fun field(type: String, title: String, vararg options: Pair<String, Any>) = json("type" to type, "title" to title, *options)
private fun arrayOfStrings(values: Collection<String>) = JSONArray(values.toList())
internal fun json(vararg values: Pair<String, Any>) = JSONObject().apply { values.forEach { (key, value) -> put(key, value) } }
private fun JSONArray.objects(limit: Int = 1000): List<JSONObject> {
    require(length() <= limit) { "工作区超过支持的大小。" }
    return (0 until length()).map(::getJSONObject)
}

package dev.xigua.progress.nativeapp

import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.FileNotFoundException
import java.io.InputStream
import java.net.URI
import java.util.zip.ZipException
import java.util.zip.ZipInputStream
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SSLException

private const val FILE_LIMIT = 8_000_000
private const val SERVER_LIMIT = 2 * 1024 * 1024
private const val CODEX_COMPONENT = "dev.progress.codex-usage"
private val credentialName = Regex("^(api[-_]?key|(?:access|refresh|bearer|session|id)[-_]?token|token|(?:client[-_]?)?secret|private[-_]?key|password|cookie|authorization|credential)$", RegexOption.IGNORE_CASE)
private val credentialQuery = Regex("token|secret|password|key|auth|cookie", RegexOption.IGNORE_CASE)

internal class WorkspaceFiles(private val context: Context) {
    private val file = AtomicFile(context.filesDir.resolve("workspace.json"))

    fun load(): Workspace = try {
        file.openRead().use { Workspace.parse(String(it.boundedBytes(FILE_LIMIT), Charsets.UTF_8)) }
    } catch (_: FileNotFoundException) {
        Workspace.empty()
    }

    fun save(workspace: Workspace) {
        val bytes = workspace.encode().toByteArray(Charsets.UTF_8)
        require(bytes.size <= FILE_LIMIT) { "工作区超过 8 MB。" }
        val output = file.startWrite()
        try {
            output.write(bytes)
            file.finishWrite(output)
        } catch (failure: Exception) {
            file.failWrite(output)
            throw failure
        }
    }

    fun import(uri: Uri): Workspace {
        val bytes = context.contentResolver.openInputStream(uri)?.use { it.boundedBytes(FILE_LIMIT) }
            ?: throw WorkspaceProblem("无法打开所选文件。")
        val isZip = bytes.size >= 4 && bytes[0] == 0x50.toByte() && bytes[1] == 0x4B.toByte()
        val encoded = if (isZip) readPackage(bytes) else bytes
        return readPortable(String(encoded, Charsets.UTF_8))
    }

    fun export(uri: Uri, workspace: Workspace) {
        val payload = portableBytes(workspace)
        val destination = context.contentResolver.openOutputStream(uri, "wt")
            ?: throw WorkspaceProblem("无法写入所选文件。")
        destination.use { it.write(payload) }
    }
}

internal fun readPackage(bytes: ByteArray): ByteArray = try {
    ZipInputStream(BufferedInputStream(bytes.inputStream())).use { zip ->
        var count = 0
        var remaining = FILE_LIMIT
        var workspace: ByteArray? = null
        while (true) {
            val entry = zip.nextEntry ?: break
            if (++count > 100 || entry.name.startsWith('/') || entry.name.split('/').contains("..")) {
                throw WorkspaceProblem("工作区包的路径或文件数量无效。")
            }
            val content = zip.boundedBytes(remaining)
            remaining -= content.size
            if (!entry.isDirectory && entry.name == "workspace.json") {
                if (workspace != null) throw WorkspaceProblem("工作区包包含重复的 workspace.json。")
                workspace = content
            }
        }
        workspace ?: throw WorkspaceProblem("工作区包缺少 workspace.json。")
    }
} catch (_: ZipException) {
    throw WorkspaceProblem("工作区包的路径或压缩格式无效。")
}

private fun InputStream.boundedBytes(limit: Int): ByteArray {
    val result = ByteArrayOutputStream()
    val buffer = ByteArray(8192)
    while (true) {
        val length = read(buffer)
        if (length < 0) return result.toByteArray()
        if (result.size() > limit - length) throw WorkspaceProblem("工作区文件超过大小限制。")
        result.write(buffer, 0, length)
    }
}

internal class WorkspaceProblem(message: String) : Exception(message)

internal fun workspaceError(error: Throwable): String = when (error) {
    is WorkspaceProblem -> error.message.orEmpty()
    is SSLException -> "HTTPS 证书无法验证。请检查服务器域名和证书。"
    is org.json.JSONException, is IllegalArgumentException -> "工作区格式无效，或包含无法读取的数据。"
    else -> "操作失败。请检查文件权限或网络后重试。"
}

internal fun serverOrigin(value: String): URI {
    val url = runCatching { URI(value.trim()) }.getOrNull()
    if (url == null || !url.scheme.equals("https", ignoreCase = true) || url.host.isNullOrBlank() ||
        url.rawUserInfo != null || url.rawQuery != null || url.rawFragment != null ||
        url.rawPath !in listOf("", "/") || url.port !in -1..65535 || url.port == 0) {
        throw WorkspaceProblem("请输入完整的 HTTPS 服务器地址，保留域名和可选端口。")
    }
    return url.resolve("/")
}

internal fun checkServer(origin: URI) {
    val result = serverRequest(origin, "/api/v1/health", null) { connection ->
        connection.inputStream.use { JSONObject(String(it.boundedBytes(8192), Charsets.UTF_8)) }
    }
    if (result.optString("service") != "progress" || result.optInt("api") != 1) {
        throw WorkspaceProblem("该地址没有提供 Progress API v1。")
    }
}

internal data class ServerBackup(val workspace: Workspace?, val revision: String)

internal fun readServer(origin: URI, token: String): ServerBackup =
    serverRequest(origin, "/api/v1/workspace", token) { connection ->
        val revision = connection.getHeaderField("ETag") ?: throw WorkspaceProblem("服务器未返回备份版本。")
        val encoded = connection.inputStream.use { String(it.boundedBytes(SERVER_LIMIT), Charsets.UTF_8) }
        ServerBackup(if (encoded.trim() == "null") null else readPortable(encoded), revision)
    }

internal fun writeServer(origin: URI, token: String, revision: String, workspace: Workspace) {
    val bytes = portableBytes(workspace)
    if (bytes.size > SERVER_LIMIT) throw WorkspaceProblem("服务器备份最多支持 2 MiB。")
    serverRequest(origin, "/api/v1/workspace", token, method = "PUT", revision = revision, body = bytes) { }
}

private fun <T> serverRequest(
    origin: URI,
    path: String,
    token: String?,
    method: String = "GET",
    revision: String? = null,
    body: ByteArray? = null,
    transform: (HttpsURLConnection) -> T,
): T {
    val connection = origin.resolve(path).toURL().openConnection() as HttpsURLConnection
    try {
        connection.requestMethod = method
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 10_000
        connection.readTimeout = 15_000
        connection.useCaches = false
        connection.setRequestProperty("Accept", "application/json")
        if (token != null) {
            if (!token.matches(Regex("[0-9a-f]{64}"))) throw WorkspaceProblem("请输入有效的 Progress 访问令牌。")
            connection.setRequestProperty("Authorization", "Bearer $token")
        }
        if (body != null) {
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("If-Match", revision.orEmpty())
            connection.setFixedLengthStreamingMode(body.size)
            connection.outputStream.use { it.write(body) }
        }
        return when (val status = connection.responseCode) {
            if (method == "PUT") 204 else 200 -> transform(connection)
            401, 403 -> throw WorkspaceProblem("服务器拒绝访问。请检查访问令牌。")
            412 -> throw WorkspaceProblem("服务器备份已更新。请重新读取版本并确认。")
            422 -> throw WorkspaceProblem("服务器无法保存该工作区，请检查卡片和组件配置。")
            else -> throw WorkspaceProblem("Progress 服务返回 HTTP $status。请检查地址或服务器状态。")
        }
    } finally {
        connection.disconnect()
    }
}

internal fun readPortable(encoded: String): Workspace = Workspace.parse(portableJson(encoded).toString())

private fun portableBytes(workspace: Workspace): ByteArray = portableJson(workspace.encode()).toString().toByteArray(Charsets.UTF_8)

private fun portableJson(encoded: String): JSONObject {
    val root = JSONObject(encoded)
    val instances = root.getJSONArray("instances")
    if (instances.length() > 500) throw WorkspaceProblem("工作区超过实例上限。")
    for (index in 0 until instances.length()) {
        val instance = instances.getJSONObject(index)
        instance.remove("networkConsent")
        instance.remove("backgroundCollection")
        if (instance.optString("componentId") == CODEX_COMPONENT) {
            instance.put("config", json("accountKey" to ""))
            continue
        }
        val config = instance.getJSONObject("config")
        for (key in config.keys()) {
            val value = config.opt(key) as? String ?: continue
            if (value.isNotBlank() && (credentialName.matches(key) || credentialInUrl(value))) {
                throw WorkspaceProblem("工作区包含连接凭据。请在 Web 端移除凭据后重新导出。")
            }
        }
    }
    val connections = root.optJSONArray("connections")
    if (connections != null) {
        if (connections.length() > 500) throw WorkspaceProblem("工作区超过连接上限。")
        for (index in 0 until connections.length()) {
            val connection = connections.getJSONObject(index)
            listOf("credentialRef", "accountKey", "deviceId", "endpoint").forEach(connection::remove)
            connection.put("reconnect", true)
        }
    }
    return root
}

private fun credentialInUrl(value: String): Boolean {
    if (!value.startsWith("https://", true) && !value.startsWith("http://", true)) return false
    val url = runCatching { URI(value) }.getOrNull() ?: return false
    return url.rawUserInfo != null || url.query.orEmpty().split('&').any { credentialQuery.containsMatchIn(it.substringBefore('=')) }
}

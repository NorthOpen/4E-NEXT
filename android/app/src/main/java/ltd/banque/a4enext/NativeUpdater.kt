package ltd.banque.a4enext

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import androidx.core.content.FileProvider
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class NativeUpdater(private val context: Context) {

    companion object {
        private const val MAX_BYTES = 512L * 1024 * 1024
        private const val ASSET_PREFIX = "/NorthOpen/4E-NEXT/releases/download/"
    }

    private data class UpdateRequest(
        val url: String,
        val sha256: String,
        val size: Long,
        val version: String,
    )

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "4enext-update").apply { isDaemon = true }
    }
    private val client = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(60, TimeUnit.SECONDS)
        .callTimeout(20, TimeUnit.MINUTES)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    fun install(url: String, sha256: String, size: Long, version: String, onDone: (JSONObject) -> Unit) {
        io.execute {
            val request = try {
                validate(url, sha256, size, version)
            } catch (error: Throwable) {
                onDone(errorResult(error))
                return@execute
            }

            val apk = try {
                prepare(request)
            } catch (error: Throwable) {
                onDone(errorResult(error))
                return@execute
            }

            main.post {
                try {
                    startInstaller(apk)
                    onDone(
                        JSONObject()
                            .put("ok", true)
                            .put("message", "已打开系统安装器，请按提示完成更新。"),
                    )
                } catch (error: Throwable) {
                    onDone(errorResult(error))
                }
            }
        }
    }

    fun shutdown() {
        io.shutdownNow()
    }

    private fun validate(url: String, sha256: String, size: Long, version: String): UpdateRequest {
        if (!Regex("^\\d+\\.\\d+\\.\\d+(?:[-+][0-9A-Za-z.-]+)?$").matches(version)) {
            throw IOException("版本号无效。")
        }
        if (!Regex("^[0-9a-fA-F]{64}$").matches(sha256)) throw IOException("更新校验值无效。")
        if (size <= 0 || size > MAX_BYTES) throw IOException("更新包大小无效。")
        val uri = Uri.parse(url)
        val tag = "4E-NEXT-Android-V" + version
        val asset = "4E-NEXT-" + version + "-android.apk"
        if (
            uri.scheme != "https" ||
            !"github.com".equals(uri.host, ignoreCase = true) ||
            uri.path != ASSET_PREFIX + tag + "/" + asset
        ) {
            throw IOException("更新地址不是本项目的正式发布附件。")
        }
        return UpdateRequest(url, sha256.lowercase(), size, version)
    }

    private fun prepare(request: UpdateRequest): File {
        val dir = File(context.cacheDir, "updates").apply { mkdirs() }
        val target = File(dir, "update.apk")
        if (target.isFile && target.sha256() == request.sha256) {
            verifyApk(target, request.version)
            return target
        }

        val part = File(dir, "update.apk.part")
        part.delete()
        try {
            download(request, part)
            if (part.sha256() != request.sha256) throw IOException("更新包校验失败，已停止安装。")
            if (target.exists()) target.delete()
            if (!part.renameTo(target)) {
                part.copyTo(target, overwrite = true)
                part.delete()
            }
        } catch (error: Throwable) {
            part.delete()
            throw error
        }
        verifyApk(target, request.version)
        return target
    }

    private fun download(request: UpdateRequest, part: File) {
        val call = Request.Builder()
            .url(request.url)
            .header("Accept", "application/octet-stream")
            .build()
        client.newCall(call).execute().use { response ->
            if (!response.isSuccessful) throw IOException("下载更新失败（HTTP " + response.code + "）。")
            val body = response.body ?: throw IOException("下载更新失败：响应为空。")
            if (body.contentLength() > 0 && body.contentLength() != request.size) {
                throw IOException("更新包大小与发布记录不符。")
            }
            FileOutputStream(part).use { output ->
                body.byteStream().use { input ->
                    val buffer = ByteArray(64 * 1024)
                    var total = 0L
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > request.size || total > MAX_BYTES) throw IOException("更新包大小与发布记录不符。")
                        output.write(buffer, 0, count)
                    }
                }
            }
        }
    }

    private fun digestFile(file: File): String {
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        return digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }

    private fun File.sha256(): String = digestFile(this)

    private fun verifyApk(file: File, version: String) {
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageArchiveInfo(file.absolutePath, 0)
            ?: throw IOException("更新包无法解析。")
        if (info.packageName != context.packageName) throw IOException("更新包不是 4E NEXT。")
        if (info.versionName != version) throw IOException("更新包版本与发布信息不一致。")
        if (info.longVersionCode <= BuildConfig.VERSION_CODE) throw IOException("更新包不是比当前应用更新的版本。")
    }

    private fun startInstaller(apk: File) {
        if (!context.packageManager.canRequestPackageInstalls()) {
            val settings = Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + context.packageName),
            ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(settings)
            throw IOException("请允许 4E NEXT 安装未知应用，返回后再次点击更新。")
        }

        val uri = FileProvider.getUriForFile(context, context.packageName + ".fileprovider", apk)
        val install = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            clipData = ClipData.newRawUri("update", uri)
        }
        context.startActivity(install)
    }

    private fun errorResult(error: Throwable): JSONObject =
        JSONObject()
            .put("ok", false)
            .put("error", error.message ?: error.javaClass.simpleName)
}

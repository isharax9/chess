package com.apexchess.app.core.engine

import android.content.Context
import com.apexchess.app.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.io.FileOutputStream
import java.security.MessageDigest

/**
 * Extracts Stockfish's default NNUE network from APK assets to app-private filesDir once,
 * validating the 12-char SHA-256 prefix against the filename (`nn-<hash12>.nnue`).
 */
class NnueAssetExtractor(private val context: Context) {

    suspend fun ensureExtracted(
        onProgress: (Float) -> Unit = {}
    ): File = withContext(Dispatchers.IO) {
        val nnueName = BuildConfig.STOCKFISH_NNUE_NAME
        val targetDir = File(context.filesDir, "nnue").apply { mkdirs() }
        val targetFile = File(targetDir, nnueName)
        val expectedPrefix = nnueName.removePrefix("nn-").removeSuffix(".nnue")

        if (targetFile.exists() && targetFile.length() > 1_000_000L && verifyPrefix(targetFile, expectedPrefix)) {
            onProgress(1f)
            return@withContext targetFile
        }

        // Clean any stale old NNUE files
        targetDir.listFiles()?.forEach { old ->
            if (old.name != nnueName) old.delete()
        }

        val assetPath = "nnue/$nnueName"
        val tempFile = File(targetDir, "$nnueName.tmp")

        val totalSize = runCatching {
            context.assets.openFd(assetPath).use { it.length }
        }.getOrDefault(-1L)

        context.assets.open(assetPath).use { input ->
            FileOutputStream(tempFile).use { output ->
                val buffer = ByteArray(256 * 1024)
                var copied = 0L
                var read: Int
                while (input.read(buffer).also { read = it } != -1) {
                    output.write(buffer, 0, read)
                    copied += read
                    if (totalSize > 0) {
                        onProgress((copied.toFloat() / totalSize).coerceIn(0f, 0.98f))
                    }
                }
                output.flush()
            }
        }

        require(verifyPrefix(tempFile, expectedPrefix)) {
            tempFile.delete()
            "Extracted NNUE file failed SHA-256 validation for $nnueName"
        }

        if (targetFile.exists()) targetFile.delete()
        check(tempFile.renameTo(targetFile)) { "Failed to finalize extracted NNUE file" }
        onProgress(1f)
        targetFile
    }

    private fun verifyPrefix(file: File, expected12: String): Boolean {
        val digest = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(256 * 1024)
        file.inputStream().use { input ->
            var read: Int
            while (input.read(buffer).also { read = it } != -1) {
                digest.update(buffer, 0, read)
            }
        }
        val hex = digest.digest().take(6).joinToString("") { "%02x".format(it) }
        return hex.equals(expected12, ignoreCase = true)
    }
}

package pw.appbank.signum.data.jobs

import java.io.File

/** Each job owns one explicit IPA path, independent of Store metadata. */
object CatalogDownloadFiles {
    fun output(cacheDir: File, jobId: String): File {
        require(jobId.isNotEmpty() && jobId.all { it.isLetterOrDigit() || it == '-' }) {
            "Некорректный номер задачи загрузки."
        }
        val dir = File(cacheDir, "temp/signum-$jobId")
        check(dir.isDirectory || dir.mkdirs()) { "Не удалось создать папку загрузки." }
        return File(dir, "download.ipa")
    }

    fun cleanup(ipa: File, keepPartials: Boolean = true) {
        // Failed jobs keep partials for resume. A successful job must remove
        // them, otherwise a later job can inherit a stale Store download.
        if (!keepPartials) {
            listOf(".tmp", ".tmp.resume", ".pack", ".repack", ".lic")
                .forEach { suffix -> File(ipa.path + suffix).delete() }
        }
        if (!ipa.exists() || ipa.delete()) ipa.parentFile?.delete()
    }
}

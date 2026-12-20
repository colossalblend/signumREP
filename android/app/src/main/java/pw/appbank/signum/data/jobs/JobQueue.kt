package pw.appbank.signum.data.jobs

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import pw.appbank.signum.data.api.Errors
import pw.appbank.signum.data.api.DiagLog
import pw.appbank.signum.data.models.ActionHistoryEntry
import pw.appbank.signum.data.models.InstallJob
import pw.appbank.signum.data.models.JobKind
import pw.appbank.signum.data.models.JobStatus
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap

class JobCancelledException : Exception("Отменено")

class InstallDestination(val method: String, udid: String?, val host: String, val threeU: Boolean = false) {
    @Volatile var udid: String? = udid
        private set

    // The USB handle is valid only until disconnect. Retain the checked UDID for retries.
    fun bind(actual: String) {
        require(actual.isNotBlank() && !actual.startsWith("usb-"))
        pw.appbank.signum.data.device.requireTargetDevice(udid?.takeUnless { it.startsWith("usb-") }, actual)
        udid = actual
    }
}

sealed class QueuedWork {
    data class CatalogInstall(
        val jobId: String,
        val title: String,
        val adamId: String?,
        val bundleId: String?,
        val inStore: Boolean,
        val alreadyOwned: Boolean,
        val version: String?,
        val externalVersionId: String?,
        val install: Boolean,
        val directOwner: String? = null,
        val destination: InstallDestination? = null,
    ) : QueuedWork()

    data class LocalIpa(
        val jobId: String,
        val path: String,
        val sign: Boolean,
        val install: Boolean,
        val destination: InstallDestination? = null,
    ) : QueuedWork()
}

class JobQueue(
    private val destination: () -> InstallDestination? = { null },
    private val worker: suspend (QueuedWork, (Float, String, String) -> Unit) -> Unit,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    // Сигнал «в очереди что-то появилось». Порядок дел держим сами в pending:
    // из Channel нельзя ни переставить дело выше, ни повторить упавшее.
    private val wake = Channel<Unit>(Channel.CONFLATED)
    private val lock = Any()
    private val pending = ArrayList<String>()
    private val works = ConcurrentHashMap<String, QueuedWork>()
    private val jobs = ConcurrentHashMap<String, InstallJob>()
    private val cancelledIds = ConcurrentHashMap.newKeySet<String>()
    // Пишут в историю из рабочего потока, читают с главного — под lock.
    private val history = mutableListOf<ActionHistoryEntry>()
    private val _jobsFlow = MutableStateFlow<List<InstallJob>>(emptyList())
    val jobsFlow: StateFlow<List<InstallJob>> = _jobsFlow
    private val _historyFlow = MutableStateFlow<List<ActionHistoryEntry>>(emptyList())
    val historyFlow: StateFlow<List<ActionHistoryEntry>> = _historyFlow
    private val _paused = MutableStateFlow(false)

    /** Пауза после текущей: идущее дело доделывается, следующие ждут. */
    val paused: StateFlow<Boolean> = _paused

    init {
        scope.launch {
            while (true) {
                _paused.first { !it }
                val id = synchronized(lock) {
                    if (_paused.value || pending.isEmpty()) null else pending.removeAt(0).also { next ->
                        update(next) { it.copy(status = JobStatus.running, phase = "run", message = "Запуск…", error = null) }
                    }
                }
                if (id == null) {
                    wake.receive()
                    continue
                }
                val work = works[id] ?: continue
                if (cancelledIds.contains(id) || jobs[id]?.status == JobStatus.cancelled) {
                    finishCancelled(id)
                    continue
                }
                run(id, work)
            }
        }
    }

    private suspend fun run(id: String, work: QueuedWork) {
        val started = System.nanoTime()
        var stage = "run"
        try {
            throwIfCancelled(id)
            worker(work) { pct, phase, msg ->
                throwIfCancelled(id)
                if (phase != stage) {
                    stage = phase
                    DiagLog.note("queue", "${jobs[id]?.kind} phase=$stage elapsedMs=${(System.nanoTime() - started) / 1_000_000}")
                }
                update(id) {
                    if (it.phase == "cancel") it
                    else it.copy(percent = pct.coerceIn(it.percent, 100f), phase = phase, message = msg, status = JobStatus.running)
                }
            }
            if (cancelledIds.contains(id)) {
                finishCancelled(id)
            } else {
                synchronized(lock) {
                    update(id) {
                        it.copy(
                            status = JobStatus.done,
                            percent = 100f,
                            message = if (it.phase == "done" || it.phase == "shared") it.message else "Готово",
                            phase = if (it.phase == "shared") "shared" else "done",
                        )
                    }
                    pushHistory(id, "done")
                }
            }
        } catch (e: CancellationException) {
            // Локальная отмена одного задания не должна останавливать весь worker.
            currentCoroutineContext().ensureActive()
            finishCancelled(id)
        } catch (e: Throwable) {
            // Throwable, а не Exception: OutOfMemoryError на большом IPA раньше
            // убивал рабочую корутину, и очередь молча вставала навсегда.
            if (e is JobCancelledException || cancelledIds.contains(id) || e.message == "Отменено") {
                finishCancelled(id)
            } else {
                DiagLog.note("queue", "${jobs[id]?.kind} failed phase=$stage cause=${e.javaClass.simpleName}")
                val fail = Errors.localize(e.message ?: e.javaClass.simpleName.ifBlank { "Ошибка" })
                update(id) {
                    it.copy(
                        status = JobStatus.failed,
                        error = fail,
                        message = fail,
                        phase = "failed",
                        retryable = true,
                    )
                }
                pushHistory(id, "failed")
            }
        }
    }

    private fun submit(job: InstallJob, work: QueuedWork): Unit = synchronized(lock) {
        pending.add(job.id)
        jobs[job.id] = job
        works[job.id] = work
        publish()
        wake.trySend(Unit)
    }

    fun enqueueCatalog(
        title: String,
        adamId: String?,
        bundleId: String?,
        inStore: Boolean,
        alreadyOwned: Boolean,
        version: String?,
        externalVersionId: String?,
        install: Boolean,
        directOwner: String? = null,
    ): String {
        val id = UUID.randomUUID().toString()
        val job = InstallJob(
            id = id,
            title = title,
            subtitle = if (install) "Установка" else "Скачивание файла",
            phase = "queue",
            percent = 0f,
            message = if (_paused.value) PAUSED_LABEL else QUEUED_LABEL,
            status = JobStatus.queued,
            createdAt = System.currentTimeMillis(),
            kind = if (install) JobKind.install else JobKind.export,
        )
        submit(
            job,
            QueuedWork.CatalogInstall(
                id, title, adamId, bundleId, inStore, alreadyOwned, version, externalVersionId, install, directOwner,
                if (install) destination() else null,
            ),
        )
        return id
    }

    fun enqueueLocal(path: String, title: String, sign: Boolean, install: Boolean): String {
        val id = UUID.randomUUID().toString()
        val job = InstallJob(
            id = id,
            title = title,
            subtitle = if (sign) "Подготовка и установка" else "Свой файл",
            phase = "queue",
            percent = 0f,
            message = if (_paused.value) PAUSED_LABEL else QUEUED_LABEL,
            status = JobStatus.queued,
            createdAt = System.currentTimeMillis(),
            kind = if (sign) JobKind.sign else JobKind.install,
        )
        submit(job, QueuedWork.LocalIpa(id, path, sign, install, if (install) destination() else null))
        return id
    }

    fun cancel(id: String): Unit = synchronized(lock) {
        val cur = jobs[id] ?: return
        if (cur.status != JobStatus.queued && cur.status != JobStatus.running) return
        cancelledIds.add(id)
        if (cur.status == JobStatus.queued) {
            pending.remove(id)
            finishCancelled(id)
        } else {
            update(id) { it.copy(message = "Останавливаем…", phase = "cancel") }
        }
    }

    /** «Отменить ожидающие»: всё, что ещё не началось. Идущее дело не трогаем. */
    fun cancelPending(): Unit = synchronized(lock) {
        val ids = pending.toList().also { pending.clear() }
        ids.forEach {
            cancelledIds.add(it)
            finishCancelled(it)
        }
    }

    /**
     * Повторить упавшее или отменённое дело с тем же заданием.
     *
     * Номер дела сохраняем: файл загрузки привязан к нему, и докачка
     * продолжится с того места, где оборвалась.
     */
    fun retry(id: String): Boolean = synchronized(lock) {
        val cur = jobs[id] ?: return false
        if (cur.status != JobStatus.failed && cur.status != JobStatus.cancelled) return false
        if (works[id] == null) return false
        requeue(id)
    }

    private fun wifiTarget(id: String): InstallDestination? {
        val target = when (val work = works[id]) {
            is QueuedWork.LocalIpa -> work.destination
            is QueuedWork.CatalogInstall -> work.destination
            null -> null
        }
        return target?.takeIf { it.method == "wifi" && !it.udid.isNullOrBlank() }
    }

    fun canRetryOverUsb(id: String): Boolean = jobs[id]?.status == JobStatus.failed && wifiTarget(id) != null

    /** A manual cable retry always waits for the same paired phone, even after a selection change. */
    fun retryOverUsb(id: String): Boolean = synchronized(lock) {
        if (jobs[id]?.status != JobStatus.failed) return false
        val previous = wifiTarget(id) ?: return false
        val target = InstallDestination("usb", previous.udid, "")
        works[id] = when (val work = works[id]) {
            is QueuedWork.CatalogInstall -> work.copy(destination = target)
            is QueuedWork.LocalIpa -> work.copy(destination = target)
            null -> return false
        }
        requeue(id)
    }

    /** Keep the original Store owner, version and verified download, or the exact local file. */
    internal fun installShared(id: String, path: String, target: InstallDestination): Boolean = synchronized(lock) {
        if (target.method !in setOf("usb", "wifi") || target.udid.isNullOrBlank()) return false
        val job = jobs[id] ?: return false
        if (job.status != JobStatus.done || job.phase != "shared") return false
        works[id] = when (val work = works[id]) {
            is QueuedWork.CatalogInstall -> work.copy(destination = target)
            is QueuedWork.LocalIpa -> work.copy(path = path, sign = false, destination = target)
            null -> return false
        }
        requeue(id)
    }

    private fun requeue(id: String): Boolean {
        cancelledIds.remove(id)
        if (id !in pending) pending.add(id)
        update(id) {
            it.copy(
                status = JobStatus.queued,
                phase = "queue",
                percent = 0f,
                message = if (_paused.value) PAUSED_LABEL else QUEUED_LABEL,
                error = null,
                retryable = false,
            )
        }
        wake.trySend(Unit)
        return true
    }

    /** «Повторить все ошибки». Возвращает, сколько дел снова в очереди. */
    fun retryFailed(): Int =
        jobs.values.filter { it.status == JobStatus.failed }
            .sortedBy { it.createdAt }
            .count { retry(it.id) }

    /** Переставить ожидающее дело на позицию выше (-1) или ниже (+1). */
    fun move(id: String, direction: Int) {
        val moved = synchronized(lock) {
            val from = pending.indexOf(id)
            val to = from + direction.coerceIn(-1, 1)
            if (from < 0 || to < 0 || to >= pending.size || from == to) {
                false
            } else {
                pending.removeAt(from)
                pending.add(to, id)
                true
            }
        }
        if (moved) publish()
    }

    fun setPaused(value: Boolean): Unit = synchronized(lock) {
        if (_paused.value == value) return
        _paused.value = value
        // Подпись у ожидающих меняем вместе с флагом: так список заметно
        // меняется, и подписчики (служба, приложение) узнают о паузе из
        // того же jobsFlow, без отдельной подписки.
        val label = if (value) PAUSED_LABEL else QUEUED_LABEL
        jobs.keys.toList().forEach { id ->
            jobs.computeIfPresent(id) { _, cur ->
                if (cur.status == JobStatus.queued) cur.copy(message = label) else cur
            }
        }
        publish()
        if (!value) wake.trySend(Unit)
    }

    /** Есть ли работа, ради которой процесс должен жить в фоне. */
    fun hasActiveWork(list: List<InstallJob> = _jobsFlow.value): Boolean =
        list.any { it.status == JobStatus.running } ||
            (!_paused.value && list.any { it.status == JobStatus.queued })

    fun isCancelled(id: String): Boolean = cancelledIds.contains(id)

    fun usesLocalFile(path: String): Boolean = works.values.any { work ->
        work is QueuedWork.LocalIpa && work.path == path && jobs[work.jobId]?.status != JobStatus.done
    }

    fun throwIfCancelled(id: String) {
        if (cancelledIds.contains(id)) throw JobCancelledException()
    }

    /**
     * Снимок для экрана: сначала идущее, затем ожидающие в порядке очереди,
     * затем завершённые — свежие выше.
     */
    fun snapshot(): List<InstallJob> {
        val order = synchronized(lock) { pending.withIndex().associate { (i, id) -> id to i } }
        return jobs.values.sortedWith(
            compareBy<InstallJob>(
                {
                    when (it.status) {
                        JobStatus.running -> 0
                        JobStatus.queued -> 1
                        else -> 2
                    }
                },
                { order[it.id] ?: Int.MAX_VALUE },
                { -it.createdAt },
            ),
        )
    }

    /** Позиция дела среди ожидающих (0 — следующее) или -1. */
    fun pendingIndex(id: String): Int = synchronized(lock) { pending.indexOf(id) }

    fun pendingCount(): Int = synchronized(lock) { pending.size }

    fun historySnapshot(): List<ActionHistoryEntry> = synchronized(lock) { history.toList() }

    fun clearFinished(): Unit = synchronized(lock) {
        val removed = jobs.entries
            .filter { it.value.status != JobStatus.queued && it.value.status != JobStatus.running }
            .map { it.key }
        removed.forEach {
            jobs.remove(it)
            works.remove(it)
            cancelledIds.remove(it)
        }
        publish()
    }

    fun clearHistory() {
        synchronized(lock) { history.clear() }
        _historyFlow.value = emptyList()
    }

    private fun update(id: String, transform: (InstallJob) -> InstallJob) {
        // computeIfPresent атомарен: раньше «прочитать-изменить-записать» из
        // рабочего потока и с главного (кнопка «Стоп») затирали друг друга.
        jobs.computeIfPresent(id) { _, cur -> transform(cur) } ?: return
        publish()
    }

    private fun publish() = synchronized(lock) {
        _jobsFlow.value = snapshot()
    }

    private fun finishCancelled(id: String) {
        update(id) {
            it.copy(
                status = JobStatus.cancelled,
                message = "Остановлено",
                phase = "cancelled",
                error = null,
                retryable = true,
            )
        }
        pushHistory(id, "cancelled")
    }

    private fun pushHistory(id: String, status: String) {
        val job = jobs[id] ?: return
        val next = synchronized(lock) {
            // Одно и то же завершение не пишем дважды подряд.
            val top = history.firstOrNull()
            if (top != null && top.id == id && top.status == status && top.kind != "shared") return
            if (job.phase != "shared") history.removeAll { it.id == id && it.kind == "shared" }
            history.add(
                0,
                ActionHistoryEntry(
                    id = id,
                    title = job.title,
                    subtitle = job.subtitle,
                    status = status,
                    kind = if (job.phase == "shared") "shared" else job.kind.name,
                    finishedAt = System.currentTimeMillis(),
                ),
            )
            if (history.size > 80) history.removeAt(history.lastIndex)
            history.toList()
        }
        _historyFlow.value = next
    }
}

private const val QUEUED_LABEL = "В очереди"
private const val PAUSED_LABEL = "Очередь на паузе"

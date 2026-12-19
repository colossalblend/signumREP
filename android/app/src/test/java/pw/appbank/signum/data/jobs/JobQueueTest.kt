package pw.appbank.signum.data.jobs

import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.coroutines.flow.first
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.assertThrows
import org.junit.Test
import pw.appbank.signum.data.models.JobStatus
import java.util.Collections

class JobQueueTest {

    private fun local(queue: JobQueue, name: String) = queue.enqueueLocal("/tmp/$name.ipa", name, false, true)

    @Test fun temporaryUsbHandleCannotSwitchPhonesAfterIdentification() {
        val destination = InstallDestination("usb", "usb-12", "")
        destination.bind("12345678-abcdef1234567890")
        destination.bind("12345678ABCDEF1234567890")
        assertThrows(IllegalStateException::class.java) { destination.bind("12345678-abcdef1234567891") }
        assertEquals("12345678ABCDEF1234567890", destination.udid)
    }

    @Test fun queuedInstallKeepsChosenDeviceAndMethodThroughRetry() = runBlocking {
        val first = InstallDestination("usb", "first", "")
        var selected = first
        val seen = mutableListOf<InstallDestination?>()
        val queue = JobQueue(destination = { selected }) { work, _ ->
            seen += (work as QueuedWork.CatalogInstall).destination
            if (seen.size == 1) error("SIGNUM_2FA_REQUIRED:test")
        }
        queue.setPaused(true)
        val id = queue.enqueueCatalog("Demo", "389801252", "com.example", true, true, null, null, true, "demo@example.org")
        selected = InstallDestination("server", "other", "")
        queue.setPaused(false)
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.failed } }
        assertTrue(queue.retry(id))
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.done } }
        assertEquals(listOf(first, first), seen)
    }

    @Test fun cancellingOneTransferDoesNotTerminateQueue() = runBlocking {
        val queue = JobQueue { work, _ ->
            if ((work as QueuedWork.LocalIpa).path.endsWith("a.ipa")) throw kotlinx.coroutines.CancellationException()
        }
        local(queue, "a")
        local(queue, "b")
        withTimeout(5_000) { queue.jobsFlow.first { list -> list.any { it.status == JobStatus.done } } }
        assertEquals(mapOf("a" to JobStatus.cancelled, "b" to JobStatus.done), queue.snapshot().associate { it.title to it.status })
    }

    @Test
    fun runsInOrderAndRespectsMove() = runBlocking {
        val gate = CompletableDeferred<Unit>()
        val ran = Collections.synchronizedList(mutableListOf<String>())
        val queue = JobQueue { work, _ ->
            val id = (work as QueuedWork.LocalIpa).path
            if (ran.isEmpty()) gate.await()
            ran.add(id)
        }
        local(queue, "a")
        val b = local(queue, "b")
        val c = local(queue, "c")
        // a уже взято в работу и ждёт; переставляем c выше b.
        withTimeout(5_000) { queue.jobsFlow.first { list -> list.any { it.status == JobStatus.running } } }
        queue.move(c, -1)
        assertEquals(0, queue.pendingIndex(c))
        assertEquals(1, queue.pendingIndex(b))
        gate.complete(Unit)
        withTimeout(5_000) { queue.jobsFlow.first { list -> list.all { it.status == JobStatus.done } } }
        assertEquals(listOf("/tmp/a.ipa", "/tmp/c.ipa", "/tmp/b.ipa"), ran.toList())
    }

    @Test
    fun failedJobCanBeRetried() = runBlocking {
        var attempts = 0
        val queue = JobQueue { _, _ ->
            attempts++
            // Префикс 2FA: Errors.localize не отправляет такое в журнал, тест не ходит в сеть.
            if (attempts == 1) error("SIGNUM_2FA_REQUIRED:test")
        }
        val id = local(queue, "x")
        withTimeout(5_000) { queue.jobsFlow.first { list -> list.any { it.id == id && it.status == JobStatus.failed } } }
        assertTrue(queue.jobsFlow.value.first { it.id == id }.retryable)
        assertTrue(queue.retry(id))
        withTimeout(5_000) { queue.jobsFlow.first { list -> list.any { it.id == id && it.status == JobStatus.done } } }
        assertEquals(2, attempts)
    }

    @Test
    fun pauseHoldsPendingAndCancelPendingDropsThem() = runBlocking {
        val queue = JobQueue { _, _ -> }
        queue.setPaused(true)
        val a = local(queue, "a")
        val b = local(queue, "b")
        assertEquals(2, queue.pendingCount())
        assertTrue(!queue.hasActiveWork())
        queue.cancelPending()
        assertEquals(0, queue.pendingCount())
        val statuses = queue.jobsFlow.value.associate { it.id to it.status }
        assertEquals(JobStatus.cancelled, statuses[a])
        assertEquals(JobStatus.cancelled, statuses[b])
        queue.setPaused(false)
    }
}

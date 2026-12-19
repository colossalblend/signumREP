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

    @Test fun qrHandoffRetainsOwnerVersionAndJobAndOnlyQueuesOnce() = runBlocking {
        val server = InstallDestination("server", null, "")
        val phone = InstallDestination("usb", "phone", "")
        val attempts = mutableListOf<QueuedWork.CatalogInstall>()
        val queue = JobQueue(destination = { server }) { work, progress ->
            attempts += work as QueuedWork.CatalogInstall
            if (work.destination === server) progress(100f, "shared", "Готово")
        }
        val id = queue.enqueueCatalog("Demo", "389801252", "org.example", true, true, "2.0", "300", true, "demo@example.org")
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.done } }
        queue.setPaused(true)
        assertTrue(!queue.installShared(id, "", server))
        assertTrue(!queue.installShared(id, "", InstallDestination("usb", null, "")))
        assertTrue(queue.installShared(id, "", phone))
        assertTrue(!queue.installShared(id, "", phone))
        assertEquals(1, queue.pendingCount())
        queue.setPaused(false)
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.done } }
        assertEquals(attempts.first().copy(destination = phone), attempts.last())
        assertTrue(!queue.installShared(id, "", phone))
    }

    @Test fun qrHandoffUsesThePreparedLocalFileWithoutSigningItAgain() = runBlocking {
        val phone = InstallDestination("wifi", "phone", "192.168.10.3")
        val prepared = CompletableDeferred<QueuedWork.LocalIpa>()
        val queue = JobQueue(destination = { InstallDestination("server", null, "") }) { work, progress ->
            val ipa = work as QueuedWork.LocalIpa
            if (ipa.destination?.method == "server") progress(100f, "shared", "Готово") else prepared.complete(ipa)
        }
        val id = queue.enqueueLocal("original.ipa", "Test", true, true)
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.done } }
        assertTrue(queue.installShared(id, "prepared.ipa", phone))
        assertEquals(QueuedWork.LocalIpa(id, "prepared.ipa", false, true, phone), withTimeout(5_000) { prepared.await() })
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

    @Test fun wirelessFailureAllowsManualCableRetryOnlyForTheOriginalPhone() = runBlocking {
        var target = InstallDestination("wifi", "first", "192.168.10.3")
        val retry = CompletableDeferred<InstallDestination>()
        val queue = JobQueue(destination = { target }) { work, _ ->
            val dest = checkNotNull((work as QueuedWork.LocalIpa).destination)
            if (dest.method == "wifi") error("SIGNUM_2FA_REQUIRED:test")
            retry.complete(dest)
        }
        val id = local(queue, "wifi")
        withTimeout(5_000) { queue.jobsFlow.first { it.single().status == JobStatus.failed } }
        target = InstallDestination("usb", "second", "")
        assertTrue(queue.canRetryOverUsb(id))
        assertTrue(queue.retryOverUsb(id))
        val next = withTimeout(5_000) { retry.await() }
        assertEquals("usb", next.method)
        assertEquals("first", next.udid)
        assertTrue(!queue.retryOverUsb(id))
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

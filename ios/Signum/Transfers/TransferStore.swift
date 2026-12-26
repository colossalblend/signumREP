import Combine
import Foundation
import UIKit

@MainActor
final class TransferStore: NSObject, ObservableObject {
    static let shared = TransferStore()

    @Published private(set) var jobs: [TransferJob] = []

    private let files = TransferFiles(directory: URL.applicationSupportDirectory.appendingPathComponent("SignumTransfers", isDirectory: true))
    private let delegate = TransferSession()
    private lazy var background = delegate.makeSession(background: true)
    private lazy var local = delegate.makeSession(background: false)
    private var downloads: [UUID: URLSessionDownloadTask] = [:]
    private var workers: [UUID: Task<Void, Never>] = [:]
    private var localSources: [UUID: URL] = [:]
    private var backgroundTime: [UUID: UIBackgroundTaskIdentifier] = [:]
    private var completions: [() -> Void] = []
    private var finishedEvents = false
    private var storageAvailable = false

    override init() {
        super.init()
        delegate.owner = self
        do {
            try files.prepare()
            jobs = try files.load()
            storageAvailable = true
            restore()
        } catch {
            jobs = [TransferJob(id: UUID(), name: "Загрузки", state: .failed,
                                errorMessage: "Не удалось открыть хранилище загрузок.", createdAt: Date())]
        }
    }

    func download(_ url: URL) {
        guard storageAvailable, SignumLink.isDownloadAllowed(url) else { return }
        if let known = jobs.first(where: { $0.downloadURL == url && $0.state != .ready }) {
            retry(known)
            return
        }
        let name = url.pathExtension.lowercased() == "ipa" ? url.lastPathComponent : "Приложение.ipa"
        start(TransferJob(id: UUID(), name: name, createdAt: Date(), downloadURL: url))
    }

    func importFile(_ url: URL) {
        guard storageAvailable, url.isFileURL else { return }
        if let known = jobs.first(where: { localSources[$0.id] == url }) {
            localSources[known.id] = url
            retry(known)
            return
        }
        let job = TransferJob(id: UUID(), name: url.lastPathComponent, createdAt: Date())
        localSources[job.id] = url
        start(job)
    }

    func cancel(_ job: TransferJob) {
        guard var current = current(job), current.state.isActive else { return }
        stop(current.attempt)
        current.state = .cancelled
        do {
            try files.remove(current.attempt)
            save(current)
        } catch {
            fail(current, "Не удалось удалить незавершённую копию.")
        }
    }

    func retry(_ job: TransferJob) {
        guard var current = current(job), current.state == .failed || current.state == .cancelled else { return }
        guard current.downloadURL != nil || localSources[current.id] != nil else {
            current.errorMessage = "Выберите исходный IPA в Файлах ещё раз."
            current.state = .failed
            save(current)
            return
        }
        do {
            try files.remove(current.attempt)
        } catch {
            fail(current, "Не удалось удалить предыдущую копию.")
            return
        }
        start(TransferJob(id: current.id, name: current.name, createdAt: current.createdAt, downloadURL: current.downloadURL))
    }

    func remove(_ job: TransferJob) {
        guard let current = current(job) else { return }
        stop(current.attempt)
        do {
            try files.remove(current.attempt)
            let remaining = jobs.filter { $0.id != current.id }
            try files.save(remaining)
            jobs = remaining
            localSources[current.id] = nil
        } catch {
            fail(current, "Не удалось удалить загрузку.")
        }
    }

    func handleBackgroundEvents(identifier: String, completion: @escaping () -> Void) {
        guard identifier == TransferNetwork.backgroundID, storageAvailable else {
            completion()
            return
        }
        completions.append(completion)
        if finishedEvents { backgroundEventsFinished() }
    }

    func backgroundEventsFinished() {
        finishedEvents = completions.isEmpty
        let callbacks = completions
        completions.removeAll()
        for callback in callbacks { callback() }
    }

    private func current(_ job: TransferJob) -> TransferJob? {
        guard storageAvailable else { return nil }
        return jobs.first { $0.id == job.id && $0.attempt == job.attempt }
    }

    @discardableResult
    private func save(_ job: TransferJob) -> Bool {
        var next = jobs
        let index: Int
        if let existing = next.firstIndex(where: { $0.id == job.id }) {
            index = existing
            next[existing] = job
        } else {
            index = 0
            next.insert(job, at: 0)
        }
        do {
            try files.save(next)
            jobs = next
            return true
        } catch {
            next[index].state = .failed
            next[index].errorMessage = "Не удалось сохранить состояние загрузки."
            next[index].fileURL = nil
            next[index].metadata = nil
            jobs = next
            return false
        }
    }

    private func start(_ job: TransferJob) {
        guard let url = job.downloadURL else {
            inspect(job, importing: localSources[job.id])
            return
        }
        guard SignumLink.isDownloadAllowed(url), save(job) else { return }
        let isLocal = url.scheme?.lowercased() == "http"
        if isLocal { extendExecution(job.attempt) }
        let task = (isLocal ? local : background).downloadTask(with: url)
        task.taskDescription = job.attempt.uuidString
        downloads[job.attempt] = task
        task.resume()
    }

    private func restore() {
        var pending: Set<UUID> = []
        for job in jobs where job.state.isActive {
            if FileManager.default.fileExists(atPath: files.archive(job.attempt).path) {
                inspect(job)
            } else if job.downloadURL?.scheme?.lowercased() == "https", job.state != .inspecting {
                pending.insert(job.attempt)
            } else {
                fail(job, "Передача прервана. Повторите загрузку или выберите IPA заново.")
            }
        }
        background.getAllTasks { [weak self, pending] tasks in
            Task { @MainActor [weak self] in self?.reconcile(tasks, pending: pending) }
        }
    }

    private func reconcile(_ tasks: [URLSessionTask], pending: Set<UUID>) {
        var missing = pending
        for task in tasks {
            guard let task = task as? URLSessionDownloadTask, let job = downloadingJob(task) else {
                task.cancel()
                continue
            }
            missing.remove(job.attempt)
            downloads[job.attempt] = task
            progress(task, received: task.countOfBytesReceived, expected: task.countOfBytesExpectedToReceive)
            if task.state == .suspended { task.resume() }
        }
        for job in jobs where missing.contains(job.attempt) && (job.state == .queued || job.state == .downloading) {
            fail(job, "Загрузка прервана. Повторите попытку.")
        }
    }

    private func downloadingJob(_ task: URLSessionTask) -> TransferJob? {
        guard let token = task.taskDescription, let url = task.originalRequest?.url else { return nil }
        return jobs.first {
            $0.attempt.uuidString == token && $0.downloadURL == url && ($0.state == .queued || $0.state == .downloading)
        }
    }

    func progress(_ task: URLSessionDownloadTask, received: Int64, expected: Int64) {
        guard var job = downloadingJob(task), let i = jobs.firstIndex(where: { $0.id == job.id }) else { return }
        if let source = job.downloadURL, let current = task.currentRequest?.url,
           current.absoluteString != source.absoluteString, !TransferNetwork.canRedirect(from: source, to: current) {
            task.cancel()
            fail(job, "Сервер перенаправил запрос на недопустимый адрес.")
            return
        }
        guard max(received, expected) < TransferFiles.sizeLimit else {
            task.cancel()
            fail(job, "Размер IPA превышает допустимый предел.")
            return
        }
        job.state = .downloading
        job.received = max(0, received)
        job.expected = expected > 0 ? expected : nil
        jobs[i] = job
    }

    func downloadFailed(_ task: URLSessionTask) {
        guard let job = downloadingJob(task) else { return }
        fail(job, "Не удалось загрузить IPA. Проверьте подключение и ссылку.")
    }

    func downloadFinished(_ task: URLSessionDownloadTask, temporary: URL) {
        guard let job = downloadingJob(task), let source = job.downloadURL else { return }
        downloads[job.attempt] = nil
        guard TransferNetwork.accepts(task.response, from: source) else {
            fail(job, "Сервер отклонил запрос или перенаправил его на недопустимый адрес.")
            return
        }
        do {
            try files.adopt(temporary, for: job.attempt)
            inspect(job)
        } catch {
            fail(job, "Не удалось сохранить загруженный файл.")
        }
    }

    private func inspect(_ job: TransferJob, importing source: URL? = nil) {
        let attempt = job.attempt
        var active = job
        active.state = .inspecting
        guard save(active) else { stop(attempt); return }
        extendExecution(attempt)
        workers[attempt] = Task.detached(priority: .utility) { [weak self, files] in
            if let source {
                do {
                    try files.copy(source, for: attempt)
                } catch let error as IPAInspectionError {
                    await self?.inspectionFinished(attempt, error: error.errorDescription)
                    return
                } catch {
                    await self?.inspectionFinished(attempt, error: "Не удалось скопировать IPA из Файлов.")
                    return
                }
            }
            do {
                try Task.checkCancellation()
                let url = files.archive(attempt)
                let size = try TransferFiles.size(of: url)
                let metadata = try IPAInspector.inspect(url)
                guard metadata.fileSize == size else { throw CocoaError(.fileReadCorruptFile) }
                try Task.checkCancellation()
                await self?.inspectionFinished(attempt, metadata: metadata)
            } catch let error as IPAInspectionError {
                await self?.inspectionFinished(attempt, error: error.errorDescription)
            } catch {
                await self?.inspectionFinished(attempt, error: "Не удалось проверить IPA. Проверьте содержимое архива.")
            }
        }
    }

    private func inspectionFinished(_ attempt: UUID, metadata: IPAMetadata? = nil, error: String? = nil) {
        guard var job = jobs.first(where: { $0.attempt == attempt && $0.state == .inspecting }) else {
            // A cancelled file provider may have completed its copy after removal.
            try? files.remove(attempt)
            return
        }
        workers[attempt] = nil
        endExecution(attempt)
        guard let metadata else { fail(job, error ?? "Некорректный IPA."); return }
        guard !jobs.contains(where: { $0.state == .ready && $0.metadata?.sha256 == metadata.sha256 }) else {
            fail(job, "Такой IPA уже есть в загрузках.")
            return
        }
        job.state = .ready
        // A QR session or signed CDN link is only needed until the file is in our library.
        job.downloadURL = nil
        job.name = metadata.name
        job.metadata = metadata
        job.received = metadata.fileSize
        job.expected = metadata.fileSize
        job.fileURL = files.archive(attempt)
        if save(job) { localSources[job.id] = nil }
    }

    private func fail(_ job: TransferJob, _ message: String) {
        stop(job.attempt)
        var failed = job
        failed.state = .failed
        failed.fileURL = nil
        failed.metadata = nil
        failed.errorMessage = message
        do {
            try files.remove(job.attempt)
        } catch {
            failed.errorMessage = "Не удалось удалить копию IPA."
        }
        save(failed)
    }

    private func stop(_ attempt: UUID) {
        downloads.removeValue(forKey: attempt)?.cancel()
        workers.removeValue(forKey: attempt)?.cancel()
        endExecution(attempt)
    }

    private func extendExecution(_ attempt: UUID) {
        guard backgroundTime[attempt] == nil else { return }
        backgroundTime[attempt] = UIApplication.shared.beginBackgroundTask(withName: "Signum IPA") { [weak self] in
            Task { @MainActor [weak self] in self?.endExecution(attempt) }
        }
    }

    private func endExecution(_ attempt: UUID) {
        if let token = backgroundTime.removeValue(forKey: attempt), token != .invalid {
            UIApplication.shared.endBackgroundTask(token)
        }
    }
}

import Foundation

enum TransferState: String, Codable, Sendable {
    case queued, downloading, inspecting, ready, failed, cancelled

    var isActive: Bool { self == .queued || self == .downloading || self == .inspecting }
}

struct TransferJob: Identifiable, Codable, Equatable, Sendable {
    let id: UUID
    var name: String
    var state: TransferState = .queued
    var received: Int64 = 0
    var expected: Int64?
    var errorMessage: String?
    var fileURL: URL?
    var metadata: IPAMetadata?
    let createdAt: Date
    var attempt = UUID()
    var downloadURL: URL?

    private enum CodingKeys: String, CodingKey {
        case id, name, state, received, expected, errorMessage, metadata, createdAt, attempt, downloadURL
    }
}

struct TransferFiles: Sendable {
    static let sizeLimit = Int64(UInt32.max)
    let directory: URL

    private var index: URL { directory.appendingPathComponent("transfers.json") }

    func archive(_ attempt: UUID) -> URL {
        directory.appendingPathComponent(attempt.uuidString + ".ipa")
    }

    private func partial(_ attempt: UUID) -> URL {
        directory.appendingPathComponent(attempt.uuidString + ".part")
    }

    func prepare() throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true,
                                                attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication])
        var root = directory
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try root.setResourceValues(values)
    }

    func load() throws -> [TransferJob] {
        guard FileManager.default.fileExists(atPath: index.path) else { return [] }
        var jobs = try JSONDecoder().decode([TransferJob].self, from: Data(contentsOf: index))
        guard Set(jobs.map(\.id)).count == jobs.count, Set(jobs.map(\.attempt)).count == jobs.count else {
            throw CocoaError(.fileReadCorruptFile)
        }
        for i in jobs.indices {
            if let url = jobs[i].downloadURL, !SignumLink.isDownloadAllowed(url) {
                throw CocoaError(.fileReadCorruptFile)
            }
            if jobs[i].state == .ready {
                let url = archive(jobs[i].attempt)
                if let metadata = jobs[i].metadata, (try? Self.size(of: url)) == metadata.fileSize {
                    jobs[i].fileURL = url
                } else {
                    jobs[i].state = .failed
                    jobs[i].metadata = nil
                    jobs[i].errorMessage = "Копия IPA отсутствует или повреждена."
                }
            }
        }
        return jobs
    }

    func save(_ jobs: [TransferJob]) throws {
        for job in jobs {
            if let url = job.downloadURL, !SignumLink.isDownloadAllowed(url) {
                throw CocoaError(.fileWriteInvalidFileName)
            }
        }
        // Retrying expired QR codes and signed links requires a new user selection after relaunch.
        let persisted = jobs.map { job in
            var copy = job
            if let url = copy.downloadURL, url.scheme?.lowercased() == "http" || (!copy.state.isActive && url.query != nil) {
                copy.downloadURL = nil
            }
            return copy
        }
        try JSONEncoder().encode(persisted).write(to: index, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    static func size(of url: URL) throws -> Int64 {
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true, let size = values.fileSize, size > 0 else {
            throw CocoaError(.fileReadCorruptFile)
        }
        guard Int64(size) < sizeLimit else { throw IPAInspectionError.limitExceeded }
        return Int64(size)
    }

    func adopt(_ temporary: URL, for attempt: UUID) throws {
        let destination = archive(attempt)
        _ = try Self.size(of: temporary)
        try FileManager.default.moveItem(at: temporary, to: destination)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                              ofItemAtPath: destination.path)
    }

    func copy(_ source: URL, for attempt: UUID) throws {
        guard source.isFileURL, source.host?.isEmpty != false, source.user == nil, source.password == nil else {
            throw CocoaError(.fileReadUnsupportedScheme)
        }
        let scoped = source.startAccessingSecurityScopedResource()
        defer { if scoped { source.stopAccessingSecurityScopedResource() } }
        let staging = partial(attempt)
        var coordinationError: NSError?
        var copyError: Error?
        let coordinator = NSFileCoordinator(filePresenter: nil)
        coordinator.coordinate(readingItemAt: source, options: .withoutChanges, error: &coordinationError) { url in
            do {
                try Task.checkCancellation()
                let size = try Self.size(of: url)
                try FileManager.default.copyItem(at: url, to: staging)
                try Task.checkCancellation()
                guard try Self.size(of: staging) == size else { throw CocoaError(.fileReadCorruptFile) }
                try adopt(staging, for: attempt)
            } catch {
                copyError = error
            }
        }
        if let coordinationError { throw coordinationError }
        if let copyError { throw copyError }
    }

    func remove(_ attempt: UUID) throws {
        let manager = FileManager.default
        for url in [partial(attempt), archive(attempt)] where manager.fileExists(atPath: url.path) {
            let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey])
            guard values.isRegularFile == true, values.isSymbolicLink != true else { throw CocoaError(.fileWriteNoPermission) }
            try manager.removeItem(at: url)
        }
    }
}

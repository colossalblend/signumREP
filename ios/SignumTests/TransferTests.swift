import Foundation
import XCTest
@testable import Signum

final class TransferTests: XCTestCase {
    private let desktop = "http://192.168.1.5:8080/1a2b3c4d-5678-4123-a123-123456789abc/app.ipa"

    func testHTTPSRedirectsNeverAcceptCredentialsOrDowngrades() throws {
        let source = try XCTUnwrap(URL(string: "https://example.org/download.ipa"))
        let cdn = try XCTUnwrap(URL(string: "https://cdn.example.org/item.ipa?part=1"))
        XCTAssertTrue(TransferNetwork.canRedirect(from: source, to: cdn))
        for text in [desktop, "http://example.org/item.ipa", "https://user:pass@example.org/item.ipa", "file:///item.ipa"] {
            let target = try XCTUnwrap(URL(string: text))
            XCTAssertFalse(TransferNetwork.canRedirect(from: source, to: target))
            XCTAssertFalse(TransferNetwork.accepts(response(target), from: source))
        }
    }

    func testDesktopOnlyAcceptsItsExactSuccessfulResponse() throws {
        let source = try XCTUnwrap(URL(string: desktop))
        XCTAssertTrue(TransferNetwork.accepts(response(source), from: source))
        XCTAssertFalse(TransferNetwork.accepts(nil, from: source))
        for status in [204, 301, 307, 401, 404, 500] {
            XCTAssertFalse(TransferNetwork.accepts(response(source, status: status), from: source))
        }
        for text in [desktop + "?extra=1", desktop.replacingOccurrences(of: ":8080", with: ":8081"), "https://example.org/app.ipa"] {
            let target = try XCTUnwrap(URL(string: text))
            XCTAssertFalse(TransferNetwork.canRedirect(from: source, to: target))
            XCTAssertFalse(TransferNetwork.accepts(response(target), from: source))
        }
    }

    func testImportPersistsRelativeIdentityAndRemovalLeavesSourceIntact() throws {
        let files = try temporaryFiles()
        let source = files.directory.deletingLastPathComponent().appendingPathComponent("original.ipa")
        let data = Data([1, 2, 3])
        try data.write(to: source)
        var job = TransferJob(id: UUID(), name: "Demo", state: .ready, createdAt: Date())
        try files.copy(source, for: job.attempt)
        job.fileURL = source
        job.metadata = IPAMetadata(name: "Demo", bundleID: "org.example.demo", version: nil, build: nil,
                                   minimumOS: nil, sha256: String(repeating: "a", count: 64), fileSize: Int64(data.count))
        try files.save([job])
        let index = try Data(contentsOf: files.directory.appendingPathComponent("transfers.json"))
        let records = try XCTUnwrap(JSONSerialization.jsonObject(with: index) as? [[String: Any]])
        XCTAssertNil(records.first?["fileURL"])
        XCTAssertNil(records.first?["downloadURL"])
        let restored = try XCTUnwrap(files.load().first)
        XCTAssertEqual(restored.id, job.id)
        XCTAssertEqual(restored.state, .ready)
        XCTAssertEqual(restored.fileURL, files.archive(job.attempt))
        try files.remove(job.attempt)
        XCTAssertEqual(try Data(contentsOf: source), data)
        let missing = try XCTUnwrap(files.load().first)
        XCTAssertEqual(missing.state, .failed)
        XCTAssertNil(missing.fileURL)
        XCTAssertNil(missing.metadata)
    }

    func testIndexDoesNotRetainQRSessionOrCompletedSignedLink() throws {
        let files = try temporaryFiles()
        let qr = try XCTUnwrap(URL(string: "http://192.168.10.3:5001/01234567-89ab-4cde-8123-456789abcdef/app.ipa"))
        let signed = try XCTUnwrap(URL(string: "https://example.org/demo.ipa?ticket=once"))
        let first = TransferJob(id: UUID(), name: "LAN", createdAt: Date(), downloadURL: qr)
        let second = TransferJob(id: UUID(), name: "Web", state: .failed, createdAt: Date(), downloadURL: signed)
        try files.save([first, second])
        let restored = try files.load()
        XCTAssertEqual(restored.count, 2)
        XCTAssertTrue(restored.allSatisfy { $0.downloadURL == nil })
    }

    func testRestorationRejectsAmbiguousAttemptsAndInvalidSources() throws {
        let files = try temporaryFiles()
        let source = try XCTUnwrap(URL(string: "https://example.org/demo.ipa"))
        let first = TransferJob(id: UUID(), name: "Demo", createdAt: Date(), downloadURL: source)
        var other = TransferJob(id: UUID(), name: "Other", createdAt: Date())
        try files.save([first, other])
        XCTAssertEqual(try files.load().map(\.attempt), [first.attempt, other.attempt])
        other.attempt = first.attempt
        let index = files.directory.appendingPathComponent("transfers.json")
        try JSONEncoder().encode([first, other]).write(to: index)
        XCTAssertThrowsError(try files.load())
        other.downloadURL = files.directory
        XCTAssertThrowsError(try files.save([other]))
        try JSONEncoder().encode([other]).write(to: index)
        XCTAssertThrowsError(try files.load())
    }

    func testEmptyFileAndDirectoryCannotBeAdoptedOrRecursivelyRemoved() throws {
        let files = try temporaryFiles()
        let attempt = UUID()
        let empty = files.directory.appendingPathComponent("empty.ipa")
        try Data().write(to: empty)
        XCTAssertThrowsError(try files.adopt(empty, for: attempt))
        let folder = files.archive(attempt)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
        XCTAssertThrowsError(try files.remove(attempt))
        XCTAssertTrue(FileManager.default.fileExists(atPath: folder.path))
    }

    private func response(_ url: URL, status: Int = 200) -> HTTPURLResponse? {
        HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: nil)
    }

    private func temporaryFiles() throws -> TransferFiles {
        let parent = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        let files = TransferFiles(directory: parent.appendingPathComponent("Transfers", isDirectory: true))
        try files.prepare()
        addTeardownBlock { try FileManager.default.removeItem(at: parent) }
        return files
    }
}

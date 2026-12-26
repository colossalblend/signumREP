import Combine
import Foundation
import XCTest
@testable import Signum

final class DevicePackageTests: XCTestCase {
    func testReadActualBuildProducedForIPhone() throws {
        guard let package = Bundle(for: Self.self).url(forResource: "DeviceBuild", withExtension: "zip") else {
            throw XCTSkip("Архив для устройства подставляет GitHub Actions после сборки Release.")
        }
        let info = try IPAInspector.inspect(package)
        XCTAssertEqual(info.bundleID, "pw.appbank.signum.ios")
        XCTAssertEqual(info.name, "Signum")
        XCTAssertEqual(info.version, Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String)
        XCTAssertEqual(info.sha256.count, 64)
        XCTAssertGreaterThan(info.fileSize, 100_000)
    }

    @MainActor
    func testImportDeduplicatesByContentsAndKeepsSource() async throws {
        guard let package = Bundle(for: Self.self).url(forResource: "DeviceBuild", withExtension: "zip") else {
            throw XCTSkip("Нужен архив из GitHub Actions.")
        }
        let store = TransferStore.shared
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let first = folder.appendingPathComponent("First.ipa")
        let second = folder.appendingPathComponent("Second.ipa")
        try FileManager.default.copyItem(at: package, to: first)
        try FileManager.default.copyItem(at: package, to: second)
        let existing = Set(store.jobs.map(\.id))
        defer { for job in store.jobs where !existing.contains(job.id) { store.remove(job) } }
        let done = expectation(description: "Both copies processed")
        let subscription = store.$jobs.sink { jobs in
            let added = jobs.filter { !existing.contains($0.id) }
            if added.count == 2 && added.allSatisfy({ !$0.state.isActive }) { done.fulfill() }
        }
        store.importFile(first)
        store.importFile(second)
        await fulfillment(of: [done], timeout: 30)
        subscription.cancel()
        let added = store.jobs.filter { !existing.contains($0.id) }
        XCTAssertEqual(added.filter { $0.state == .ready }.count, 1)
        XCTAssertEqual(added.filter { $0.state == .failed }.count, 1)
        for job in added { store.remove(job) }
        XCTAssertTrue(FileManager.default.fileExists(atPath: first.path))
        XCTAssertTrue(FileManager.default.fileExists(atPath: second.path))
    }
}

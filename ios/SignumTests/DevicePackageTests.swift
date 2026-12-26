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

    func testBundledCatalogIsUsableOffline() throws {
        let file = try XCTUnwrap(Bundle.main.url(forResource: "CatalogSeed", withExtension: "json"))
        let feed = try XCTUnwrap(try JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let apps = try XCTUnwrap(feed["apps"] as? [[String: Any]])
        XCTAssertGreaterThan(apps.count, 50)
        XCTAssertEqual(Set(apps.compactMap { $0["id"] as? String }).count, apps.count)
        XCTAssertTrue(apps.allSatisfy { !($0["title"] as? String ?? "").isEmpty })
    }
}

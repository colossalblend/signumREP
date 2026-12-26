import Foundation
import XCTest
@testable import Signum

final class LinkTests: XCTestCase {
    private let sessionID = "01234567-89ab-4cde-8012-3456789abcde"
    private let package = ["kind": "software-package", "url": "https://cdn.example.org/app.ipa?a=1&b=2"]
    private let metadata = ["kind": "software", "title": "Демо & QA",
                            "bundle-identifier": "org.example.demo-app", "bundle-version": "7.2.1"]

    func testHTTPSDownloadsPreserveSignedQueries() throws {
        for text in ["https://cdn.example.org/My%20App.IPA", "https://cdn.example.org/get?sig=a%2Bb%2F%3D&v=1"] {
            let url = try XCTUnwrap(URL(string: text))
            XCTAssertEqual(try SignumLink.parse(text), .download(url))
            XCTAssertTrue(SignumLink.isDownloadAllowed(url))
        }
    }

    func testAppleLinksAndPlistsAreNotDownloads() throws {
        let store = try XCTUnwrap(URL(string: "https://apps.apple.com/us/app/demo/id123?mt=8"))
        let flight = try XCTUnwrap(URL(string: "https://testflight.apple.com/join/ABcd1234"))
        let manifest = try XCTUnwrap(URL(string: "https://example.org/build.plist?v=1"))
        XCTAssertEqual(try SignumLink.parse(store.absoluteString), .store(store))
        XCTAssertEqual(try SignumLink.parse(flight.absoluteString), .testFlight(flight))
        XCTAssertEqual(try SignumLink.parse(manifest.absoluteString), .manifest(manifest))
        for url in [store, flight, manifest] { XCTAssertFalse(SignumLink.isDownloadAllowed(url)) }
    }

    func testRejectsAmbiguousAndInjectedLinks() {
        for text in ["", "example.org/app.ipa", "//example.org/app.ipa", "File:///tmp/a.ipa",
                     "javascript:alert(1)", "data:text/plain,foo", "https:///app.ipa", "https://example.org/",
                     "https://user:pass@example.org/a.ipa", "https://@example.org/a.ipa",
                     "https://example.org:0/a.ipa", "https://example.org:65536/a.ipa",
                     "https://example.org/a.ipa#other", "https://example.org/a.ipa?x=%0d%0aHeader:value",
                     "https://example.org/a%00.ipa", "https://example.org/a%5C.ipa", "https://example.org/%zz.ipa",
                     "https://example.org/app.ipa\nhttps://other.example.org/b.ipa",
                     "https://apps.apple.com@evil.example.org/a.ipa", "https://apps.apple.com.evil.example.org/app/id1",
                     "https://testflight.apple.com.evil.example.org/join/ABcd1234", "https://apps.apple.com:9443/app/id1"] {
            XCTAssertThrowsError(try SignumLink.parse(text), text)
            if let url = URL(string: text, encodingInvalidCharacters: false) {
                XCTAssertFalse(SignumLink.isDownloadAllowed(url), text)
            }
        }
    }

    func testDesktopQRResolvesOnlyToItsSessionAsset() throws {
        for host in ["10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.2"] {
            let base = "http://\(host):40000/\(sessionID)"
            let page = try XCTUnwrap(URL(string: base))
            let asset = try XCTUnwrap(URL(string: base + "/app.ipa"))
            XCTAssertEqual(try SignumLink.parse(base), .download(asset))
            XCTAssertEqual(try SignumLink.parse(asset.absoluteString), .download(asset))
            XCTAssertFalse(SignumLink.isDownloadAllowed(page))
            XCTAssertTrue(SignumLink.isDownloadAllowed(asset))
        }
    }

    func testDesktopHTTPRejectsOtherAuthoritiesAndResources() {
        let base = "http://192.168.1.2:40000"
        let authorities = ["example.org:80", "127.0.0.1:80", "169.254.1.1:80", "[::1]:80", "10.1:80",
                           "010.1.2.3:80", "10.0.0.256:80", "172.15.0.1:80", "172.32.0.1:80", "192.169.0.1:80",
                           "192.168.1.2", "user@192.168.1.2:80", "10.1.1.1:0", "10.1.1.1:65536"]
        let paths = ["/app.ipa", "/not-a-uuid/app.ipa", "/\(sessionID)/", "/\(sessionID)/manifest.plist",
                     "/\(sessionID)//app.ipa", "/\(sessionID)/../app.ipa", "/\(sessionID)/%61pp.ipa",
                     "/\(sessionID)/app.ipa?x=1", "/\(sessionID)/app.ipa#x"]
        let links = authorities.map { "http://\($0)/\(sessionID)/app.ipa" } + paths.map { base + $0 }
        for text in links {
            XCTAssertThrowsError(try SignumLink.parse(text), text)
            if let url = URL(string: text) { XCTAssertFalse(SignumLink.isDownloadAllowed(url), text) }
        }
    }

    func testManifestWrapperRequiresExactlyOneHTTPSURLAndAction() throws {
        let prefix = "itms-services://?action=download-manifest&url="
        let text = "https://example.org/app.plist"
        let url = try XCTUnwrap(URL(string: text))
        XCTAssertEqual(try SignumLink.parse(prefix + text), .manifest(url))
        for target in ["", "file:///a.plist", "http://example.org/a.plist", "https://user@example.org/a.plist",
                       "https://example.org/a.plist%23x", "itms-services://?action=download-manifest",
                       text + "&url=" + text, text + "&action=download-manifest", text + "&x=1"] {
            XCTAssertThrowsError(try SignumLink.parse(prefix + target))
        }
        XCTAssertThrowsError(try SignumLink.parse("itms-services://host?action=download-manifest&url=" + text))
        XCTAssertThrowsError(try SignumLink.parse("itms-services://?action=other&url=" + text))
    }

    func testManifestPreservesNestedSignedURLAndAllowsImageAssets() throws {
        let source = try XCTUnwrap(URL(string: "https://example.org/manifest?sig=a%2F+b%3D&part=1"))
        let image = ["kind": "display-image", "url": "https://cdn.example.org/icon.png"]
        let data = try plist(assets: [image, package])
        let manifest = try DistributionManifest.parse(data, from: source)
        XCTAssertEqual(manifest.title, "Демо & QA")
        XCTAssertEqual(manifest.bundleID, "org.example.demo-app")
        XCTAssertEqual(manifest.version, "7.2.1")
        XCTAssertEqual(manifest.assetURL.absoluteString, package["url"])
        XCTAssertEqual(manifest.installURL.scheme, "itms-services")
        XCTAssertEqual(try SignumLink.parse(manifest.installURL.absoluteString), .manifest(source))
    }

    func testManifestRejectsInsecureSourceAndInvalidAssets() throws {
        let source = try XCTUnwrap(URL(string: "https://example.org/app.plist"))
        let insecure = try XCTUnwrap(URL(string: "http://example.org/app.plist"))
        let valid = try plist()
        XCTAssertThrowsError(try DistributionManifest.parse(valid, from: insecure))
        let image = ["kind": "display-image", "url": "https://example.org/icon.png"]
        let invalid: [[[String: String]]] = [
            [], [image], [package, package], [package, ["kind": "other", "url": source.absoluteString]],
            [["kind": "software-package"]], [["kind": "software-package", "url": "http://example.org/a.ipa"]],
            [["kind": "software-package", "url": "https://user@example.org/a.ipa"]],
            [package, ["kind": "display-image", "url": "file:///icon.png"]]
        ]
        for assets in invalid {
            let data = try plist(assets: assets)
            XCTAssertThrowsError(try DistributionManifest.parse(data, from: source))
        }
    }

    func testManifestRejectsInvalidMetadataAndItemCounts() throws {
        let source = try XCTUnwrap(URL(string: "https://example.org/app.plist"))
        let changes: [(String, Any)] = [("title", "   "), ("title", "Demo\nName"), ("kind", "book"),
                                        ("bundle-identifier", "*"), ("bundle-identifier", "org..example"),
                                        ("bundle-version", 7), ("bundle-version", "1..2"), ("bundle-version", "1/2")]
        for (key, value) in changes {
            var invalid: [String: Any] = metadata
            invalid[key] = value
            let data = try plist(metadata: invalid)
            XCTAssertThrowsError(try DistributionManifest.parse(data, from: source), key)
        }
        for count in [0, 2] {
            let data = try plist(count: count)
            XCTAssertThrowsError(try DistributionManifest.parse(data, from: source))
        }
    }

    func testManifestRequiresBoundedUnambiguousXML() throws {
        let source = try XCTUnwrap(URL(string: "https://example.org/app.plist"))
        let xml = try XCTUnwrap(String(data: try plist(), encoding: .utf8))
        let duplicate = xml.replacingOccurrences(of: "<key>title</key>",
                                                  with: "<key>title</key><string>Other</string><key>title</key>")
        for data in [Data(), try plist(format: .binary), Data(duplicate.utf8), Data((xml + "<dict/>").utf8)] {
            XCTAssertThrowsError(try DistributionManifest.parse(data, from: source))
        }
        var padded = Data(xml.utf8)
        padded.append(Data(repeating: 32, count: DistributionManifest.maximumBytes - padded.count))
        XCTAssertNoThrow(try DistributionManifest.parse(padded, from: source))
        padded.append(32)
        XCTAssertThrowsError(try DistributionManifest.parse(padded, from: source)) { error in
            XCTAssertEqual((error as? URLError)?.code, .dataLengthExceedsMaximum)
        }
    }

    private func plist(assets: [[String: String]]? = nil, metadata: [String: Any]? = nil,
                       count: Int = 1, format: PropertyListSerialization.PropertyListFormat = .xml) throws -> Data {
        let item: [String: Any] = ["assets": assets ?? [package], "metadata": metadata ?? self.metadata]
        return try PropertyListSerialization.data(fromPropertyList: ["items": Array(repeating: item, count: count)],
                                                  format: format, options: 0)
    }
}

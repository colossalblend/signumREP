import Foundation
import XCTest
@testable import Signum

final class CatalogTests: XCTestCase {
    private let main = #"""
    {"ok":true,"count":4,"groups":[
      {"id":"happ","title":"Happ","priority":32},
      {"id":"vtb","title":"ВТБ","priority":79},
      {"id":"sber","title":"Сбер","priority":100}],"apps":[
      {"id":"vtb-invest","title":"ВТБ Инвестиции","category":"vtb","active":true,"version":"2.0",
       "aliases":["VTB Invest"],"min_ios":"17.6","in_store":false,"app_store_url":"https://apps.apple.com/app/id6775435476"},
      {"id":"sber","title":"СберБанк Онлайн","category":"sber","active":true,"aliases":["Sberbank"],
       "min_ios":"15.0","version":"17.6.1","in_store":false,"app_store_url":null},
      {"id":"sber-vzhukh","title":"Вжух","category":"sber","active":true,"aliases":["Вслед"],
       "min_ios":"","version":"1.1","in_store":false},
      {"id":"happ","title":"Happ","category":"happ","active":true,"version":"5.3.0","min_ios":"15.0",
       "in_store":true,"app_store_url":"https://apps.apple.com/app/id6504287215"}]}
    """#

    func testOnlyPublicCatalogParametersAreSent() throws {
        let request = try CatalogAPI.request()
        XCTAssertEqual(request.url?.absoluteString, "https://api.appbank.pw/signum/main.php?client_version=1.2.5&platform=ios")
        XCTAssertEqual(request.value(forHTTPHeaderField: "User-Agent"), "Signum/1.2.5")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Signum-Version"), "1.2.5")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-App-Version"), "1.2.5")
        XCTAssertNil(request.httpBody)
        let detail = try CatalogAPI.request(id: "vtb-invest")
        XCTAssertEqual(detail.url?.absoluteString, "https://api.appbank.pw/signum/info.php?client_version=1.2.5&platform=ios&id=vtb-invest")
        for id in ["", "../", "sber&platform=other", String(repeating: "a", count: 129)] {
            XCTAssertThrowsError(try CatalogAPI.request(id: id))
        }
    }

    func testBundledCatalogIsUsableWithoutNetwork() throws {
        let url = try XCTUnwrap(Bundle.main.url(forResource: "CatalogSeed", withExtension: "json"))
        let feed = try CatalogFeed.decode(Data(contentsOf: url))
        XCTAssertFalse(feed.apps.isEmpty)
        let visible = CatalogQuery().sections(in: feed, favorites: []).flatMap(\.apps)
        XCTAssertEqual(visible.count, feed.apps.count)
        XCTAssertEqual(Set(visible.map(\.id)), Set(feed.apps.map(\.id)))
    }

    func testGroupingDoesNotDuplicateFeaturedApps() throws {
        let feed = try CatalogFeed.decode(Data(main.utf8))
        let sections = CatalogQuery().sections(in: feed, favorites: [])
        XCTAssertEqual(sections.map(\.title), ["В App Store", "Сбер", "ВТБ"])
        XCTAssertEqual(sections.flatMap(\.apps).map(\.id), ["happ", "sber", "sber-vzhukh", "vtb-invest"])
        let happ = CatalogQuery(category: "happ").sections(in: feed, favorites: [])
        XCTAssertEqual(happ.first?.apps.first?.id, "happ")
        XCTAssertNil(feed.apps.first?.storeURL)
    }

    func testSearchAccountsForAliasesPunctuationAndFavorites() throws {
        let feed = try CatalogFeed.decode(Data(main.utf8))
        var query = CatalogQuery(search: "  vTb-InVeSt  ")
        XCTAssertEqual(query.sections(in: feed, favorites: []).first?.apps.first?.id, "vtb-invest")
        query.search = "ВСЛЕД"
        query.favoritesOnly = true
        XCTAssertTrue(query.sections(in: feed, favorites: ["sber"]).isEmpty)
        XCTAssertEqual(query.sections(in: feed, favorites: ["sber-vzhukh"]).first?.apps.first?.title, "Вжух")
        query.category = "vtb"
        XCTAssertTrue(query.sections(in: feed, favorites: ["sber-vzhukh"]).isEmpty)
    }

    func testIOSComparisonDoesNotTreatMissingVersionsAsCompatible() throws {
        let os = try XCTUnwrap(CatalogIOS.parse("17.5.1"))
        XCTAssertEqual(CatalogIOS.parse("17"), CatalogIOS.parse("17.0.0"))
        XCTAssertGreaterThan(try XCTUnwrap(CatalogIOS.parse("17.10")), os)
        XCTAssertGreaterThan(os, try XCTUnwrap(CatalogIOS.parse("17.5")))
        for value in ["", "17.", "17..6", "17.6rc", "-1", "0", "1.2.3.4"] {
            XCTAssertNil(CatalogIOS.parse(value))
        }
        let feed = try CatalogFeed.decode(Data(main.utf8))
        var query = CatalogQuery(order: .ios)
        let all = query.sections(in: feed, favorites: [], on: os).flatMap(\.apps)
        XCTAssertEqual(all.suffix(2).map(\.id), ["vtb-invest", "sber-vzhukh"])
        query.compatibility = .supported
        XCTAssertEqual(Set(query.sections(in: feed, favorites: [], on: os).flatMap(\.apps).map(\.id)), ["sber", "happ"])
        query.compatibility = .newer
        XCTAssertEqual(query.sections(in: feed, favorites: [], on: os).flatMap(\.apps).map(\.id), ["vtb-invest"])
        query.compatibility = .unknown
        XCTAssertEqual(query.sections(in: feed, favorites: [], on: os).flatMap(\.apps).map(\.id), ["sber-vzhukh"])
        XCTAssertEqual(all.last?.access(detail: nil, on: os), .history(canImport: false))
        XCTAssertEqual(all.first { $0.id == "sber" }?.access(detail: nil, on: os), .history(canImport: true))
    }

    func testStoreLinkMatchesPublishedIDNotFirstVersion() throws {
        let feed = try CatalogFeed.decode(Data(main.utf8))
        let app = try XCTUnwrap(feed.apps.last)
        let data = Data(#"""
        {"ok":true,"data":{"id":"happ","active":true,"in_store":true,"versions":[
          {"title":"Happ - Proxy Utility Plus","version":"5.3.0","app_store_id":"6788279553","in_store":false},
          {"title":"Happ - Proxy Utility","version":"5.2.0","app_store_id":"6504287215","in_store":true}]}}
        """#.utf8)
        let info = try CatalogDetail.decode(data, for: app.id)
        XCTAssertEqual(info.storeRelease(for: app)?.version, "5.2.0")
        XCTAssertNil(info.versions.first?.storeURL)
        let url = try XCTUnwrap(URL(string: "https://apps.apple.com/app/id6504287215"))
        XCTAssertEqual(app.access(detail: info), .store(url))
        XCTAssertThrowsError(try CatalogDetail.decode(data, for: "sber"))
        let stale = CatalogDetail(id: app.id, active: true, inStore: false, versions: info.versions)
        XCTAssertNil(stale.storeRelease(for: app))
    }

    func testExternalURLsRejectSpoofedHostsAndExtraComponents() {
        for value in ["https://apps.apple.com.evil.example/app/id6504287215",
                      "https://apps.apple.com@evil.example/app/id6504287215",
                      "http://apps.apple.com/app/id6504287215", "https://apps.apple.com/app/id1?url=evil",
                      "https://apps.apple.com/app/id0", "https://apps.apple.com/app/id-1"] {
            XCTAssertNil(CatalogLinks.store(url: value))
        }
        XCTAssertNotNil(CatalogLinks.testFlight("https://testflight.apple.com/join/Ab12Cd34"))
        for value in ["https://testflight.apple.com.evil.example/join/Ab12Cd34",
                      "https://testflight.apple.com/join/Ab12Cd34#id", "https://testflight.apple.com/join/",
                      "https://testflight.apple.com/join/Аb12Cd34"] {
            XCTAssertNil(CatalogLinks.testFlight(value))
        }
        XCTAssertNil(CatalogLinks.icon("https://cdn.appbank.pw.evil.example/normal/sber/main.png"))
        XCTAssertNotNil(CatalogLinks.icon("https://cdn.appbank.pw/normal/sber/main.png"))
    }

    func testInvalidOrTruncatedFeedsAreRejected() {
        for value in ["null", "{}", #"{"ok":true,"apps":[],"groups":[]}"#,
                      main.replacingOccurrences(of: "\"ok\":true", with: "\"ok\":false"),
                      main.replacingOccurrences(of: "\"count\":4", with: "\"count\":5"),
                      main.replacingOccurrences(of: "sber-vzhukh", with: "sber"),
                      main.replacingOccurrences(of: "\"active\":true", with: "\"active\":false")] {
            XCTAssertThrowsError(try CatalogFeed.decode(Data(value.utf8)))
        }
    }

    func testSnapshotUsesSeedThenLastGoodResponseAndRecoversFromCorruptFile() async throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let seed = folder.appending(path: "CatalogSeed.json")
        let file = folder.appending(path: "catalog/main.json")
        try Data(main.utf8).write(to: seed)
        let cache = CatalogSnapshot(file: file, seed: seed)
        let initial = await cache.load()
        XCTAssertEqual(initial?.apps.count, 4)
        let updated = main.replacingOccurrences(of: "\"title\":\"Вжух\"", with: "\"title\":\"Вслед\"")
        try await cache.save(CatalogFeed.decode(Data(updated.utf8)))
        let stored = await cache.load()
        XCTAssertEqual(stored?.apps.first { $0.id == "sber-vzhukh" }?.title, "Вслед")
        XCTAssertEqual(stored?.apps.last?.storeURL?.absoluteString, "https://apps.apple.com/app/id6504287215")
        try Data("{".utf8).write(to: file)
        let restored = await cache.load()
        XCTAssertEqual(restored?.apps.first { $0.id == "sber-vzhukh" }?.title, "Вжух")
    }

    @MainActor
    func testFavoritesPersistLocally() async throws {
        let suite = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        let store = CatalogStore(defaults: defaults)
        store.toggleFavorite("sber")
        XCTAssertEqual(CatalogStore(defaults: defaults).favorites, ["sber"])
        store.toggleFavorite("sber")
        XCTAssertTrue(CatalogStore(defaults: defaults).favorites.isEmpty)
    }
}

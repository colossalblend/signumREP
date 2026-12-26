import Foundation
import XCTest
@testable import Signum

final class StoreSearchTests: XCTestCase {
    func testStorefrontUsesISOAlpha2AndKeepsLocalFallbackSelectable() {
        XCTAssertEqual(StoreSearchRegion.current(storefront: "RUS", locale: "US"), "RU")
        XCTAssertEqual(StoreSearchRegion.current(storefront: "USA", locale: "RU"), "US")
        XCTAssertEqual(StoreSearchRegion.current(storefront: "KAZ", locale: nil), "KZ")
        XCTAssertEqual(StoreSearchRegion.current(storefront: nil, locale: "FI"), "FI")
        XCTAssertEqual(StoreSearchRegion.current(storefront: nil, locale: nil), "RU")
        let choices = StoreSearchRegion.choices(including: "FI")
        XCTAssertTrue(Set(["RU", "US", "FI"]).isSubset(of: choices))
        XCTAssertEqual(choices.count, Set(choices).count)
    }

    func testSearchEscapesLiteralPlusAndSendsOnlyPublicParametersToApple() throws {
        let text = "Словарь C++ & a=b?#%"
        let request = try StoreSearchAPI.request(term: "  \(text)\n", country: "RU")
        let url = try XCTUnwrap(request.url)
        let parts = try XCTUnwrap(URLComponents(url: url, resolvingAgainstBaseURL: false))
        XCTAssertEqual(parts.scheme, "https")
        XCTAssertEqual(parts.host, "itunes.apple.com")
        XCTAssertEqual(parts.path, "/search")
        XCTAssertNil(parts.fragment)
        XCTAssertTrue(url.absoluteString.contains("C%2B%2B"))
        XCTAssertEqual(parts.queryItems, [
            URLQueryItem(name: "entity", value: "software"), URLQueryItem(name: "media", value: "software"),
            URLQueryItem(name: "term", value: text), URLQueryItem(name: "country", value: "RU"),
            URLQueryItem(name: "lang", value: "ru_ru"), URLQueryItem(name: "limit", value: "25")
        ])
        XCTAssertEqual(request.httpMethod, "GET")
        XCTAssertNil(request.httpBody)
        XCTAssertFalse(request.httpShouldHandleCookies)
        XCTAssertEqual(request.cachePolicy, .reloadIgnoringLocalCacheData)
        XCTAssertEqual(request.value(forHTTPHeaderField: "Cache-Control"), "no-store")
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
    }

    func testInvalidRequests() {
        for term in ["", " \n", "a\nb", String(repeating: "я", count: 257)] {
            XCTAssertThrowsError(try StoreSearchAPI.request(term: term, country: "RU"))
        }
        for code in ["", "RUS", "US&x=y", "../", "00"] {
            XCTAssertThrowsError(try StoreSearchAPI.request(term: "Игры", country: code))
        }
    }

    func testDecodePreservesOrderDeduplicatesAndBuildsStoreLinksFromIDs() throws {
        let data = Data(#"""
        {"resultCount":5,"results":[
          {"trackId":6504287215,"trackName":" Программа ","artistName":"Автор","version":"2.1",
           "minimumOsVersion":"17.2.1","artworkUrl100":"https://is1-ssl.mzstatic.com/image/thumb/a/100x100bb.jpg",
           "trackViewUrl":"https://example.org/redirect"},
          {"trackId":6504287215,"trackName":"Копия"},
          {"trackId":-1,"trackName":"Ошибка"},
          {"trackId":1,"trackName":"  "},
          {"trackId":2,"trackName":"Вторая","sellerName":"Компания","version":" ","minimumOsVersion":"17.x"}
        ]}
        """#.utf8)
        let apps = try StoreSearchAPI.decode(data, country: "US")
        XCTAssertEqual(apps.map(\.id), [6504287215, 2])
        let first = try XCTUnwrap(apps.first)
        XCTAssertEqual(first.title, "Программа")
        XCTAssertEqual(first.developer, "Автор")
        XCTAssertEqual(first.minimum?.label, "17.2.1")
        XCTAssertEqual(first.version, "2.1")
        XCTAssertEqual(first.artwork?.host, "is1-ssl.mzstatic.com")
        XCTAssertEqual(first.storeURL.absoluteString, "https://apps.apple.com/us/app/id6504287215")
        XCTAssertEqual(apps.last?.developer, "Компания")
        XCTAssertNil(apps.last?.version)
        XCTAssertNil(apps.last?.minimum)
    }

    func testOnlyAppleCDNArtworkIsAccepted() throws {
        for url in ["http://is1.mzstatic.com/image/thumb/a", "https://is1.mzstatic.com.example.org/image/thumb/a",
                    "https://user@is1.mzstatic.com/image/thumb/a", "https://is1.mzstatic.com:123/image/thumb/a",
                    "https://cdn.appbank.pw/image/thumb/a", "https://is1.mzstatic.com/image/thumb/a?q=1"] {
            let json = #"{"resultCount":1,"results":[{"trackId":1,"trackName":"A","artworkUrl100":"\#(url)"}]}"#
            let apps = try StoreSearchAPI.decode(Data(json.utf8), country: "RU")
            XCTAssertNil(try XCTUnwrap(apps.first).artwork)
        }
    }

    func testEmptyAndMalformedResponsesAreDistinct() throws {
        let empty = Data(#"{"resultCount":0,"results":[]}"#.utf8)
        XCTAssertTrue(try StoreSearchAPI.decode(empty, country: "RU").isEmpty)
        XCTAssertThrowsError(try StoreSearchAPI.decode(empty, country: "../"))
        for json in ["null", "{}", #"{"resultCount":1,"results":[]}"#,
                     #"{"resultCount":1,"results":[{"trackId":0,"trackName":"A"}]}"#,
                     #"{"resultCount":1,"results":[{"trackId":"1","trackName":"A"}]}"#] {
            XCTAssertThrowsError(try StoreSearchAPI.decode(Data(json.utf8), country: "RU"))
        }
        let rows = Array(repeating: #"{"trackId":1,"trackName":"A"}"#, count: 26).joined(separator: ",")
        let large = Data(#"{"resultCount":26,"results":[\#(rows)]}"#.utf8)
        XCTAssertThrowsError(try StoreSearchAPI.decode(large, country: "RU"))
    }
}

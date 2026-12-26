import Foundation

struct StoreSearchApp: Identifiable, Sendable {
    let id: Int64
    let title: String
    let developer: String?
    let version: String?
    let minimum: CatalogIOS?
    let artwork: URL?
    let storeURL: URL
}

enum StoreSearchRegion {
    private static let stores = [
        ("RUS", "RU"), ("USA", "US"), ("KAZ", "KZ"), ("BLR", "BY"), ("ARM", "AM"),
        ("GEO", "GE"), ("UKR", "UA"), ("UZB", "UZ"), ("TUR", "TR"), ("ARE", "AE"),
        ("DEU", "DE"), ("GBR", "GB"), ("FRA", "FR"), ("POL", "PL"), ("CAN", "CA"),
        ("IND", "IN"), ("CHN", "CN"), ("JPN", "JP")
    ]

    static func valid(_ code: String) -> Bool {
        code.utf8.count == 2 && Locale.Region.isoRegions.contains { $0.identifier == code }
    }

    static func current(storefront: String?, locale: String?) -> String {
        if let match = stores.first(where: { $0.0 == storefront }) { return match.1 }
        if let locale, valid(locale) { return locale }
        return "RU"
    }

    static func choices(including current: String) -> [String] {
        let codes = stores.map { $0.1 }
        return codes.contains(current) ? codes : [current] + codes
    }
}

enum StoreSearchAPI {
    private static let limit = 25
    private static let maxBytes = 2_097_152
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.timeoutIntervalForRequest = 12
        configuration.timeoutIntervalForResource = 20
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }()

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    static func request(term: String, country: String) throws -> URLRequest {
        let text = term.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (1...512).contains(text.utf8.count), text.rangeOfCharacter(from: .controlCharacters) == nil,
              StoreSearchRegion.valid(country) else { throw URLError(.badURL) }
        var components = URLComponents()
        components.scheme = "https"
        components.host = "itunes.apple.com"
        components.path = "/search"
        components.queryItems = [
            URLQueryItem(name: "entity", value: "software"),
            URLQueryItem(name: "media", value: "software"),
            URLQueryItem(name: "term", value: text),
            URLQueryItem(name: "country", value: country),
            URLQueryItem(name: "lang", value: "ru_ru"),
            URLQueryItem(name: "limit", value: String(limit))
        ]
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = components.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpShouldHandleCookies = false
        request.setValue("no-store", forHTTPHeaderField: "Cache-Control")
        request.setValue("ru-RU, ru;q=0.9", forHTTPHeaderField: "Accept-Language")
        return request
    }

    private struct Response: Decodable {
        let resultCount: Int
        let results: [Record]
    }

    private struct Record: Decodable {
        let trackId: Int64?
        let trackName: String?
        let artistName: String?
        let sellerName: String?
        let version: String?
        let minimumOsVersion: String?
        let artworkUrl100: String?
        let artworkUrl60: String?
    }

    private static func clean(_ string: String?) -> String? {
        guard let text = string?.trimmingCharacters(in: .whitespacesAndNewlines),
              (1...512).contains(text.utf8.count) else { return nil }
        return text
    }

    private static func artwork(_ string: String?) -> URL? {
        guard let url = CatalogLinks.icon(string), url.host?.hasSuffix(".mzstatic.com") == true else { return nil }
        return url
    }

    static func decode(_ data: Data, country: String) throws -> [StoreSearchApp] {
        guard data.count <= maxBytes, StoreSearchRegion.valid(country) else { throw URLError(.badServerResponse) }
        let response = try JSONDecoder().decode(Response.self, from: data)
        guard response.resultCount == response.results.count, response.resultCount <= limit else {
            throw URLError(.badServerResponse)
        }
        var seen = Set<Int64>()
        let apps = response.results.compactMap { row -> StoreSearchApp? in
            guard let id = row.trackId, let title = clean(row.trackName),
                  let link = CatalogLinks.store(id: String(id)),
                  var parts = URLComponents(url: link, resolvingAgainstBaseURL: false) else { return nil }
            parts.path = "/" + country.lowercased() + parts.path
            guard let url = parts.url, seen.insert(id).inserted else { return nil }
            return StoreSearchApp(id: id, title: title, developer: clean(row.artistName) ?? clean(row.sellerName),
                                  version: clean(row.version), minimum: CatalogIOS.parse(row.minimumOsVersion),
                                  artwork: artwork(row.artworkUrl100) ?? artwork(row.artworkUrl60), storeURL: url)
        }
        guard response.resultCount == 0 || !apps.isEmpty else { throw URLError(.badServerResponse) }
        return apps
    }

    private static func fetch(_ request: URLRequest) async throws -> Data {
        try Task.checkCancellation()
        let (data, response) = try await session.data(for: request)
        try Task.checkCancellation()
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url == request.url, !data.isEmpty, data.count <= maxBytes else { throw URLError(.badServerResponse) }
        return data
    }

    static func search(term: String, country: String) async throws -> [StoreSearchApp] {
        let data = try await fetch(request(term: term, country: country))
        return try decode(data, country: country)
    }

    static func icon(_ url: URL) async throws -> Data {
        guard artwork(url.absoluteString) == url else { throw URLError(.badURL) }
        return try await fetch(URLRequest(url: url))
    }
}

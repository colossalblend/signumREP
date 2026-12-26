import Foundation
import Observation

enum CatalogAPI {
    private static let version = "1.2.5"
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 12
        configuration.timeoutIntervalForResource = 20
        return URLSession(configuration: configuration)
    }()

    static func decoder() -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = .convertFromSnakeCase
        return decoder
    }

    static func validID(_ value: String) -> Bool {
        (1...128).contains(value.utf8.count) && value.allSatisfy {
            $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_")
        }
    }

    static func request(id: String? = nil) throws -> URLRequest {
        var components = URLComponents()
        components.scheme = "https"
        components.host = "api.appbank.pw"
        components.path = id == nil ? "/signum/main.php" : "/signum/info.php"
        var items = [URLQueryItem(name: "client_version", value: version),
                     URLQueryItem(name: "platform", value: "ios")]
        if let id {
            guard validID(id) else { throw URLError(.badURL) }
            items.append(URLQueryItem(name: "id", value: id))
        }
        components.queryItems = items
        guard let url = components.url else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.setValue("Signum/\(version)", forHTTPHeaderField: "User-Agent")
        request.setValue(version, forHTTPHeaderField: "X-Signum-Version")
        request.setValue(version, forHTTPHeaderField: "X-App-Version")
        return request
    }

    private static func fetch(id: String? = nil) async throws -> Data {
        let request = try Self.request(id: id)
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url == request.url else { throw URLError(.badServerResponse) }
        guard data.count <= 2_097_152 else { throw URLError(.dataLengthExceedsMaximum) }
        return data
    }

    static func feed() async throws -> CatalogFeed {
        let data = try await fetch()
        return try CatalogFeed.decode(data)
    }

    static func detail(id: String) async throws -> CatalogDetail {
        let data = try await fetch(id: id)
        return try CatalogDetail.decode(data, for: id)
    }
}

actor CatalogSnapshot {
    private let file: URL
    private let seed: URL?

    init(file: URL = URL.applicationSupportDirectory.appending(path: "Catalog/main.json"),
         seed: URL? = Bundle.main.url(forResource: "CatalogSeed", withExtension: "json")) {
        self.file = file
        self.seed = seed
    }

    func load() -> CatalogFeed? {
        for url in [file, seed].compactMap({ $0 }) {
            if let data = try? Data(contentsOf: url, options: .mappedIfSafe),
               let feed = try? CatalogFeed.decode(data) { return feed }
        }
        return nil
    }

    func save(_ feed: CatalogFeed) throws {
        let encoder = JSONEncoder()
        encoder.keyEncodingStrategy = .convertToSnakeCase
        let data = try encoder.encode(feed)
        try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: file, options: .atomic)
    }
}

@MainActor @Observable
final class CatalogStore {
    private static let favoritesKey = "signum.catalog.favoriteIDs"
    private let defaults: UserDefaults
    private let snapshot = CatalogSnapshot()
    private var hasRefreshed = false
    private(set) var favorites: Set<String>
    private(set) var feed: CatalogFeed?
    private(set) var isLoading = false
    private(set) var notice: String?

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
        favorites = Set(defaults.stringArray(forKey: Self.favoritesKey) ?? [])
    }

    func toggleFavorite(_ id: String) {
        if !favorites.insert(id).inserted { favorites.remove(id) }
        defaults.set(favorites.sorted(), forKey: Self.favoritesKey)
    }

    func refresh(ifNeeded: Bool = false) async {
        guard !isLoading, !(ifNeeded && hasRefreshed) else { return }
        isLoading = true
        notice = nil
        defer { isLoading = false }
        if feed == nil { feed = await snapshot.load() }
        do {
            try Task.checkCancellation()
            let updated = try await CatalogAPI.feed()
            try Task.checkCancellation()
            feed = updated
            hasRefreshed = true
            do {
                try await snapshot.save(updated)
            } catch {
                notice = "Не удалось сохранить обновление для работы без сети. Проверьте свободное место."
            }
        } catch {
            guard !Task.isCancelled else { return }
            if let time = feed?.serverTime, let date = ISO8601DateFormatter().date(from: time) {
                notice = "Не удалось обновить каталог. Данные от \(date.formatted(date: .abbreviated, time: .shortened))."
            } else if feed != nil {
                notice = "Не удалось обновить каталог. Показана сохранённая копия."
            } else {
                notice = "Проверьте подключение к интернету и повторите загрузку."
            }
        }
    }
}

import Foundation

struct CatalogIOS: Comparable, Sendable {
    let major: Int
    let minor: Int
    let patch: Int

    static let current: Self = {
        let os = ProcessInfo.processInfo.operatingSystemVersion
        return Self(major: os.majorVersion, minor: os.minorVersion, patch: os.patchVersion)
    }()

    static func < (lhs: Self, rhs: Self) -> Bool {
        (lhs.major, lhs.minor, lhs.patch) < (rhs.major, rhs.minor, rhs.patch)
    }

    static func parse(_ value: String?) -> Self? {
        guard let value else { return nil }
        let parts = value.trimmingCharacters(in: .whitespacesAndNewlines)
            .split(separator: ".", omittingEmptySubsequences: false)
        guard (1...3).contains(parts.count), parts.allSatisfy({
            !$0.isEmpty && $0.utf8.allSatisfy { (48...57).contains($0) }
        }) else { return nil }
        let numbers = parts.compactMap { Int($0) }
        guard numbers.count == parts.count, numbers[0] > 0 else { return nil }
        return Self(major: numbers[0], minor: numbers.count >= 2 ? numbers[1] : 0,
                    patch: numbers.count == 3 ? numbers[2] : 0)
    }

    var label: String { patch == 0 ? "\(major).\(minor)" : "\(major).\(minor).\(patch)" }
}

enum CatalogLinks {
    private static let storePrefix = "https://apps.apple.com/app/id"
    private static let flightPrefix = "https://testflight.apple.com/join/"

    static func store(id: String?) -> URL? {
        guard let id, id.first != "0", id.utf8.allSatisfy({ (48...57).contains($0) }),
              let number = UInt64(id), number > 0 else { return nil }
        return URL(string: storePrefix + String(number))
    }

    static func store(url: String?) -> URL? {
        guard let url, url.hasPrefix(storePrefix) else { return nil }
        return store(id: String(url.dropFirst(storePrefix.count)))
    }

    static func testFlight(_ url: String?) -> URL? {
        guard let url, url.hasPrefix(flightPrefix) else { return nil }
        let code = url.dropFirst(flightPrefix.count)
        guard code.utf8.count == 8, code.allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber) })
        else { return nil }
        return URL(string: flightPrefix + String(code))
    }

    static func icon(_ value: String?) -> URL? {
        guard let value, let url = URL(string: value), url.scheme == "https",
              let host = url.host, url.user == nil, url.password == nil, url.port == nil,
              url.fragment == nil, url.query == nil else { return nil }
        if host == "cdn.appbank.pw" || host == "pwa.appbank.pw" { return url }
        guard host.hasSuffix(".mzstatic.com"), url.path.hasPrefix("/image/thumb/") else { return nil }
        return url
    }
}

struct CatalogGroup: Codable, Identifiable, Sendable {
    let id: String
    let title: String
    let priority: Int
}

struct CatalogApp: Codable, Identifiable, Hashable, Sendable {
    struct Invitation: Codable, Hashable, Sendable { let url: String }

    let id: String
    let title: String
    let active: Bool
    let category: String
    let aliases: [String]?
    let version: String?
    let minIos: String?
    let iconUrl: String?
    let inStore: Bool
    let appStoreUrl: String?
    let testflight: Invitation?

    var minimum: CatalogIOS? { CatalogIOS.parse(minIos) }
    var icon: URL? { CatalogLinks.icon(iconUrl) }
    var storeURL: URL? { inStore ? CatalogLinks.store(url: appStoreUrl) : nil }
    var inviteURL: URL? { CatalogLinks.testFlight(testflight?.url) }
}

struct CatalogRelease: Decodable, Sendable {
    let title: String
    let version: String?
    let minIos: String?
    let inStore: Bool
    let appStoreId: String?

    var minimum: CatalogIOS? { CatalogIOS.parse(minIos) }
    var storeURL: URL? { inStore ? CatalogLinks.store(id: appStoreId) : nil }
}

struct CatalogDetail: Decodable, Sendable {
    let id: String
    let active: Bool
    let inStore: Bool
    let versions: [CatalogRelease]

    static func decode(_ data: Data, for id: String) throws -> Self {
        struct Response: Decodable {
            let ok: Bool
            let data: CatalogDetail
        }
        let response = try CatalogAPI.decoder().decode(Response.self, from: data)
        guard response.ok, response.data.id == id else {
            throw URLError(.cannotParseResponse)
        }
        return response.data
    }

    func storeRelease(for app: CatalogApp) -> CatalogRelease? {
        guard active, app.id == id, app.inStore, inStore else { return nil }
        let available = versions.filter { $0.storeURL != nil }
        if let url = app.storeURL { return available.first { $0.storeURL == url } }
        return available.count == 1 ? available.first : nil
    }
}

enum CatalogAccess: Equatable {
    case store(URL)
    case testFlight(URL)
    case history(canImport: Bool)
}

extension CatalogApp {
    func access(detail: CatalogDetail?, on device: CatalogIOS = .current) -> CatalogAccess {
        if let detail {
            guard detail.active, detail.id == id else { return .history(canImport: false) }
            if let url = detail.storeRelease(for: self)?.storeURL { return .store(url) }
        } else if let storeURL {
            return .store(storeURL)
        }
        if let inviteURL { return .testFlight(inviteURL) }
        let compatible = CatalogCompatibility.supported.includes(minimum, on: device) ||
            (detail?.versions.contains { CatalogCompatibility.supported.includes($0.minimum, on: device) } ?? false)
        return .history(canImport: compatible)
    }
}

struct CatalogFeed: Codable, Sendable {
    let ok: Bool
    let count: Int?
    let serverTime: String?
    let apps: [CatalogApp]
    let groups: [CatalogGroup]

    static func decode(_ data: Data) throws -> Self {
        let feed = try CatalogAPI.decoder().decode(Self.self, from: data)
        let apps = feed.apps.filter(\.active)
        guard feed.ok, feed.count == nil || feed.count == feed.apps.count,
              !apps.isEmpty, Set(apps.map(\.id)).count == apps.count,
              Set(feed.groups.map(\.id)).count == feed.groups.count,
              apps.allSatisfy({ CatalogAPI.validID($0.id) && !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }),
              feed.groups.allSatisfy({ !$0.id.isEmpty && !$0.title.isEmpty }) else {
            throw URLError(.cannotParseResponse)
        }
        let categories = Set(apps.map(\.category))
        var groups = feed.groups.filter { categories.contains($0.id) }.sorted { $0.priority > $1.priority }
        let missing = categories.subtracting(groups.map(\.id))
        for id in missing.sorted() {
            guard !id.isEmpty else { throw URLError(.cannotParseResponse) }
            groups.append(CatalogGroup(id: id, title: id, priority: 0))
        }
        return Self(ok: true, count: apps.count, serverTime: feed.serverTime, apps: apps, groups: groups)
    }
}

enum CatalogOrder: String, CaseIterable {
    case groups = "По разделам"
    case title = "По названию"
    case ios = "По минимальной iOS"
}

enum CatalogCompatibility: String, CaseIterable {
    case all = "Все версии iOS"
    case supported = "Подходит для моей iOS"
    case newer = "Нужна более новая iOS"
    case unknown = "Нет данных об iOS"

    func includes(_ minimum: CatalogIOS?, on device: CatalogIOS) -> Bool {
        switch self {
        case .all: true
        case .supported: minimum.map { $0 <= device } ?? false
        case .newer: minimum.map { $0 > device } ?? false
        case .unknown: minimum == nil
        }
    }
}

struct CatalogSection: Identifiable {
    let id: String
    let title: String
    let apps: [CatalogApp]
    var featured = false
}

struct CatalogQuery: Equatable {
    var search = ""
    var category: String?
    var favoritesOnly = false
    var compatibility = CatalogCompatibility.all
    var order = CatalogOrder.groups

    private static let russian = Locale(identifier: "ru_RU")

    private func key(_ value: String) -> String {
        value.folding(options: [.caseInsensitive, .diacriticInsensitive, .widthInsensitive], locale: Self.russian)
            .filter { $0.isLetter || $0.isNumber }
    }

    func sections(in feed: CatalogFeed, favorites: Set<String>, on device: CatalogIOS = .current) -> [CatalogSection] {
        let term = key(search)
        let matching = feed.apps.filter { app in
            (category == nil || app.category == category) &&
            (!favoritesOnly || favorites.contains(app.id)) &&
            compatibility.includes(app.minimum, on: device) &&
            (term.isEmpty || key(app.title).contains(term) || (app.aliases ?? []).contains { key($0).contains(term) })
        }
        guard !matching.isEmpty else { return [] }
        if order != .groups {
            let sorted = matching.sorted { a, b in
                if order == .ios, a.minimum != b.minimum {
                    guard let left = a.minimum else { return false }
                    guard let right = b.minimum else { return true }
                    return left < right
                }
                return a.title.compare(b.title, options: [.caseInsensitive, .numeric], locale: Self.russian) == .orderedAscending
            }
            return [CatalogSection(id: "results", title: favoritesOnly ? "Избранное" : "Приложения", apps: sorted)]
        }
        let featured = self == Self() ? matching.filter { $0.storeURL != nil } : []
        let featuredIDs = Set(featured.map(\.id))
        let grouped = Dictionary(grouping: matching.filter { !featuredIDs.contains($0.id) }, by: \.category)
        var sections = feed.groups.compactMap { group -> CatalogSection? in
            guard let apps = grouped[group.id] else { return nil }
            return CatalogSection(id: "group:\(group.id)", title: group.title, apps: apps)
        }
        if !featured.isEmpty {
            sections.insert(CatalogSection(id: "store", title: "В App Store", apps: featured, featured: true), at: 0)
        }
        return sections
    }
}

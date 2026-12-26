import Foundation

enum SignumLink: Equatable {
    case download(URL)
    case manifest(URL)
    case store(URL)
    case testFlight(URL)

    static func parse(_ text: String) throws -> SignumLink {
        let input = text.trimmingCharacters(in: .whitespacesAndNewlines)
        let parts = try components(input)
        if parts.scheme?.lowercased() == "itms-services" {
            guard input.lowercased().hasPrefix("itms-services://?"),
                  let items = parts.queryItems, items.count == 2,
                  items.first(where: { $0.name == "action" })?.value == "download-manifest",
                  let target = items.first(where: { $0.name == "url" })?.value else {
                throw URLError(.badURL)
            }
            return .manifest(try httpsURL(target))
        }

        let url = try webURL(parts, input: input)
        if parts.scheme?.lowercased() == "http" {
            return .download(try desktopAsset(parts, url: url))
        }
        switch parts.host?.lowercased() {
        case "apps.apple.com", "itunes.apple.com":
            guard (parts.port ?? 443) == 443 else { throw URLError(.badURL) }
            return .store(url)
        case "testflight.apple.com":
            guard (parts.port ?? 443) == 443 else { throw URLError(.badURL) }
            return .testFlight(url)
        default:
            let path = parts.path.lowercased()
            if path.hasSuffix(".plist") { return .manifest(url) }
            guard path.hasSuffix(".ipa") || parts.percentEncodedQuery?.isEmpty == false else {
                throw URLError(.badURL)
            }
            return .download(url)
        }
    }

    static func isDownloadAllowed(_ url: URL) -> Bool {
        guard url.baseURL == nil, case let .download(asset)? = try? parse(url.absoluteString) else {
            return false
        }
        return asset.absoluteString == url.absoluteString
    }

    static func httpsURL(_ text: String) throws -> URL {
        let parts = try components(text)
        guard parts.scheme?.lowercased() == "https" else { throw URLError(.badURL) }
        return try webURL(parts, input: text)
    }

    private static func components(_ text: String) throws -> URLComponents {
        guard let parts = URLComponents(string: text, encodingInvalidCharacters: false),
              parts.user == nil, parts.password == nil, parts.fragment == nil,
              let decoded = text.removingPercentEncoding,
              decoded.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
              !decoded.contains("\\") else { throw URLError(.badURL) }
        return parts
    }

    private static func webURL(_ parts: URLComponents, input: String) throws -> URL {
        guard let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = parts.host, !host.isEmpty, (1...65535).contains(parts.port ?? 443),
              let url = parts.url else { throw URLError(.badURL) }
        let authority = input.dropFirst(scheme.count + 3).prefix { !"/?#".contains($0) }
        let port = parts.port.map { ":\($0)" } ?? ""
        guard authority.lowercased() == host.lowercased() + port else { throw URLError(.badURL) }
        return url
    }

    private static func desktopAsset(_ parts: URLComponents, url: URL) throws -> URL {
        guard let host = parts.host, parts.port != nil, parts.query == nil else {
            throw URLError(.badURL)
        }
        let octets = host.split(separator: ".", omittingEmptySubsequences: false).compactMap { UInt8($0) }
        guard octets.count == 4, octets.map({ String($0) }).joined(separator: ".") == host,
              octets[0] == 10 || (octets[0] == 172 && (16...31).contains(octets[1])) ||
                  (octets[0] == 192 && octets[1] == 168) else { throw URLError(.badURL) }

        let path = parts.percentEncodedPath
        let token = String(path.dropFirst().prefix(36))
        guard let id = UUID(uuidString: token), id.uuidString.lowercased() == token.lowercased() else {
            throw URLError(.badURL)
        }
        if path == "/\(token)" { return url.appendingPathComponent("app.ipa") }
        guard path == "/\(token)/app.ipa" else { throw URLError(.badURL) }
        return url
    }
}

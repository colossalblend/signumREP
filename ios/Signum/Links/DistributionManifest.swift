import Foundation

struct DistributionManifest {
    let title: String
    let bundleID: String
    let version: String
    let assetURL: URL
    let installURL: URL

    static let maximumBytes = 256 * 1024

    static func load(_ url: URL) async throws -> DistributionManifest {
        guard url.baseURL == nil else { throw URLError(.badURL) }
        let source = try SignumLink.httpsURL(url.absoluteString)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 30
        let session = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }

        let (bytes, response) = try await session.bytes(from: source)
        guard let http = response as? HTTPURLResponse, http.statusCode == 200, http.url == source else {
            throw URLError(.badServerResponse)
        }
        guard http.expectedContentLength <= Int64(maximumBytes) else {
            throw URLError(.dataLengthExceedsMaximum)
        }
        var data = Data()
        for try await byte in bytes {
            guard data.count < maximumBytes else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        try Task.checkCancellation()
        return try parse(data, from: source)
    }

    static func parse(_ data: Data, from url: URL) throws -> DistributionManifest {
        guard data.count <= maximumBytes else { throw URLError(.dataLengthExceedsMaximum) }
        let source = try SignumLink.httpsURL(url.absoluteString)
        guard let xml = String(data: data, encoding: .utf8), !xml.utf8.contains(0),
              !xml.contains("<!ENTITY"), PlistStructure().validate(data) else {
            throw URLError(.cannotParseResponse)
        }

        var format = PropertyListSerialization.PropertyListFormat.xml
        let value = try PropertyListSerialization.propertyList(from: data, options: [], format: &format)
        guard format == .xml, let root = value as? [String: Any],
              let items = root["items"] as? [[String: Any]], items.count == 1,
              let metadata = items[0]["metadata"] as? [String: Any],
              metadata["kind"] as? String == "software",
              let title = metadata["title"] as? String, title.count <= 255,
              !title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              title.rangeOfCharacter(from: .controlCharacters.union(.newlines)) == nil,
              let bundleID = metadata["bundle-identifier"] as? String, bundleID.utf8.count <= 255,
              bundleID.range(of: #"\A[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z"#, options: .regularExpression) != nil,
              let version = metadata["bundle-version"] as? String, version.utf8.count <= 64,
              version.range(of: #"\A[0-9]+(?:\.[0-9]+)*\z"#, options: .regularExpression) != nil,
              let assets = items[0]["assets"] as? [[String: Any]] else {
            throw URLError(.cannotParseResponse)
        }

        var package: URL?
        for asset in assets {
            guard let kind = asset["kind"] as? String, let text = asset["url"] as? String else {
                throw URLError(.cannotParseResponse)
            }
            let target = try SignumLink.httpsURL(text)
            switch kind {
            case "software-package" where package == nil: package = target
            case "display-image", "full-size-image": continue
            default: throw URLError(.cannotParseResponse)
            }
        }
        guard let package else { throw URLError(.cannotParseResponse) }

        let allowed = CharacterSet.alphanumerics.union(CharacterSet(charactersIn: "-._~"))
        guard let encoded = source.absoluteString.addingPercentEncoding(withAllowedCharacters: allowed),
              let install = URL(string: "itms-services://?action=download-manifest&url=\(encoded)",
                                encodingInvalidCharacters: false) else { throw URLError(.badURL) }
        return DistributionManifest(title: title, bundleID: bundleID, version: version,
                                    assetURL: package, installURL: install)
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let isTLS = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        completionHandler(isTLS ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }
}

// PropertyListSerialization can silently collapse duplicate dictionary keys.
private final class PlistStructure: NSObject, XMLParserDelegate {
    private var depth = 0
    private var dictionaries: [Set<String>] = []
    private var currentKey: String?

    func validate(_ data: Data) -> Bool {
        let parser = XMLParser(data: data)
        parser.shouldResolveExternalEntities = false
        parser.delegate = self
        return parser.parse() && parser.parserError == nil && depth == 0
    }

    func parser(_ parser: XMLParser, didStartElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?, attributes attributeDict: [String: String]) {
        guard depth < 32, currentKey == nil,
              depth > 0 || (elementName == "plist" && attributeDict["version"] == "1.0") else {
            parser.abortParsing()
            return
        }
        depth += 1
        if elementName == "dict" { dictionaries.append([]) }
        if elementName == "key" { currentKey = "" }
    }

    func parser(_ parser: XMLParser, foundCharacters string: String) {
        currentKey?.append(string)
    }

    func parser(_ parser: XMLParser, foundCDATA CDATABlock: Data) {
        if currentKey != nil { parser.abortParsing() }
    }

    func parser(_ parser: XMLParser, didEndElement elementName: String, namespaceURI: String?,
                qualifiedName qName: String?) {
        depth -= 1
        if elementName == "dict" { _ = dictionaries.popLast() }
        if elementName == "key", let key = currentKey {
            guard !dictionaries.isEmpty, dictionaries[dictionaries.count - 1].insert(key).inserted else {
                parser.abortParsing()
                return
            }
            currentKey = nil
        }
    }
}

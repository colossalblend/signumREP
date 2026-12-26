import Foundation

enum TransferNetwork {
    static let backgroundID = "pw.appbank.signum.ios.transfers"

    static func canRedirect(from source: URL, to target: URL) -> Bool {
        source.scheme?.lowercased() == "https" && target.scheme?.lowercased() == "https"
            && SignumLink.isDownloadAllowed(source) && SignumLink.isDownloadAllowed(target)
    }

    static func accepts(_ response: URLResponse?, from source: URL) -> Bool {
        guard let http = response as? HTTPURLResponse, http.statusCode == 200 || http.statusCode == 206,
              let target = http.url else { return false }
        return canRedirect(from: source, to: target)
            || (source.absoluteString == target.absoluteString && SignumLink.isDownloadAllowed(source))
    }
}

@MainActor
final class TransferSession: NSObject, URLSessionDownloadDelegate {
    weak var owner: TransferStore?

    func makeSession(background: Bool) -> URLSession {
        let configuration: URLSessionConfiguration
        if background {
            configuration = .background(withIdentifier: TransferNetwork.backgroundID)
            configuration.sessionSendsLaunchEvents = true
            configuration.isDiscretionary = false
        } else {
            // Background sessions follow redirects without consulting the delegate; QR requests must never redirect.
            configuration = .ephemeral
        }
        configuration.httpShouldSetCookies = false
        configuration.httpCookieStorage = nil
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        guard let source = task.originalRequest?.url, let target = request.url,
              TransferNetwork.canRedirect(from: source, to: target) else {
            completionHandler(nil)
            return
        }
        completionHandler(request)
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                                completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        let isTLS = challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust
        completionHandler(isTLS ? .performDefaultHandling : .cancelAuthenticationChallenge, nil)
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                                totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
        MainActor.assumeIsolated {
            owner?.progress(downloadTask, received: totalBytesWritten, expected: totalBytesExpectedToWrite)
        }
    }

    nonisolated func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask,
                                didFinishDownloadingTo location: URL) {
        // URLSession removes the temporary file as soon as this callback returns.
        MainActor.assumeIsolated { owner?.downloadFinished(downloadTask, temporary: location) }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard error != nil else { return }
        MainActor.assumeIsolated { owner?.downloadFailed(task) }
    }

    nonisolated func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        MainActor.assumeIsolated { owner?.backgroundEventsFinished() }
    }
}

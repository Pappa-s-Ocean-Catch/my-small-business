import ExpoModulesCore
import Foundation

private final class NoRedirectDelegate: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
    completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

public final class MarketplaceHttpModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MarketplaceHttp")
    AsyncFunction("requestAsync") { (url: String, method: String, headers: [String: String], body: String?) async throws -> [String: Any] in
      guard let target = URL(string: url), ["http", "https"].contains(target.scheme ?? "") else {
        throw NSError(domain: "MarketplaceHttp", code: 1, userInfo: [NSLocalizedDescriptionKey: "Invalid HTTP URL"])
      }
      let configuration = URLSessionConfiguration.ephemeral
      configuration.httpShouldSetCookies = false
      configuration.httpCookieStorage = nil
      configuration.httpCookieAcceptPolicy = .never
      configuration.urlCache = nil
      configuration.urlCredentialStorage = nil
      configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
      configuration.timeoutIntervalForRequest = 30
      configuration.timeoutIntervalForResource = 30
      let session = URLSession(configuration: configuration, delegate: NoRedirectDelegate(), delegateQueue: nil)
      defer { session.finishTasksAndInvalidate() }
      var request = URLRequest(url: target)
      request.httpMethod = method
      request.httpShouldHandleCookies = false
      request.allHTTPHeaderFields = headers
      request.httpBody = body?.data(using: .utf8)
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else {
        throw NSError(domain: "MarketplaceHttp", code: 2, userInfo: [NSLocalizedDescriptionKey: "Missing HTTP response"])
      }
      var responseHeaders: [String: String] = [:]
      for (name, value) in http.allHeaderFields { responseHeaders[String(describing: name)] = String(describing: value) }
      return ["status": http.statusCode, "url": http.url?.absoluteString ?? url,
        "headers": responseHeaders, "body": String(decoding: data, as: UTF8.self)]
    }
  }
}

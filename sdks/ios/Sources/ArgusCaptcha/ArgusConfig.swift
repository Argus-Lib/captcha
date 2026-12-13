import Foundation

/// Configuration for the Argus widget.
public struct ArgusConfig {
    public let sitekey: String
    public let endpoint: URL
    public let cdata: String?
    public let challenge: String
    public let theme: String
    public let language: String

    public init(
        sitekey: String,
        endpoint: URL,
        cdata: String? = nil,
        challenge: String = "auto",
        theme: String = "auto",
        language: String = "en"
    ) {
        self.sitekey = sitekey
        self.endpoint = endpoint
        self.cdata = cdata
        self.challenge = challenge
        self.theme = theme
        self.language = language
    }

    func widgetURL() -> URL {
        var comps = URLComponents(
            url: endpoint.appendingPathComponent("v1/widget/widget.html"),
            resolvingAgainstBaseURL: false
        )!
        var items = [
            URLQueryItem(name: "sitekey", value: sitekey),
            URLQueryItem(name: "endpoint", value: endpoint.absoluteString.trimmingCharacters(in: CharacterSet(charactersIn: "/"))),
            URLQueryItem(name: "embed", value: "webview"),
            URLQueryItem(name: "bridge", value: "ios"),
            URLQueryItem(name: "challenge", value: challenge),
            URLQueryItem(name: "theme", value: theme),
            URLQueryItem(name: "lang", value: language),
        ]
        if let cdata { items.append(URLQueryItem(name: "cdata", value: cdata)) }
        comps.queryItems = items
        return comps.url!
    }

    var origin: String {
        "\(endpoint.scheme ?? "https")://\(endpoint.host ?? "")\(endpoint.port.map { ":\($0)" } ?? "")"
    }
}

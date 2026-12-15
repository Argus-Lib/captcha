import Foundation

/// Successful verification result.
public struct ArgusToken {
    public let token: String
    public let expiresAt: Int
    public let challenge: String
    public let risk: Int
}

/// Error from the widget.
public struct ArgusError: Error {
    public let code: String
    public let message: String
}

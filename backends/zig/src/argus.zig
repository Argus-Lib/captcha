//! Argus CAPTCHA offline token verifier. Mirrors spec/token.md.
//! Zero dependencies (std only). Written against the Zig 0.13+ std API surface.
//!
//! NOTE: skeleton backend — logic mirrors the reference; std symbol names are
//! pinned to the Zig version you build against. `zig build test` runs the test.
const std = @import("std");

const Hmac = std.crypto.auth.hmac.sha2.HmacSha256;

pub const VerifyError = error{
    Malformed,
    BadSignature,
    Expired,
    NotYetValid,
    WrongSitekey,
};

pub const Claims = struct {
    v: i64,
    iss: []const u8,
    sk: []const u8,
    exp: i64,
    iat: i64,
    rs: i64,
};

pub const VerifyOptions = struct {
    now: ?i64 = null,
    skew_sec: i64 = 60,
    sitekey: ?[]const u8 = null,
};

/// Verify an Argus token. Allocations used for JSON parsing come from `allocator`.
pub fn verify(
    allocator: std.mem.Allocator,
    token: []const u8,
    secret: []const u8,
    opts: VerifyOptions,
) !Claims {
    // 1. structure: argus.v1.<payload>.<sig>
    var it = std.mem.splitScalar(u8, token, '.');
    const p0 = it.next() orelse return VerifyError.Malformed;
    const p1 = it.next() orelse return VerifyError.Malformed;
    const payload_b64 = it.next() orelse return VerifyError.Malformed;
    const sig_b64 = it.next() orelse return VerifyError.Malformed;
    if (it.next() != null) return VerifyError.Malformed;
    if (!std.mem.eql(u8, p0, "argus") or !std.mem.eql(u8, p1, "v1")) return VerifyError.Malformed;

    // 2. HMAC-SHA256 over "argus.v1." + payload_b64
    const expected: [Hmac.mac_length]u8 = blk: {
        var mac = Hmac.init(secret);
        mac.update("argus.v1.");
        mac.update(payload_b64);
        var out: [Hmac.mac_length]u8 = undefined;
        mac.final(&out);
        break :blk out;
    };

    // sig is base64url-no-pad; decode into a fixed buffer
    var sig_buf: [Hmac.mac_length]u8 = undefined;
    const sig = std.base64.url_safe_no_pad.Decoder.decode(&sig_buf, sig_b64) catch return VerifyError.Malformed;
    if (sig.len != expected.len) return VerifyError.BadSignature;
    if (!std.crypto.utils.timingSafeEql([Hmac.mac_length]u8, sig[0..expected.len].*, expected)) {
        return VerifyError.BadSignature;
    }

    // 3. parse claims (after signature)
    const raw_len = std.base64.url_safe_no_pad.Decoder.calcSizeForSlice(payload_b64) catch return VerifyError.Malformed;
    const raw = try allocator.alloc(u8, raw_len);
    defer allocator.free(raw);
    _ = std.base64.url_safe_no_pad.Decoder.decode(raw, payload_b64) catch return VerifyError.Malformed;

    const parsed = std.json.parseFromSlice(std.json.Value, allocator, raw, .{}) catch return VerifyError.Malformed;
    defer parsed.deinit();
    const obj = switch (parsed.value) {
        .object => |o| o,
        else => return VerifyError.Malformed,
    };

    const v = obj.get("v") orelse return VerifyError.Malformed;
    const iss = obj.get("iss") orelse return VerifyError.Malformed;
    const sk = obj.get("sk") orelse return VerifyError.Malformed;
    const iat = obj.get("iat") orelse return VerifyError.Malformed;
    const exp = obj.get("exp") orelse return VerifyError.Malformed;
    const rs = obj.get("rs") orelse return VerifyError.Malformed;

    if (v != .integer or v.integer != 1) return VerifyError.Malformed;
    if (iss != .string or !std.mem.eql(u8, iss.string, "argus")) return VerifyError.Malformed;
    if (sk != .string or rs != .integer) return VerifyError.Malformed;
    if (iat != .integer or exp != .integer) return VerifyError.Malformed;

    // 4. time window
    const now = opts.now orelse std.time.timestamp();
    if (now > exp.integer + opts.skew_sec) return VerifyError.Expired;
    if (now + opts.skew_sec < iat.integer) return VerifyError.NotYetValid;

    // 5. sitekey
    if (opts.sitekey) |s| {
        if (!std.mem.eql(u8, sk.string, s)) return VerifyError.WrongSitekey;
    }

    return Claims{
        .v = v.integer,
        .iss = iss.string,
        .sk = sk.string,
        .iat = iat.integer,
        .exp = exp.integer,
        .rs = rs.integer,
    };
}

test "rejects a malformed token" {
    const r = verify(std.testing.allocator, "not-a-token", "secret", .{});
    try std.testing.expectError(VerifyError.Malformed, r);
}

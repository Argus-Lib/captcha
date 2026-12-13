# frozen_string_literal: true
# Argus CAPTCHA — Ruby offline token verifier (zero dependencies).
# Verify an Argus token using only the site secret. Mirrors spec/token.md.
require "openssl"
require "json"
require "digest"

module ArgusCaptcha
  VerifyOptions = Struct.new(
    :now, :skew_sec, :sitekey, :cdata, :client_id, :client_bind_key, :keys, :replay_store,
    keyword_init: true
  )

  VerifyResult = Struct.new(:valid, :code, :claims, keyword_init: true)

  module_function

  def b64url_decode(str)
    pad = "=" * ((4 - str.length % 4) % 4)
    (str + pad).tr("-_", "+/").unpack1("m0")
  end

  def b64url_encode(bytes)
    [bytes].pack("m0").tr("+/", "-_").delete("=")
  end

  def verify_token(token, secret, options = nil)
    opts = options || VerifyOptions.new
    skew = opts.skew_sec || 60

    parts = token.split(".")
    unless parts.length == 4 && parts[0] == "argus" && parts[1] == "v1"
      return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED")
    end
    payload_b64 = parts[2]
    sig_b64 = parts[3]

    chosen = secret
    if opts.keys && !opts.keys.empty?
      begin
        kid = JSON.parse(b64url_decode(payload_b64))["kid"]
      rescue StandardError
        return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED")
      end
      return VerifyResult.new(valid: false, code: "TOKEN_UNKNOWN_KID") unless opts.keys.key?(kid)
      chosen = opts.keys[kid]
    end
    return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED") if chosen.nil? || chosen.empty?

    signing_input = "argus.v1.#{payload_b64}"
    expected = OpenSSL::HMAC.digest("SHA256", chosen, signing_input)
    begin
      sig = b64url_decode(sig_b64)
    rescue StandardError
      return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED")
    end
    unless secure_compare(sig, expected)
      return VerifyResult.new(valid: false, code: "TOKEN_BAD_SIGNATURE")
    end

    begin
      claims = JSON.parse(b64url_decode(payload_b64))
    rescue StandardError
      return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED")
    end

    unless claims["v"] == 1 && claims["iss"] == "argus" &&
           claims["sk"].is_a?(String) && claims["iat"].is_a?(Integer) &&
           claims["exp"].is_a?(Integer) && claims["rs"].is_a?(Integer)
      return VerifyResult.new(valid: false, code: "TOKEN_MALFORMED")
    end

    now = opts.now || Time.now.to_i
    return VerifyResult.new(valid: false, code: "TOKEN_EXPIRED") if now > claims["exp"] + skew
    return VerifyResult.new(valid: false, code: "TOKEN_NOT_YET_VALID") if now + skew < claims["iat"]

    if opts.sitekey && claims["sk"] != opts.sitekey
      return VerifyResult.new(valid: false, code: "TOKEN_WRONG_SITEKEY")
    end

    if opts.cdata
      expected_cd = b64url_encode(Digest::SHA256.digest(opts.cdata))
      if claims["cd"] != expected_cd
        return VerifyResult.new(valid: false, code: "TOKEN_CDATA_MISMATCH")
      end
    end

    if opts.client_id && opts.client_bind_key
      expected_cb = b64url_encode(OpenSSL::HMAC.digest("SHA256", opts.client_bind_key, opts.client_id))[0, 16]
      if claims["cb"] != expected_cb
        return VerifyResult.new(valid: false, code: "TOKEN_CLIENT_MISMATCH")
      end
    end

    if opts.replay_store
      ttl = [1, claims["exp"] - now + skew].max
      begin
        fresh = opts.replay_store.call(claims["jti"], ttl)
      rescue StandardError
        return VerifyResult.new(valid: false, code: "TOKEN_REPLAY_STORE_ERROR")
      end
      return VerifyResult.new(valid: false, code: "TOKEN_REPLAYED") unless fresh
    end

    VerifyResult.new(valid: true, code: nil, claims: claims)
  end

  def secure_compare(a, b)
    return false unless a.bytesize == b.bytesize
    OpenSSL.fixed_length_secure_compare(a, b)
  rescue StandardError
    res = 0
    a.bytes.zip(b.bytes) { |x, y| res |= x ^ y }
    res.zero?
  end
end

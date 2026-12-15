# frozen_string_literal: true
# Argus header-token guard (middleware) for business backends.
#
# Zero-intrusion: token read from a header, verified only on configured routes;
# handlers carry no captcha code. Signed tokens verify offline; opaque ("opt_...")
# tokens verify via POST {verify_url}/v1/siteverify (single-use).
#
# Framework-agnostic:
#   guard = ArgusCaptcha::Guard.new(sitekey: "ark_live_acme", secret: SECRET,
#                                   routes: ["POST /api/submit"], skip: ["/health*"])
#   claims = guard.check("POST", "/api/submit", token)   # raises Guard::Error
#
# Rack middleware:
#   use ArgusCaptcha::GuardMiddleware, guard
require "json"
require "net/http"
require "uri"

module ArgusCaptcha
  class Guard
    class Error < StandardError
      attr_reader :code
      def initialize(code)
        @code = code
        super(code)
      end
    end

    DEFAULT_HEADER = "X-Argus-Token"

    def self.match_route(pattern, method, path)
      parts = pattern.split(/\s+/)
      m = "*"
      p = pattern.strip
      if parts.length == 2
        m = parts[0].upcase
        p = parts[1]
      end
      return false if m != "*" && m != method.upcase
      return true if ["*", "/*"].include?(p)

      re = "^" + Regexp.escape(p).gsub('\*', ".*") + (p.end_with?("*") ? "" : "$")
      !Regexp.new(re).match(path).nil?
    end

    def initialize(sitekey:, secret: nil, verify_url: nil, header: nil, routes: [], skip: [], max_risk: 0)
      @sitekey = sitekey
      @secret = secret
      @verify_url = verify_url
      @header = header || DEFAULT_HEADER
      @routes = routes
      @skip = skip
      @max_risk = max_risk
    end

    attr_reader :header

    def applies?(method, path)
      return false if @skip.any? { |s| self.class.match_route(s, method, path) }
      return true if @routes.empty?

      @routes.any? { |r| self.class.match_route(r, method, path) }
    end

    def check(method, path, token)
      return {} unless applies?(method, path)
      raise Error, "TOKEN_MISSING" if token.nil? || token.empty?

      verify(token)
    end

    def verify(token)
      if token.start_with?("opt_") || (@verify_url && (@secret.nil? || @secret.empty?))
        return verify_opaque(token)
      end

      r = verify_token(token, @secret, VerifyOptions.new(sitekey: @sitekey))
      raise Error, (r.code || "TOKEN_INVALID") unless r.valid

      c = r.claims || {}
      risk = (c["rs"] || 0).to_i
      raise Error, "RISK_TOO_HIGH" if @max_risk.positive? && risk > @max_risk

      { challenge: c["ch"], risk: risk, issuedAt: c["iat"], expiresAt: c["exp"] }
    end

    def verify_opaque(token)
      uri = URI(@verify_url.to_s.sub(%r{/+$}, "") + "/v1/siteverify")
      req = Net::HTTP::Post.new(uri, "Content-Type" => "application/json")
      req.body = JSON.generate(secret: @secret.to_s, response: token, sitekey: @sitekey)
      res = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", read_timeout: 5) { |h| h.request(req) }
      j = JSON.parse(res.body) rescue {}
      raise Error, (j["codes"] || ["TOKEN_INVALID"]).join(",") unless j["success"]

      risk = (j["risk"] || 0).to_i
      raise Error, "RISK_TOO_HIGH" if @max_risk.positive? && risk > @max_risk

      { challenge: j["challenge"], risk: risk, issuedAt: j["issuedAt"], expiresAt: j["expiresAt"] }
    rescue Error
      raise
    rescue StandardError
      raise Error, "VERIFY_ERROR"
    end
  end

  # Rack middleware.
  class GuardMiddleware
    def initialize(app, guard)
      @app = app
      @guard = guard
    end

    def call(env)
      method = env["REQUEST_METHOD"] || "GET"
      path = env["PATH_INFO"] || ""
      key = "HTTP_" + @guard.header.upcase.tr("-", "_")
      begin
        env["argus.claims"] = @guard.check(method, path, env[key])
      rescue Guard::Error => e
        body = JSON.generate(ok: false, error: "captcha_required", code: e.code)
        return [403, { "content-type" => "application/json" }, [body]]
      end
      @app.call(env)
    end
  end
end

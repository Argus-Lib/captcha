# frozen_string_literal: true
require "json"
require_relative "lib/argus_captcha"

v = JSON.parse(File.read(ARGV[0]))
fails = 0
check = lambda do |name, cond, detail = ""|
  if cond
    puts "  PASS #{name}"
  else
    puts "  FAIL #{name} #{detail}"
    fails += 1
  end
end

v["valid"].each do |tc|
  o = tc["opts"] || {}
  opts = ArgusCaptcha::VerifyOptions.new(now: v["now"], **o.transform_keys(&:to_sym))
  r = ArgusCaptcha.verify_token(tc["token"], v["secret"], opts)
  claims_ok = r.valid && tc["claims"].all? { |k, val| r.claims[k] == val }
  check.call("valid:#{tc['name']}", claims_ok, r.valid ? "" : r.code)
end

v["invalid"].each do |tc|
  o = tc["opts"] || {}
  opts = ArgusCaptcha::VerifyOptions.new(now: v["now"], **o.transform_keys(&:to_sym))
  r = ArgusCaptcha.verify_token(tc["token"], v["secret"], opts)
  check.call("invalid:#{tc['name']} (#{tc['code']})", !r.valid && r.code == tc["code"], r.code)
end

puts fails.zero? ? "RUBY: all vectors passed" : "RUBY: #{fails} failures"
exit(fails.zero? ? 0 : 1)

# --- guard smoke ---
begin
  require_relative "lib/argus_guard"
  ok = ArgusCaptcha::Guard.match_route("POST /api/*", "POST", "/api/submit") &&
       !ArgusCaptcha::Guard.match_route("POST /api/*", "GET", "/api/submit")
  g = ArgusCaptcha::Guard.new(sitekey: "k", secret: "s", routes: ["POST /api/*"], skip: ["/health*"])
  ok &&= g.applies?("POST", "/api/submit") && !g.applies?("GET", "/healthz")
  begin
    g.check("POST", "/api/submit", nil); ok = false
  rescue ArgusCaptcha::Guard::Error => e
    ok &&= (e.code == "TOKEN_MISSING")
  end
  puts ok ? "RUBY: guard smoke passed" : "RUBY: guard smoke FAILED"
rescue LoadError
end

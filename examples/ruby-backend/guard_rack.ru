# Zero-intrusion guard with Rack. Only /api/submit is protected.
$LOAD_PATH.unshift File.expand_path("../../ruby/lib", __dir__)
require "argus_captcha"
require "argus_guard"

guard = ArgusCaptcha::Guard.new(
  sitekey: "ark_live_acme",
  secret: ENV["ARGUS_SITE_SECRET"],
  routes: ["POST /api/submit"],
  skip: ["/health*"],
  max_risk: 80,
)

app = lambda do |env|
  [200, { "content-type" => "application/json" },
   [%({"ok":true})]]
end

use ArgusCaptcha::GuardMiddleware, guard
run app

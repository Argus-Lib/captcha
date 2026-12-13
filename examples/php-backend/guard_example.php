<?php
// Zero-intrusion guard: call $guard->check(...) once per request (or in PHP-FPM
// middleware). Only configured routes are checked.
require __DIR__ . '/../../php/src/Argus.php';
require __DIR__ . '/../../php/src/Guard.php';

use ArgusCaptcha\Guard;
use ArgusCaptcha\GuardException;

$guard = new Guard([
    'sitekey' => 'ark_live_acme',
    'secret'  => getenv('ARGUS_SITE_SECRET'),  // or 'verifyUrl' => '...' for opaque
    'routes'  => ['POST /api/submit'],
    'skip'    => ['/health*'],
    'maxRisk' => 80,
]);

try {
    $claims = $guard->check($_SERVER['REQUEST_METHOD'], parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH),
        $guard->tokenFromHeaders(getallheaders()));
    // $claims is available here; business logic below has no captcha code.
    header('Content-Type: application/json');
    echo json_encode(['ok' => true, 'risk' => $claims['risk'] ?? null]);
} catch (GuardException $e) {
    http_response_code(403);
    header('Content-Type: application/json');
    echo json_encode(['ok' => false, 'error' => 'captcha_required', 'code' => $e->guardCode]);
}

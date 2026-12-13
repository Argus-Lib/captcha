<?php
declare(strict_types=1);
require __DIR__ . '/src/Argus.php';

use ArgusCaptcha\Argus;
use ArgusCaptcha\VerifyOptions;

$v = json_decode(file_get_contents($argv[1]), true);
$fails = 0;
$check = function (string $name, bool $cond, string $detail = '') use (&$fails) {
    if ($cond) { echo "  PASS $name\n"; }
    else { echo "  FAIL $name $detail\n"; $fails++; }
};

foreach ($v['valid'] as $tc) {
    $o = $tc['opts'] ?? [];
    $opts = new VerifyOptions(now: $v['now'], sitekey: $o['sitekey'] ?? null, cdata: $o['cdata'] ?? null, keys: $o['keys'] ?? null);
    $r = Argus::verify($tc['token'], $v['secret'], $opts);
    $ok = $r->valid;
    if ($ok) {
        foreach ($tc['claims'] as $k => $val) { if (($r->claims[$k] ?? null) !== $val) { $ok = false; } }
    }
    $check("valid:{$tc['name']}", $ok, $r->code ?? '');
}

foreach ($v['invalid'] as $tc) {
    $o = $tc['opts'] ?? [];
    $opts = new VerifyOptions(now: $v['now'], sitekey: $o['sitekey'] ?? null, cdata: $o['cdata'] ?? null, keys: $o['keys'] ?? null);
    $r = Argus::verify($tc['token'], $v['secret'], $opts);
    $check("invalid:{$tc['name']} ({$tc['code']})", !$r->valid && $r->code === $tc['code'], $r->code ?? 'valid');
}

echo $fails === 0 ? "PHP: all vectors passed\n" : "PHP: $fails failures\n";
exit($fails === 0 ? 0 : 1);

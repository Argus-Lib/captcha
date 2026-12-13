<?php
declare(strict_types=1);

namespace ArgusCaptcha;

/**
 * Argus CAPTCHA — PHP offline token verifier (zero dependencies).
 * Verify an Argus token using only the site secret. Mirrors spec/token.md.
 */
final class VerifyResult
{
    public function __construct(
        public bool $valid,
        public ?string $code = null,
        public ?array $claims = null,
    ) {}
}

final class VerifyOptions
{
    public function __construct(
        public ?int $now = null,
        public int $skewSec = 60,
        public ?string $sitekey = null,
        public ?string $cdata = null,
        public ?string $clientId = null,
        public ?string $clientBindKey = null,
        public ?array $keys = null,
        public $replayStore = null, // callable(string $jti, int $ttl): bool
    ) {}
}

final class Argus
{
    private static function b64urlDecode(string $s): string|false
    {
        $pad = strlen($s) % 4;
        if ($pad) {
            $s .= str_repeat('=', 4 - $pad);
        }
        return base64_decode(strtr($s, '-_', '+/'), true);
    }

    private static function b64urlEncode(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }

    public static function verify(string $token, string $secret, ?VerifyOptions $options = null): VerifyResult
    {
        $opts = $options ?? new VerifyOptions();

        $parts = explode('.', $token);
        if (count($parts) !== 4 || $parts[0] !== 'argus' || $parts[1] !== 'v1') {
            return new VerifyResult(false, 'TOKEN_MALFORMED');
        }
        [, , $payloadB64, $sigB64] = $parts;

        $chosen = $secret;
        if ($opts->keys !== null && count($opts->keys) > 0) {
            $decoded = self::b64urlDecode($payloadB64);
            $kid = $decoded !== false ? (json_decode($decoded, true)['kid'] ?? null) : null;
            if (!is_string($kid) || !array_key_exists($kid, $opts->keys)) {
                return new VerifyResult(false, 'TOKEN_UNKNOWN_KID');
            }
            $chosen = $opts->keys[$kid];
        }
        if ($chosen === '') {
            return new VerifyResult(false, 'TOKEN_MALFORMED');
        }

        $expected = hash_hmac('sha256', 'argus.v1.' . $payloadB64, $chosen, true);
        $sig = self::b64urlDecode($sigB64);
        if ($sig === false || !hash_equals($expected, $sig)) {
            return new VerifyResult(false, 'TOKEN_BAD_SIGNATURE');
        }

        $payloadRaw = self::b64urlDecode($payloadB64);
        if ($payloadRaw === false) {
            return new VerifyResult(false, 'TOKEN_MALFORMED');
        }
        $claims = json_decode($payloadRaw, true);
        if (!is_array($claims)) {
            return new VerifyResult(false, 'TOKEN_MALFORMED');
        }

        if (($claims['v'] ?? null) !== 1
            || ($claims['iss'] ?? null) !== 'argus'
            || !is_string($claims['sk'] ?? null)
            || !is_int($claims['iat'] ?? null)
            || !is_int($claims['exp'] ?? null)
            || !is_int($claims['rs'] ?? null)) {
            return new VerifyResult(false, 'TOKEN_MALFORMED');
        }

        $now = $opts->now ?? time();
        if ($now > $claims['exp'] + $opts->skewSec) {
            return new VerifyResult(false, 'TOKEN_EXPIRED');
        }
        if ($now + $opts->skewSec < $claims['iat']) {
            return new VerifyResult(false, 'TOKEN_NOT_YET_VALID');
        }

        if ($opts->sitekey !== null && $claims['sk'] !== $opts->sitekey) {
            return new VerifyResult(false, 'TOKEN_WRONG_SITEKEY');
        }

        if ($opts->cdata !== null) {
            $expectedCd = self::b64urlEncode(hash('sha256', $opts->cdata, true));
            if (($claims['cd'] ?? null) !== $expectedCd) {
                return new VerifyResult(false, 'TOKEN_CDATA_MISMATCH');
            }
        }

        if ($opts->clientId !== null && $opts->clientBindKey !== null) {
            $expectedCb = substr(self::b64urlEncode(hash_hmac('sha256', $opts->clientId, $opts->clientBindKey, true)), 0, 16);
            if (($claims['cb'] ?? null) !== $expectedCb) {
                return new VerifyResult(false, 'TOKEN_CLIENT_MISMATCH');
            }
        }

        if ($opts->replayStore !== null) {
            $ttl = max(1, $claims['exp'] - $now + $opts->skewSec);
            try {
                $fresh = ($opts->replayStore)($claims['jti'], $ttl);
            } catch (\Throwable) {
                return new VerifyResult(false, 'TOKEN_REPLAY_STORE_ERROR');
            }
            if (!$fresh) {
                return new VerifyResult(false, 'TOKEN_REPLAYED');
            }
        }

        return new VerifyResult(true, null, $claims);
    }
}

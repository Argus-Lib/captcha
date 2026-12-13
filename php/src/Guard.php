<?php
declare(strict_types=1);

namespace ArgusCaptcha;

/**
 * Header-token guard for business backends (zero intrusion).
 *
 *   $guard = new Guard([
 *       'sitekey'   => 'ark_live_acme',
 *       'secret'    => getenv('ARGUS_SITE_SECRET'),
 *       'routes'    => ['POST /api/submit'],   // guard only these
 *       'skip'      => ['/health*'],
 *       'maxRisk'   => 80,
 *   ]);
 *
 *   // Framework-agnostic check, e.g. at the top of a controller or in middleware:
 *   $claims = $guard->check($method, $path, $tokenFromHeader);
 *
 * The token is read from the configured header (default X-Argus-Token). Signed
 * tokens verify offline; opaque ("opt_…") tokens verify via POST /v1/siteverify.
 */
final class Guard
{
    public const DEFAULT_HEADER = 'X-Argus-Token';

    private string $header;

    /** @param array{sitekey:string,secret?:string,verifyUrl?:string,header?:string,routes?:string[],skip?:string[],maxRisk?:int} $config */
    public function __construct(private array $config)
    {
        $this->header = $config['header'] ?? self::DEFAULT_HEADER;
    }

    public function header(): string
    {
        return $this->header;
    }

    /** @param array<string,string> $headers */
    public function tokenFromHeaders(array $headers): ?string
    {
        foreach ($headers as $k => $v) {
            if (strcasecmp($k, $this->header) === 0) {
                return $v;
            }
        }
        return null;
    }

    public function applies(string $method, string $path): bool
    {
        foreach ($this->config['skip'] ?? [] as $s) {
            if (self::matchRoute($s, $method, $path)) {
                return false;
            }
        }
        $routes = $this->config['routes'] ?? [];
        if (count($routes) === 0) {
            return true;
        }
        foreach ($routes as $r) {
            if (self::matchRoute($r, $method, $path)) {
                return true;
            }
        }
        return false;
    }

    /**
     * Check a request. Returns the claims array, or throws GuardException.
     *
     * @return array{challenge?:string,risk?:int,issuedAt?:int,expiresAt?:int}
     */
    public function check(string $method, string $path, ?string $token): array
    {
        if (!$this->applies($method, $path)) {
            return [];
        }
        if ($token === null || $token === '') {
            throw new GuardException('TOKEN_MISSING');
        }
        return $this->verify($token);
    }

    /** @return array{challenge?:string,risk?:int,issuedAt?:int,expiresAt?:int} */
    public function verify(string $token): array
    {
        $secret = $this->config['secret'] ?? '';
        $verifyUrl = $this->config['verifyUrl'] ?? null;
        if (str_starts_with($token, 'opt_') || ($verifyUrl !== null && $secret === '')) {
            return $this->verifyOpaque($token, $secret, $verifyUrl);
        }

        $opts = new VerifyOptions(sitekey: $this->config['sitekey'] ?? null);
        $r = Argus::verify($token, $secret, $opts);
        if (!$r->valid) {
            throw new GuardException($r->code ?? 'TOKEN_INVALID');
        }
        $c = $r->claims ?? [];
        $risk = (int)($c['rs'] ?? 0);
        $max = (int)($this->config['maxRisk'] ?? 0);
        if ($max > 0 && $risk > $max) {
            throw new GuardException('RISK_TOO_HIGH');
        }
        return [
            'challenge' => $c['ch'] ?? null,
            'risk' => $risk,
            'issuedAt' => $c['iat'] ?? null,
            'expiresAt' => $c['exp'] ?? null,
        ];
    }

    private function verifyOpaque(string $token, string $secret, ?string $verifyUrl): array
    {
        $url = rtrim((string)$verifyUrl, '/') . '/v1/siteverify';
        $payload = json_encode(['secret' => $secret, 'response' => $token, 'sitekey' => $this->config['sitekey'] ?? '']);
        $ctx = stream_context_create([
            'http' => [
                'method' => 'POST',
                'header' => "Content-Type: application/json\r\n",
                'content' => $payload,
                'timeout' => 5,
            ],
        ]);
        $res = @file_get_contents($url, false, $ctx);
        if ($res === false) {
            throw new GuardException('VERIFY_ERROR');
        }
        $j = json_decode($res, true);
        if (!is_array($j) || empty($j['success'])) {
            throw new GuardException(is_array($j) ? implode(',', $j['codes'] ?? ['TOKEN_INVALID']) : 'TOKEN_INVALID');
        }
        $risk = (int)($j['risk'] ?? 0);
        $max = (int)($this->config['maxRisk'] ?? 0);
        if ($max > 0 && $risk > $max) {
            throw new GuardException('RISK_TOO_HIGH');
        }
        return [
            'challenge' => $j['challenge'] ?? null,
            'risk' => $risk,
            'issuedAt' => $j['issuedAt'] ?? null,
            'expiresAt' => $j['expiresAt'] ?? null,
        ];
    }

    /** Match "METHOD /path", "/path", or "*". */
    public static function matchRoute(string $pattern, string $method, string $path): bool
    {
        $parts = preg_split('/\s+/', trim($pattern));
        $m = '*';
        $p = trim($pattern);
        if (count($parts) === 2) {
            $m = strtoupper($parts[0]);
            $p = $parts[1];
        }
        if ($m !== '*' && strcasecmp($m, $method) !== 0) {
            return false;
        }
        if ($p === '*' || $p === '/*') {
            return true;
        }
        $re = '#^' . str_replace('\*', '.*', preg_quote($p, '#')) . ($p !== '' && substr($p, -1) === '*' ? '' : '$') . '#';
        return (bool)preg_match($re, $path);
    }
}

final class GuardException extends \RuntimeException
{
    public function __construct(public readonly string $guardCode)
    {
        parent::__construct($guardCode);
    }
}

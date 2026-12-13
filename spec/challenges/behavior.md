# Behavioral trail challenge

The invisible, zero-friction gate. The widget collects pointer/touch/timing signals while the human uses the page; the server scores them and either passes silently, escalates to PoW, or escalates to slider/image.

## Collected fields

The widget samples while mounted (cap 128 pointer points, ~33 Hz):

```json
{
  "trail": [ { "x": 0, "y": 0, "t": 0 }, { "x": 3, "y": 1, "t": 16 } ],
  "signals": {
    "visibilityChanges": 0,
    "focusEvents": 2,
    "keyEvents": 0,
    "durationMs": 1830,
    "firstInteractionMs": 640,
    "pointerType": "mouse",
    "devicePixelRatio": 2,
    "touchSupport": false,
    "ua": "Mozilla/5.0 ..."
  }
}
```

The server also observes the **claimed** `ua`/`dpr`/`touchSupport` and rejects implausible combinations (e.g. a mobile UA claiming a mouse with no touch support) — these are cheap signals a bot often gets inconsistent.

## Scoring (rule-based v1, pluggable `BehaviorScorer`)

Output `{ score: 0..100, reasons: string[] }`. Higher = more human.

| Signal | Weight | Human-looking |
|---|---|---|
| first interaction delay | 15 | 150 ms – 5000 ms |
| pointer move count | 20 | ≥ 8 over the tracking window |
| path non-linear (residual to fitted line) | 15 | clearly > 0 |
| `dt` variance | 10 | > 0 (jitter present) |
| duration | 10 | 300 – 8000 ms |
| direction reversals | 10 | 0 – 3 |
| visibility changes | 5 | consistent with claimed tab activity |
| device consistency | 10 | UA / dpr / touch coherent |
| key events during typing fields | 5 | present if a text field was used |

Thresholds:

- `score >= 70` → **pass silently**, issue token with `rs = 100 - score`.
- `40 <= score < 70` → `ARGUS_RISK_TOO_HIGH` with `next: pow` (difficulty += risk).
- `score < 40` → `next: slider` (or `image`).

## Hard rejects (immediate `ARGUS_RISK_TOO_HIGH`, no token)

- `durationMs < 200` or `durationMs > 120000`.
- pointer points `< 5`.
- all `dt` identical.
- `trail` empty but challenge claims a drag/click interaction occurred.

## Where this runs

- **iframe/widget**: the scorer sees only the widget's own surface. This is enough for a "did a human touch the widget" gate.
- **whole-page invisible mode (headless script)**: the SDK can be mounted headless on the host page for full-page tracking — listed as a v2 enhancement, not guaranteed in v1.

## Token risk claim

The computed `rs` (0–100) is embedded in the token. Site backends **may** reject a token above their own threshold (`verifyToken(...).claims.rs <= policy.maxRisk`). This lets the relying site decide how much automation risk to accept.

## Honesty

Every collected field is client-supplied and forgeable. The score is a heuristic that raises cost and forces bots to *simulate* human-like input; it is not proof of humanity. It is most valuable **combined** with rate limits, PoW, and central risk profiling.

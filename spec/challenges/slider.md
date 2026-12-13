# Slider puzzle challenge

Drag a puzzle piece into a gap cut into a background image. The gap's x-offset is the secret answer; it lives **only** in the encrypted ticket.

## Render (server, deterministic from seed)

Canvas `320 × 160` (configurable). From `seed` with a seeded PRNG:

- Procedural background: gradient + 6–12 random polygons/circles + noise + slight blur.
- `gap.x` ∈ `[64, 256]`, `gap.y` ∈ `[40, 112]` (seeded), piece size `48 × 48`.
- Cut a jigsaw (zig-zag) shaped piece at `(gap.x, gap.y)`; draw an inner shadow at the gap; render the piece separately with a drop shadow.
- Two asset tokens are minted: the **background** (with the dark gap) and the **piece**. Both carry only `seed` — never `gap.x`.

Public payload sent to the client:

```json
{ "backgroundUrl": "/v1/asset/argus.as.v1....png", "pieceUrl": "/v1/asset/argus.as.v1....png",
  "width": 320, "height": 160, "pieceSize": 48, "pieceY": 72, "track": "horizontal" }
```

`pieceY` is public (it's visually obvious where the piece sits vertically). **`gap.x` is not sent.**

## Answer

Client submits the horizontal drag distance in track pixels:

```json
{ "answer": { "x": 182 } }
```

Server checks `|x - ans.x| <= ans.tol` (tolerance default 6 px, scaled by `dpr`). Out of tolerance → `ARGUS_ANSWER_INCORRECT` with `attemptsLeft`.

## Trail scoring (mandatory gate)

`trail` is `{x,y,t}[]` (≤128 samples, `t` = ms). Features extracted:

| Feature | Human | Bot tell |
|---|---|---|
| duration | 300–8000 ms | < 200 ms → reject |
| sample count | ≥ 8 | < 5 → reject |
| `dt` variance | > 0 | all-equal `dt` → reject |
| direction reversals | 0–3 | > 8 → reject |
| fitted-line residual | non-trivial | perfectly straight → suspicious |
| start jitter | small ±1 px wobble | zero jitter → suspicious |

Hard failures short-circuit to `ARGUS_RISK_TOO_HIGH` with `next: pow`. A weighted score ≥ 60 passes; below escalates. See [`behavior.md`](behavior.md) for the shared scorer.

## Security argument (public source)

- The offset is inside the AEAD ciphertext; the JSON and the asset URLs contain no coordinate.
- The gap is *visibly* present in the pixels — that is intrinsic to a slider. A bot with computer vision can find it; we raise the CV cost with noise, irregular contour and blurred gap edge, then rely on **trail features + rate limits + escalation** to catch automation that "teleports" to the answer.
- We state plainly: a slider is **not** a defense against high-effort targeted computer vision. It is a convenience challenge for the 95% case; escalate serious risk to image/PoW.

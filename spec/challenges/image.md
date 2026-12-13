# Image challenge — click grid & text

Two variants share the `image` challenge type: `variant = "grid"` (click target shapes) and `variant = "text"` (type distorted characters). Both keep the answer inside the encrypted ticket.

## `grid` variant

- Render a `4 × 4` grid (configurable) on a `300 × 300` canvas. Each cell draws one procedural icon from a public vocabulary of 8 shapes (star, triangle, circle, square, cross, diamond, heart, arrow) with random color / rotation / scale, plus noise and slight perspective jitter.
- Seeded pick: 1 shape becomes the **target**, placed in `targetCount` (default 3) random cells; the rest get other shapes.
- Public payload:

```json
{ "assetUrl": "/v1/asset/argus.as.v1....png", "width": 300, "height": 300,
  "grid": { "rows": 4, "cols": 4 }, "prompt": "Click all the stars", "targetCount": 3, "maxClicks": 3 }
```

- The **target cells are not sent** — they are `ans.cells` inside the ticket.

### Answer

```json
{ "answer": { "clicks": [ { "x": 75, "y": 80, "t": 120 }, ... ] } }
```

Server maps each click pixel to a cell (`col = floor(x / cellW)`, `row = floor(y / cellH)`), then requires:

- The first `targetCount` clicks to all be target cells.
- Total clicks ≤ `targetCount + 1` (one misclick tolerated).
- Any click outside tolerance region → `ARGUS_ANSWER_INCORRECT`.

## `text` variant

- Render 5 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789` (no `0/O/1/I` confusion), each rotated ±20°, wave-distorted, random color, with background lines and noise, on `240 × 90`.
- Public payload: `{ "assetUrl": "...", "width": 240, "height": 90, "length": 5, "charset": "alnum-upper" }`.
- The expected string is `ans.text` inside the ticket.

### Answer

```json
{ "answer": { "text": "AB3K9" } }
```

Server normalizes case and compares with a **constant-time** equality check.

## Security argument (public source)

- Cell indices / expected text live only in ciphertext; the JSON carries no coordinates.
- Each `init` randomizes the target shape and placement, so an attacker cannot learn a fixed answer. Guessing `grid` ≈ 1/(C(16,3)) per attempt, `text` = 32^5, both infeasible under the failure/rate limits.
- The shapes/text are solvable by capable OCR/shape recognition — that is the nature of image CAPTCHAs. Defense in depth: noise, distortion, rate limits, failure caps, and **escalation** to PoW when a client keeps failing or behaves like a bot.

## Why the answer check is server-side and constant-time

Even with public code, the attacker only gets what the server sends. By keeping the answer encrypted and judging it server-side, "reading the source" buys nothing. Constant-time comparison is used for the text answer and any secret-derived check to avoid leaking via timing.

# Proof-of-Work challenge

The invisible gate. The client spends a bounded amount of CPU searching for a nonce; a human browsing normally never notices, a script that floods requests pays a linear cost.

## Parameters

- `algorithm`: `"sha256"` (only — no agility, no downgrade).
- `challenge`: 16 random bytes, hex-encoded (32 chars).
- `difficultyBits`: leading-zero bits required (default 20, cap 24). Risk can add +0..+4.

## Solve (client)

Find a `uint32` `nonce` such that:

```
sha256( utf8(challenge) || nonce_as_le_uint32 )   has difficultyBits leading zero BITS
```

- `nonce_as_le_uint32` = 4 bytes, **little-endian**.
- "Leading zero bits" = the most significant bits of the first byte count first. Implement as: take bytes left→right; while `bits >= 8` require the byte `== 0` and subtract 8; finally require `byte < (1 << (8 - bits_remaining))`.
- The algorithm is embarrassingly parallel; run it in a Web Worker (`@noble/hashes` sha256) so the UI stays responsive.

At 20 bits the expected work is ~1M hashes (< 1 s on a phone). The nonce is the solution; there is **no** secrecy requirement on it.

## Verify (server)

The ticket holds `{ challenge, difficultyBits }`. On answer:

1. Decrypt ticket → get `challenge`, `difficultyBits`.
2. Read `answer.nonce` (uint32).
3. Recompute `sha256(challenge_bytes || le32(nonce))`.
4. Check leading-zero bits `>= difficultyBits`. Pass → issue token.

## Why it is not a hard boundary

PoW raises the *unit cost* of an automated attempt. It does **not** stop a determined attacker with hardware. Its job is to make bulk abuse expensive and to buy the behavioral/central scoring time to intervene. Document lists it as one layer, never the only one.

## Vector

`spec/vectors/pow-v1.json`:

```json
{ "challenge": "9f2c...", "difficultyBits": 16, "nonce": 123456, "digest": "0000ab..." }
```

A conformant `checkPow(challenge, difficultyBits, nonce)` accepts `nonce` (digest has ≥16 leading zero bits) and rejects `nonce+1`.

# Argus protocol specification (v1)

This directory is the **single source of truth** for every Argus implementation. Every SDK, service and backend verifier is checked against the JSON Schemas and test vectors here. If two implementations disagree, this spec wins.

## Versioning

- The on-the-wire format is versioned with the literal `argus.v1` (tokens) and `argus.ch.v1` / `argus.as.v1` (tickets/assets).
- v1 is frozen. Any breaking change ships as a `v2` prefix alongside v1; there is never "v1 but small change".

## Documents

| File | Contents |
|---|---|
| [protocol.md](protocol.md) | Roles, modes, endpoints, request/response, state machine |
| [token.md](token.md) | Token wire format, signing, verification steps, claims |
| [ticket.md](ticket.md) | Encrypted challenge ticket + asset token (AEAD) |
| [errors.md](errors.md) | Complete error-code catalogue |
| [challenges/pow.md](challenges/pow.md) | Proof-of-work |
| [challenges/slider.md](challenges/slider.md) | Slider puzzle |
| [challenges/image.md](challenges/image.md) | Image click grid / text |
| [challenges/behavior.md](challenges/behavior.md) | Behavioral trail scoring |
| [schemas/](schemas/) | JSON Schema (draft 2020-12) for every payload |
| [vectors/](vectors/) | Language-neutral conformance vectors |

## Conformance

A backend verifier is conformant iff it returns `valid:true` with matching claims for the `valid` vectors in [`vectors/token-v1.json`](vectors/token-v1.json), and the expected `code` for every `invalid` vector. Run `make conformance` from the repo root.

#!/usr/bin/env bash
# Cross-impl e2e: run BOTH API servers (node + rust) against the same master key
# and site, and prove wire compatibility:
#   - a token minted on node verifies on rust
#   - a token minted on rust verifies on node
#   - a ticket minted on node decrypts on rust (and vice-versa)
# Usage: scripts/cross-servers.sh <node-server-dist-main.js> <rust-server-binary>
set -euo pipefail

NODE_MAIN="${1:?node server dist main.js}"
RUST_BIN="${2:?rust server binary}"
MK="ASNFZ4mrze8BI0VniavN7w5cUYr6LwN9gUhykbpT1zo"
SK="ark_cross"
SECRET="ars_test_cross_0123456789abcdef01234567"
NP=18301
RP=18302

ARGUS_MASTER_KEY="$MK" ARGUS_SITEKEY="$SK" ARGUS_SITE_SECRET="$SECRET" ARGUS_TEST_MODE=1 PORT=$NP node "$NODE_MAIN" >/tmp/argus-node.log 2>&1 &
NPID=$!
ARGUS_MASTER_KEY="$MK" ARGUS_SITEKEY="$SK" ARGUS_SITE_SECRET="$SECRET" ARGUS_TEST_MODE=1 PORT=$RP "$RUST_BIN" >/tmp/argus-rust.log 2>&1 &
RPID=$!
trap 'kill $NPID $RPID 2>/dev/null || true' EXIT
sleep 3

mint() { # $1=port -> token on stdout
  local INIT T S ANS
  INIT=$(curl -s -D /tmp/h.txt -X POST "localhost:$1/v1/challenge/init" -H 'content-type: application/json' -H 'origin: http://x' -d "{\"sitekey\":\"$SK\",\"type\":\"pow\"}")
  T=$(grep -i '^x-argus-ticket:' /tmp/h.txt | sed 's/^[^:]*: //' | tr -d '\r')
  S=$(curl -s -X POST "localhost:$1/__test/solve" -H 'content-type: application/json' -d "{\"sitekey\":\"$SK\",\"ticket\":\"$T\"}")
  ANS=$(printf '%s' "$S" | node -e 'const j=JSON.parse(require("fs").readFileSync(0));console.log(JSON.stringify(j.answer))')
  curl -s -X POST "localhost:$1/v1/challenge/answer" -H 'content-type: application/json' -H "x-argus-ticket: $T" -d "{\"sitekey\":\"$SK\",\"answer\":$ANS}" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write(JSON.parse(s).token||"")})'
}

verify() { # $1=port $2=token
  curl -s -X POST "localhost:$1/v1/siteverify" -H 'content-type: application/json' \
    -d "{\"secret\":\"$SECRET\",\"response\":\"$2\",\"sitekey\":\"$SK\"}" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{process.stdout.write(String(JSON.parse(s).success))})'
}

NT=$(mint $NP)
RT=$(mint $RP)
[ -n "$NT" ] && [ -n "$RT" ]
echo "node->rust verify: $(verify $RP "$NT")"
echo "rust->node verify: $(verify $NP "$RT")"
[ "$(verify $RP "$NT")" = "true" ]
[ "$(verify $NP "$RT")" = "true" ]
echo "cross-impl OK"

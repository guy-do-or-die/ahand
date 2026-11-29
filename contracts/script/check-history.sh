#!/usr/bin/env bash
# Checks a history file of replaced contracts (deployments/history.md) against its chain. Exits
# non-zero on the first mismatch.
#
#   bash script/check-history.sh <chainId>-history.json <rpc-url>
#
# Needs bash, Foundry's cast and jq.
#
# 1. `format` is 1 and the chain answers with the file's chain id.
# 2. Each entry is replaced by the next one, and the last by the Core of <chainId>.json beside the
#    file: one line from the first Core to the current one.
# 3. The code at each address hashes to its `runtimeHash`: what was replaced is still there.
# 4. When the RPC serves the deployment's transaction: it succeeded in `deployBlock`, sent by
#    `deployer`, and created `address`, by CREATE (the receipt names it) or through the deterministic
#    deployer from the entry's record (create2(factory, salt, initcodeHash)). An RPC that has pruned
#    old blocks gives a warning instead, and the check goes on.
set -euo pipefail

command -v jq >/dev/null || {
  echo "check-history: needs jq to read the history file; install it (apt install jq, brew install jq, or https://jqlang.org) and run again" >&2
  exit 1
}

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
cast=$FOUNDRY_BIN/cast

if [[ $# -ne 2 ]]; then
  echo "usage: bash script/check-history.sh <chainId>-history.json <rpc-url>" >&2
  exit 2
fi
file=$1
rpc=$2

fail() { echo "FAIL $*" >&2; exit 1; }
ok() { echo "ok   $*"; }
warn() { echo "warn $*" >&2; }
lower() { tr '[:upper:]' '[:lower:]'; }

[[ $(jq -r .format "$file") == 1 ]] || fail "$file: format is not 1"
chain_id=$(jq -r .chainId "$file")
[[ $("$cast" chain-id --rpc-url "$rpc") == "$chain_id" ]] || fail "the RPC is not chain $chain_id"
ok "format 1, chain $chain_id"

record=$(dirname "$file")/$chain_id.json
[[ -e $record ]] || fail "no $record: the history must end at a recorded Core"
current=$(jq -r .core "$record" | lower)

count=$(jq '.replaced | length' "$file")
((count > 0)) || fail "$file replaces nothing"
for ((i = 0; i < count; i++)); do
  entry() { jq -r ".replaced[$i].$1" "$file"; }
  address=$(entry address)
  name="$(entry contract) $address"
  if ((i + 1 < count)); then next=$(jq -r ".replaced[$((i + 1))].address" "$file" | lower); else next=$current; fi
  [[ $(entry replacedBy | lower) == "$next" ]] || fail "$name: replacedBy is not $next"

  [[ $("$cast" codehash "$address" --rpc-url "$rpc" | lower) == $(entry runtimeHash | lower) ]] ||
    fail "$name: the code there does not hash to runtimeHash"

  tx=$(entry deployTx)
  if [[ $tx == null ]]; then
    warn "$name: deployTx is not filled yet; its block and sender are not checked"
    ok "$name: replaced by $next, its code is there"
    continue
  fi
  if ! receipt=$("$cast" receipt "$tx" --json --rpc-url "$rpc" 2>/dev/null); then
    warn "$name: the RPC does not serve $tx (pruned history?); its block and sender are not checked"
    ok "$name: replaced by $next, its code is there"
    continue
  fi
  [[ $(jq -r .status <<<"$receipt") == 0x1 ]] || fail "$name: $tx did not succeed"
  [[ $(($(jq -r .blockNumber <<<"$receipt"))) == $(entry deployBlock) ]] || fail "$name: $tx is not in block $(entry deployBlock)"
  [[ $(jq -r .from <<<"$receipt" | lower) == $(entry deployer | lower) ]] || fail "$name: $tx was not sent by $(entry deployer)"
  created=$(jq -r '.contractAddress // empty' <<<"$receipt" | lower)
  if [[ -z $created && $(jq -c --argjson i "$i" '.replaced[$i].record' "$file") != null ]]; then
    r() { jq -r ".replaced[$i].record.$1" "$file"; }
    [[ $(jq -r .to <<<"$receipt" | lower) == $(r factory | lower) ]] || fail "$name: $tx was not sent to the deployer of its record"
    created=$("$cast" compute-address "$(r factory)" --salt "$(r salt)" --init-code-hash "$(r initcodeHash)" | awk '{print $NF}' | lower)
  fi
  [[ $created == $(lower <<<"$address") ]] || fail "$name: $tx did not create it"
  ok "$name: created in block $(entry deployBlock) by $(entry deployer), replaced by $next"
done
ok "$count replaced, the last by $current"

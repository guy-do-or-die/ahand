#!/usr/bin/env bash
# Deploys AHandGuardFactory with script/DeployGuard.s.sol, then checks the written record
# (deployments/<chainId>-guard.json) against the chain.
#
#   [HAND_NAMES=<reader>] bash script/deploy-guard.sh <rpc-url> [forge script arguments, e.g. --account <name> --sender <address>]
#
# Environment: HAND_NAMES (required off the local chain and Base Sepolia: a reader, or the zero
# address for none; unset on Base Sepolia: no name reader, the record's "names" the zero address),
# GUARD_CORE, GUARD_USDC, STAND_NAMER as DeployGuard.s.sol reads them;
# FOUNDRY_BIN (default ~/.foundry/bin). Needs bash, cast and jq.
# Off the local chain it adds --skip-simulation --slow, as script/deploy.sh does: forge's simulation
# prices a CREATE2 deployment far below what Sepolia charges for the state it creates.
#
# forge writes the record while it runs the script, before it broadcasts. If the broadcast or the
# check fails (no funds, a rejected prompt, an RPC error), a record that did not exist before is
# removed and what stood there before is put back, so the record never names a factory with no code
# (apps/mod/scripts/deploy.sh takes the factory from it).
set -euo pipefail

command -v jq >/dev/null || {
  echo "deploy-guard: needs jq to read the record; install it (apt install jq, brew install jq) and run again" >&2
  exit 1
}

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
cast=$FOUNDRY_BIN/cast
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$contracts"

if [[ $# -lt 1 ]]; then
  echo "usage: [HAND_NAMES=<reader>] bash script/deploy-guard.sh <rpc-url> [forge script arguments]" >&2
  exit 2
fi
rpc=$1
shift

chain_id=$("$cast" chain-id --rpc-url "$rpc")
out=deployments/$chain_id-guard.json
extra=()
if [[ $chain_id != 31337 ]]; then extra=(--skip-simulation --slow); fi

lower() { tr '[:upper:]' '[:lower:]'; }
# check() runs as the condition of an if, where set -e does not stop it: each step returns itself.
fail() { echo "FAIL: $*" >&2; }
ok() { echo "ok   $*"; }

# The record names this chain, and the factory, its implementation and the reader are there, the
# factory over the record's Core, USDC and reader. A record with no reader names the zero address:
# no code is asked of it, and the factory's NAMES must be the zero address too.
no_reader=0x0000000000000000000000000000000000000000
check() {
  [[ -f $out ]] || { fail "no record $out"; return 1; }
  [[ $(jq -r .chainId "$out") == "$chain_id" ]] || { fail "$out is not of chain $chain_id"; return 1; }
  local factory impl names there
  factory=$(jq -r .factory "$out")
  impl=$(jq -r .impl "$out")
  names=$(jq -r .names "$out")
  there=("$factory" "$impl")
  [[ $(echo "$names" | lower) == "$no_reader" ]] || there+=("$names")
  for a in "${there[@]}"; do
    [[ $("$cast" code "$a" --rpc-url "$rpc") != 0x ]] || { fail "no code at $a"; return 1; }
  done
  if [[ ${#there[@]} == 2 ]]; then
    ok "factory $factory and its implementation have code; the record names no reader"
  else
    ok "factory $factory, its implementation and the reader $names have code"
  fi
  [[ $("$cast" call "$factory" "IMPL()(address)" --rpc-url "$rpc" | lower) == $(echo "$impl" | lower) ]] || { fail "the factory's IMPL is not $impl"; return 1; }
  for f in CORE:core USDC:usdc NAMES:names; do
    [[ $("$cast" call "$factory" "${f%%:*}()(address)" --rpc-url "$rpc" | lower) == $(jq -r ".${f##*:}" "$out" | lower) ]] ||
      { fail "the factory's ${f%%:*} is not the record's ${f##*:}"; return 1; }
  done
  ok "the factory is over the record's Core, USDC and reader"
}

before=
if [[ -e $out ]]; then
  before=$(mktemp)
  cp "$out" "$before"
fi
if ! "$FOUNDRY_BIN/forge" script script/DeployGuard.s.sol:DeployGuard --rpc-url "$rpc" --broadcast ${extra[@]+"${extra[@]}"} "$@" ||
  ! check; then
  if [[ -n $before ]]; then
    cat "$before" >"$out" && rm -f "$before" && echo "put back what stood in $out: the deployment did not complete" >&2
  else
    rm -f "$out" && echo "removed $out: the deployment did not complete" >&2
  fi
  exit 1
fi
rm -f "$before"

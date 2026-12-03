#!/usr/bin/env bash
# Deploys AHandCore and then AHandSignals over it, in one go: script/deploy.sh for Core, then
# script/deploy-signals.sh for Signals with the Core just recorded, each checking what it wrote
# against the chain. Signals is built against that Core, so the two go together whenever Core's
# build changes.
#
#   bash script/deploy-core-and-signals.sh <rpc-url> --account <name> --sender <address>
#
# The keystore asks for its password twice, once for each contract.
# Environment:
#   CORE_OUT      the Core record, default deployments/<chainId>.json
#   SIGNALS_OUT   the Signals record, default deployments/<chainId>-signals.json
#   DEPLOY_OVERWRITE=true   to write over records that exist off the local chain (a new Core
#                           replaces the recorded one)
#   SIGNALS_OWNER, SIGNALS_MEASURE, SIGNALS_SWAP_ROUTER, SIGNALS_POOL_MANAGER, FOUNDRY_BIN:
#                 as script/deploy-signals.sh reads them
set -euo pipefail

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$contracts"

if [[ $# -lt 1 ]]; then
  echo "usage: bash script/deploy-core-and-signals.sh <rpc-url> [forge script arguments]" >&2
  exit 2
fi
rpc=$1
shift

command -v jq >/dev/null || { echo "deploy-core-and-signals: needs jq" >&2; exit 1; }
chain_id=$("$FOUNDRY_BIN/cast" chain-id --rpc-url "$rpc")
core_out=${CORE_OUT:-deployments/$chain_id.json}
signals_out=${SIGNALS_OUT:-deployments/$chain_id-signals.json}

echo "== Core, into $core_out"
DEPLOY_OUT=$core_out bash script/deploy.sh "$rpc" "$@"

core=$(jq -r .core "$core_out")
echo "== Signals over Core $core, into $signals_out"
DEPLOY_OUT=$signals_out SIGNALS_CORE=$core bash script/deploy-signals.sh "$rpc" "$@"

echo "Core $core and Signals $(jq -r .signals "$signals_out") are deployed and checked on chain $chain_id"

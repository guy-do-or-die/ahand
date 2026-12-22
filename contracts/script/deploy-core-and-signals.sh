#!/usr/bin/env bash
# Deploys AHandCore (and AHandTip over it, with DEPLOY_TIP=true) and then AHandSignals over it, in
# one go: script/deploy.sh for Core and Tip, then script/deploy-signals.sh for Signals with the Core
# just recorded, each checking what it wrote against the chain. Signals and Tip are built against
# that Core, so they go together whenever Core's build changes.
#
#   SIGNALS_OWNER=<address> bash script/deploy-core-and-signals.sh <rpc-url> --account <name> --sender <address>
#
# The keystore asks for its password twice, once for each script.
# Environment:
#   CORE_OUT      the Core record, default deployments/<chainId>.json
#   SIGNALS_OUT   the Signals record, default deployments/<chainId>-signals.json
#   DEPLOY_OVERWRITE=true   to write over records that exist off the local chain (a new Core
#                           replaces the recorded one)
#   DEPLOY_TIP=true         to deploy AHandTip over the Core too, off the local chain (Tip has no
#                           owner); its address goes into the Core record's `tip`
#   SIGNALS_OWNER  the owner of Signals; off the local chain it must be given, checked here before
#                  any transaction, so that the sending key never becomes the owner by default
#   SIGNALS_MEASURE, SIGNALS_SWAP_ROUTER, SIGNALS_POOL_MANAGER, FOUNDRY_BIN:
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
if [[ $chain_id != 31337 && -z ${SIGNALS_OWNER:-} ]]; then
  echo "deploy-core-and-signals: set SIGNALS_OWNER, the owner of Signals, off the local chain: nothing was sent" >&2
  exit 1
fi

# One wrong digit would give Signals to an owner nobody holds: the checksum of the address catches it.
if [[ -n ${SIGNALS_OWNER:-} && $("$FOUNDRY_BIN/cast" to-check-sum-address "$SIGNALS_OWNER" 2>/dev/null) != "$SIGNALS_OWNER" ]]; then
  echo "deploy-core-and-signals: SIGNALS_OWNER=$SIGNALS_OWNER is not an address with its checksum (cast to-check-sum-address): nothing was sent" >&2
  exit 1
fi

echo "== Core, into $core_out"
DEPLOY_OUT=$core_out bash script/deploy.sh "$rpc" "$@"

core=$(jq -r .core "$core_out")
echo "== Signals over Core $core, into $signals_out"
if ! DEPLOY_OUT=$signals_out SIGNALS_CORE=$core bash script/deploy-signals.sh "$rpc" "$@"; then
  # The Core step would refuse its own record on a second run of this script, so what is left is one script.
  echo "deploy-core-and-signals: Core is deployed and recorded in $core_out, Signals is not. Do not run this script again: run script/deploy-signals.sh alone, with the same arguments, SIGNALS_OWNER=${SIGNALS_OWNER:-}, SIGNALS_CORE=$core and DEPLOY_OUT=$signals_out" >&2
  exit 1
fi

echo "Core $core, Tip $(jq -r '.tip // null' "$core_out") and Signals $(jq -r .signals "$signals_out") are deployed and checked on chain $chain_id"

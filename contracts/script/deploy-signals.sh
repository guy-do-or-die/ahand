#!/usr/bin/env bash
# Deploys AHandSignalsMeta and AHandSignals beside the Core recorded for the chain, with
# script/DeploySignals.s.sol, filling `commit` and `dirty` of the deployment JSON from git, then
# checks the written file against the chain.
#
#   bash script/deploy-signals.sh <rpc-url> [forge script arguments, e.g. --account <name> --sender <address>]
#
# Name the signer with a cast keystore account or a hardware wallet: a key passed with --private-key
# shows in `ps` and stays in the shell history.
# Environment: SIGNALS_OWNER (the owner of Signals; on the local chain the sender when not given,
# elsewhere it must be given, so a sending key never becomes the owner by default), SIGNALS_CORE (default: `core` of
# deployments/<chainId>.json), SIGNALS_MEASURE, SIGNALS_SWAP_ROUTER and SIGNALS_POOL_MANAGER (only
# on a chain whose USDC and Uniswap the script does not know, such as the local one), DEPLOY_OUT (default deployments/<chainId>-signals.json),
# DEPLOY_OVERWRITE=true to write over an existing file off the local chain, FOUNDRY_BIN (default
# ~/.foundry/bin).
# `dirty` is true when the build inputs (src/, foundry.toml) differ from the commit.
set -euo pipefail

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$contracts"

if [[ $# -lt 1 ]]; then
  echo "usage: bash script/deploy-signals.sh <rpc-url> [forge script arguments]" >&2
  exit 2
fi
rpc=$1
shift

chain_id=$("$FOUNDRY_BIN/cast" chain-id --rpc-url "$rpc")
export DEPLOY_OUT=${DEPLOY_OUT:-deployments/$chain_id-signals.json}
if [[ $chain_id != 31337 && -z ${SIGNALS_OWNER:-} ]]; then
  echo "deploy-signals: set SIGNALS_OWNER, the owner of Signals, off the local chain: nothing was sent" >&2
  exit 1
fi

if commit=$(git rev-parse HEAD 2>/dev/null); then
  export DEPLOY_COMMIT=$commit
  if [[ -n $(git status --porcelain -- src foundry.toml) ]]; then export DEPLOY_DIRTY=true; else export DEPLOY_DIRTY=false; fi
fi

# forge writes the record while it simulates, before it broadcasts. If the broadcast or the check
# fails, a record that did not exist before is removed, so a file that claims contracts which are
# not there is never left behind.
existed=false
[[ -e $DEPLOY_OUT ]] && existed=true
# Off the local chain: no simulation, as script/deploy.sh (forge's simulated gas for a CREATE2
# deployment runs out on Sepolia).
extra=()
if [[ $chain_id != 31337 ]]; then extra=(--skip-simulation --slow); fi
if ! "$FOUNDRY_BIN/forge" script script/DeploySignals.s.sol --rpc-url "$rpc" --broadcast ${extra[@]+"${extra[@]}"} "$@" ||
  ! bash script/check-signals-deployment.sh "$DEPLOY_OUT" "$rpc"; then
  [[ $existed == false ]] && rm -f "$DEPLOY_OUT" && echo "removed $DEPLOY_OUT: the deployment did not complete" >&2
  exit 1
fi

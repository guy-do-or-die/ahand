#!/usr/bin/env bash
# Deploys AHandCore (and, on chain 31337, the test contracts and AHandTip; elsewhere AHandTip with
# DEPLOY_TIP=true) with script/Deploy.s.sol, filling
# `commit` and `dirty` of the deployment JSON from git, then checks the written file against the chain.
#
#   bash script/deploy.sh <rpc-url> [forge script arguments, e.g. --account <name>, --ledger, --trezor]
#
# Name the signer with a cast keystore account or a hardware wallet: a key passed with --private-key
# shows in `ps` and stays in the shell history.
# Environment: DEPLOY_OUT (default deployments/<chainId>.json), DEPLOY_OVERWRITE=true to write over an
# existing file off the local chain, DEPLOY_TIP=true to deploy AHandTip over Core off the local chain,
# FOUNDRY_BIN (default ~/.foundry/bin).
# `dirty` is true when the Core's build inputs (src/, foundry.toml) differ from the commit.
# Off the local chain it adds --skip-simulation --slow: forge's simulation prices the CREATE2 deployment
# at about 3.4M gas, while Sepolia charges about 17.6M for the state Core creates, so the simulated gas
# limit ran out at code deposit. Without the simulation forge asks the node to estimate each transaction.
set -euo pipefail

FOUNDRY_BIN=${FOUNDRY_BIN:-$HOME/.foundry/bin}
contracts=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
cd "$contracts"

if [[ $# -lt 1 ]]; then
  echo "usage: bash script/deploy.sh <rpc-url> [forge script arguments]" >&2
  exit 2
fi
rpc=$1
shift

chain_id=$("$FOUNDRY_BIN/cast" chain-id --rpc-url "$rpc")
export DEPLOY_OUT=${DEPLOY_OUT:-deployments/$chain_id.json}

if commit=$(git rev-parse HEAD 2>/dev/null); then
  export DEPLOY_COMMIT=$commit
  if [[ -n $(git status --porcelain -- src foundry.toml) ]]; then export DEPLOY_DIRTY=true; else export DEPLOY_DIRTY=false; fi
fi

# forge writes the record while it simulates, before it broadcasts. If the broadcast or the check
# fails (no funds, a rejected hardware prompt, an RPC error), a record that did not exist before is
# removed, and what stood there before (a placeholder, `core` the zero address, see Deploy.s.sol, or
# an earlier record written over with DEPLOY_OVERWRITE=true) is put back, so a file that claims a Core
# which is not there is never left behind, not by Ctrl-C or a closed terminal either. What did reach
# the chain stays there: the same command run again sends only what is missing (never with --resume,
# which writes no record). That second run finds Core in place and cannot know its block, so it writes
# deployBlock 0: the block the first run prints goes there by hand. When the chain's own record (deployments/<chainId>.json,
# off the local chain) now names another Core than the earlier one, script/retire.sh adds the earlier
# one to the history beside it (deployments/history.md); local and fork records keep no history.
before=
placeholder=false
if [[ -e $DEPLOY_OUT ]]; then
  before=$(mktemp)
  cp "$DEPLOY_OUT" "$before"
  if grep -Eq '"core": *"0x0{40}"' "$DEPLOY_OUT"; then placeholder=true; fi
fi
undo() {
  if [[ -n $before ]]; then
    cat "$before" >"$DEPLOY_OUT" && rm -f "$before" && echo "put back what stood in $DEPLOY_OUT: the deployment did not complete" >&2
  else
    rm -f "$DEPLOY_OUT" && echo "removed $DEPLOY_OUT: the deployment did not complete" >&2
  fi
  if [[ $chain_id != 31337 ]]; then
    echo "run the same command again, without --resume: it sends only what is missing. If the record then says deployBlock 0, write $block there: the chain's block before this run" >&2
  fi
}
extra=()
block=
if [[ $chain_id != 31337 ]]; then
  extra=(--skip-simulation --slow)
  block=$("$FOUNDRY_BIN/cast" block-number --rpc-url "$rpc")
fi
trap 'undo; exit 130' INT TERM HUP
if ! "$FOUNDRY_BIN/forge" script script/Deploy.s.sol --rpc-url "$rpc" --broadcast ${extra[@]+"${extra[@]}"} "$@" ||
  ! bash script/check-deployment.sh "$DEPLOY_OUT" "$rpc"; then
  undo
  exit 1
fi
trap - INT TERM HUP
if [[ $chain_id != 31337 ]] && jq -e '.deployBlock == 0' "$DEPLOY_OUT" >/dev/null; then
  echo "warning: deployBlock is 0 in $DEPLOY_OUT: Core was there before this run. Write a block at or before its creation, so that log scans do not start at genesis" >&2
fi
if [[ -n $before ]]; then
  if [[ $placeholder == false && $chain_id != 31337 && $DEPLOY_OUT == deployments/$chain_id.json ]]; then
    bash script/retire.sh "$before" "$DEPLOY_OUT"
  fi
  rm -f "$before"
fi

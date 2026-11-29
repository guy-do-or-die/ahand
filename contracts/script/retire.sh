#!/usr/bin/env bash
# Adds a replaced Core to the history beside its record (deployments/history.md), after a deployment
# wrote a new record over an old one. Nothing is added when both name the same Core.
#
#   bash script/retire.sh <old-record.json> <new-record.json>
#
# The history is <new-record without .json>-history.json (deployments/84532-history.json beside
# deployments/84532.json); it is created when there is none. The new entry keeps the old record
# whole; the deployment's transaction, sender and block are not in a record and stay null.
# Needs bash and jq.
set -euo pipefail

command -v jq >/dev/null || {
  echo "retire: needs jq; install it (apt install jq, brew install jq, or https://jqlang.org) and run again" >&2
  exit 1
}

if [[ $# -ne 2 ]]; then
  echo "usage: bash script/retire.sh <old-record.json> <new-record.json>" >&2
  exit 2
fi
old=$1
new=$2
history=${new%.json}-history.json

fail() { echo "retire: $*" >&2; exit 1; }
lower() { tr '[:upper:]' '[:lower:]'; }

old_core=$(jq -r .core "$old")
new_core=$(jq -r .core "$new")
chain_id=$(jq -r .chainId "$new")
[[ $(jq -r .chainId "$old") == "$chain_id" ]] || fail "$old is a record of chain $(jq -r .chainId "$old"), $new of chain $chain_id"
if [[ $(lower <<<"$old_core") == $(lower <<<"$new_core") ]]; then
  echo "retire: both records name $new_core; nothing replaced"
  exit 0
fi

if [[ -e $history ]]; then
  [[ $(jq -r .format "$history") == 1 ]] || fail "$history: format is not 1"
  [[ $(jq -r .chainId "$history") == "$chain_id" ]] || fail "$history is not of chain $chain_id"
  last=$(jq -r '.replaced[-1].replacedBy // empty' "$history")
  [[ -z $last || $(lower <<<"$last") == $(lower <<<"$old_core") ]] ||
    fail "$history ends at $last, not at $old_core, the Core being replaced"
else
  jq -n --argjson chainId "$chain_id" '{format: 1, chainId: $chainId, replaced: []}' >"$history"
fi

updated=$(jq --slurpfile old "$old" --arg by "$new_core" '
  .replaced += [{
    contract: "AHandCore",
    address: $old[0].core,
    replacedBy: $by,
    deployTx: null,
    deployBlock: null,
    deployer: null,
    commit: $old[0].commit,
    built: (if $old[0].commit != null and $old[0].dirty == false then "initcode" else null end),
    runtimeHash: $old[0].runtimeHash,
    record: $old[0]
  }]' "$history")
printf '%s\n' "$updated" >"$history"
echo "retire: $old_core is now the last entry of $history, replaced by $new_core"

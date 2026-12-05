#!/usr/bin/env bash
# Deploys (or updates) the sealed reader's mod CVM on Phala Cloud from this commit. Run from the
# repository root, in a terminal where `phala login` was done:
#
#   packages/judge/scripts/deploy.sh                 first deploy: a new CVM named ahand-mod
#   packages/judge/scripts/deploy.sh --cvm-id <id>   update that CVM (new compose hash: open Hands refund)
#
# Steps: ask ACI_KEY at a hidden prompt (Enter alone = the code-only model); write
# packages/judge/compose.yml reproducibly (scripts/compose.ts, MODEL=aci when a key was given);
# preflight the compose against the chains and ENS (scripts/preflight.ts; stops on a failure, or
# set PREFLIGHT=skip); deploy; print the measure command.
#
# The two secrets never touch a file or a command line: ACI_KEY is typed, JUDGE_ID_KEY is read from
# ~/.config/ahand-demo/mod-id.json; both reach the CLI through a pipe (`-e <(...)`, printf is a
# shell builtin) and become the CVM's encrypted env and its allowed_envs, exactly [ACI_KEY, JUDGE_ID_KEY].
#
# Flags (READER.md §7.1): node prod5 (the site's CSP allows *.dstack-prod5.phala.network), tdx.small,
# Phala KMS, public logs OFF, sysinfo and tcbinfo public, listed on trust.phala.com, no dev image or
# SSH. phala@1.2.8: 1.2.9 breaks on a clean install.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/../../.." && pwd)
COMPOSE="$REPO/packages/judge/compose.yml"
JID_FILE="${JID_FILE:-$HOME/.config/ahand-demo/mod-id.json}"
FREEZE_AT="${FREEZE_AT:-1796536800}"   # Sun 6 Dec 2026 06:00 UTC: the model's daily cap drops to $1
NODE="${NODE:-prod5}"
PHALA=(npx -y phala@1.2.8)

[ -f "$JID_FILE" ] || { echo "no $JID_FILE" >&2; exit 1; }
FACTORY_FLAG=()
[ -f "$REPO/contracts/deployments/84532-guard.json" ] || FACTORY_FLAG=(--factory "${FACTORY:?no contracts/deployments/84532-guard.json: set FACTORY=0x…}")

read -rsp "ACI_KEY (hidden; Enter alone for the code-only model): " ACI_KEY; echo
MODEL=stub; [ -n "$ACI_KEY" ] && MODEL=aci

bun "$REPO/packages/judge/scripts/compose.ts" --out "$COMPOSE" --model "$MODEL" --freeze-at "$FREEZE_AT" "${FACTORY_FLAG[@]}"
if [ "${PREFLIGHT:-}" != skip ]; then
  bun "$REPO/packages/judge/scripts/preflight.ts" "$COMPOSE" || { echo "preflight failed: nothing deployed (PREFLIGHT=skip to deploy anyway)" >&2; unset ACI_KEY; exit 1; }
fi

JUDGE_ID_KEY=$(bun -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).privateKey)' "$JID_FILE")

"${PHALA[@]}" deploy \
  --name ahand-mod \
  --compose "$COMPOSE" \
  --node "$NODE" \
  --instance-type tdx.small \
  --kms phala \
  --no-public-logs \
  --public-sysinfo \
  --public-tcbinfo \
  --listed \
  --wait \
  "$@" \
  -e <(printf 'ACI_KEY=%s\nJUDGE_ID_KEY=%s\n' "$ACI_KEY" "$JUDGE_ID_KEY")

unset ACI_KEY JUDGE_ID_KEY
echo "next: bun packages/judge/scripts/measure.ts https://<app_id>-8080.dstack-$NODE.phala.network --compose $COMPOSE"
echo "      then commit packages/judge/compose.yml: anyone can rebuild it with compose.ts --check"

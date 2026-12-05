#!/usr/bin/env bash
# Deploys (or updates) the mod's CVM on Phala Cloud from this commit. Run from the
# repository root, in a terminal where `phala login` was done:
#
#   apps/mod/scripts/deploy.sh                 first deploy: a new CVM named ahand-mod
#   apps/mod/scripts/deploy.sh --cvm-id <id>   update that CVM (new compose hash: open Hands refund)
#
# Steps: ask ACI_KEY at a hidden prompt (Enter alone = the code-only model); write
# apps/mod/compose.yml reproducibly (scripts/compose.ts, MODEL=aci when a key was given);
# preflight the compose against Base Sepolia (scripts/preflight.ts; stops on a failure); deploy;
# print the measure command.
#
# The compose carries the mod's bundle and apps/mod/enclave's package.json and bun.lock; the CVM
# installs the npm packages from that lock at start (compose.ts says what this trusts), so it needs
# the npm registry to start. compose.ts refuses a compose over 180 KB: Phala refuses one over
# 200 KB with its pre-launch script.
#
# The guard factory is read from contracts/deployments/84532-guard.json. Before that record is
# there, FACTORY=0x… names it.
#
# PREFLIGHT=skip leaves the preflight out. It is meant for one case: a first trial start before the
# guard factory is deployed, to see that the CVM boots, serves /v1/info and gives a quote. The
# preflight would stop there on "guard factory has code". FACTORY is then the address the factory
# will be deployed at; a mod started so accepts no rule until the factory is there. The real start
# runs the preflight: its compose reads the factory from the record, so its hash is another one.
#
# The two secrets never touch a file or a command line: ACI_KEY is typed, MOD_ID_KEY is read from
# ~/.config/ahand-demo/mod-id.json; both reach the CLI through a pipe (`-e <(...)`, printf is a
# shell builtin) and become the CVM's encrypted env and its allowed_envs, exactly [ACI_KEY, MOD_ID_KEY].
#
# Flags (READER.md §7.1): node prod5, whose gateway is dstack-pha1-prod5.phala.network (the site's
# guard endpoints must allow https://*.dstack-pha1-prod5.phala.network), tdx.small,
# Phala KMS, public logs OFF, sysinfo and tcbinfo public, listed on trust.phala.com, no dev image or
# SSH. phala@1.2.8 (or PHALA_BIN, below): 1.2.9 breaks on a clean install. --no-dev-os keeps 1.2.8 from sealing a local
# ~/.ssh/*.pub into the env as DSTACK_AUTHORIZED_KEYS, which would add a third name to allowed_envs.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/../../.." && pwd)
COMPOSE="$REPO/apps/mod/compose.yml"
JID_FILE="${JID_FILE:-$HOME/.config/ahand-demo/mod-id.json}"
FREEZE_AT="${FREEZE_AT:-1796536800}"   # Sun 6 Dec 2026 06:00 UTC: the model's daily cap drops to $1
NODE="${NODE:-prod5}"
GATEWAY="${GATEWAY:-dstack-pha1-prod5.phala.network}"   # the node's gateway domain: not dstack-$NODE
# The supply chain of the CLI: `npx -y phala@1.2.8` pins the top package only. Its dependencies come
# from the npm registry when npx installs it, not pinned by anything in this repository, and the two
# secrets below are piped into that process. A dependency published with a change could read them.
# That is a risk to the operator's secrets (ACI_KEY, the model's credit; MOD_ID_KEY, J_id), not to the
# enclave: the quote measures the compose and the image, not this CLI, and K and N are born inside.
# PHALA_BIN=/path/to/phala runs a CLI installed and checked beforehand (from a lockfile) instead.
if [ -n "${PHALA_BIN:-}" ]; then
  [ -x "$PHALA_BIN" ] && [ -f "$PHALA_BIN" ] || { echo "PHALA_BIN=$PHALA_BIN is not an executable file: nothing deployed" >&2; exit 1; }
  PHALA=("$PHALA_BIN")
else
  PHALA=(npx -y phala@1.2.8)
fi

[ -f "$JID_FILE" ] || { echo "no $JID_FILE" >&2; exit 1; }
FACTORY_FLAG=()
[ -f "$REPO/contracts/deployments/84532-guard.json" ] || FACTORY_FLAG=(--factory "${FACTORY:?no contracts/deployments/84532-guard.json: set FACTORY=0x…}")

read -rsp "ACI_KEY (hidden; Enter alone for the code-only model): " ACI_KEY; echo
MODEL=stub; [ -n "$ACI_KEY" ] && MODEL=aci

bun "$REPO/apps/mod/scripts/compose.ts" --out "$COMPOSE" --model "$MODEL" --freeze-at "$FREEZE_AT" "${FACTORY_FLAG[@]}"
if [ "${PREFLIGHT:-}" != skip ]; then
  JID_FILE="$JID_FILE" bun "$REPO/apps/mod/scripts/preflight.ts" "$COMPOSE" || { echo "preflight failed: nothing deployed (PREFLIGHT=skip to deploy anyway)" >&2; unset ACI_KEY; exit 1; }
fi

MOD_ID_KEY=$(bun -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).privateKey)' "$JID_FILE")

# A new CVM is named and placed here; an update (--cvm-id) keeps its name, node and KMS, which the
# CLI refuses to be given again.
PLACE=(--name ahand-mod --node "$NODE" --kms phala)
for arg in "$@"; do [ "$arg" = --cvm-id ] && PLACE=(); done

"${PHALA[@]}" deploy \
  ${PLACE[@]+"${PLACE[@]}"} \
  --compose "$COMPOSE" \
  --instance-type tdx.small \
  --no-dev-os \
  --no-public-logs \
  --public-sysinfo \
  --public-tcbinfo \
  --listed \
  --wait \
  "$@" \
  -e <(printf 'ACI_KEY=%s\nMOD_ID_KEY=%s\n' "$ACI_KEY" "$MOD_ID_KEY")

unset ACI_KEY MOD_ID_KEY
echo "next: bun apps/mod/scripts/measure.ts https://<app_id>-8080.$GATEWAY --compose $COMPOSE"
echo "      then commit apps/mod/compose.yml: anyone can rebuild it with compose.ts --check"

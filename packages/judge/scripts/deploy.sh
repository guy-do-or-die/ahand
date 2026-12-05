#!/usr/bin/env bash
# Deploys (or updates) the sealed reader's verifier CVM on Phala Cloud from the compose this commit
# writes. Run from the repository root, in a terminal where `phala login` was done:
#
#   packages/judge/scripts/deploy.sh                 first deploy: a new CVM named ahand-judge
#   packages/judge/scripts/deploy.sh --cvm-id <id>   update that CVM (new compose hash: open Hands refund)
#
# The two secrets never touch a file or a command line: ACI_KEY is typed at a hidden prompt (empty
# for the code-only model), JUDGE_ID_KEY is read from ~/.config/ahand-demo/judge-id.json; both
# reach the CLI through a pipe (`-e <(...)`, printf is a shell builtin), and become the CVM's
# encrypted env and its allowed_envs, exactly [ACI_KEY, JUDGE_ID_KEY].
#
# Flags (READER.md §7.1): tdx.small, public logs OFF (the account owner must not read the
# verifier's output), sysinfo and tcbinfo public, listed on trust.phala.com, Phala KMS, no dev
# image or SSH. phala@1.2.8: 1.2.9 breaks on a clean install.
set -euo pipefail

REPO=$(cd "$(dirname "$0")/../../.." && pwd)
COMPOSE="$REPO/packages/judge/compose.yml"
JID_FILE="${JID_FILE:-$HOME/.config/ahand-demo/judge-id.json}"
PHALA=(npx -y phala@1.2.8)

[ -f "$COMPOSE" ] || { echo "no $COMPOSE: write it with bun packages/judge/scripts/compose.ts --out $COMPOSE" >&2; exit 1; }
[ -f "$JID_FILE" ] || { echo "no $JID_FILE" >&2; exit 1; }

read -rsp "ACI_KEY (hidden; Enter alone for the code-only model): " ACI_KEY; echo
JUDGE_ID_KEY=$(bun -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).privateKey)' "$JID_FILE")

"${PHALA[@]}" deploy \
  --name ahand-judge \
  --compose "$COMPOSE" \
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
echo "next: bun packages/judge/scripts/measure.ts https://<app_id>-8080.<gateway>/ --compose $COMPOSE"

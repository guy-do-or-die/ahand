#!/bin/bash
# Puts a second community, for another network's Hands, on the server deploy.sh already set up, or a new
# version of it (README.md):
#
#   infra/bitsocial-node/beside.sh <user>@<server> <network> <port>
#
# NEW_COMMUNITY=1 the first time: the node makes the community and logs its key, which then goes into
# the configuration's `lists`. SSH_KEY=~/.ssh/<key> names the one key to use.
set -euo pipefail
cd "$(dirname "$0")"
. ./remote.sh
SERVER=${1:?beside.sh user@server network port} NETWORK=${2:?a network} PORT=${3:?a port of its own}
[[ $NETWORK =~ ^[a-z-]+$ && $PORT =~ ^[0-9]+$ && $PORT != 18500 ]] || { echo "a network's name and a port other than 18500" >&2; exit 2; }
CONFIG=../../apps/web/src/config/$NETWORK.json
HOST=$(list_host "$CONFIG")
DOOR=/srv/ahand-bitsocial NAME=ahand-bitsocial-$NETWORK AT=/srv/ahand-bitsocial-$NETWORK
on "grep -q '^(door)' $DOOR/Caddyfile" || { echo "the server has no node of this version yet: run deploy.sh first" >&2; exit 1; }
on "! grep -qx 'HOST=$HOST' $DOOR/.env" || { echo "$HOST is the first community's own address" >&2; exit 1; }
named "$HOST"
OUT=$(mktemp -d); ./bundle.sh "$CONFIG" "$OUT"
rm "$OUT/Caddyfile"; cp beside.yml "$OUT/compose.yml"
printf 'NAME=%s\nPORT=%s\nNEW_COMMUNITY=%s\n' "$NAME" "$PORT" "${NEW_COMMUNITY:-}" > "$OUT/.env"
printf '%s {\n\timport door %s\n}\n' "$HOST" "$PORT" > "$OUT/list.caddy"
on "mkdir -p $AT/data/community && chmod 700 $AT/data"
tar -C "$OUT" -cf - . | on "tar -C $AT -xf - --no-same-owner"
on "cd $AT && docker compose up -d --build --remove-orphans && install -m 644 list.caddy $DOOR/sites/$NETWORK.caddy && cd $DOOR && docker compose restart caddy"
echo "https://$HOST/health"
for _ in $(seq 40); do curl -fsS --max-time 5 "https://$HOST/health" 2> /dev/null && echo && echo "It is up." && exit 0; sleep 3; done
echo "It does not answer yet: ssh $SERVER, then cd $AT && sudo docker compose logs --tail 50" >&2
exit 1

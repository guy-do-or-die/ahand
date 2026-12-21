#!/bin/bash
# Puts the node on a server, or a new version of it on the same one (README.md):
#
#   infra/bitsocial-node/deploy.sh <user>@<server> [base-sepolia] [--community <folder>]
#
# The server is a fresh Ubuntu 24.04 or Debian 13 reached over SSH. The address and the community come
# from the site's configuration (`lists`). --community brings an existing community (pkc/ and
# node-state.json, its key among them) the first time; a community already there is never written over.
set -euo pipefail
# As root there, whether SSH comes in as root or as a user with sudo (OVHcloud's images: ubuntu).
on() { ssh "$SERVER" "\$([ \$(id -u) = 0 ] || echo sudo -n) bash -c $(printf %q "$1")"; }
cd "$(dirname "$0")"
SERVER=${1:?deploy.sh user@server [network] [--community folder]}; shift
NETWORK=base-sepolia COMMUNITY=
while [ $# -gt 0 ]; do case $1 in --community) COMMUNITY=${2:?a folder}; shift 2 ;; *) NETWORK=$1; shift ;; esac; done
CONFIG=../../apps/web/src/config/$NETWORK.json
HOST=$(bun -e 'const l=(await Bun.file(process.argv[1]).json()).lists?.find(l=>l.kind==="bitsocial"); if(!l) process.exit(1); console.log(new URL(l.node).host)' "$CONFIG") || { echo "$CONFIG names no Bitsocial list" >&2; exit 1; }
AT=/srv/ahand-bitsocial
OUT=$(mktemp -d); ./bundle.sh "$CONFIG" "$OUT"
echo "HOST=$HOST" > "$OUT/.env"

echo "1. $SERVER: Docker"
on "command -v docker > /dev/null || (apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -yq docker.io docker-compose-v2 || apt-get install -yq docker-compose); mkdir -p $AT/data/community $AT/data/kubo $AT/data/caddy && chmod 700 $AT/data"
echo "2. The name $HOST"
ADDRESS=$(on "getent ahostsv4 $HOST | head -1 | cut -d' ' -f1"); MINE=$(on "hostname -I")
case " $MINE " in *" ${ADDRESS:-none} "*) ;; *) echo "$HOST points at '${ADDRESS:-nothing}', this server is at $MINE. Set the DNS record first." >&2; exit 1 ;; esac
if [ -n "$COMMUNITY" ]; then
  echo "3. The community from $COMMUNITY"
  on "[ ! -e $AT/data/community/node-state.json ]" || { echo "the server already keeps a community: --community is for the first time only" >&2; exit 1; }
  # SQLite takes its -wal file away when the last program closes the database.
  ! ls "$COMMUNITY"/pkc/communities/*-wal > /dev/null 2>&1 || { echo "this community is still open, or was not closed whole: start and stop its node first. Two must never run" >&2; exit 1; }
  tar -C "$COMMUNITY" -cf - node-state.json pkc/communities | on "tar -C $AT/data/community -xf - --no-same-owner"
fi
echo "4. The node"
tar -C "$OUT" -cf - . | on "tar -C $AT -xf - --no-same-owner"
on "cd $AT && docker compose up -d --build --remove-orphans"
echo "5. https://$HOST/health"
for _ in $(seq 60); do curl -fsS --max-time 5 "https://$HOST/health" 2> /dev/null && echo && echo "It is up." && exit 0; sleep 3; done
echo "It does not answer yet: ssh $SERVER, then cd $AT && sudo docker compose logs --tail 50" >&2
exit 1

#!/bin/bash
# Puts aHand's own relay, or a new version of it, on the server that runs the Bitsocial node
# (../bitsocial-node/deploy.sh comes first: its Caddy is the server's one door on 443):
#
#   infra/own-relay/deploy.sh <user>@<server>
#
# SSH_KEY=~/.ssh/<key> names the one key to use.
set -euo pipefail
cd "$(dirname "$0")"
. ../bitsocial-node/remote.sh
SERVER=${1:?deploy.sh user@server}
HOST=$(sed -n '1s/ {$//p' relay.caddy) DOOR=/srv/ahand-bitsocial AT=/srv/ahand-relay
on "[ -e $DOOR/compose.yml ]" || { echo "no Bitsocial node there yet: run ../bitsocial-node/deploy.sh first" >&2; exit 1; }
named "$HOST"
# A disk of its own in one file: anyone may write to a relay, and a full one must not stop the node beside it.
on "mkdir -p $AT/data && { [ -e $AT/disk.img ] || { fallocate -l 10G $AT/disk.img && mkfs.ext4 -q -m 0 $AT/disk.img; }; } && { grep -q $AT/disk.img /etc/fstab || echo '$AT/disk.img $AT/data ext4 loop,nofail,noatime,x-systemd.before=docker.service 0 0' >> /etc/fstab; } && { mountpoint -q $AT/data || mount $AT/data; }"
tar -cf - compose.yml Dockerfile config.toml relay.caddy sweep.py ahand-relay-sweep.service ahand-relay-sweep.timer | on "chmod 700 $AT/data && tar -C $AT -xf - --no-same-owner"
on "cd $AT && mountpoint -q data && docker compose up -d --build && install -m 644 ahand-relay-sweep.service ahand-relay-sweep.timer /etc/systemd/system/ && systemctl daemon-reload && systemctl enable -q --now ahand-relay-sweep.timer && install -m 644 relay.caddy $DOOR/sites/relay.caddy && cd $DOOR && docker compose restart caddy"
echo "https://$HOST"
for _ in $(seq 40); do curl -fsS --max-time 5 -H 'accept: application/nostr+json' "https://$HOST" 2> /dev/null && echo && echo "It is up. Now: bun packages/deliver/scripts/probe.ts wss://$HOST --own" && exit 0; sleep 3; done
echo "It does not answer yet: ssh $SERVER, then cd $AT && sudo docker compose logs --tail 50" >&2
exit 1

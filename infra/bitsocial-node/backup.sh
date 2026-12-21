#!/bin/bash
# A copy of the community and its key, from the server to a file here: backup.sh root@<server> <file.tar.gz>
# The node stops for the few seconds this takes, so the database is whole. Whoever holds the file holds
# the community: keep it as a key.
set -euo pipefail
SERVER=${1:?backup.sh user@server file.tar.gz} FILE=${2:?a file}
[ ! -e "$FILE" ] || { echo "$FILE is there already" >&2; exit 1; }
AT=/srv/ahand-bitsocial
umask 077
trap 'ssh "$SERVER" "cd $AT && docker compose start node" > /dev/null' EXIT
ssh "$SERVER" "cd $AT && docker compose stop node" > /dev/null
ssh "$SERVER" "tar -C $AT/data/community -czf - node-state.json pkc/communities" > "$FILE"
tar -tzf "$FILE" | grep -q "pkc/communities/." || { echo "the copy holds no community" >&2; exit 1; }
echo "$FILE"

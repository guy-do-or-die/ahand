#!/bin/bash
# A copy of the community and its key, from the server to a file here: backup.sh <user>@<server> <file.tar.gz> [network]
# With a network's name, of the community beside.sh put there.
# The node stops for the few seconds this takes, so the database is whole. Whoever holds the file holds
# the community: keep it as a key.
set -euo pipefail
. "$(dirname "$0")/remote.sh"
SERVER=${1:?backup.sh user@server file.tar.gz [network]} FILE=${2:?a file}
[ ! -e "$FILE" ] || { echo "$FILE is there already" >&2; exit 1; }
AT=/srv/ahand-bitsocial${3:+-$3}
umask 077
trap 'on "cd $AT && docker compose start node" > /dev/null' EXIT
on "cd $AT && docker compose stop node" > /dev/null
on "tar -C $AT/data/community -czf - node-state.json pkc/communities" > "$FILE"
tar -tzf "$FILE" | grep -q "pkc/communities/." || { echo "the copy holds no community" >&2; exit 1; }
echo "$FILE"

#!/bin/sh
# Makes the folder that goes to the server: bundle.sh <the site's configuration> <folder>
set -e
cd "$(dirname "$0")"
[ -n "$2" ] || { echo "bundle.sh <config.json> <folder>" >&2; exit 2; }
mkdir -p "$2"
# The folder's own rights go to the server with it: its data/ stays closed, the rest is no secret.
chmod 755 "$2"
bun build node.ts --target=node --format=esm --external @pkcprotocol/pkc-js --outfile "$2/node.js" > /dev/null
bun build keeper.ts --target=node --format=esm --outfile "$2/keeper.js" > /dev/null
cp Dockerfile Caddyfile compose.yml kubo.sh package.json package-lock.json "$2/"
cp "$1" "$2/settings.json"

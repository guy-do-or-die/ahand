#!/bin/sh
# Kubo on a server with a public address: what a community's node must announce so a browser can reach
# it (pkc-js docs/reachability.md): WebSocket Secure on TCP 443, which Caddy ends (Caddyfile), and
# WebTransport on UDP 443 and 4001. Its API and gateway stand on loopback alone. pkc-js writes its
# trackers into the routing and stops Kubo once, so it reads them: compose starts it again.
set -e
export IPFS_PATH="${IPFS_PATH:-/data}" IPFS_TELEMETRY=off
ipfs() { /app/node_modules/@pkcprotocol/kubo/bin/ipfs "$@"; }
[ -f "$IPFS_PATH/config" ] || ipfs init --profile=server > /dev/null
set_() { ipfs config --json "$1" "$2"; }
P=4001 S=443
set_ Addresses.Swarm "[\"/ip4/0.0.0.0/tcp/$P\",\"/ip6/::/tcp/$P\",\"/ip4/0.0.0.0/udp/$P/quic-v1\",\"/ip4/0.0.0.0/udp/$P/quic-v1/webtransport\",\"/ip6/::/udp/$P/quic-v1\",\"/ip6/::/udp/$P/quic-v1/webtransport\",\"/ip4/0.0.0.0/udp/$S/quic-v1\",\"/ip4/0.0.0.0/udp/$S/quic-v1/webtransport\",\"/ip6/::/udp/$S/quic-v1\",\"/ip6/::/udp/$S/quic-v1/webtransport\",\"/ip4/127.0.0.1/tcp/4102/ws\"]"
set_ Addresses.AppendAnnounce "[\"/dns4/$HOST/tcp/443/tls/ws\"]"
# The server profile keeps Kubo from private networks, loopback among them, and Caddy comes from there.
set_ Swarm.AddrFilters "$(ipfs config Swarm.AddrFilters | node -e 'let t="";process.stdin.on("data",d=>t+=d).on("end",()=>console.log(JSON.stringify(JSON.parse(t).filter(f=>!f.startsWith("/ip4/127.")))))')"
set_ Addresses.API '"/ip4/127.0.0.1/tcp/5001"'
set_ Addresses.Gateway '"/ip4/127.0.0.1/tcp/8101"'
# Kubo 0.43 writes "auto", which finds nobody once pkc-js has set the routing.
set_ Bootstrap '["/dnsaddr/bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTZYxMNLWUQJyrVwtbZg5gBMjTezGAJN","/dnsaddr/bootstrap.libp2p.io/p2p/QmQCU2EcMqAqQPR2i9bChDtGNJchTbq5TbXJJ16u19uLTa","/dnsaddr/bootstrap.libp2p.io/p2p/QmbLHAnMoJPWSCR5Zhtx6BHJX9KiKNN6tpvbUcqanj75Nb","/dnsaddr/bootstrap.libp2p.io/p2p/QmcZf59bWwK5XFi76CZX8cbJ4BhTzzA3gU1ZjYZcYW3dwt"]'
[ "$OFFLINE" = 1 ] && set_ Bootstrap '[]' && set_ Routing.Type '"none"' && set_ Provide.Enabled false
set_ Swarm.DisableNatPortMap true
set_ Swarm.RelayClient.Enabled false
set_ Swarm.RelayService.Enabled false
set_ Swarm.ResourceMgr.MaxMemory '"512MB"'
set_ Discovery.MDNS.Enabled false
set_ AutoTLS.Enabled false
set_ Pubsub.Enabled true
set_ Ipns.UsePubsub true
set_ Datastore.StorageMax '"5GB"'
set_ Plugins.Plugins '{"telemetry":{"Config":{"Mode":"off"}}}'
exec /app/node_modules/@pkcprotocol/kubo/bin/ipfs daemon --migrate=true --enable-gc

# What the scripts that reach the server share: deploy.sh and backup.sh here, ../own-relay/deploy.sh.
# SERVER is user@address. SSH_KEY, when set, is the one key to offer: an agent full of keys is turned
# away before it comes to the right one.
SSH=(ssh); [ -z "${SSH_KEY:-}" ] || SSH+=(-i "$SSH_KEY" -o IdentitiesOnly=yes)

# Runs a command there as root, whether SSH comes in as root or as a user with sudo (OVHcloud's: ubuntu).
on() { "${SSH[@]}" "$SERVER" "\$([ \$(id -u) = 0 ] || echo sudo -n) bash -c $(printf %q "$1")"; }

# Stops unless a name points at this server, by the address SSH goes to: on a cloud machine (AWS) the
# server itself sees only a private one. A certificate is given to the name's own machine alone.
named() {
  local address mine
  address=$(getent ahostsv4 "$1" | head -1 | cut -d' ' -f1) mine=$(getent ahostsv4 "${SERVER#*@}" | head -1 | cut -d' ' -f1)
  [ -n "$mine" ] && [ "$address" = "$mine" ] || { echo "$1 points at '${address:-nothing}', this server is at '$mine'. Set the DNS record first." >&2; return 1; }
}

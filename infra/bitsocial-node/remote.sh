# What the scripts that reach the server share: deploy.sh and backup.sh here, ../own-relay/deploy.sh.
# SERVER is user@address. SSH_KEY, when set, is the one key to offer: an agent full of keys is turned
# away before it comes to the right one.
SSH=(ssh); [ -z "${SSH_KEY:-}" ] || SSH+=(-i "$SSH_KEY" -o IdentitiesOnly=yes)

# Runs a command there as root, whether SSH comes in as root or as a user with sudo (OVHcloud's: ubuntu).
on() { "${SSH[@]}" "$SERVER" "\$([ \$(id -u) = 0 ] || echo sudo -n) bash -c $(printf %q "$1")"; }

# Stops unless a name's IPv4 address is this server's: a certificate is given to the name's own machine alone.
named() {
  local address mine
  address=$(on "getent ahostsv4 $1 | head -1 | cut -d' ' -f1") mine=$(on "hostname -I")
  case " $mine " in *" ${address:-none} "*) ;; *) echo "$1 points at '${address:-nothing}', this server is at $mine. Set the DNS record first." >&2; return 1 ;; esac
}

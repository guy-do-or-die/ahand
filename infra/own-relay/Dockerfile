# aHand's own Nostr relay: nostr-rs-relay as its project builds it, with this folder's config.toml.
# The image is pinned by version; its data (SQLite) lives on the volume fly.toml mounts.
FROM scsibug/nostr-rs-relay:0.10.0
COPY config.toml /usr/src/app/config.toml
# A Fly volume is mounted owned by root; the image's own user could not write the database there.
USER root
CMD ["./nostr-rs-relay", "--db", "/usr/src/app/db"]

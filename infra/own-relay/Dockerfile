# aHand's own Nostr relay: nostr-rs-relay as its project builds it, with this folder's config.toml.
# The image is pinned by version; its data (SQLite) lives in the folder compose.yml mounts.
FROM scsibug/nostr-rs-relay:0.10.0
COPY config.toml /usr/src/app/config.toml
# That folder is owned by root; the image's own user could not write the database there.
USER root
CMD ["./nostr-rs-relay", "--db", "/usr/src/app/db"]

# aHand's short-link relay (README.md): relay.ts on Bun, its SQLite file on the volume fly.toml mounts.
# The image is pinned by version, the same Bun the repository tests with.
FROM oven/bun:1.4.4-slim
WORKDIR /app
COPY relay.ts ./
RUN echo '{"private":true,"type":"module","dependencies":{"nostr-tools":"2.26.1"}}' > package.json && bun install --production
RUN mkdir -p /data
ENV HOST=0.0.0.0 PORT=8080 SHORT_RELAY_DB=/data/short.db TRUST_PROXY=fly-client-ip
CMD ["bun", "relay.ts"]

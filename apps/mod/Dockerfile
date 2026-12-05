# The mod from source, for running it outside Phala (a fork, a demo machine) in operator mode.
# The CVM does not use this image: its compose (scripts/compose.ts) carries the mod's own bundle
# inline on the pinned bun image, and installs its npm packages at start from apps/mod/enclave's
# lock, so the quote's compose hash covers the code itself and the hashes of the rest.
#
#   docker build -f apps/mod/Dockerfile -t ahand-mod .
#   docker run --rm -p 8080:8080 -e MOD_MODE=operator -e MOD_ID_KEY -e CHAIN_ID=84532 \
#     -e RPCS=… -e CORE=… -e GUARD_FACTORY=… -e USDC=… -e RELAYS=… ahand-mod
FROM oven/bun@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS build
WORKDIR /src
COPY . .
RUN bun install --ignore-scripts && bun build apps/mod/src/main.ts --target=bun --minify --outfile=/out/mod.js

FROM oven/bun@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
WORKDIR /app
COPY --from=build /out/mod.js /app/mod.js
USER bun
EXPOSE 8080
ENV PORT=8080
CMD ["bun", "-e", "(await import('/app/mod.js')).main()"]

# The node of an aHand community and its Kubo, in one image run twice (compose.yml). deploy.sh bundles
# node.js and keeper.js on the machine that deploys, so the repository itself is not sent to the server.
FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates tini && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY kubo.sh node.js keeper.js settings.json ./
ENV NODE_ENV=production DATA=/data
ENTRYPOINT ["tini", "--"]
CMD ["node", "node.js"]

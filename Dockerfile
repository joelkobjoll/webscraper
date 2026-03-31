FROM oven/bun:1.2.21-slim
WORKDIR /app
COPY package.json ./
COPY ddg-source-fetcher.mjs ./
COPY server.mjs ./
EXPOSE 3000
CMD ["bun", "server.mjs"]

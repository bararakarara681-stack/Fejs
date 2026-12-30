FROM node:24-bookworm-slim
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 TZ=Europe/Warsaw
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY --chown=1000:1000 . .
RUN PRISMA_SCHEMA_ENGINE_BINARY=/dev/null npx prisma generate && npm run build && mkdir -p data && chown -R node:node data .next
USER node
CMD ["sh","-c","node migrate.mjs && exec ./node_modules/.bin/next start -H 0.0.0.0"]

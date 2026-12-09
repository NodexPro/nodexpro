# Isolated Backup Engine for Render Cron (Frankfurt). Not the main API.
# Same NXB1 format as Windows Kit. Do not share env-group with the API.
FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl gnupg git tar \
  && echo "deb http://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
  && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /etc/apt/trusted.gpg.d/pgdg.gpg \
  && apt-get update \
  && apt-get install -y --no-install-recommends postgresql-client-17 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/backup-engine
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production
USER node
CMD ["node", "src/run.mjs"]

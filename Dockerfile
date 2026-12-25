FROM node:20-bookworm-slim

ENV NEXT_TELEMETRY_DISABLED=1 \
    PYTHONUNBUFFERED=1 \
    SNIPWAVE_PYTHON=/app/.venv/bin/python \
    SNIPWAVE_DATA_DIR=/app/data

RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 python3-venv libgomp1 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY worker/requirements.txt worker/requirements.txt
RUN python3 -m venv .venv \
 && .venv/bin/pip install --no-cache-dir --upgrade pip \
 && .venv/bin/pip install --no-cache-dir -r worker/requirements.txt

COPY . .
RUN npm run build \
 && mkdir -p /app/data /app/.next/cache \
 && chown -R node:node /app/data /app/.next/cache

USER node

ENV PORT=3000
EXPOSE 3000

CMD ["sh", "-c", "exec node_modules/.bin/next start -H 0.0.0.0 -p ${PORT:-3000}"]

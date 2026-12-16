FROM node:24-bookworm-slim AS node_runtime

FROM python:3.13-slim-bookworm

WORKDIR /app

COPY --from=node_runtime /usr/local/bin/node /usr/local/bin/node
COPY --from=node_runtime /usr/local/lib/node_modules /usr/local/lib/node_modules

RUN ln -s /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm

RUN apt-get update && apt-get install -y --no-install-recommends \
    libpango-1.0-0 libpangoft2-1.0-0 libharfbuzz-subset0 libjpeg62-turbo libopenjp2-7 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY ai/products/cpq-assistant-v1/package*.json /app/ai/products/cpq-assistant-v1/

RUN cd /app/ai/products/cpq-assistant-v1 && npm ci --omit=dev --no-audit --no-fund

COPY . .

CMD ["bash", "/app/start.sh"]

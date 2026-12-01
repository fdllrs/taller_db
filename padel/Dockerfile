FROM node:24.21.0-bookworm-slim

WORKDIR /workspace/system-definition
COPY --from=system-definition package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY --from=system-definition . .
RUN npm run build && npm --prefix consumers/postgres-migrations run build

WORKDIR /workspace/ssot2026
COPY --from=ssot2026 package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY --from=ssot2026 src ./src
RUN npm run build

WORKDIR /workspace/padel
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
COPY front-shared ./front-shared
COPY front-jugadores ./front-jugadores
COPY front-clubes ./front-clubes
RUN npm run migration:load
COPY migrations ./migrations
COPY data ./data
COPY test ./test

CMD ["node", "dist/server.js"]

FROM node:22.16.0-slim AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY server ./server
COPY client ./client
RUN npm run build

FROM node:22.16.0-slim AS runner
WORKDIR /app
ENV NODE_ENV=production DB_PATH=/app/data/expim.db HOST=0.0.0.0 PORT=3001
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && mkdir -p /app/data && chown node:node /app/data
COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/server/src/db/schema.sql ./server/src/db/schema.sql
COPY --from=builder /app/server/src/sql/*.sql ./server/src/sql/
COPY sql/management_report.sql ./sql/management_report.sql
COPY --from=builder /app/client/dist ./client/dist
USER node
EXPOSE 3001
CMD ["node", "server/dist/index.js"]

# syntax=docker/dockerfile:1
# P15-06 — production frontend image (Next.js standalone output, non-root,
# built from the monorepo root context: docker build -f frontend/Dockerfile .)

FROM node:24-bookworm-slim AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc .nvmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci
COPY packages/contracts packages/contracts
COPY frontend frontend
RUN npm run build -w @sms/contracts && npm run build -w frontend

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY --from=build --chown=node:node /repo/frontend/.next/standalone ./
COPY --from=build --chown=node:node /repo/frontend/.next/static ./frontend/.next/static
COPY --from=build --chown=node:node /repo/frontend/public ./frontend/public
# Runtime never runs npm; removing it shrinks the image and avoids bundling
# the npm-cli's bundled tar with open advisories (Trivy image gate).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
USER node
EXPOSE 3000
CMD ["node", "frontend/server.js"]

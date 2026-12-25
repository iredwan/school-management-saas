# syntax=docker/dockerfile:1
# P15-06 — production backend image (non-root, slim base, built from the
# monorepo root context: docker build -f backend/Dockerfile .)

FROM node:24-bookworm-slim AS build
WORKDIR /repo
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json package-lock.json .npmrc .nvmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci
COPY packages/contracts packages/contracts
COPY backend backend
RUN npm run build -w @sms/contracts && npm run build -w backend

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY packages/contracts/package.json packages/contracts/
COPY backend/package.json backend/
COPY frontend/package.json frontend/
RUN npm ci --omit=dev --ignore-scripts --workspace backend --workspace @sms/contracts && npm cache clean --force
COPY --from=build /repo/packages/contracts/dist packages/contracts/dist
COPY --from=build /repo/backend/dist backend/dist
# Runtime never runs npm; removing it shrinks the image and avoids bundling
# the npm-cli's bundled tar with open advisories (Trivy image gate).
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx
USER node
EXPOSE 4000
CMD ["node", "backend/dist/main.js"]

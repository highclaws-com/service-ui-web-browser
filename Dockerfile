FROM node:24.22.1-alpine3.24 AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --no-audit --no-fund

ARG UI_BASE
ENV VITE_UI_BASE=$UI_BASE

COPY . .
RUN npm run build

FROM node:24.22.1-alpine3.24

WORKDIR /app

COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY server.js ./

EXPOSE 8080

CMD ["npm", "start"]

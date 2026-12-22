FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY bin ./bin
COPY src ./src

RUN npm run build && npm prune --omit=dev

CMD ["node", "bin/cli.mjs"]

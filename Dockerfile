FROM node:22-alpine

WORKDIR /workspace

COPY shared/ ./shared/

WORKDIR /workspace/server

COPY package.json package-lock.json ./

RUN npm ci --ignore-scripts

COPY src/ ./src/
COPY tsconfig.json ./

RUN mkdir -p /workspace/server/data

EXPOSE 3001

CMD ["npx", "tsx", "src/index.ts"]

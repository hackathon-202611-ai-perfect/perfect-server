FROM node:22-alpine

WORKDIR /app

COPY package.json package-lock.json ./
COPY shared/ ./shared/

RUN npm ci --ignore-scripts

COPY src/ ./src/
COPY tsconfig.json ./

RUN mkdir -p /app/data

EXPOSE 3001

CMD ["npx", "tsx", "src/index.ts"]

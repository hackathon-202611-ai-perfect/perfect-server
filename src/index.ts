// 서버 엔트리: 환경변수 PORT(기본 3001)로 서버를 띄우고 server/data/maps.json 에 저장합니다.
import 'dotenv/config';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { DEFAULT_PORT } from './constants.ts';

const port = Number(process.env.PORT ?? DEFAULT_PORT);
const dataFile = process.env.DATA_FILE ?? fileURLToPath(new URL('../data/maps.json', import.meta.url));

const app = await createApp({ port, dataFile });
console.log(`[server] http://localhost:${app.port} (data: ${dataFile})`);

const shutdown = () => void app.close().then(() => process.exit(0));
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

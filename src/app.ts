// 서버 조립: Express + Socket.io + 맵 저장소를 묶어 createApp({port, dataFile}) 으로 제공합니다.
// DATABASE_URL 이 있으면 listen 전에 DB 스키마를 초기화합니다. (없으면 건너뛰어 맵 기능만 동작)
// index.ts(실서버)와 scripts/smoke.ts(테스트)가 함께 사용합니다.
import { createServer } from 'node:http';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import { Server } from 'socket.io';
import { JSON_BODY_LIMIT } from './constants.ts';
import { initDB } from './db/init.ts';
import { registerRooms, type OfficeServer } from './realtime/rooms.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createMemberAuthRouter } from './routes/memberAuth.ts';
import { createTaskRouter } from './routes/taskRoutes.ts';
import { createMapsRouter } from './routes/maps.ts';
import { createMessagesRouter } from './routes/messages.ts';
import { createWalletRouter } from './routes/wallet.ts';
import { createAnnouncementRouter } from './routes/announcementRoute.ts';
import { createFileRouter } from './routes/fileRoutes.ts';
import { createReportRouter } from './routes/reportRoutes.ts';
import { createEventRouter } from './routes/eventRoutes.ts';
import { MapStore } from './store/mapStore.ts';

export interface AppOptions {
  port: number;
  dataFile: string;
}

export interface RunningApp {
  port: number;
  store: MapStore;
  io: OfficeServer;
  close(): Promise<void>;
}

export async function createApp({ port, dataFile }: AppOptions): Promise<RunningApp> {
  if (process.env.DATABASE_URL) await initDB();
  else console.warn('[db] DATABASE_URL 미설정: DB 초기화를 건너뜁니다');

  const store = new MapStore(dataFile);
  const app = express();
  const http = createServer(app);
  const io: OfficeServer = new Server(http, { cors: { origin: true } });
  const rooms = registerRooms(io, store);

  app.use(cors());
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.get('/api/health', (_req, res) => void res.json({ ok: true }));
  app.use('/api/auth', createAuthRouter());
  app.use('/api/auth/member', createMemberAuthRouter());
  app.use('/api/maps', createMapsRouter(store, rooms));
  app.use('/api/maps', createMessagesRouter(store));
  app.use('/api', createTaskRouter(io));
  app.use('/api/wallet', createWalletRouter());
  app.use('/api', createReportRouter());
  app.use('/api', createEventRouter());
  app.use('/api', createAnnouncementRouter(io));
  app.use('/api', createFileRouter());
  app.use('/api', (_req, res) => void res.status(404).json({ error: '없는 API 입니다' }));

  // JSON 파싱 오류 등 → {error} 형식으로 응답
  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    const status = typeof err?.status === 'number' ? err.status : 500;
    const error = status === 413 ? '요청이 너무 큽니다' : status < 500 ? '잘못된 요청입니다' : '서버 오류가 발생했습니다';
    if (status >= 500) console.error(err);
    res.status(status).json({ error });
  };
  app.use(onError);

  return new Promise((resolve, reject) => {
    http.once('error', reject);
    http.listen(port, () => {
      const addr = http.address();
      resolve({
        port: typeof addr === 'object' && addr ? addr.port : port,
        store,
        io,
        close: () => new Promise((done) => io.close(() => done())),
      });
    });
  });
}

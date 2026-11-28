// 채팅 기록 REST 라우터: GET /api/maps/:id/messages?limit=50&before=<messageId> → { messages, hasMore }.
// messages 는 오래된 것 → 최신 순. before 를 주면 그 메시지 이전 것만 돌려줍니다.
import { Router, type RequestHandler } from 'express';
import { CHAT_HISTORY_MAX_LIMIT, CHAT_RECENT_COUNT } from '../constants.ts';
import type { MapStore } from '../store/mapStore.ts';
import * as messages from '../store/messageStore.ts';

const INT4_MAX = 2_147_483_647; // messages.id 는 SERIAL(int4)
const DIGITS = /^\d+$/;

/** async 핸들러의 예외를 Express 오류 처리기(next)로 넘깁니다. (Express 4 는 자동으로 잡지 않음) */
const wrap =
  (fn: (...a: Parameters<RequestHandler>) => Promise<void>): RequestHandler =>
  (req, res, next) =>
    void fn(req, res, next).catch(next);

/** limit: 없으면 기본값, 1 미만이거나 숫자가 아니면 null, 최댓값 초과는 최댓값으로 */
const parseLimit = (v: unknown): number | null => {
  if (v === undefined) return CHAT_RECENT_COUNT;
  if (typeof v !== 'string' || !DIGITS.test(v)) return null;
  const n = Number(v);
  return n >= 1 ? Math.min(n, CHAT_HISTORY_MAX_LIMIT) : null;
};

/** before: 없으면 undefined, 양의 정수(int4 범위)가 아니면 null */
const parseBefore = (v: unknown): number | undefined | null => {
  if (v === undefined) return undefined;
  if (typeof v !== 'string' || !DIGITS.test(v)) return null;
  const n = Number(v);
  return n >= 1 && n <= INT4_MAX ? n : null;
};

export function createMessagesRouter(store: MapStore): Router {
  const router = Router();

  router.get(
    '/:id/messages',
    wrap(async (req, res) => {
      const mapId = req.params.id;
      if (!store.get(mapId)) return void res.status(404).json({ error: '맵을 찾을 수 없습니다' });
      if (!process.env.DATABASE_URL) return void res.status(503).json({ error: '채팅 기록을 사용할 수 없습니다 (DB 미설정)' });

      const limit = parseLimit(req.query.limit);
      if (limit === null) return void res.status(400).json({ error: `limit 은 1~${CHAT_HISTORY_MAX_LIMIT} 사이 정수여야 합니다` });
      const before = parseBefore(req.query.before);
      if (before === null) return void res.status(400).json({ error: 'before 는 메시지 id(양의 정수)여야 합니다' });

      // 하나 더 가져와서 더 오래된 메시지가 남았는지 판단 (시간순이라 맨 앞이 가장 오래된 것)
      const rows =
        before === undefined ? await messages.getRecent(mapId, limit + 1) : await messages.getBefore(mapId, before, limit + 1);
      const hasMore = rows.length > limit;
      res.json({ messages: hasMore ? rows.slice(1) : rows, hasMore });
    }),
  );

  return router;
}

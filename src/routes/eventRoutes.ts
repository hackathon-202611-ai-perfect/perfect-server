// 클라이언트 활동 이벤트 수신 API
import { Router, type Request, type Response } from 'express';
import { requireMember } from '../auth/middleware.ts';
import { logEvent } from '../store/eventStore.ts';
import { pool } from '../db/client.ts';
import type { ClientEventType, PresenceState } from '@office/shared';

// Constants
const CLIENT_EVENT_TYPES: ReadonlySet<ClientEventType> = new Set([
  'task_viewed', 'file_downloaded', 'presence_changed',
  'meeting_joined', 'meeting_left', 'check_in',
]);

const PRESENCE_STATES: ReadonlySet<PresenceState> = new Set([
  'working', 'away', 'meeting', 'restroom',
]);

const MAX_BODY_SIZE = 1024; // 1KB
const RATE_LIMIT_PER_MINUTE = 60;
const STRING_MAX_LENGTH = 200;

// In-memory rate limiter per member
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(memberId: string): boolean {
  const now = Date.now();
  let bucket = rateBuckets.get(memberId);
  if (!bucket || now >= bucket.resetAt) {
    bucket = { count: 0, resetAt: now + 60_000 };
    rateBuckets.set(memberId, bucket);
  }
  bucket.count++;
  return bucket.count <= RATE_LIMIT_PER_MINUTE;
}

// Last presence state per member (for dedup)
const lastPresence = new Map<string, string>();

async function handlePostEvent(req: Request, res: Response): Promise<void> {
  const memberId = req.member!.id;

  // Rate limit
  if (!checkRateLimit(memberId)) {
    res.status(429).json({ error: '이벤트 전송이 너무 잦습니다. 잠시 후 다시 시도해주세요' });
    return;
  }

  // Size check
  const bodyStr = JSON.stringify(req.body);
  if (bodyStr.length > MAX_BODY_SIZE) {
    res.status(400).json({ error: '요청이 너무 큽니다 (최대 1KB)' });
    return;
  }

  const { type, payload } = req.body as { type?: unknown; payload?: unknown };

  // Type whitelist
  if (typeof type !== 'string' || !CLIENT_EVENT_TYPES.has(type as ClientEventType)) {
    res.status(400).json({ error: '유효하지 않은 이벤트 타입입니다' });
    return;
  }

  // Validate payload
  const p = (payload && typeof payload === 'object' && !Array.isArray(payload))
    ? payload as Record<string, unknown>
    : {};

  const safePayload: Record<string, unknown> = {};
  if (typeof p.taskId === 'string' && p.taskId.length <= STRING_MAX_LENGTH) safePayload.taskId = p.taskId;
  if (typeof p.fileName === 'string' && p.fileName.length <= STRING_MAX_LENGTH) safePayload.fileName = p.fileName;
  if (typeof p.state === 'string' && PRESENCE_STATES.has(p.state as PresenceState)) safePayload.state = p.state;
  if (typeof p.mapId === 'string' && p.mapId.length <= STRING_MAX_LENGTH) safePayload.mapId = p.mapId;

  // task_viewed / file_downloaded: taskId must be assigned to this member
  if ((type === 'task_viewed' || type === 'file_downloaded') && safePayload.taskId) {
    try {
      const { rowCount } = await pool.query(
        'SELECT 1 FROM tasks WHERE id = $1 AND assignee_id = $2',
        [safePayload.taskId, memberId],
      );
      if (rowCount === 0) {
        res.status(403).json({ error: '본인에게 배정된 업무만 기록할 수 있습니다' });
        return;
      }
    } catch {
      res.status(500).json({ error: '업무 확인 실패' });
      return;
    }
  }

  // presence_changed: skip duplicate consecutive state
  if (type === 'presence_changed') {
    if (!safePayload.state) {
      res.status(400).json({ error: 'presence_changed 이벤트에는 state가 필요합니다' });
      return;
    }
    const lastState = lastPresence.get(memberId);
    if (lastState === safePayload.state) {
      res.json({ ok: true, skipped: true });
      return;
    }
    lastPresence.set(memberId, safePayload.state as string);
  }

  await logEvent(memberId, type, safePayload);
  res.json({ ok: true });
}

export function createEventRouter(): Router {
  const router = Router();
  router.post('/events', requireMember, (req, res) => void handlePostEvent(req, res));
  return router;
}

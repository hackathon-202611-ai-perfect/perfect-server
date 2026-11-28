// 확성기 전체공지 라우터: POST /api/announcement — admin/lead 만 전송 가능
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { requireMember } from '../auth/middleware.ts';
import { pool } from '../db/client.ts';

export function createAnnouncementRouter(io: Server): Router {
  const router = Router();
  router.post('/announcement', requireMember, (req, res) => void handleAnnouncement(req, res, io));
  return router;
}

async function handleAnnouncement(req: Request, res: Response, io: Server): Promise<void> {
  const member = req.member!;

  if (member.role !== 'admin' && member.role !== 'lead') {
    res.status(403).json({ error: '관리자 또는 팀장만 전체공지를 보낼 수 있습니다' });
    return;
  }

  const { message } = req.body as { message?: string };
  if (!message || typeof message !== 'string' || message.trim().length === 0) {
    res.status(400).json({ error: '공지 내용을 입력해 주세요' });
    return;
  }
  if (message.trim().length > 300) {
    res.status(400).json({ error: '공지 내용은 300자 이내로 입력해 주세요' });
    return;
  }

  const payload = {
    authorName: member.name,
    authorRole: member.role,
    message: message.trim(),
    createdAt: new Date().toISOString(),
  };

  io.emit('announcement', payload);

  // events 테이블에 기록 (실패해도 무시)
  pool.query(
    "INSERT INTO events (member_id, type, payload) VALUES ($1, 'announcement', $2)",
    [member.id, JSON.stringify({ message: payload.message })],
  ).catch((err: Error) => console.warn('[announcement] events 기록 오류 (무시):', err.message));

  res.status(201).json({ ok: true, ...payload });
}

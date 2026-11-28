// 인증 미들웨어: Authorization: Bearer <token> 을 검증해 req.userId / req.member 를 채웁니다. 실패하면 401.
import type { Request, RequestHandler } from 'express';
import { pool } from '../db/client.ts';
import { verifyToken } from './jwt.ts';

export interface MemberContext {
  id: string;
  username: string;
  name: string;
  role: string;
  team_id: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: number;
      member?: MemberContext;
    }
  }
}

export const requireAuth: RequestHandler = (req, res, next) => {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (!match) return void res.status(401).json({ error: '로그인이 필요합니다' });
  try {
    req.userId = verifyToken(match[1]).userId;
    next();
  } catch {
    res.status(401).json({ error: '인증 정보가 올바르지 않거나 만료되었습니다' });
  }
};

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : null;
}

export const requireMember: RequestHandler = async (req, res, next) => {
  const token = extractBearerToken(req);
  if (!token) return void res.status(401).json({ error: '로그인이 필요합니다' });
  try {
    const payload = verifyToken(token);
    if (!payload.memberId) return void res.status(401).json({ error: '멤버 토큰이 아닙니다' });
    const { rows } = await pool.query<MemberContext>(
      'SELECT id, username, name, role, team_id FROM members WHERE id = $1',
      [payload.memberId],
    );
    if (!rows[0]) return void res.status(401).json({ error: '존재하지 않는 멤버입니다' });
    req.member = rows[0];
    next();
  } catch {
    res.status(401).json({ error: '인증 정보가 올바르지 않거나 만료되었습니다' });
  }
};

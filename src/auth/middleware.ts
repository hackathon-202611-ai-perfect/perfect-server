// 인증 미들웨어: Authorization: Bearer <token> 을 검증해 req.userId 를 채웁니다. 실패하면 401.
import type { RequestHandler } from 'express';
import { verifyToken } from './jwt.ts';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: number;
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

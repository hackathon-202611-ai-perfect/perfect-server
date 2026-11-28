// JWT 발급·검증: 환경변수 JWT_SECRET 으로 HS256 서명, 유효기간 7일. 비밀키는 로그·응답에 남기지 않습니다.
import jwt from 'jsonwebtoken';

const SECRET = process.env.JWT_SECRET || 'dev-secret';
if (!process.env.JWT_SECRET) console.warn('[auth] JWT_SECRET 미설정: 개발용 기본 키를 씁니다. 배포 환경에서는 반드시 설정하세요');

export interface TokenPayload {
  userId: number;
  memberId?: string;
}

export const signToken = (payload: TokenPayload): string =>
  jwt.sign(payload, SECRET, { algorithm: 'HS256', expiresIn: '7d' });

export const signMemberToken = (memberId: string): string =>
  jwt.sign({ memberId }, SECRET, { algorithm: 'HS256', expiresIn: '2h' });

/** 서명·만료를 검증합니다. 잘못된 토큰이면 예외를 던집니다. */
export function verifyToken(token: string): TokenPayload {
  const decoded = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
  if (typeof decoded !== 'object' || decoded === null) throw new Error('토큰 형식이 올바르지 않습니다');
  const d = decoded as { userId?: unknown; memberId?: unknown };
  const memberId = typeof d.memberId === 'string' ? d.memberId : undefined;
  const userId = d.userId;
  if (memberId) return { userId: 0, memberId };
  if (typeof userId !== 'number' || !Number.isInteger(userId)) throw new Error('토큰에 userId 가 없습니다');
  return { userId };
}

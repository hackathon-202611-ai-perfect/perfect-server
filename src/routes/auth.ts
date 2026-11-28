// 인증 REST 라우터: /api/auth register · login · me. 성공 시 { token, user } 또는 { user }, 오류는 { error }.
import { Router, type RequestHandler } from 'express';
import { hashPassword, comparePassword } from '../auth/hash.ts';
import { signToken } from '../auth/jwt.ts';
import { requireAuth } from '../auth/middleware.ts';
import * as users from '../store/userStore.ts';
import { checkNickname, sanitizeAppearance } from '../validation/appearance.ts';

const EMAIL_MAX = 255;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX_BYTES = 72; // bcrypt 는 72바이트 이후를 무시하므로 그 이상은 거부
const PG_UNIQUE_VIOLATION = '23505';

const DUPLICATE_EMAIL = { error: '이미 가입된 이메일입니다' };
const BAD_LOGIN = { error: '이메일 또는 비밀번호가 올바르지 않습니다' };

/** async 핸들러의 예외를 Express 오류 처리기(next)로 넘깁니다. (Express 4 는 자동으로 잡지 않음) */
const wrap =
  (fn: (...a: Parameters<RequestHandler>) => Promise<void>): RequestHandler =>
  (req, res, next) =>
    void fn(req, res, next).catch(next);

const normalizeEmail = (v: unknown): string | null => {
  const e = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return e.length > 0 && e.length <= EMAIL_MAX && EMAIL_RE.test(e) ? e : null;
};

const checkPassword = (v: unknown): string | null => {
  if (typeof v !== 'string' || [...v].length < PASSWORD_MIN) return `비밀번호는 ${PASSWORD_MIN}자 이상이어야 합니다`;
  if (Buffer.byteLength(v, 'utf8') > PASSWORD_MAX_BYTES) return `비밀번호가 너무 깁니다 (최대 ${PASSWORD_MAX_BYTES}바이트)`;
  return null;
};

const isUniqueViolation = (err: unknown) =>
  typeof err === 'object' && err !== null && (err as { code?: unknown }).code === PG_UNIQUE_VIOLATION;

export function createAuthRouter(): Router {
  const router = Router();

  // DB 가 설정되지 않은 환경(스모크 테스트 등)에서는 인증 API 를 쓸 수 없음
  router.use((_req, res, next) => {
    if (!process.env.DATABASE_URL) return void res.status(503).json({ error: '인증 기능을 사용할 수 없습니다 (DB 미설정)' });
    next();
  });

  router.post(
    '/register',
    wrap(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      if (!email) return void res.status(400).json({ error: '이메일 형식이 올바르지 않습니다' });
      const nick = checkNickname(body.nickname);
      if (!nick.ok) return void res.status(400).json({ error: nick.error });
      const pwError = checkPassword(body.password);
      if (pwError) return void res.status(400).json({ error: pwError });

      if (await users.findByEmail(email)) return void res.status(409).json(DUPLICATE_EMAIL);
      const hash = await hashPassword(body.password as string);
      try {
        const user = await users.create(email, nick.nickname, hash, sanitizeAppearance(body.appearance));
        res.status(201).json({ token: signToken({ userId: user.id }), user: users.toPublicUser(user) });
      } catch (err) {
        // 동시에 같은 이메일로 가입한 경우
        if (isUniqueViolation(err)) return void res.status(409).json(DUPLICATE_EMAIL);
        throw err;
      }
    }),
  );

  router.post(
    '/login',
    wrap(async (req, res) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = normalizeEmail(body.email);
      const password = typeof body.password === 'string' ? body.password : '';
      if (!email || !password) return void res.status(400).json({ error: '이메일과 비밀번호를 입력해 주세요' });

      // 없는 이메일과 틀린 비밀번호를 같은 응답으로 처리해 가입 여부가 드러나지 않게 함
      const user = await users.findByEmail(email);
      if (!user || !(await comparePassword(password, user.password_hash))) return void res.status(401).json(BAD_LOGIN);
      res.json({ token: signToken({ userId: user.id }), user: users.toPublicUser(user) });
    }),
  );

  router.get(
    '/me',
    requireAuth,
    wrap(async (req, res) => {
      const user = await users.findById(req.userId!);
      if (!user) return void res.status(401).json({ error: '사용자를 찾을 수 없습니다. 다시 로그인해 주세요' });
      res.json({ user: users.toPublicUser(user) });
    }),
  );

  return router;
}

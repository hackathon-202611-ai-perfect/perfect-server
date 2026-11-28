// 멤버 인증 라우터: POST /signup, /login · GET /me · PATCH /password
import bcrypt from 'bcryptjs';
import { Router, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import { pool } from '../db/client.ts';
import { signMemberToken } from '../auth/jwt.ts';
import { requireMember } from '../auth/middleware.ts';

const SALT_ROUNDS = 12;
const PASSWORD_RE = /^(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{8,}$/;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: '너무 많은 시도입니다. 15분 후에 다시 시도해주세요.' },
});

function validatePassword(pw: string): string | null {
  if (!PASSWORD_RE.test(pw)) {
    return '비밀번호는 8자 이상이며 대문자, 숫자, 특수문자를 각 1개 이상 포함해야 합니다';
  }
  return null;
}

// ── POST /signup ───────────────────────────────────────────

async function handleSignup(req: Request, res: Response): Promise<void> {
  const { username, password, passwordConfirm, team_id, role, name } = req.body as Record<string, unknown>;

  if (typeof username !== 'string' || username.trim().length < 2 || username.trim().length > 100) {
    res.status(400).json({ error: 'username은 2~100자여야 합니다' });
    return;
  }
  if (typeof name !== 'string' || name.trim().length < 1 || name.trim().length > 50) {
    res.status(400).json({ error: 'name은 1~50자여야 합니다' });
    return;
  }
  if (typeof password !== 'string') {
    res.status(400).json({ error: '비밀번호가 필요합니다' });
    return;
  }
  const pwErr = validatePassword(password);
  if (pwErr) { res.status(400).json({ error: pwErr }); return; }
  if (password !== passwordConfirm) {
    res.status(400).json({ error: '비밀번호 확인이 일치하지 않습니다' });
    return;
  }
  if (typeof team_id !== 'string' || !team_id.trim()) {
    res.status(400).json({ error: 'team_id가 필요합니다' });
    return;
  }
  if (!['admin', 'lead', 'member'].includes(role as string)) {
    res.status(400).json({ error: "role은 'admin' | 'lead' | 'member' 중 하나여야 합니다" });
    return;
  }

  try {
    const existing = await pool.query('SELECT id FROM members WHERE username = $1', [username.trim()]);
    if (existing.rows.length > 0) {
      res.status(409).json({ error: '이미 사용 중인 username입니다' });
      return;
    }

    const hash = await bcrypt.hash(password, SALT_ROUNDS);
    const { rows } = await pool.query<{ id: string; username: string; name: string; role: string; team_id: string }>(
      `INSERT INTO members (username, name, password_hash, role, team_id)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, username, name, role, team_id`,
      [username.trim(), name.trim(), hash, role, team_id.trim()],
    );
    const member = rows[0]!;
    const token = signMemberToken(member.id);
    res.status(201).json({ token, member });
  } catch (err) {
    console.error('[memberAuth] signup 오류:', err);
    res.status(500).json({ error: '회원가입 처리 중 오류가 발생했습니다' });
  }
}

// ── POST /login ────────────────────────────────────────────

async function handleLogin(req: Request, res: Response): Promise<void> {
  const { username, password } = req.body as Record<string, unknown>;

  if (typeof username !== 'string' || !username.trim()) {
    res.status(400).json({ error: 'username이 필요합니다' });
    return;
  }
  if (typeof password !== 'string' || !password) {
    res.status(400).json({ error: '비밀번호가 필요합니다' });
    return;
  }

  try {
    const { rows } = await pool.query<{
      id: string; username: string; name: string; role: string; team_id: string; password_hash: string;
    }>('SELECT id, username, name, role, team_id, password_hash FROM members WHERE username = $1', [username.trim()]);

    const row = rows[0];
    // 타이밍 공격 방지: 사용자가 없어도 비교를 수행
    const hash = row?.password_hash ?? '$2b$12$invalidhashfortimingesafety000000000';
    const match = await bcrypt.compare(password, hash);
    if (!row || !match) {
      res.status(401).json({ error: 'username 또는 비밀번호가 올바르지 않습니다' });
      return;
    }

    const token = signMemberToken(row.id);
    const { password_hash: _, ...member } = row;
    res.json({ token, member });
  } catch (err) {
    console.error('[memberAuth] login 오류:', err);
    res.status(500).json({ error: '로그인 처리 중 오류가 발생했습니다' });
  }
}

// ── GET /me ────────────────────────────────────────────────

function handleMe(req: Request, res: Response): void {
  res.json({ member: req.member });
}

// ── PATCH /profile ─────────────────────────────────────────

const VALID_TEAM_IDS = ['dev', 'plan', 'design', 'marketing', 'ops'];
const VALID_ROLES = ['admin', 'lead', 'member'];

async function handleUpdateProfile(req: Request, res: Response): Promise<void> {
  const { team_id, role } = req.body as Record<string, unknown>;

  if (typeof team_id !== 'string' || !VALID_TEAM_IDS.includes(team_id)) {
    res.status(400).json({ error: `team_id는 ${VALID_TEAM_IDS.join(', ')} 중 하나여야 합니다` });
    return;
  }
  if (typeof role !== 'string' || !VALID_ROLES.includes(role)) {
    res.status(400).json({ error: "role은 'admin' | 'lead' | 'member' 중 하나여야 합니다" });
    return;
  }

  try {
    const { rows } = await pool.query<{ id: string; username: string; name: string; role: string; team_id: string }>(
      'UPDATE members SET team_id = $1, role = $2 WHERE id = $3 RETURNING id, username, name, role, team_id',
      [team_id, role, req.member!.id],
    );
    const member = rows[0];
    if (!member) { res.status(404).json({ error: '멤버를 찾을 수 없습니다' }); return; }
    const token = signMemberToken(member.id);
    res.json({ member, token });
  } catch (err) {
    console.error('[memberAuth] updateProfile 오류:', err);
    res.status(500).json({ error: '프로필 수정 중 오류가 발생했습니다' });
  }
}

// ── PATCH /password ────────────────────────────────────────

async function handleChangePassword(req: Request, res: Response): Promise<void> {
  const { currentPassword, newPassword, newPasswordConfirm } = req.body as Record<string, unknown>;

  if (typeof currentPassword !== 'string' || !currentPassword) {
    res.status(400).json({ error: '현재 비밀번호가 필요합니다' });
    return;
  }
  if (typeof newPassword !== 'string') {
    res.status(400).json({ error: '새 비밀번호가 필요합니다' });
    return;
  }
  const pwErr = validatePassword(newPassword);
  if (pwErr) { res.status(400).json({ error: pwErr }); return; }
  if (newPassword !== newPasswordConfirm) {
    res.status(400).json({ error: '새 비밀번호 확인이 일치하지 않습니다' });
    return;
  }

  try {
    const { rows } = await pool.query<{ password_hash: string }>(
      'SELECT password_hash FROM members WHERE id = $1',
      [req.member!.id],
    );
    const row = rows[0];
    if (!row) { res.status(404).json({ error: '멤버를 찾을 수 없습니다' }); return; }

    const match = await bcrypt.compare(currentPassword, row.password_hash);
    if (!match) { res.status(401).json({ error: '현재 비밀번호가 올바르지 않습니다' }); return; }

    const sameAsCurrent = await bcrypt.compare(newPassword, row.password_hash);
    if (sameAsCurrent) { res.status(400).json({ error: '새 비밀번호는 현재 비밀번호와 달라야 합니다' }); return; }

    const hash = await bcrypt.hash(newPassword, SALT_ROUNDS);
    await pool.query('UPDATE members SET password_hash = $1 WHERE id = $2', [hash, req.member!.id]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[memberAuth] changePassword 오류:', err);
    res.status(500).json({ error: '비밀번호 변경 중 오류가 발생했습니다' });
  }
}

// ── 라우터 조립 ────────────────────────────────────────────

export function createMemberAuthRouter(): Router {
  const router = Router();
  router.post('/signup', (req, res) => void handleSignup(req, res));
  router.post('/login', authLimiter, (req, res) => void handleLogin(req, res));
  router.get('/me', requireMember, handleMe);
  router.patch('/password', authLimiter, requireMember, (req, res) => void handleChangePassword(req, res));
  router.patch('/profile', requireMember, (req, res) => void handleUpdateProfile(req, res));
  return router;
}

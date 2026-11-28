// 사용자 저장소: PostgreSQL users 테이블 조회·생성. password_hash 는 인증 용도로만 쓰고 응답에 넣지 않습니다.
import type { Appearance } from '@office/shared';
import { pool } from '../db/client.ts';

export interface UserRow {
  id: number;
  email: string;
  nickname: string;
  password_hash: string;
  appearance: Appearance;
  created_at: Date;
}

/** API 응답용 사용자 (비밀번호 해시 제외) */
export interface PublicUser {
  id: number;
  email: string;
  nickname: string;
  appearance: Appearance;
  createdAt: string;
}

export const toPublicUser = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  nickname: u.nickname,
  appearance: u.appearance,
  createdAt: u.created_at.toISOString(),
});

export async function findByEmail(email: string): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
  return rows[0] ?? null;
}

export async function findById(id: number): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] ?? null;
}

/** 새 사용자를 만듭니다. 이메일이 이미 있으면 pg 오류(code 23505)가 납니다. */
export async function create(
  email: string,
  nickname: string,
  passwordHash: string,
  appearance: Appearance,
): Promise<UserRow> {
  const { rows } = await pool.query<UserRow>(
    'INSERT INTO users (email, nickname, password_hash, appearance) VALUES ($1, $2, $3, $4) RETURNING *',
    [email, nickname, passwordHash, JSON.stringify(appearance)],
  );
  return rows[0];
}

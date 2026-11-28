// DB 초기화: schema.sql 을 실행해 테이블·인덱스를 준비합니다. (IF NOT EXISTS 라 재실행 안전)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pool } from './client.ts';

export async function initDB(): Promise<void> {
  const sql = readFileSync(fileURLToPath(new URL('./schema.sql', import.meta.url)), 'utf8');
  await pool.query(sql);
  console.log('[db] 스키마 초기화 완료');
}

// 이벤트 기록 공통 함수. 기록 실패는 본 요청을 실패시키지 않는다.
import { pool } from '../db/client.ts';

export async function logEvent(memberId: string, type: string, payload: Record<string, unknown>): Promise<void> {
  try {
    await pool.query(
      'INSERT INTO events (member_id, type, payload) VALUES ($1, $2, $3)',
      [memberId, type, JSON.stringify(payload)],
    );
  } catch (err) {
    console.warn(`[eventStore] 이벤트 기록 오류 (무시):`, (err as Error).message);
  }
}

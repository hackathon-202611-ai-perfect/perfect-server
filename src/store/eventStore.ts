// 이벤트 로그 저장소: events 테이블에 기록한다.
// 데일리 리포트(feat/daily-report)와 합칠 때 충돌을 줄이기 위해 같은 이름·시그니처를 유지한다.
import { pool } from '../db/client.ts';

/**
 * events 테이블에 이벤트를 기록한다.
 * @param memberId  이벤트 주체 멤버 UUID
 * @param type      이벤트 타입 (예: 'workload_recommended', 'presence_changed')
 * @param payload   추가 데이터
 */
export async function logEvent(
  memberId: string,
  type: string,
  payload: Record<string, unknown> = {},
): Promise<void> {
  await pool
    .query('INSERT INTO events (member_id, type, payload) VALUES ($1, $2, $3)', [
      memberId,
      type,
      JSON.stringify(payload),
    ])
    .catch((err: Error) =>
      console.warn(`[eventStore] logEvent 오류 (무시): ${err.message}`),
    );
}

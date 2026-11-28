// 채팅 메시지 저장소: PostgreSQL messages 테이블 저장·조회. 조회 결과는 오래된 것 → 최신 순으로 돌려줍니다.
import { pool } from '../db/client.ts';
import { CHAT_RECENT_COUNT } from '../constants.ts';

interface MessageRow {
  id: number;
  map_id: string;
  user_id: number | null;
  nickname: string;
  content: string;
  created_at: Date;
}

/** chat:message 페이로드 · REST 응답 항목 */
export interface ChatMessage {
  id: number;
  userId: number | null;
  nickname: string;
  content: string;
  createdAt: string;
}

const toChatMessage = (r: MessageRow): ChatMessage => ({
  id: r.id,
  userId: r.user_id,
  nickname: r.nickname,
  content: r.content,
  createdAt: r.created_at.toISOString(),
});

/** DESC 로 가져온 행을 시간순(오래된 것 먼저)으로 뒤집어 변환 */
const chronological = (rows: MessageRow[]) => rows.reverse().map(toChatMessage);

export async function save(mapId: string, userId: number | null, nickname: string, content: string): Promise<ChatMessage> {
  const { rows } = await pool.query<MessageRow>(
    'INSERT INTO messages (map_id, user_id, nickname, content) VALUES ($1, $2, $3, $4) RETURNING *',
    [mapId, userId, nickname, content],
  );
  return toChatMessage(rows[0]);
}

/** 맵의 최근 메시지 limit 개 */
export async function getRecent(mapId: string, limit = CHAT_RECENT_COUNT): Promise<ChatMessage[]> {
  const { rows } = await pool.query<MessageRow>(
    'SELECT * FROM messages WHERE map_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2',
    [mapId, limit],
  );
  return chronological(rows);
}

/**
 * beforeId 메시지보다 이전 메시지 limit 개 (페이징).
 * 같은 시각의 메시지가 빠지지 않도록 (created_at, id) 쌍으로 비교합니다.
 * beforeId 가 이 맵의 메시지가 아니면 빈 배열입니다.
 */
export async function getBefore(mapId: string, beforeId: number, limit = CHAT_RECENT_COUNT): Promise<ChatMessage[]> {
  const { rows } = await pool.query<MessageRow>(
    `SELECT * FROM messages
     WHERE map_id = $1
       AND (created_at, id) < (SELECT created_at, id FROM messages WHERE id = $2 AND map_id = $1)
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [mapId, beforeId, limit],
  );
  return chronological(rows);
}

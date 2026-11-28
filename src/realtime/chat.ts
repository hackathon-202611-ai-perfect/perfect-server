// 실시간 채팅: chat:send 검증 · 빈도 제한 → DB 저장 → 같은 방에 chat:message 방송.
// @office/shared 에 아직 없는 채팅 이벤트 타입을 여기서 확장 정의합니다.
import type { Server, Socket } from 'socket.io';
import type { ClientToServerEvents, JoinAck, ServerToClientEvents } from '@office/shared';
import { verifyToken } from '../auth/jwt.ts';
import { CHAT_MAX_LENGTH, CHAT_RATE_LIMIT_COUNT, CHAT_RATE_LIMIT_WINDOW_MS, CHAT_RECENT_COUNT } from '../constants.ts';
import * as messages from '../store/messageStore.ts';
import type { ChatMessage } from '../store/messageStore.ts';

// TODO(shared): 아래 채팅 이벤트·타입을 @office/shared 계약으로 옮기고 이 정의는 지운다.
/** chat:send 페이로드. 문자열만 보내도 받습니다 */
export interface ChatSendPayload {
  content: string;
}
export interface ChatClientEvents extends ClientToServerEvents {
  'chat:send': (p: ChatSendPayload | string) => void;
}
export interface ChatServerEvents extends ServerToClientEvents {
  'chat:message': (m: ChatMessage) => void;
}
/** room:join 성공 응답에 최근 메시지(시간순)를 더한 형태 */
export type ChatJoinAck =
  | Extract<JoinAck, { ok: false }>
  | (Extract<JoinAck, { ok: true }> & { recentMessages: ChatMessage[] });

type ChatServer = Server<ChatClientEvents, ChatServerEvents>;
type ChatSocket = Socket<ChatClientEvents, ChatServerEvents>;

/** 채팅을 보낼 때 필요한 현재 방 정보. 방에 없으면 undefined */
export interface ChatContext {
  mapId: string;
  nickname: string;
}

const PG_FOREIGN_KEY_VIOLATION = '23503';
/** 탭·줄바꿈을 뺀 제어문자. (서식 문자 \p{Cf} 는 이모지 ZWJ 때문에 남김) */
const CONTROL_CHARS = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** DB 가 설정된 환경에서만 채팅을 저장·방송합니다 */
const chatEnabled = () => Boolean(process.env.DATABASE_URL);

/** 메시지 내용 검증: 제어문자 제거 · trim 후 1~CHAT_MAX_LENGTH 자. 잘못되면 null */
export function parseChatContent(input: unknown): string | null {
  const raw = typeof input === 'string' ? input : (input as { content?: unknown } | null)?.content;
  if (typeof raw !== 'string' || raw.length > CHAT_MAX_LENGTH * 2) return null; // UTF-16 길이로 먼저 거름
  const text = raw.replace(CONTROL_CHARS, '').trim();
  const len = [...text].length;
  return len >= 1 && len <= CHAT_MAX_LENGTH ? text : null;
}

/** 소켓 연결 시 handshake.auth.token 으로 보낸 JWT 가 유효하면 userId, 아니면 null (비로그인 채팅) */
function userIdFromHandshake(auth: unknown): number | null {
  const token = (auth as { token?: unknown } | null)?.token;
  if (typeof token !== 'string' || !token) return null;
  try {
    return verifyToken(token).userId;
  } catch {
    return null;
  }
}

/** room:join 응답용 최근 메시지. DB 가 없거나 조회에 실패하면 빈 배열 (입장은 막지 않음) */
export async function loadRecentMessages(mapId: string): Promise<ChatMessage[]> {
  if (!chatEnabled()) return [];
  try {
    return await messages.getRecent(mapId, CHAT_RECENT_COUNT);
  } catch (err) {
    console.error('[chat] 최근 메시지 조회 실패:', err);
    return [];
  }
}

/** 저장. 토큰의 사용자가 DB 에 없으면(DB 초기화 등) 비로그인 메시지로 저장 */
async function persist(ctx: ChatContext, userId: number | null, content: string): Promise<ChatMessage> {
  try {
    return await messages.save(ctx.mapId, userId, ctx.nickname, content);
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code;
    if (userId !== null && code === PG_FOREIGN_KEY_VIOLATION) return messages.save(ctx.mapId, null, ctx.nickname, content);
    throw err;
  }
}

/** 소켓 하나에 chat:send 핸들러를 붙입니다. rooms.ts 의 connection 안에서 호출 */
export function registerChat(io: ChatServer, socket: ChatSocket, current: () => ChatContext | undefined): void {
  const userId = userIdFromHandshake(socket.handshake.auth);
  /** 최근 CHAT_RATE_LIMIT_WINDOW_MS 안에 받아들인 메시지 시각 */
  const sentAt: number[] = [];

  socket.on('chat:send', (raw: unknown) => {
    try {
      const ctx = current();
      if (!ctx || !chatEnabled()) return; // 방 밖이거나 DB 없음: 무시
      const content = parseChatContent(raw);
      if (!content) return;

      const now = Date.now();
      while (sentAt.length > 0 && now - sentAt[0] >= CHAT_RATE_LIMIT_WINDOW_MS) sentAt.shift();
      if (sentAt.length >= CHAT_RATE_LIMIT_COUNT) return; // 빈도 초과: 무시
      sentAt.push(now);

      persist(ctx, userId, content)
        .then((msg) => io.to(ctx.mapId).emit('chat:message', msg))
        .catch((err) => console.error('[chat] 메시지 저장 실패:', err));
    } catch (err) {
      console.error('[chat] chat:send 처리 중 오류:', err);
    }
  });
}

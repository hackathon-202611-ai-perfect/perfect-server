// 회의실 LiveKit 토큰 발급 핸들러: meeting:token 이벤트를 처리합니다.
// zone=meeting 인 소켓에만 토큰을 발급합니다. chat.ts 패턴을 따릅니다.
import type { Socket } from 'socket.io';
import type { ClientToServerEvents, ServerToClientEvents } from '@office/shared';
import { MEETING_TOKEN_RATE_LIMIT_MS } from '../constants.ts';
import { livekitEnabled } from '../livekit/config.ts';
import { createMeetingToken } from '../livekit/token.ts';

// shared 계약 추가 전 임시 로컬 정의
const meetingRoomName = (mapId: string) => `office-meeting-${mapId}`;
type MeetingTokenAck = { ok: true; url: string; token: string; room: string; identity: string } | { ok: false; error: string };

type MeetingSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface MeetingContext {
  mapId: string;
  nickname: string;
  zone: string | null;
}

/** 소켓 하나에 meeting:token 핸들러를 붙입니다. rooms.ts 의 connection 안에서 호출 */
export function registerMeeting(socket: MeetingSocket, current: () => MeetingContext | undefined): void {
  let lastTokenAt = -Infinity;

  socket.on('meeting:token', (ack: unknown) => {
    const reply = typeof ack === 'function' ? (ack as (res: MeetingTokenAck) => void) : () => {};
    try {
      const ctx = current();
      if (!ctx) return reply({ ok: false, error: '오피스에 먼저 입장하세요' });
      if (ctx.zone !== 'meeting') return reply({ ok: false, error: '회의실 안에서만 회의에 참여할 수 있습니다' });

      const now = Date.now();
      if (now - lastTokenAt < MEETING_TOKEN_RATE_LIMIT_MS) return reply({ ok: false, error: '요청이 너무 잦습니다. 잠시 후 다시 시도하세요' });
      lastTokenAt = now;

      if (!livekitEnabled()) return reply({ ok: false, error: '회의 서버가 설정되지 않았습니다' });

      const room = meetingRoomName(ctx.mapId);
      createMeetingToken(room, socket.id, ctx.nickname)
        .then((result) => {
          if (!result) return reply({ ok: false, error: '회의 서버가 설정되지 않았습니다' });
          reply({ ok: true, url: result.url, token: result.token, room: result.room, identity: result.identity });
        })
        .catch((err) => {
          console.error('[meeting] 토큰 생성 오류:', err);
          reply({ ok: false, error: '서버 오류가 발생했습니다' });
        });
      return;
    } catch (err) {
      console.error('[meeting] meeting:token 처리 중 오류:', err);
      reply({ ok: false, error: '서버 오류가 발생했습니다' });
    }
  });
}

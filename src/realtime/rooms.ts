// 실시간 방(Socket.io room = mapId) 관리: 입장/이동/구역/퇴장 이벤트와 접속자 상태.
// REST 쪽에서 쓰도록 접속자 수 조회 · 맵 갱신 푸시 · 맵 삭제 시 방 닫기 함수를 돌려줍니다.
// 채팅(chat:send)은 realtime/chat.ts 가 처리하고, 입장 응답에 최근 메시지를 담습니다.
import type { Server, Socket } from 'socket.io';
import { TILE_SIZE, tileAt, type ChatMessage, type ClientToServerEvents, type JoinAck, type MovePayload, type OfficeMap, type PlayerState, type ServerToClientEvents } from '@office/shared';

// shared 계약 추가 전 임시 로컬 정의
interface SitInfo { deskGx: number; deskGy: number; seatX: number; seatY: number; dir: 'down' | 'left' | 'right' | 'up'; }
import { JOIN_MIN_INTERVAL_MS, MOVE_MIN_INTERVAL_MS } from '../constants.ts';
import type { MapStore } from '../store/mapStore.ts';
import { checkNickname, parseMove, parseZone, sanitizeAppearance } from '../validation/appearance.ts';
import { loadRecentMessages, registerChat } from './chat.ts';
import { registerMeeting } from './meeting.ts';
import { clampToMap, footBlocked, pickSpawn } from './placement.ts';
import { clearPlayerActivity, registerScreenActivity } from './screenActivity.ts';

export type OfficeServer = Server<ClientToServerEvents, ServerToClientEvents>;
type OfficeSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

export interface Rooms {
  onlineCount(mapId: string): number;
  /** 접속자 좌표·구역을 새 맵에 맞춘 뒤 map:updated 방송 */
  broadcastMapUpdate(map: OfficeMap): void;
  /** 맵 삭제: map:deleted 방송 후 그 방 소켓을 모두 내보내고 상태 정리 */
  closeRoom(mapId: string): void;
}

/** 소켓별 세션 정보 */
interface Session {
  mapId: string;
  lastMoveAt: number;
  /** 간격 안에 들어와 보류 중인 마지막 이동 (trailing) */
  pending?: MovePayload;
  timer?: ReturnType<typeof setTimeout>;
}

/** 핸들러 예외가 프로세스를 죽이지 않게 감쌈 */
const guard =
  <A extends unknown[]>(name: string, fn: (...args: A) => void) =>
  (...args: A) => {
    try {
      fn(...args);
    } catch (err) {
      console.error(`[rooms] ${name} 처리 중 오류:`, err);
    }
  };

/** desk 그리드 좌표를 하나의 문자열 키로 변환 */
const seatKey = (gx: number, gy: number) => `${gx},${gy}`;

export function registerRooms(io: OfficeServer, store: MapStore): Rooms {
  /** mapId -> (socketId -> PlayerState) */
  const rooms = new Map<string, Map<string, PlayerState>>();
  const sessions = new Map<string, Session>();
  /** mapId -> Set<"gx,gy"> 점유 중인 좌석 */
  const occupiedSeats = new Map<string, Set<string>>();

  const dropSession = (socketId: string) => {
    const s = sessions.get(socketId);
    if (s?.timer) clearTimeout(s.timer);
    sessions.delete(socketId);
    return s;
  };

  const releaseSeat = (mapId: string, player: PlayerState) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sit = (player as any).sit as SitInfo | undefined;
    if (!sit) return;
    occupiedSeats.get(mapId)?.delete(seatKey(sit.deskGx, sit.deskGy));
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (player as any).sit = undefined;
  };

  const leave = (socket: OfficeSocket) => {
    const s = dropSession(socket.id);
    if (!s) return;
    const players = rooms.get(s.mapId);
    const p = players?.get(socket.id);
    if (p) {
      clearPlayerActivity(socket, s.mapId, p);
      releaseSeat(s.mapId, p);
    }
    players?.delete(socket.id);
    if (players && players.size === 0) {
      rooms.delete(s.mapId);
      occupiedSeats.delete(s.mapId);
    }
    socket.leave(s.mapId);
    socket.to(s.mapId).emit('player:left', { id: socket.id });
  };

  const playerOf = (socket: OfficeSocket) => {
    const s = sessions.get(socket.id);
    const p = s && rooms.get(s.mapId)?.get(socket.id);
    return s && p ? { session: s, player: p } : undefined;
  };

  io.on('connection', (socket) => {
    /** 마지막으로 입장에 성공한 시각 (소켓당) */
    let lastJoinAt = -Infinity;
    /** 입장 처리 중(최근 메시지 조회 대기) 여부. 같은 소켓의 동시 입장을 막음 */
    let joining = false;

    const sendMove = (s: Session, p: PlayerState, move: MovePayload, map: OfficeMap) => {
      s.lastMoveAt = Date.now();
      const { x, y } = clampToMap(map, move.x, move.y);
      Object.assign(p, { x, y, dir: move.dir, moving: move.moving });
      socket.to(s.mapId).emit('player:moved', { id: p.id, x, y, dir: p.dir, moving: p.moving });
    };

    const flushMove = guard('player:move(보류분)', () => {
      const cur = playerOf(socket);
      if (!cur) return;
      const s = cur.session;
      const move = s.pending;
      s.timer = undefined;
      s.pending = undefined;
      const map = store.get(s.mapId);
      if (move && map) sendMove(s, cur.player, move, map);
    });

    socket.on('room:join', async (req: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: JoinAck) => void) : () => {};
      try {
        if (joining || Date.now() - lastJoinAt < JOIN_MIN_INTERVAL_MS) {
          return reply({ ok: false, error: '잠시 후 다시 시도해 주세요' });
        }
        const r = (req && typeof req === 'object' ? req : {}) as Record<string, unknown>;
        const mapId = typeof r.mapId === 'string' && store.get(r.mapId) ? r.mapId : undefined;
        if (!mapId) return reply({ ok: false, error: '맵을 찾을 수 없습니다' });
        const nick = checkNickname(r.nickname);
        if (!nick.ok) return reply({ ok: false, error: nick.error });

        // 최근 메시지는 방 상태를 바꾸기 전에 조회한다. 입장 이후에 조회하면 응답(ack)보다
        // player:joined 같은 이벤트가 먼저 도착해 접속자 목록이 어긋날 수 있다.
        joining = true;
        let recentMessages: ChatMessage[];
        try {
          recentMessages = await loadRecentMessages(mapId);
        } finally {
          joining = false;
        }
        // 조회하는 동안 바뀌었을 수 있는 상태를 다시 확인 (연결 끊김 · 맵 삭제 · 맵 수정)
        if (!socket.connected) return;
        const map = store.get(mapId);
        if (!map) return reply({ ok: false, error: '맵을 찾을 수 없습니다' });

        const spawn = pickSpawn(map); // 상태를 바꾸기 전에 계산 (실패해도 이전 방에 그대로 남게)
        leave(socket); // 이미 다른 방에 있으면 먼저 나가기

        const self: PlayerState = {
          id: socket.id,
          nickname: nick.nickname,
          appearance: sanitizeAppearance(r.appearance),
          ...spawn,
          dir: 'down',
          moving: false,
          zone: null,
        };
        const players = rooms.get(map.id) ?? new Map<string, PlayerState>();
        rooms.set(map.id, players);
        const others = [...players.values()];
        players.set(socket.id, self);
        sessions.set(socket.id, { mapId: map.id, lastMoveAt: 0 });
        lastJoinAt = Date.now();
        socket.join(map.id);
        socket.to(map.id).emit('player:joined', self);
        reply({ ok: true, self, players: others, map, recentMessages });
      } catch (err) {
        console.error('[rooms] room:join 처리 중 오류:', err);
        reply({ ok: false, error: '서버 오류가 발생했습니다' });
      }
    });

    socket.on(
      'player:move',
      guard('player:move', (raw: unknown) => {
        const cur = playerOf(socket);
        const move = parseMove(raw);
        if (!cur || !move) return;
        const s = cur.session;
        const map = store.get(s.mapId);
        if (!map) return; // 삭제된 맵: 무시
        const wait = s.lastMoveAt + MOVE_MIN_INTERVAL_MS - Date.now();
        if (wait <= 0 && !s.timer) return sendMove(s, cur.player, move, map);
        // 너무 잦으면 버리지 않고 마지막 값만 보관했다가 간격이 지나면 보냄 (멈춤 패킷 유실 방지)
        s.pending = move;
        s.timer ??= setTimeout(flushMove, Math.max(0, wait));
      }),
    );

    socket.on(
      'player:zone',
      guard('player:zone', (raw: unknown) => {
        const cur = playerOf(socket);
        const zone = parseZone(raw);
        if (!cur || zone === undefined || !store.get(cur.session.mapId)) return;
        if (cur.player.zone === zone) return; // 바뀔 때만 방송
        cur.player.zone = zone;
        socket.to(cur.session.mapId).emit('player:zone', { id: socket.id, zone });
      }),
    );

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (socket as any).on(
      'player:sit',
      guard('player:sit', (raw: unknown, ack: unknown) => {
        const reply = typeof ack === 'function' ? (ack as (ok: boolean) => void) : () => {};
        const cur = playerOf(socket);
        if (!cur) return reply(false);
        const mapId = cur.session.mapId;
        const map = store.get(mapId);
        if (!map) return reply(false);

        if (raw === null) {
          clearPlayerActivity(socket, mapId, cur.player);
          releaseSeat(mapId, cur.player);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (socket as any).to(mapId).emit('player:sit', { id: socket.id, sit: null });
          return reply(true);
        }

        const info = raw as Partial<SitInfo> | null;
        if (!info || typeof info !== 'object') return reply(false);
        const { deskGx, deskGy, seatX, seatY, dir } = info;
        if (!Number.isInteger(deskGx) || !Number.isInteger(deskGy)) return reply(false);
        if (typeof seatX !== 'number' || typeof seatY !== 'number') return reply(false);
        if (!['down', 'left', 'right', 'up'].includes(dir as string)) return reply(false);
        if (tileAt(map, deskGx!, deskGy!) !== 'desk') return reply(false);

        const seats = occupiedSeats.get(mapId) ?? new Set<string>();
        occupiedSeats.set(mapId, seats);
        const key = seatKey(deskGx!, deskGy!);
        if (seats.has(key)) return reply(false);

        releaseSeat(mapId, cur.player);
        seats.add(key);
        const sit: SitInfo = { deskGx: deskGx!, deskGy: deskGy!, seatX: seatX!, seatY: seatY!, dir: dir as SitInfo['dir'] };
        (cur.player as unknown as Record<string, unknown>).sit = sit;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (socket as any).to(mapId).emit('player:sit', { id: socket.id, sit });
        reply(true);
      }),
    );

    registerChat(io, socket, () => {
      const cur = playerOf(socket);
      return cur && { mapId: cur.session.mapId, nickname: cur.player.nickname };
    });

    registerMeeting(socket, () => {
      const cur = playerOf(socket);
      return cur && { mapId: cur.session.mapId, nickname: cur.player.nickname, zone: cur.player.zone };
    });

    registerScreenActivity(socket, () => {
      const cur = playerOf(socket);
      return cur && { mapId: cur.session.mapId, player: cur.player };
    });

    socket.on('room:leave', guard('room:leave', () => leave(socket)));
    socket.on('disconnect', guard('disconnect', () => leave(socket)));
  });

  return {
    onlineCount: (mapId) => rooms.get(mapId)?.size ?? 0,

    broadcastMapUpdate: (map) => {
      for (const p of rooms.get(map.id)?.values() ?? []) {
        let pos = clampToMap(map, p.x, p.y);
        if (footBlocked(map, pos.x, pos.y)) pos = pickSpawn(map);
        if (pos.x !== p.x || pos.y !== p.y) {
          Object.assign(p, pos, { moving: false });
          io.to(map.id).emit('player:moved', { id: p.id, x: p.x, y: p.y, dir: p.dir, moving: false });
        }
        // 구역은 맵에 따라 달라지므로 초기화. 클라이언트가 map:updated 를 받고 다시 보냄
        if (p.zone !== null) {
          p.zone = null;
          io.to(map.id).emit('player:zone', { id: p.id, zone: null });
        }
      }
      io.to(map.id).emit('map:updated', map);
    },

    closeRoom: (mapId) => {
      io.to(mapId).emit('map:deleted', { mapId });
      for (const id of rooms.get(mapId)?.keys() ?? []) dropSession(id);
      rooms.delete(mapId);
      io.in(mapId).socketsLeave(mapId);
    },
  };
}

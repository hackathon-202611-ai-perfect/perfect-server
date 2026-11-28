// 실시간 방(Socket.io room = mapId) 관리: 입장/이동/구역/퇴장 이벤트와 접속자 상태.
// REST 쪽에서 쓰도록 접속자 수 조회 · 맵 갱신 푸시 · 맵 삭제 시 방 닫기 함수를 돌려줍니다.
import type { Server, Socket } from 'socket.io';
import {
  type ClientToServerEvents,
  type JoinAck,
  type MovePayload,
  type OfficeMap,
  type PlayerState,
  type ServerToClientEvents,
} from '@office/shared';
import { JOIN_MIN_INTERVAL_MS, MOVE_MIN_INTERVAL_MS } from '../constants.ts';
import type { MapStore } from '../store/mapStore.ts';
import { checkNickname, parseMove, parseZone, sanitizeAppearance } from '../validation/appearance.ts';
import { clampToMap, footBlocked, pickSpawn } from './placement.ts';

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

export function registerRooms(io: OfficeServer, store: MapStore): Rooms {
  /** mapId -> (socketId -> PlayerState) */
  const rooms = new Map<string, Map<string, PlayerState>>();
  const sessions = new Map<string, Session>();

  const dropSession = (socketId: string) => {
    const s = sessions.get(socketId);
    if (s?.timer) clearTimeout(s.timer);
    sessions.delete(socketId);
    return s;
  };

  const leave = (socket: OfficeSocket) => {
    const s = dropSession(socket.id);
    if (!s) return;
    const players = rooms.get(s.mapId);
    players?.delete(socket.id);
    if (players && players.size === 0) rooms.delete(s.mapId);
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

    socket.on('room:join', (req: unknown, ack: unknown) => {
      const reply = typeof ack === 'function' ? (ack as (res: JoinAck) => void) : () => {};
      try {
        if (Date.now() - lastJoinAt < JOIN_MIN_INTERVAL_MS) return reply({ ok: false, error: '잠시 후 다시 시도해 주세요' });
        const r = (req && typeof req === 'object' ? req : {}) as Record<string, unknown>;
        const map = typeof r.mapId === 'string' ? store.get(r.mapId) : undefined;
        if (!map) return reply({ ok: false, error: '맵을 찾을 수 없습니다' });
        const nick = checkNickname(r.nickname);
        if (!nick.ok) return reply({ ok: false, error: nick.error });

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
        reply({ ok: true, self, players: others, map });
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

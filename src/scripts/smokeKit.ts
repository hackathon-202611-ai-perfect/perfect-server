// 스모크 테스트 공용 도구: REST 호출, 소켓 연결·입장, 이벤트 대기/수집.
import { io as connect, type Socket } from 'socket.io-client';
import { DEFAULT_APPEARANCE, type ClientToServerEvents, type JoinAck, type MapInput, type ServerToClientEvents, type TileKind } from '@office/shared';

export type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
type Payload<E extends keyof ServerToClientEvents> = Parameters<ServerToClientEvents[E]>[0];

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createKit(base: string) {
  const clients: Client[] = [];

  async function http<T>(method: string, path: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : undefined) as T };
  }

  function client(): Promise<Client> {
    const c: Client = connect(base, { transports: ['websocket'], forceNew: true });
    clients.push(c);
    return new Promise((resolve, reject) => {
      c.once('connect', () => resolve(c));
      c.once('connect_error', reject);
    });
  }

  const joinRoom = (c: Client, mapId: string, nickname: string, appearance: unknown = DEFAULT_APPEARANCE) =>
    new Promise<JoinAck>((r) => c.emit('room:join', { mapId, nickname, appearance } as never, r));

  const closeAll = () => clients.forEach((c) => c.disconnect());

  return { http, client, joinRoom, closeAll };
}

/** 이벤트 한 번을 기다림 (타임아웃 2초) */
export function once<E extends keyof ServerToClientEvents>(c: Client, ev: E): Promise<Payload<E>> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${String(ev)} 이벤트 대기 시간 초과`)), 2000);
    (c.once as (e: string, f: (p: unknown) => void) => void)(ev, (p) => {
      clearTimeout(t);
      resolve(p as Payload<E>);
    });
  });
}

/** 받은 이벤트를 [이름, 페이로드] 순서대로 기록 */
export function record(c: Client, events: (keyof ServerToClientEvents)[]): [string, unknown][] {
  const log: [string, unknown][] = [];
  for (const ev of events) (c.on as (e: string, f: (p: unknown) => void) => void)(ev, (p) => log.push([ev, p]));
  return log;
}

/** 바닥으로 채운 w x h 맵 (index spawn 칸에 spawn) */
export function floorMap(name: string, w: number, h: number, spawn = 0): MapInput {
  const tiles: TileKind[] = new Array(w * h).fill('floor');
  tiles[spawn] = 'spawn';
  return { name, width: w, height: h, tiles };
}

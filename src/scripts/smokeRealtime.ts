// 스모크 테스트(실시간 회귀): 맵 축소 후 좌표 정리, 보류 이동(trailing), 구역 중복 방송 제거,
// 입장 빈도 제한, 맵 삭제 → map:deleted, 이름·닉네임 제어문자 거부.
import assert from 'node:assert/strict';
import type { MapSummary, OfficeMap } from '@office/shared';
import { type createKit, floorMap, once, record, sleep } from './smokeKit.ts';

type Kit = ReturnType<typeof createKit>;
type Moved = { id: string; x: number; y: number; moving: boolean };

export async function runRealtimeChecks({ http, client, joinRoom }: Kit) {
  const big = (await http<OfficeMap>('POST', '/api/maps', floorMap('큰 맵', 20, 20))).body;
  const spawn = { x: 16, y: 28 }; // spawn 칸 index 0 → 셀 (0,0)
  const a = await client();
  const c = await client();
  const ackA = await joinRoom(a, big.id, 'a');
  assert.ok(ackA.ok && (await joinRoom(c, big.id, 'c')).ok);
  const aId = ackA.self.id;

  // ── 맵 축소: map:updated 보다 먼저 좌표를 정리해 player:moved / player:zone 방송 ──
  a.emit('player:move', { x: 600, y: 600, dir: 'down', moving: true });
  a.emit('player:zone', 'desk');
  await sleep(150);
  const log = record(c, ['player:moved', 'player:zone', 'map:updated']);
  const updated = once(c, 'map:updated');
  assert.equal((await http('PUT', `/api/maps/${big.id}`, floorMap('작은 맵', 10, 10))).status, 200);
  await updated;
  const names = log.map(([ev]) => ev);
  assert.deepEqual(names, ['player:moved', 'player:zone', 'map:updated'], '좌표·구역 정리가 map:updated 보다 먼저');
  const mv = log[0][1] as Moved;
  assert.deepEqual([mv.id, mv.x, mv.y, mv.moving], [aId, spawn.x, spawn.y, false], '맵 밖 → spawn 으로');
  assert.deepEqual(log[1][1], { id: aId, zone: null });
  const d = await client();
  const ackD = await joinRoom(d, big.id, 'd');
  assert.ok(ackD.ok);
  const seen = ackD.players.find((p) => p.id === aId)!;
  assert.deepEqual([seen.x, seen.y, seen.zone], [spawn.x, spawn.y, null], '새 입장자도 정리된 좌표를 받음');
  console.log('✓ 맵 축소 후 좌표 clamp / spawn 이동 / 구역 초기화');

  // ── 연속 이동: 간격 안의 마지막(멈춤) 패킷도 도착 ──
  const moves = record(c, ['player:moved']);
  a.emit('player:move', { x: 50, y: 50, dir: 'left', moving: true });
  await sleep(5);
  a.emit('player:move', { x: 55, y: 50, dir: 'left', moving: true });
  a.emit('player:move', { x: 60, y: 60, dir: 'left', moving: false });
  await sleep(200);
  const last = moves.at(-1)?.[1] as Moved | undefined;
  assert.deepEqual([last?.x, last?.y, last?.moving], [60, 60, false], '보류된 마지막 이동이 방송됨');
  assert.ok(moves.length <= 2, '간격 안의 중간 이동은 합쳐짐');
  console.log('✓ 이동 빈도 제한 trailing (멈춤 패킷 유실 없음)');

  // ── 구역: 바뀔 때만 방송 ──
  const zones = record(c, ['player:zone']);
  for (const z of ['desk', 'desk', 'desk', null, null] as const) a.emit('player:zone', z);
  await sleep(200);
  assert.deepEqual(zones.map(([, p]) => (p as { zone: unknown }).zone), ['desk', null], '같은 구역 반복은 방송 안 함');
  console.log('✓ player:zone 중복 미방송');

  // ── 입장 빈도 제한 (소켓당 1초) ──
  const e = await client();
  assert.ok((await joinRoom(e, big.id, 'e')).ok);
  const again = await joinRoom(e, big.id, 'e');
  assert.deepEqual(again, { ok: false, error: '잠시 후 다시 시도해 주세요' });
  await sleep(1000);
  assert.ok((await joinRoom(e, big.id, 'e')).ok, '1초 뒤에는 다시 입장 가능');
  console.log('✓ room:join 1초 제한');

  // ── 이름·닉네임 제어문자 거부 ──
  assert.equal((await http('POST', '/api/maps', floorMap('‮이름', 10, 10))).status, 400);
  assert.equal((await http('POST', '/api/maps', floorMap(' '.repeat(38) + '공백', 10, 10))).status, 201, 'trim 후 길이로 검사');
  const f = await client();
  for (const nick of ['​', 'ab​c', 'a\u0007']) {
    const r = await joinRoom(f, big.id, nick);
    assert.ok(!r.ok && r.error.includes('쓸 수 없는'), `닉네임 ${JSON.stringify(nick)} 거부`);
  }
  console.log('✓ 이름·닉네임 제어문자 거부');

  // ── 맵 삭제: 접속자 전원 map:deleted, 이후 이동·구역 무시 ──
  const delA = once(a, 'map:deleted');
  const delC = once(c, 'map:deleted');
  assert.equal((await http('DELETE', `/api/maps/${big.id}`)).status, 204);
  assert.deepEqual(await delA, { mapId: big.id });
  assert.deepEqual(await delC, { mapId: big.id });
  const after = record(c, ['player:moved', 'player:zone', 'player:left']);
  a.emit('player:move', { x: 1e300, y: 1e300, dir: 'up', moving: true });
  a.emit('player:zone', 'meeting');
  await sleep(200);
  assert.deepEqual(after, [], '삭제 후 이동·구역은 방송되지 않음');
  const list = (await http<MapSummary[]>('GET', '/api/maps')).body;
  assert.ok(!list.some((m) => m.id === big.id));
  const other = list[0];
  assert.ok((await joinRoom(a, other.id, 'a')).ok, '삭제 후 다른 맵에는 입장 가능');
  assert.equal((await http<MapSummary[]>('GET', '/api/maps')).body.find((m) => m.id === other.id)?.online, 1, 'online 수 정리');
  console.log('✓ DELETE → map:deleted, 방 정리');
}

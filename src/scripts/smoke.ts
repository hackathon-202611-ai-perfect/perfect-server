// 스모크 테스트: 임시 dataFile 로 서버(:3101)를 띄워 REST CRUD + 소켓 2명(입장·이동·퇴장)을 확인하고,
// 실시간 회귀(smokeRealtime) · 맵 상한 · 재시작 후 데이터 유지 · 저장소(smokeStore) 검사까지 한 뒤 종료.
// 실행: cd server && npx tsx src/scripts/smoke.ts
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_APPEARANCE, type MapInput, type MapSummary, type OfficeMap } from '@office/shared';
import { createApp, type RunningApp } from '../app.ts';
import { MAX_MAPS } from '../constants.ts';
import { createKit, floorMap, once, sleep } from './smokeKit.ts';
import { runMeetingChecks } from './smokeMeeting.ts';
import { runRealtimeChecks } from './smokeRealtime.ts';
import { runStoreChecks } from './smokeStore.ts';

const PORT = Number(process.env.SMOKE_PORT ?? 3101);
const dir = mkdtempSync(join(tmpdir(), 'office-smoke-'));
const dataFile = join(dir, 'maps.json');
let app: RunningApp = await createApp({ port: PORT, dataFile });
const kit = createKit(`http://localhost:${PORT}`);
const { http, client, joinRoom } = kit;

async function run() {
  // ── REST ──
  const list0 = await http<MapSummary[]>('GET', '/api/maps');
  assert.equal(list0.status, 200);
  assert.equal(list0.body.length, 1, '시드 맵 1개');
  assert.equal(list0.body[0].name, '기본 오피스');
  console.log('✓ 시드 맵 생성');

  const tiles = new Array(100).fill('floor');
  tiles[55] = 'spawn';
  const input: MapInput = { name: '테스트 맵', width: 10, height: 10, tiles };
  const created = await http<OfficeMap>('POST', '/api/maps', input);
  assert.equal(created.status, 201);
  const id = created.body.id;
  assert.ok(id && created.body.createdAt);
  assert.equal((await http('POST', '/api/maps', { ...input, width: 5 })).status, 400);
  assert.equal((await http<OfficeMap>('GET', `/api/maps/${id}`)).body.name, '테스트 맵');
  const nf = await http<{ error: string }>('GET', '/api/maps/nope');
  assert.equal(nf.status, 404);
  assert.ok(nf.body.error);
  assert.equal((await http('PUT', '/api/maps/nope', input)).status, 404);
  assert.equal((await http('PUT', `/api/maps/${id}`, { ...input, tiles: [] })).status, 400);
  console.log('✓ REST 생성/조회/오류');

  // 회전: 책상만 저장되고, 회전 불가 타일 값은 0으로 정리, 잘못된 값은 400
  const rotTiles = [...tiles]; rotTiles[11] = 'desk'; rotTiles[12] = 'plant';
  const rots = new Array(100).fill(0); rots[11] = 2; rots[12] = 3;
  const rotated = await http<OfficeMap>('PUT', `/api/maps/${id}`, { ...input, tiles: rotTiles, rotations: rots });
  assert.equal(rotated.status, 200);
  assert.equal(rotated.body.rotations?.[11], 2);
  assert.equal(rotated.body.rotations?.[12], 0);
  assert.equal((await http('PUT', `/api/maps/${id}`, { ...input, rotations: [1] })).status, 400);
  assert.equal((await http('PUT', `/api/maps/${id}`, { ...input, rotations: new Array(100).fill(5) })).status, 400);
  const noRot = await http<OfficeMap>('PUT', `/api/maps/${id}`, input);
  assert.equal(noRot.body.rotations, undefined, '회전 없으면 필드 생략');
  console.log('✓ 타일 회전 저장/검증');

  // ── 소켓 ──
  const a = await client();
  const b = await client();
  const bad = await joinRoom(a, 'nope', '철수');
  assert.equal(bad.ok, false);
  const badNick = await joinRoom(a, id, '   ');
  assert.equal(badNick.ok, false);

  const ackA = await joinRoom(a, id, '  철수  ', { ...DEFAULT_APPEARANCE, skin: 'red', hairStyle: 'mohawk' });
  assert.ok(ackA.ok);
  assert.equal(ackA.self.nickname, '철수');
  assert.equal(ackA.self.appearance.skin, DEFAULT_APPEARANCE.skin, '잘못된 hex 는 기본값');
  assert.equal(ackA.self.appearance.hairStyle, 'mohawk', 'appearance.ts 허용 목록에 mohawk 포함');
  assert.deepEqual([ackA.self.x, ackA.self.y], [5 * 32 + 16, 6 * 32 - 4], '스폰 픽셀 좌표');
  assert.equal(ackA.players.length, 0);

  const joined = once(a, 'player:joined');
  const ackB = await joinRoom(b, id, '영희');
  assert.ok(ackB.ok);
  assert.equal(ackB.players.length, 1);
  assert.equal((await joined).nickname, '영희');
  console.log('✓ 입장 / player:joined');

  const summary = (await http<MapSummary[]>('GET', '/api/maps')).body.find((m) => m.id === id);
  assert.equal(summary?.online, 2);
  console.log('✓ MapSummary.online');

  const moved = once(a, 'player:moved');
  b.emit('player:move', { x: 99999, y: 40, dir: 'left', moving: true });
  const mv = await moved;
  assert.equal(mv.id, ackB.self.id);
  assert.equal(mv.x, 320, '맵 범위로 clamp');
  assert.equal(mv.dir, 'left');
  console.log('✓ player:moved (clamp)');

  const zoned = once(a, 'player:zone');
  b.emit('player:zone', 'meeting');
  assert.deepEqual(await zoned, { id: ackB.self.id, zone: 'meeting' });
  console.log('✓ player:zone');

  const updated = once(a, 'map:updated');
  assert.equal((await http('PUT', `/api/maps/${id}`, { ...input, name: '바뀐 맵' })).status, 200);
  assert.equal((await updated).name, '바뀐 맵');
  console.log('✓ map:updated');

  const left = once(a, 'player:left');
  b.emit('room:leave');
  assert.equal((await left).id, ackB.self.id);
  // 같은 소켓 재입장은 1초 간격 제한
  assert.deepEqual(await joinRoom(b, id, '영희'), { ok: false, error: '잠시 후 다시 시도해 주세요' });
  await sleep(1000);
  const left2 = once(a, 'player:left');
  const ackB2 = await joinRoom(b, id, '영희');
  assert.ok(ackB2.ok);
  b.disconnect();
  assert.equal((await left2).id, ackB2.self.id);
  console.log('✓ room:leave / disconnect → player:left');

  assert.equal((await http('DELETE', `/api/maps/${id}`)).status, 204);
  assert.equal((await http('GET', `/api/maps/${id}`)).status, 404);
  console.log('✓ DELETE');

  await runRealtimeChecks(kit);
  await runMeetingChecks(kit);

  // ── 맵 개수 상한 ──
  let count = (await http<MapSummary[]>('GET', '/api/maps')).body.length;
  while (count < MAX_MAPS) {
    assert.equal((await http('POST', '/api/maps', floorMap(`채움 ${count}`, 10, 10))).status, 201);
    count++;
  }
  const full = await http<{ error: string }>('POST', '/api/maps', floorMap('넘침', 10, 10));
  assert.equal(full.status, 409);
  assert.ok(full.body.error);
  console.log(`✓ 맵 상한 ${MAX_MAPS}개 → 409`);

  // ── 서버 재시작 후 데이터 유지 ──
  const before = (await http<MapSummary[]>('GET', '/api/maps')).body;
  const sample = (await http<OfficeMap>('GET', `/api/maps/${before[0].id}`)).body;
  kit.closeAll();
  await app.close();
  app = await createApp({ port: PORT, dataFile });
  const afterList = (await http<MapSummary[]>('GET', '/api/maps')).body;
  assert.deepEqual(afterList.map((m) => m.id), before.map((m) => m.id), '재시작 후 맵 목록 동일');
  assert.deepEqual((await http<OfficeMap>('GET', `/api/maps/${sample.id}`)).body, sample, '재시작 후 맵 내용 동일');
  console.log('✓ 재시작 후 데이터 유지');

  runStoreChecks(dir);
}

let failed = false;
try {
  await run();
  console.log('\n스모크 테스트 통과 ✅');
} catch (err) {
  failed = true;
  console.error('\n스모크 테스트 실패 ❌\n', err);
} finally {
  kit.closeAll();
  await app.close();
  rmSync(dir, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

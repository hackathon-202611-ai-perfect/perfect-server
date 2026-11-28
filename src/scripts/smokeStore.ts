// 스모크 테스트(저장소): 시드 조건, 손상 파일 백업·보존, 잘못된 항목 제외, persist→load 왕복.
// 소켓·HTTP 없이 MapStore 를 직접 만들어 확인합니다.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SEED_NAME } from '../constants.ts';
import { MapStore } from '../store/mapStore.ts';
import { floorMap } from './smokeKit.ts';

/** dir 안에서 prefix 로 시작하는 백업 파일 목록 */
const backups = (dir: string, name: string, tag: string) => readdirSync(dir).filter((f) => f.startsWith(`${name}.${tag}-`));

export function runStoreChecks(dir: string) {
  // 파일 없음 → 시드, 저장 형식은 들여쓰기 없음, 다시 읽으면 그대로
  const file = join(dir, 'roundtrip.json');
  const s1 = new MapStore(file);
  assert.equal(s1.size, 1);
  assert.equal(s1.list()[0].name, SEED_NAME);
  const input = floorMap('왕복', 10, 10);
  input.tiles[11] = 'desk';
  input.rotations = new Array(100).fill(0);
  input.rotations[11] = 3;
  const made = s1.create(input);
  assert.ok(!readFileSync(file, 'utf8').includes('\n'), 'maps.json 은 들여쓰기 없이 저장');
  const s2 = new MapStore(file);
  assert.equal(s2.size, 2, '재시작 후 시드를 다시 만들지 않음');
  assert.deepEqual(s2.get(made.id), made, 'persist → load 왕복');
  console.log('✓ 저장소: 시드 / persist→load 왕복');

  // 비어 있는 정상 파일('' 또는 []) → 시드
  for (const [name, content] of [['empty.json', ''], ['emptyarr.json', '[]']]) {
    writeFileSync(join(dir, name), content);
    assert.equal(new MapStore(join(dir, name)).list()[0]?.name, SEED_NAME, `${name}: 시드 생성`);
  }

  // 손상 파일 → .corrupt-* 로 옮겨 원본 보존, 시드 없음, 이후 저장해도 백업은 그대로
  for (const [name, content] of [['corrupt.json', '[{"id":"keep1","name":"x",'], ['notarray.json', '{"id":"x"}']]) {
    const f = join(dir, name);
    writeFileSync(f, content);
    const s = new MapStore(f);
    assert.equal(s.size, 0, `${name}: 손상 파일이면 빈 저장소, 시드 없음`);
    assert.ok(!existsSync(f), `${name}: 원본 자리는 비움`);
    const [bak] = backups(dir, name, 'corrupt');
    assert.ok(bak, `${name}: .corrupt-* 백업 생성`);
    s.create(floorMap('새 맵', 10, 10));
    assert.equal(readFileSync(join(dir, bak), 'utf8'), content, `${name}: 백업 내용 보존`);
  }
  console.log('✓ 저장소: 손상 파일 백업·보존');

  // 잘못된 항목은 빼고 원본은 .invalid-* 로 복사
  const now = new Date().toISOString();
  const good = { id: 'good1', ...floorMap('정상', 10, 10), createdAt: now, updatedAt: now };
  const mixed = JSON.stringify([
    good,
    { id: 'bad1', name: 'x' }, // tiles 없음
    { ...good, id: 'bad2', name: '‮이름' }, // 제어 문자
    { ...good, id: 'bad3', updatedAt: undefined },
    null,
  ]);
  const mf = join(dir, 'mixed.json');
  writeFileSync(mf, mixed);
  const sm = new MapStore(mf);
  assert.deepEqual(sm.list().map((m) => m.id), ['good1'], '정상 항목만 로드, 시드 없음');
  const [inv] = backups(dir, 'mixed.json', 'invalid');
  assert.ok(inv && readFileSync(join(dir, inv), 'utf8') === mixed, '.invalid-* 에 원본 복사');

  writeFileSync(join(dir, 'allbad.json'), JSON.stringify([{ id: 'bad1' }]));
  assert.equal(new MapStore(join(dir, 'allbad.json')).size, 0, '전부 잘못된 항목이면 시드를 만들지 않음');
  console.log('✓ 저장소: 잘못된 항목 제외');
}

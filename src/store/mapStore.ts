// 맵 저장소: JSON 파일(maps.json) 기반. 시작 시 로드, 변경 시 tmp 파일에 쓴 뒤 rename(원자적).
// 손상된 파일은 덮어쓰지 않고 `.corrupt-<시각>` 으로 옮기고, 형식이 잘못된 항목은 빼고 원본을 `.invalid-<시각>` 으로 복사해 둡니다.
import { randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { ROTATABLE_TILES, validateMapInput, type MapInput, type OfficeMap } from '@office/shared';
import { MAP_ID_LENGTH } from '../constants.ts';
import { createDefaultOffice } from '../seed/defaultOffice.ts';

/** load 결과: 파일 없음 / 비어 있는 정상 파일(빈 내용 또는 []) / 항목 있음 / 손상(옮겨 둠) */
type LoadResult = 'missing' | 'empty' | 'loaded' | 'corrupt';

export class MapStore {
  private maps = new Map<string, OfficeMap>();

  constructor(private readonly file: string) {
    const result = this.load();
    // 시드는 파일이 없거나 비어 있는 정상 파일일 때만. 손상·전부 무효인 파일 위에는 만들지 않음
    if (result === 'missing' || result === 'empty') this.create(createDefaultOffice());
  }

  get size(): number {
    return this.maps.size;
  }

  list(): OfficeMap[] {
    return [...this.maps.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  get(id: string): OfficeMap | undefined {
    return this.maps.get(id);
  }

  create(input: MapInput): OfficeMap {
    const now = new Date().toISOString();
    const map: OfficeMap = { id: this.newId(), ...pickInput(input), createdAt: now, updatedAt: now };
    this.maps.set(map.id, map);
    this.persist();
    return map;
  }

  update(id: string, input: MapInput): OfficeMap | undefined {
    const prev = this.maps.get(id);
    if (!prev) return undefined;
    // 내용은 통째로 교체 (이전 rotations 등이 남지 않게). id·createdAt 만 유지
    const map: OfficeMap = { id: prev.id, createdAt: prev.createdAt, ...pickInput(input), updatedAt: new Date().toISOString() };
    this.maps.set(id, map);
    this.persist();
    return map;
  }

  delete(id: string): boolean {
    const removed = this.maps.delete(id);
    if (removed) this.persist();
    return removed;
  }

  private newId(): string {
    let id: string;
    do id = randomBytes(MAP_ID_LENGTH).toString('base64url').slice(0, MAP_ID_LENGTH);
    while (this.maps.has(id));
    return id;
  }

  private load(): LoadResult {
    if (!existsSync(this.file)) return 'missing';
    // 읽기 자체가 실패(권한 등)하면 덮어쓰지 않도록 예외를 그대로 올려 시작을 멈춤
    const raw = readFileSync(this.file, 'utf8');
    if (!raw.trim()) return 'empty';
    let list: unknown;
    try {
      list = JSON.parse(raw);
    } catch (err) {
      this.setAside('corrupt', `JSON 파싱 실패: ${(err as Error).message}`);
      return 'corrupt';
    }
    if (!Array.isArray(list)) {
      this.setAside('corrupt', '최상위 값이 배열이 아님');
      return 'corrupt';
    }
    let rejected = 0;
    list.forEach((m, i) => {
      const why = storedMapError(m);
      if (why) {
        rejected++;
        console.warn(`[mapStore] ${i}번째 항목을 건너뜁니다: ${why}`);
      } else {
        const ok = m as OfficeMap;
        this.maps.set(ok.id, { id: ok.id, ...pickInput(ok), createdAt: ok.createdAt, updatedAt: ok.updatedAt });
      }
    });
    // 다음 저장에서 빠진 항목이 사라지므로 원본을 복사해 둠
    if (rejected) this.backup('invalid', `잘못된 항목 ${rejected}개`);
    return list.length === 0 ? 'empty' : 'loaded';
  }

  /** 손상 파일을 옮겨 둠 (원본 보존, 이후 저장이 덮어쓰지 않게) */
  private setAside(tag: string, reason: string) {
    const dest = `${this.file}.${tag}-${stamp()}`;
    renameSync(this.file, dest);
    console.warn(`[mapStore] maps.json 을 읽을 수 없어(${reason}) ${dest} 로 옮기고 빈 저장소로 시작합니다`);
  }

  private backup(tag: string, reason: string) {
    const dest = `${this.file}.${tag}-${stamp()}`;
    copyFileSync(this.file, dest);
    console.warn(`[mapStore] ${reason} — 원본을 ${dest} 에 복사해 두었습니다`);
  }

  private persist() {
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify([...this.maps.values()]));
    renameSync(tmp, this.file);
  }
}

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

/** 파일에서 읽은 항목 검증. 문제 없으면 null */
function storedMapError(m: unknown): string | null {
  if (!m || typeof m !== 'object') return '객체가 아닙니다';
  const o = m as Partial<OfficeMap>;
  if (typeof o.id !== 'string' || !o.id) return 'id 가 없습니다';
  if (typeof o.createdAt !== 'string' || typeof o.updatedAt !== 'string') return `${o.id}: createdAt/updatedAt 이 없습니다`;
  const error = validateMapInput(m);
  return error ? `${o.id}: ${error}` : null;
}

/** 입력에서 허용된 필드만 골라 냅니다 (이름은 trim) */
function pickInput(m: MapInput): MapInput {
  const input: MapInput = { name: m.name.trim(), width: m.width, height: m.height, tiles: [...m.tiles] };
  // 회전 불가 타일의 값은 0으로 정리. 회전이 하나도 없으면 필드를 생략
  if (m.rotations?.some((r, i) => r !== 0 && ROTATABLE_TILES.has(m.tiles[i]))) {
    input.rotations = m.rotations.map((r, i) => (ROTATABLE_TILES.has(m.tiles[i]) ? r : 0));
  }
  return input;
}

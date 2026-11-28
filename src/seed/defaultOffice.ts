// 맵이 하나도 없을 때 만드는 "기본 오피스" 시드 맵을 코드로 생성합니다.
// 외벽 · 왼쪽 위 회의실(문 포함) · 책상 8개 · 화분 · 가운데 스폰.
import type { MapInput, TileKind } from '@office/shared';
import { SEED_HEIGHT, SEED_NAME, SEED_WIDTH } from '../constants.ts';

export function createDefaultOffice(): MapInput {
  const width = SEED_WIDTH;
  const height = SEED_HEIGHT;
  const tiles: TileKind[] = new Array(width * height).fill('floor');
  const set = (x: number, y: number, k: TileKind) => {
    if (x >= 0 && y >= 0 && x < width && y < height) tiles[y * width + x] = k;
  };

  // 외벽
  for (let x = 0; x < width; x++) {
    set(x, 0, 'wall');
    set(x, height - 1, 'wall');
  }
  for (let y = 0; y < height; y++) {
    set(0, y, 'wall');
    set(width - 1, y, 'wall');
  }

  // 왼쪽 위 회의실: 내부 x 1..8, y 1..6 / 벽 x=9, y=7 / 문 (5,7)
  const roomRight = 9;
  const roomBottom = 7;
  for (let y = 1; y < roomBottom; y++) for (let x = 1; x < roomRight; x++) set(x, y, 'meeting');
  for (let y = 1; y <= roomBottom; y++) set(roomRight, y, 'wall');
  for (let x = 1; x <= roomRight; x++) set(x, roomBottom, 'wall');
  set(5, roomBottom, 'floor'); // 문
  set(1, 1, 'plant'); // 회의실 구석 화분

  // 책상 6개 (오른쪽 영역, 2행 x 3열). 책상 주변 칸은 바닥으로 남겨 자리 구역 확보
  const deskXs = [14, 18, 22];
  const deskYs = [3, 12];
  for (const y of deskYs) for (const x of deskXs) set(x, y, 'desk');
  // 왼쪽 아래 책상 2개 추가 (총 8개)
  set(4, 12, 'desk');
  set(8, 12, 'desk');

  // 화분
  set(width - 2, 1, 'plant');
  set(width - 2, height - 2, 'plant');
  set(1, height - 2, 'plant');
  set(12, 1, 'plant');

  // 가운데 스폰
  const cy = Math.floor(height / 2) - 1;
  for (const x of [14, 15, 16]) set(x, cy, 'spawn');

  return { name: SEED_NAME, width, height, tiles };
}

// 맵 위 플레이어 위치 계산: 스폰 지점 고르기, 맵 범위 clamp, 발 셀이 막혔는지 판정.
import { TILE_SIZE, isSolid, tileAt, type OfficeMap } from '@office/shared';
import { SPAWN_FOOT_OFFSET } from '../constants.ts';

export const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** 좌표를 맵 픽셀 범위 [0, 크기] 로 자름 */
export function clampToMap(map: OfficeMap, x: number, y: number): { x: number; y: number } {
  return { x: clamp(x, 0, map.width * TILE_SIZE), y: clamp(y, 0, map.height * TILE_SIZE) };
}

/** 발 위치(발 바로 위 픽셀)가 속한 셀이 막혔거나 맵 밖인지 */
export function footBlocked(map: OfficeMap, x: number, y: number): boolean {
  return isSolid(tileAt(map, Math.floor(x / TILE_SIZE), Math.floor((y - 0.01) / TILE_SIZE)));
}

/** 스폰 셀 중 랜덤(없으면 첫 걸을 수 있는 셀). 픽셀 = 셀 중앙 x, 셀 하단-4 y */
export function pickSpawn(map: OfficeMap): { x: number; y: number } {
  const spawns: number[] = [];
  let firstWalkable = -1;
  map.tiles.forEach((t, i) => {
    if (t === 'spawn') spawns.push(i);
    else if (firstWalkable < 0 && !isSolid(t)) firstWalkable = i;
  });
  const idx = spawns.length ? spawns[Math.floor(Math.random() * spawns.length)] : Math.max(0, firstWalkable);
  const cx = idx % map.width;
  const cy = Math.floor(idx / map.width);
  return { x: cx * TILE_SIZE + TILE_SIZE / 2, y: (cy + 1) * TILE_SIZE - SPAWN_FOOT_OFFSET };
}

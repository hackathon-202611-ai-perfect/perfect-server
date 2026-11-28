// 소켓 입력 검증: 닉네임 · 외형(appearance) · 이동 페이로드 · 구역 값.
// 외형의 잘못된 필드는 DEFAULT_APPEARANCE 값으로 대체합니다.
import {
  DEFAULT_APPEARANCE,
  INVISIBLE_CHARS,
  NICKNAME_MAX,
  type Appearance,
  type Direction,
  type EyeAccessory,
  type HairStyle,
  type HeadAccessory,
  type MovePayload,
  type NeckAccessory,
  type ZoneKind,
} from '@office/shared';

const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const HAIR_STYLES: readonly HairStyle[] = ['short', 'long', 'bob', 'spiky', 'bald', 'twintail', 'afro', 'mohawk'];
const EYE_ACCESSORIES: readonly EyeAccessory[] = ['none', 'glasses', 'sunglasses', 'monocle', 'sparkling_eyes'];
const HEAD_ACCESSORIES: readonly HeadAccessory[] = ['none', 'headset', 'cap', 'crown', 'bunny', 'halo', 'devil'];
const NECK_ACCESSORIES: readonly NeckAccessory[] = ['none', 'necklace', 'diamond_necklace', 'gold_necklace'];
const DIRECTIONS: readonly Direction[] = ['down', 'left', 'right', 'up'];

const hexOr = (v: unknown, fallback: string) => (typeof v === 'string' && HEX_RE.test(v) ? v : fallback);
const oneOf = <T extends string>(v: unknown, list: readonly T[], fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;

export function sanitizeAppearance(input: unknown): Appearance {
  const a = (input && typeof input === 'object' ? input : {}) as Partial<Record<keyof Appearance, unknown>>;
  const d = DEFAULT_APPEARANCE;
  return {
    skin: hexOr(a.skin, d.skin),
    hairStyle: oneOf(a.hairStyle, HAIR_STYLES, d.hairStyle),
    hairColor: hexOr(a.hairColor, d.hairColor),
    top: hexOr(a.top, d.top),
    bottom: hexOr(a.bottom, d.bottom),
    eyeAccessory: oneOf(a.eyeAccessory, EYE_ACCESSORIES, d.eyeAccessory),
    headAccessory: oneOf(a.headAccessory, HEAD_ACCESSORIES, d.headAccessory),
    neckAccessory: oneOf(a.neckAccessory, NECK_ACCESSORIES, d.neckAccessory),
    shoeColor: hexOr(a.shoeColor, d.shoeColor ?? '#2a2433'),
  };
}

/** 닉네임을 trim 하고 1~NICKNAME_MAX 자(코드포인트)인지, 제어·서식 문자가 없는지 확인 */
export function checkNickname(input: unknown): { ok: true; nickname: string } | { ok: false; error: string } {
  const n = typeof input === 'string' ? input.trim() : '';
  const len = [...n].length;
  if (len < 1 || len > NICKNAME_MAX) return { ok: false, error: `닉네임은 1~${NICKNAME_MAX}자여야 합니다` };
  if (INVISIBLE_CHARS.test(n)) return { ok: false, error: '닉네임에 쓸 수 없는 문자가 있습니다' };
  return { ok: true, nickname: n };
}

/** 이동 페이로드 검증. 잘못되면 null */
export function parseMove(input: unknown): MovePayload | null {
  const p = input as Partial<MovePayload> | null;
  if (!p || typeof p !== 'object') return null;
  if (typeof p.x !== 'number' || typeof p.y !== 'number' || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
  if (!DIRECTIONS.includes(p.dir as Direction)) return null;
  return { x: p.x, y: p.y, dir: p.dir as Direction, moving: p.moving === true };
}

/** 구역 값 검증. 허용: 'meeting' | 'desk' | 'restroom' | null. 잘못되면 undefined */
export function parseZone(input: unknown): ZoneKind | undefined {
  return input === 'meeting' || input === 'desk' || input === 'restroom' || input === null ? input : undefined;
}

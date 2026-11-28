// 서버 전역 상수 모음. 매직 넘버는 여기에 둡니다.

/** 기본 포트 (env PORT 가 없을 때) */
export const DEFAULT_PORT = 3001;

/** JSON 요청 본문 최대 크기 */
export const JSON_BODY_LIMIT = '2mb';

/** 맵 id 길이 (base64url 문자 수) */
export const MAP_ID_LENGTH = 8;

/** player:move 최소 간격(ms). 이보다 잦은 이동은 무시 (~30Hz) */
export const MOVE_MIN_INTERVAL_MS = 1000 / 30;

/** 스폰 시 발 위치: 셀 하단에서 위로 몇 픽셀 */
export const SPAWN_FOOT_OFFSET = 4;

/** 기본 오피스 시드 크기 */
export const SEED_WIDTH = 30;
export const SEED_HEIGHT = 20;
export const SEED_NAME = '기본 오피스';

/** 저장할 수 있는 맵 최대 개수. 넘으면 POST 409 */
export const MAX_MAPS = 200;

/** room:join 최소 간격(ms, 소켓당 · 성공한 입장 기준). 이보다 잦으면 거절 */
export const JOIN_MIN_INTERVAL_MS = 1000;

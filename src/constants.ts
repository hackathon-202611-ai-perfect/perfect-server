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

/** 채팅 메시지 최대 길이 (코드포인트, 앞뒤 공백 제거 후) */
export const CHAT_MAX_LENGTH = 500;

/** 채팅 빈도 제한: 소켓당 CHAT_RATE_LIMIT_WINDOW_MS 동안 최대 CHAT_RATE_LIMIT_COUNT 개. 초과분은 무시 */
export const CHAT_RATE_LIMIT_COUNT = 5;
export const CHAT_RATE_LIMIT_WINDOW_MS = 1000;

/** room:join 응답에 담는 최근 메시지 수 · REST 조회 기본 개수 */
export const CHAT_RECENT_COUNT = 50;

/** GET /api/maps/:id/messages 의 limit 최댓값 */
export const CHAT_HISTORY_MAX_LIMIT = 100;

/** LiveKit 토큰 유효 시간(초). 회의 세션 최대 길이 */
export const MEETING_TOKEN_TTL_S = 600; // 10분

/** meeting:token 빈도 제한: 소켓당 최소 간격(ms). 이보다 잦으면 무시 */
export const MEETING_TOKEN_RATE_LIMIT_MS = 1000;

/** 데일리 리포트 LLM 모델 */
export const REPORT_MODEL = 'claude-opus-5-5';

/** 데일리 리포트 LLM 타임아웃(ms) */
export const REPORT_TIMEOUT_MS = 20_000;

/** 데일리 리포트 재생성 쿨다운(ms) */
export const REPORT_REGENERATE_COOLDOWN_MS = 60_000;

/** 데일리 리포트 이력 조회 최대 일수 */
export const REPORT_HISTORY_MAX_DAYS = 31;

/** 기여도 요약 조회 최대 일수 */
export const CONTRIBUTION_MAX_DAYS = 90;

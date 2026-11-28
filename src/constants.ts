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

// ── 업무 부하(Workload) 관련 상수 ─────────────────────────────

/** 부하 점수 가중치 */
export const WORKLOAD_WEIGHT_OPEN = 1;
export const WORKLOAD_WEIGHT_DUE_TODAY = 3;
export const WORKLOAD_WEIGHT_DUE_TOMORROW = 2;
export const WORKLOAD_WEIGHT_OVERDUE = 3;
export const WORKLOAD_WEIGHT_HIGH_PRIORITY = 1;

/** 부하 등급 경계값 (이하면 해당 등급) */
export const WORKLOAD_LEVEL_FREE_MAX = 2;
export const WORKLOAD_LEVEL_NORMAL_MAX = 6;

/** dueToday 이 이상이면 점수와 무관하게 overloaded */
export const WORKLOAD_DUE_TODAY_OVERLOAD = 3;

/** presence: 마지막 이벤트가 이 시간(ms) 이상 지나면 unknown */
export const PRESENCE_STALE_MS = 30 * 60 * 1000; // 30분

/** GET /api/workload, GET /api/members 추천 API 모델 */
export const WORKLOAD_MODEL = 'claude-opus-5-5';

/** workload/recommend LLM 타임아웃(ms) */
export const WORKLOAD_ADVISOR_TIMEOUT_MS = 8000;

/** workload/recommend 메모리 캐시 TTL(ms) */
export const WORKLOAD_CACHE_TTL_MS = 30 * 1000;

/** workload/recommend 멤버당 분당 최대 요청 수 */
export const WORKLOAD_RATE_LIMIT_PER_MIN = 20;

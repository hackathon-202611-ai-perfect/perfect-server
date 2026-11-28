# 작업: server (이름: server)
담당 파일: `server/src/**` 만.

1. `server/src/index.ts` — Express + Socket.io(타입: `ClientToServerEvents`, `ServerToClientEvents`), 포트 `process.env.PORT ?? 3001`, cors, json body 2mb.
2. REST (`shared` 주석의 계약 그대로): 맵 CRUD. `validateMapInput` 사용. id는 짧은 랜덤 문자열(crypto). 404/400은 `{error}` 한국어.
   `MapSummary.online` 은 해당 맵 접속자 수.
3. 저장: `server/data/maps.json` 파일(시작 시 로드, 변경 시 원자적 쓰기: tmp 후 rename). 디렉터리 없으면 생성.
4. 시드: 맵이 하나도 없으면 "기본 오피스" (30x20) 생성 — 외벽, 왼쪽 위 회의실(벽+문, 내부 meeting), 책상 6개 이상(각 책상 옆 바닥 확보), 화분 몇 개, 가운데 spawn 2~3개. 코드로 생성 (`server/src/seed/defaultOffice.ts`).
5. 실시간: Socket.io room = mapId.
   - `room:join`: 맵 없으면 ack `{ok:false,error}`. 닉네임 trim, 1~NICKNAME_MAX자 검증, appearance 필드 검증(hex 형식, enum) — 잘못되면 DEFAULT_APPEARANCE 값으로 대체.
     spawn 셀 중 랜덤(없으면 첫 걸을 수 있는 셀), 픽셀 좌표 = 셀 중앙 x, 셀 하단-4 y(TILE_SIZE 기준). ack로 self/players(본인 제외)/map. 다른 사람에게 `player:joined`.
     이미 다른 방에 있던 소켓이면 먼저 나가게 처리.
   - `player:move`: 숫자 검증, 맵 픽셀 범위로 clamp, 상태 갱신 후 같은 방에 `player:moved` (보낸 사람 제외). 과도한 빈도(>30Hz)는 무시.
   - `player:zone`: 'meeting'|'desk'|null 만 허용, 방송.
   - `room:leave` / disconnect: 제거 후 `player:left`.
   - PUT 으로 맵이 바뀌면 해당 방에 `map:updated`.
6. 검증 스크립트 `server/src/scripts/smoke.ts`: 다른 포트(예 3101)로 서버를 띄우고 REST CRUD + 소켓 클라이언트 2개(join, move 수신, leave 수신)를 확인하고 종료. `socket.io-client` 는 루트 node_modules에 있음. `npx tsx src/scripts/smoke.ts` 로 실행해 통과시키세요.
   서버 코드를 `createApp({port, dataFile})` 처럼 함수로 만들어 smoke에서 임시 dataFile로 재사용하세요.

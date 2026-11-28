# server 보고서

## 만든 파일 (모두 `server/` 아래)
- `src/index.ts`: 엔트리. `PORT`(기본 3001)와 `DATA_FILE`(기본 `server/data/maps.json`)을 읽습니다.
- `src/app.ts`: `createApp({port, dataFile})` 이 `{port, store, io, close()}` 를 돌려줍니다. cors, json 2mb, `/api/health` 를 붙이고, `/api` 아래 없는 경로와 JSON 파싱 오류는 `{error}` 로 응답합니다.
- `src/constants.ts`
- `src/routes/maps.ts`: REST CRUD (계약 그대로)
- `src/realtime/rooms.ts`: 소켓 이벤트를 처리하고 `onlineCount` / `broadcastMapUpdate` 를 제공합니다.
- `src/store/mapStore.ts`: JSON 파일에 tmp→rename 으로 원자적으로 저장합니다. id 는 crypto 로 만든 base64url 8자입니다.
- `src/seed/defaultOffice.ts`: 기본 오피스 30x20. 회의실(문 (5,7)), 책상 8개, 화분 5개, spawn 3칸.
- `src/validation/appearance.ts`: 닉네임, 외형(hex `#rrggbb`, enum), 이동, 구역 값을 검증합니다.
- `src/scripts/smoke.ts`: 스모크 테스트
- `README.md`

## 동작 요약
명세 1~6을 모두 구현했습니다. 정해지지 않았던 부분은 이렇게 정했습니다.
- 닉네임이 잘못되면 입장을 거부합니다. `{ok:false, error:'닉네임은 1~12자여야 합니다'}` 로 응답합니다.
- `player:move` 30Hz 제한은 소켓별 마지막으로 받아들인 시각으로 계산합니다. 간격이 33ms보다 짧으면 버립니다.
- clamp 범위는 `[0, width*TILE_SIZE] × [0, height*TILE_SIZE]` 입니다. 충돌 검사는 서버에서 하지 않습니다(클라 책임).
- `GET /api/maps` 는 최근에 수정한 맵부터 정렬합니다.
- `DELETE` 는 없는 id 여도 204를 돌려줍니다(멱등). 그 방에 접속해 있던 사람은 강제로 내보내지 않습니다.
- PUT 으로 맵이 바뀌어도 접속자 위치는 다시 계산하지 않습니다. 클라가 `map:updated` 를 받아 처리해야 합니다.

## 확인한 방법
- `cd server && npx tsc --noEmit`: 통과
- `cd server && npx tsx src/scripts/smoke.ts`: 전부 통과했습니다. 확인 항목:
  - 시드 생성
  - REST 201/200/400/404/204
  - 소켓: 없는 맵이나 빈 닉네임 거부, 외형 대체, 스폰 좌표, `player:joined`, `online`=2, `player:moved`(clamp), `player:zone`, `map:updated`, `room:leave`/disconnect 후 `player:left`
- 실제 엔트리를 :3102 에 임시 DATA_FILE 로 띄워서 시드 생성, 파일 저장, 잘못된 JSON 에 400 `{error}` 응답을 확인하고 종료했습니다. 3001 포트는 쓰지 않았습니다.

## 남은 문제 / 요청
- 계약 변경 요청: 없음
- `server/package.json` 에 `"smoke": "tsx src/scripts/smoke.ts"` 스크립트를 추가하면 좋겠습니다. 담당 범위(`server/src/**`) 밖이라 직접 추가하지 않았습니다.
- tsx 실행 시 Node 의 `module.register()` DeprecationWarning 이 나옵니다. 동작에는 영향이 없습니다.

## README에 들어갈 내용
`server/README.md` 를 직접 작성했습니다(구조 트리와 핵심 동작 9줄). 요약은 아래와 같습니다.

```
server/src
├── index.ts / app.ts        # 엔트리 / createApp 조립
├── constants.ts
├── routes/maps.ts           # /api/maps CRUD
├── realtime/rooms.ts        # room = mapId, join/move/zone/leave
├── store/mapStore.ts        # maps.json 원자적 저장
├── seed/defaultOffice.ts    # 기본 오피스 시드
├── validation/appearance.ts # 입력 검증
└── scripts/smoke.ts         # 통합 스모크 테스트
```
- 맵은 메모리에 두고 변경할 때마다 `maps.json` 에 tmp→rename 으로 저장합니다. 맵이 하나도 없으면 "기본 오피스"를 자동으로 만듭니다.
- Socket.io 방 이름은 mapId 입니다. 입장할 때 spawn 셀 중 하나를 랜덤으로 골라 픽셀 좌표를 정하고, ack 로 본인 상태, 다른 사람 목록, 맵을 보냅니다.
- 이동은 검증과 clamp 를 거치고, 30Hz를 넘으면 무시한 뒤 같은 방에 방송합니다. 구역 변경과 퇴장도 방송합니다.
- PUT 으로 맵을 저장하면 그 방에 `map:updated` 를 푸시합니다. `MapSummary.online` 은 그 맵의 접속자 수입니다.

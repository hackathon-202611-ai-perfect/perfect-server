# @office/server

> **AI 업무 메타버스 오피스** — 감시 대신 AI 완료 인증. 리더의 지시를 AI가 체크리스트로 쪼개고, 메신저 캐릭터가 팀원 책상까지 전달하는 2D 오피스 (해커톤 프로젝트)

## 전체 구성 (저장소 3개)

이 프로젝트는 저장소 3개로 나뉘어 있습니다. **같은 부모 폴더 아래에 `shared` `server` `client` 라는 폴더 이름으로** 나란히 받아야 합니다. server·client가 `../shared` 를 참조하기 때문입니다.

```bash
mkdir hackathon && cd hackathon
git clone <office-shared 저장소 주소> shared
git clone <office-server 저장소 주소> server
git clone <office-client 저장소 주소> client
```

```
hackathon/
├─ shared/   인터페이스 계약 (@office/shared) — 실행 없음
├─ server/   Express + Socket.io   http://localhost:3001
└─ client/   React + Phaser        http://localhost:5173
```

실행 (터미널 2개):
```bash
cd server && npm install && npm run dev
cd client && npm install && npm run dev
```
브라우저에서 http://localhost:5173 → 기본 오피스 [입장] → 닉네임·아바타 고르고 입장.

shared(계약)가 바뀌면 `cd shared && git pull` 후 server·client에서 `npm install` 을 다시 실행합니다.

AI 업무 메타버스 오피스의 Express + Socket.io 서버입니다. 맵 CRUD(REST)와 맵 방 안의 실시간 이동(Socket.io)을 담당합니다.
인터페이스 계약은 `shared/src/index.ts` 에 있습니다.

## 실행

```bash
# server 폴더 안에서
npm install
npm run dev          # tsx watch, http://localhost:3001
npm start            # watch 없이 실행
npm run smoke        # 스모크 테스트 (:3101, 임시 데이터 파일)
npm run typecheck
```

환경변수: `PORT` (기본 3001), `DATA_FILE` (기본 `server/data/maps.json`).
`.env.example` 을 `.env` 로 복사하면 자동으로 읽습니다. `../shared` 를 `file:` 의존성으로 참조합니다.

## 로컬 LiveKit (회의실 화상)

```bash
# Docker Compose로 개발용 LiveKit 서버 띄우기 (--dev 모드: devkey/secret 고정)
docker compose up livekit

# 서버를 LiveKit와 함께 실행
cp .env.example .env   # LIVEKIT_URL=ws://localhost:7880, API_KEY=devkey, SECRET=secret 포함
npm run dev
```

LiveKit 환경변수 세 개(`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`) 중 하나라도 없으면 회의 기능이 비활성 상태가 됩니다. 맵·채팅 기능은 그대로 동작합니다.

## 구조

```
server/src
├── index.ts                 # 엔트리: PORT/DATA_FILE 읽고 createApp 실행
├── app.ts                   # createApp({port, dataFile}): Express + Socket.io 조립
├── constants.ts             # 포트, 본문 크기, 이동 빈도 제한 등 상수
├── routes/maps.ts           # /api/maps CRUD
├── realtime/rooms.ts        # 소켓 방(room = mapId) 입장/이동/구역/퇴장, 맵 갱신·삭제 반영
├── realtime/placement.ts    # 스폰 선택 · 맵 범위 clamp · 발 셀 막힘 판정
├── store/mapStore.ts        # maps.json 로드(검증·손상 파일 보존)/원자적 저장, id 생성
├── seed/defaultOffice.ts    # "기본 오피스" 30x20 시드 맵 생성
├── validation/appearance.ts # 닉네임·외형·이동·구역 입력 검증
├── scripts/smoke.ts         # 통합 스모크 테스트 (REST + 소켓 + 아래 회귀 검사 실행)
├── scripts/smokeRealtime.ts # 실시간 회귀: 맵 축소·삭제, trailing 이동, 구역 중복, 입장 제한, 제어문자
├── scripts/smokeStore.ts    # 저장소 회귀: 시드 조건, 손상 파일 백업, 잘못된 항목 제외, 왕복
└── scripts/smokeKit.ts      # 스모크 테스트 공용 도구
```

## 핵심 동작

- **저장**: 시작할 때 `maps.json` 을 메모리로 읽어 옵니다. 변경할 때마다 `*.tmp` 파일에 쓴 뒤 `rename` 해서 원자적으로 저장합니다(들여쓰기 없는 JSON). 디렉터리가 없으면 만듭니다.
- **손상 파일**: JSON 이 깨졌거나 배열이 아니면 원본을 `maps.json.corrupt-<시각>` 으로 옮기고 경고를 남긴 뒤 빈 저장소로 시작합니다(덮어쓰지 않음). 항목마다 `validateMapInput` + `id`/`createdAt`/`updatedAt` 을 검사해서 잘못된 항목은 로그를 남기고 뺍니다. 이때 원본은 `maps.json.invalid-<시각>` 으로 복사해 둡니다. 파일을 읽을 수 없으면(권한 등) 시작을 멈춥니다.
- **시드**: 파일이 없거나 비어 있는 정상 파일(빈 내용 또는 `[]`)일 때만 "기본 오피스"를 코드로 만듭니다. 외벽, 왼쪽 위 회의실(문 1개), 책상 8개, 화분, 가운데 spawn 3칸이 들어갑니다.
- **REST**: 모든 입력은 `validateMapInput` 으로 검증합니다(이름은 trim 후 1~40자, 제어·서식 문자 거부). 오류 응답은 `{ error }` (한국어)이고 400/404 상태 코드를 씁니다. 맵은 최대 `MAX_MAPS`(200)개까지 만들 수 있고, 넘으면 `POST` 가 409 를 돌려줍니다. `GET /api/maps` 의 `online` 은 그 맵에 접속한 사람 수입니다.
- **입장 (`room:join`)**: 맵이 없거나, 닉네임(trim 후 1~12자, 제어·제로폭 문자 불가)이 잘못되거나, 같은 소켓이 입장에 성공한 지 1초가 안 됐으면 `{ok:false}` 로 응답합니다. 외형 필드가 잘못되면 그 필드만 기본값으로 바꿉니다. 이미 다른 방에 있던 소켓은 그 방에서 먼저 나갑니다.
- **스폰**: spawn 셀 중 하나를 랜덤으로 고릅니다(없으면 첫 번째로 걸을 수 있는 셀). 좌표는 셀 중앙 x, 셀 하단에서 4px 위 y 입니다.
- **이동 (`player:move`)**: 숫자를 검증하고 맵 픽셀 범위로 clamp 합니다. 30Hz보다 잦은 이동은 버리지 않습니다. 마지막 값만 보관했다가 간격이 지나면 보내므로(trailing) 멈춤 패킷이 빠지지 않습니다. 맵이 삭제됐으면 무시합니다. 보낸 사람을 뺀 같은 방에 `player:moved` 를 보냅니다.
- **구역 (`player:zone`)**: `'meeting' | 'desk' | null` 만 받고, 값이 바뀔 때만 방송합니다.
- **퇴장**: `room:leave` 나 disconnect 가 오면 상태에서 지우고 `player:left` 를 보냅니다.
- **맵 갱신**: `PUT /api/maps/:id` 가 성공하면, 먼저 그 방 접속자의 좌표를 새 맵 범위로 clamp 합니다. 발 셀이 막혔으면 spawn 으로 옮기고, 구역은 `null` 로 초기화합니다. 바뀐 내용은 `player:moved`/`player:zone` 으로 보낸 뒤 `map:updated` 를 푸시합니다.
- **맵 삭제**: 접속자가 있는 맵을 `DELETE` 하면 `map:deleted {mapId}` 를 보내고, 그 방 소켓을 모두 방에서 내보내 서버 상태를 정리합니다.
- **견고성**: 소켓 핸들러에서 예외가 나도 프로세스는 죽지 않습니다. 오류는 로그로 남기고, ack 가 있으면 `{ok:false}` 로 응답합니다.

설계 문서(이벤트·데이터 모델): office-shared 저장소의 `docs/architecture.md`

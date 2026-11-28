# office-server — Claude 작업 안내

이 저장소는 **AI 업무 메타버스 오피스**(해커톤 프로젝트)를 구성하는 저장소 중 하나다.
작업 방식은 아래에서 불러오는 오케스트레이션 가이드를 따른다.

@docs/orchestration.md

---

## 이 저장소

Express + Socket.io 백엔드. 맵 CRUD(REST)와 맵 방 안의 실시간 동기화를 담당한다. 계약은 `@office/shared` 를 따른다.

전체 구성(저장소 3개):
| 저장소 | 역할 |
|---|---|
| `office-shared` | 인터페이스 계약 (`@office/shared`) |
| `office-server` | Express + Socket.io 백엔드 |
| `office-client` | React + Phaser 웹 클라이언트 |

> 실제 저장소 이름이 다르면 `gh repo view --json nameWithOwner` 로 확인하고 그 이름을 쓴다.

## 구조
```
src/
├─ index.ts / app.ts        # 엔트리 / createApp 조립
├─ constants.ts
├─ routes/maps.ts           # /api/maps CRUD
├─ realtime/rooms.ts        # room = mapId, join/move/zone/leave, map:updated, map:deleted
├─ realtime/placement.ts    # spawn 선택, 좌표 clamp, 막힌 칸 판정
├─ store/mapStore.ts        # maps.json 원자적 저장 (추후 Supabase 교체 예정)
├─ seed/defaultOffice.ts    # 기본 오피스 시드
├─ validation/appearance.ts # 입력 검증
└─ scripts/                 # 스모크 테스트: smoke.ts(진입점·REST) · smokeRealtime.ts · smokeStore.ts · smokeKit.ts(헬퍼)
```

## 현재 구현 상태
- 완료: 맵 CRUD, JSON 파일 저장, 기본 오피스 시드, 소켓 방 입장/이동(clamp·30Hz 제한)/구역/퇴장, map:updated, map:deleted(방 정리), 타일 회전 저장·검증, 손상 데이터 파일 백업, 이동 trailing 빈도 제한, 맵 상한 200개, 스모크 테스트 21항목
- 남음(기획서 기준): /instruct(지시 분해 LLM), /verify(비전 LLM 완료 판정), 파일 업로드, 메신저 캐릭터 이동 브로드캐스트, Supabase 전환(직급 RLS, events 로그), 통계 API, LiveKit 토큰 발급

Issue를 만들기 전에 위 "완료" 항목과 겹치지 않는지 코드로 확인한다.

## 이 저장소의 에이전트 구성
- **Backend Agent**가 주 담당: API, 소켓 이벤트, 저장소, 검증
- Architect Agent: DB(Supabase) 전환, 계약 변경이 필요한 Issue에서 먼저 설계
- QA Agent: 스모크 테스트 확장·실행, 예외 케이스 확인
- Code Review Agent: 입력 검증, 권한, 비밀키 노출 여부 중심

## 저장소 경계
- 이 저장소: 서버 코드(`src/**`), 서버 테스트, 서버 설정.
- `@office/shared` 계약(타입·이벤트 형식)을 바꿔야 하면 **이 저장소에서 고치지 않는다.** shared 저장소에 Issue를 만들고(또는 사용자에게 요청) 그 Issue를 의존성으로 건다.
- 화면(client) 쪽 작업이 필요하면 client 저장소 Issue로 넘긴다.
- API 키(LLM, LiveKit, Supabase 등)는 서버 `.env` 에만 둔다. 응답·로그에 노출 금지.

## shared 가져오는 방식
세 저장소는 같은 부모 폴더(`hackathon/`) 아래 `shared/` `server/` `client/` 라는 이름으로 나란히 clone 되어 있다. server·client는 `package.json` 의 `"@office/shared": "file:../shared"` 로 계약을 가져온다. 계약을 최신으로 받으려면 `cd ../shared && git pull` 후 `npm install` 을 다시 실행한다. 옆 저장소(`../shared` 등)는 **읽기만** 하고, 고칠 일이 있으면 그 저장소의 Issue로 만든다.

## 검증 명령
```bash
npm install
npm run typecheck   # 타입 검사
npm run smoke       # 통합 스모크 테스트 (임시 포트 3101, 임시 데이터 파일)
npm run dev         # 수동 확인: http://localhost:3001/api/health
```
테스트 프레임워크(vitest 등)가 아직 없다. 새 테스트가 필요하면 기존 방식(`src/scripts/smoke.ts` 확장, 순수 함수는 `tsx` 로 실행되는 확인 스크립트)을 따르거나, 프레임워크 도입을 별도 Issue로 만든다.
CI(GitHub Actions)도 아직 없다 — 병합 조건의 "CI 통과"는 위 명령의 로컬 실행 결과로 대신하고 PR에 그렇게 적는다.

## 커밋 / 브랜치
- 브랜치: `feature/<이슈번호>-<slug>`, `fix/<이슈번호>-<slug>`
- 커밋: Conventional Commits, scope: `server`, `api`, `realtime`, `store`, `seed`, `validation`, `test`
- 식별자는 영어, 주석·UI 문구·Issue·PR은 한국어
- 파일 하나에 관심사 하나, 250줄 안팎. 파일 맨 위에 역할 주석.

## 참고 문서
- 개발기획서: `docs/development-plan.md` (요구사항의 기준)
- Issue 형식: `.github/ISSUE_TEMPLATE/task.md` / PR 형식: `.github/pull_request_template.md`
- 슬래시 명령: `.claude/commands/` (`/analyze` `/issues` `/issues-list` `/select` `/execute` `/status` `/review` `/merge` `/next`)

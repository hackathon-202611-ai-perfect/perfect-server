# 공통 규칙 (모든 서브 에이전트)

프로젝트: AI 업무 메타버스 오피스 (해커톤). 이번 범위는 **아바타 커스터마이징 + 맵 제작 + 링크로 맵 접속(멀티플레이 이동)** 까지만.
AI 지시/체크리스트/화면공유/카메라/LiveKit/Supabase 는 범위 밖 — 만들지 마세요.

- 모노레포(npm workspaces): `shared/`(계약), `server/`(Express+Socket.io, :3001), `client/`(Vite+React+TS+Phaser 3, :5173, /api·/socket.io 프록시)
- 계약: `shared/src/index.ts` — **절대 수정 금지.** 바꿔야 하면 보고서에 "계약 변경 요청"으로 적으세요.
- 이미 있는 헬퍼: `client/src/lib/api.ts`, `client/src/lib/profile.ts`, `client/src/main.tsx`(라우트) — 수정 금지(필요 시 보고).
- **자기 담당 파일만** 만들고 수정하세요. 다른 에이전트가 같은 디렉터리에서 동시에 작업 중입니다.
- 의존성 추가 금지(이미 설치: react 18, react-router-dom 6, phaser 3.88, socket.io(-client) 4.8, express 4, cors, tsx). 정말 필요하면 보고.
- git commit 하지 마세요(오케스트레이터가 함). `npm install` 도 하지 마세요.
- 외부 이미지/에셋 없이 코드로 그리기(캔버스/Phaser Graphics). UI 문구는 한국어.
- 검증: 담당 워크스페이스에서 `npx tsc --noEmit` 통과 필수. client 측은 `vite build` 실행 금지(동시 빌드 충돌).
- 3001/5173 포트를 장시간 점유하지 마세요. 테스트 서버가 필요하면 다른 포트를 쓰고 끝나면 종료.
- 끝나면 `docs/agents/reports/<당신 이름>.md` 에 보고서 작성: 만든 파일, 동작 요약, 확인한 방법, 남은 문제/계약 변경 요청. 그 후 "DONE" 이라고 한 줄로 답하세요.

## 코드 구성 (GitHub에 역할별 브랜치/PR로 나눠 올릴 예정 — 다른 개발자가 읽기 좋게)
- 한 파일 = 한 관심사. 파일은 ~250줄 이하 권장, 넘으면 분리.
- 각 파일 맨 위에 1~3줄 주석: 이 파일의 역할.
- 매직 넘버는 `constants.ts` 로. 함수/타입 이름은 영어, 주석·UI 문구는 한국어.
- 폴더 구조(권장, 자기 영역만):
  - server/src: `index.ts`(엔트리) · `app.ts`(createApp) · `routes/maps.ts` · `realtime/rooms.ts` · `store/mapStore.ts` · `seed/defaultOffice.ts` · `validation/appearance.ts` · `scripts/smoke.ts`
  - client/src/avatar: `renderAvatar.ts`(공개 API, 유지) + `parts/*.ts`(머리·몸·액세서리 그리기)
  - client/src/editor: `tools.ts` · `history.ts` · `templates.ts` · `drawTiles.ts` · `useEditorState.ts` · `components/*.tsx`
  - client/src/components: 여러 페이지가 쓰는 UI (AvatarPreview, Button 등)
  - client/src/game: `createGame.ts` · `scenes/OfficeScene.ts` · `entities/Avatar.ts` · `world/tileTextures.ts`·`world/collision.ts`·`world/zones.ts` · `net/socket.ts` · `bus.ts` · `hud/*.tsx` · `constants.ts`
- 보고서에 "README에 들어갈 내용"(구조 트리 + 핵심 동작 설명 5~10줄)을 섹션으로 포함하세요. server 에이전트는 `server/README.md` 도 직접 작성.

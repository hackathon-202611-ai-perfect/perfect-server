# 협업 가이드

## 작업 흐름
1. **Issue** — 모든 작업은 Issue에서 시작합니다 (`.github/ISSUE_TEMPLATE/task.md`). 완료 조건과 의존성을 꼭 채웁니다.
2. **브랜치** — `main` 에서 `feature/<이슈번호>-<slug>` (버그는 `fix/<이슈번호>-<slug>`)
3. **커밋** — Conventional Commits: `<type>(<scope>): <요약>`, 본문 끝에 `Refs #<이슈번호>`
   - type: `feat` `fix` `test` `refactor` `docs` `chore`
   - scope: `server` `api` `realtime` `store` `seed` `validation` `test`
4. **PR** — `.github/pull_request_template.md` 형식, 본문에 `Closes #<이슈번호>`, 실제 실행한 검증 결과를 적습니다.
5. **병합** — 검증 통과 + 리뷰 완료 + 충돌 없음 + 완료 조건 충족 시 squash merge, 브랜치 삭제.

## 병합 전 검증
```bash
npm run typecheck
npm run smoke
```
CI가 아직 없어서 위 결과를 PR에 직접 적습니다.

## 저장소 경계
- 계약(타입·이벤트 형식)을 바꿔야 하면 여기서 고치지 말고 **office-shared 에 Issue** 를 만들어 의존성으로 겁니다.
- API 키는 서버 `.env` 에만 둡니다 (`.env.example` 참고).

### 계약(shared)을 바꾸는 작업 순서
1. office-shared 에 계약 변경 Issue → PR → 병합
2. server·client 에 각각 후속 Issue (의존성: `owner/office-shared#번호`)
3. 각 저장소에서 `cd ../shared && git pull` 후 `npm install`, 구현 → PR

## 코드 규칙
- 파일 하나에 관심사 하나, 250줄 안팎. 파일 맨 위에 역할을 설명하는 짧은 주석.
- 식별자는 영어, 주석·UI 문구·Issue·PR은 한국어.

## Claude Code로 작업할 때
이 저장소의 `CLAUDE.md` 와 `docs/orchestration.md` 를 Claude가 자동으로 읽습니다.
`/analyze` → `/issues` → `/next` → `/select <번호>` → `/execute <번호>` → `/review <번호>` → `/merge <PR번호>` 순서로 씁니다.

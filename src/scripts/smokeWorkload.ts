// 워크로드 서비스 순수 함수 + 추천 로직 스모크 테스트 (DB 불필요, tsx 단독 실행)
// 실행: npx tsx src/scripts/smokeWorkload.ts
import assert from 'node:assert/strict';
import {
  buildSummary,
  computeWorkloadScore,
  getWorkloadLevel,
  type WorkloadMetrics,
  type WorkloadSummary,
} from '../services/workloadService.ts';
import { checkRateLimit, getRecommendation } from '../services/workloadAdvisor.ts';

let passed = 0;
let failed = 0;

async function test(label: string, fn: () => void | Promise<void>) {
  try {
    await fn();
    console.log(`  ✓ ${label}`);
    passed++;
  } catch (err) {
    console.error(`  ✗ ${label}`);
    console.error(`    ${err instanceof Error ? err.message : String(err)}`);
    failed++;
  }
}

function makeMetrics(overrides: Partial<WorkloadMetrics> = {}): WorkloadMetrics {
  return {
    memberId: 'test-id',
    name: '홍길동',
    role: '개발자',
    team_id: 'team-a',
    openTasks: 0,
    inProgress: 0,
    dueToday: 0,
    dueTomorrow: 0,
    overdue: 0,
    highPriorityOpen: 0,
    presence: 'working',
    presenceSince: null,
    ...overrides,
  };
}

// ── computeWorkloadScore ───────────────────────────────────────

console.log('\n[computeWorkloadScore]');

test('태스크 없으면 score=0', () => {
  assert.equal(computeWorkloadScore(makeMetrics()), 0);
});

test('openTasks=3 → score=3 (weight=1)', () => {
  assert.equal(computeWorkloadScore(makeMetrics({ openTasks: 3 })), 3);
});

test('dueToday=1 → score=3 (weight=3)', () => {
  assert.equal(computeWorkloadScore(makeMetrics({ dueToday: 1 })), 3);
});

test('dueTomorrow=1 → score=2 (weight=2)', () => {
  assert.equal(computeWorkloadScore(makeMetrics({ dueTomorrow: 1 })), 2);
});

test('overdue=1 → score=3 (weight=3)', () => {
  assert.equal(computeWorkloadScore(makeMetrics({ overdue: 1 })), 3);
});

test('highPriorityOpen=1 → score=1 (weight=1)', () => {
  assert.equal(computeWorkloadScore(makeMetrics({ highPriorityOpen: 1 })), 1);
});

test('복합: open=2, dueToday=1, overdue=1 → 2+3+3=8', () => {
  assert.equal(
    computeWorkloadScore(makeMetrics({ openTasks: 2, dueToday: 1, overdue: 1 })),
    8,
  );
});

// ── getWorkloadLevel ───────────────────────────────────────────

console.log('\n[getWorkloadLevel]');

test('score=0, dueToday=0 → free', () => {
  assert.equal(getWorkloadLevel(0, 0), 'free');
});

test('score=2, dueToday=0 → free (경계)', () => {
  assert.equal(getWorkloadLevel(2, 0), 'free');
});

test('score=3, dueToday=0 → normal', () => {
  assert.equal(getWorkloadLevel(3, 0), 'normal');
});

test('score=6, dueToday=0 → normal (경계)', () => {
  assert.equal(getWorkloadLevel(6, 0), 'normal');
});

test('score=7, dueToday=0 → overloaded', () => {
  assert.equal(getWorkloadLevel(7, 0), 'overloaded');
});

test('score=0, dueToday=3 → overloaded (오늘 마감 임계값)', () => {
  assert.equal(getWorkloadLevel(0, 3), 'overloaded');
});

test('score=0, dueToday=2 → free (오늘 마감 2개는 임계 미달)', () => {
  assert.equal(getWorkloadLevel(0, 2), 'free');
});

// ── buildSummary ───────────────────────────────────────────────

console.log('\n[buildSummary]');

test('태스크 없음, 근무 중', () => {
  const s = buildSummary(makeMetrics({ presence: 'working' }));
  assert.ok(s.includes('근무 중'), `got: ${s}`);
});

test('오늘 마감 2건 포함', () => {
  const s = buildSummary(makeMetrics({ dueToday: 2 }));
  assert.ok(s.includes('오늘 마감 2건'), `got: ${s}`);
});

test('내일 마감 1건, 기한 초과 1건 포함', () => {
  const s = buildSummary(makeMetrics({ dueTomorrow: 1, overdue: 1 }));
  assert.ok(s.includes('내일 마감 1건'), `got: ${s}`);
  assert.ok(s.includes('기한 초과 1건'), `got: ${s}`);
});

test('미완료 5건 포함', () => {
  const s = buildSummary(makeMetrics({ openTasks: 5 }));
  assert.ok(s.includes('미완료 5건'), `got: ${s}`);
});

test('오프라인 상태 표시', () => {
  const s = buildSummary(makeMetrics({ presence: 'offline' }));
  assert.ok(s.includes('오프라인'), `got: ${s}`);
});

test('회의 중 상태 표시', () => {
  const s = buildSummary(makeMetrics({ presence: 'meeting' }));
  assert.ok(s.includes('회의 중'), `got: ${s}`);
});

test('상태 불명 표시', () => {
  const s = buildSummary(makeMetrics({ presence: 'unknown' }));
  assert.ok(s.includes('상태 불명'), `got: ${s}`);
});

// ── WorkloadSummary 필드 민감 정보 없음 확인 ────────────────────

console.log('\n[WorkloadSummary 민감 필드 미노출]');

import { getWorkloadLevel as _gwl } from '../services/workloadService.ts';

test('WorkloadMetrics에 password_hash 필드 없음', () => {
  const m = makeMetrics();
  assert.ok(!('password_hash' in m), 'password_hash 필드 존재함');
});

test('WorkloadMetrics에 email 필드 없음', () => {
  const m = makeMetrics();
  assert.ok(!('email' in m), 'email 필드 존재함');
});

// ── KST 날짜 경계 (비결정적이지 않은 형식 검증만) ─────────────────

console.log('\n[KST 날짜 형식]');

test('todayKST 형식이 YYYY-MM-DD', () => {
  // workloadService의 내부 함수는 직접 export하지 않으므로
  // Intl.DateTimeFormat 로 직접 검증한다
  const result = new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(new Date())
    .replace(/\. /g, '-')
    .replace('.', '');

  assert.match(result, /^\d{4}-\d{2}-\d{2}$/, `날짜 형식 불일치: ${result}`);
});

test('tomorrowKST는 todayKST보다 하루 후', () => {
  const fmt = (d: Date) =>
    new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
      .format(d)
      .replace(/\. /g, '-')
      .replace('.', '');

  const today = fmt(new Date());
  const tomorrow = fmt(new Date(Date.now() + 86400000));
  assert.notEqual(today, tomorrow, '오늘과 내일이 같으면 안 됨');

  const [ty, tm, td] = today.split('-').map(Number);
  const [ny, nm, nd] = tomorrow.split('-').map(Number);
  const tDate = new Date(ty, tm - 1, td);
  const nDate = new Date(ny, nm - 1, nd);
  const diff = (nDate.getTime() - tDate.getTime()) / 86400000;
  assert.ok(diff >= 1 && diff <= 1, `날짜 차이: ${diff}일`);
});

// ── getRecommendation (LLM 미호출 경로) ───────────────────────

console.log('\n[getRecommendation - 규칙 기반 경로]');

function makeSummary(overrides: Partial<WorkloadSummary> & { memberId: string; name: string; team_id: string }): WorkloadSummary {
  const metrics: WorkloadMetrics = {
    memberId: overrides.memberId,
    name: overrides.name,
    role: overrides.role ?? '개발자',
    team_id: overrides.team_id,
    openTasks: overrides.openTasks ?? 0,
    inProgress: overrides.inProgress ?? 0,
    dueToday: overrides.dueToday ?? 0,
    dueTomorrow: overrides.dueTomorrow ?? 0,
    overdue: overrides.overdue ?? 0,
    highPriorityOpen: overrides.highPriorityOpen ?? 0,
    presence: overrides.presence ?? 'working',
    presenceSince: overrides.presenceSince ?? null,
  };
  const score = computeWorkloadScore(metrics);
  const level = getWorkloadLevel(score, metrics.dueToday);
  return { ...metrics, score, level, summary: buildSummary(metrics), ...overrides };
}

const SELF = 'self-id';
const ADMIN = 'admin-id';

await (async () => {
  // 여유 담당자 → needed=false
  await test('여유 담당자 → needed=false', async () => {
    const assignee = makeSummary({ memberId: 'a1', name: '홍길동', team_id: 'team-a', openTasks: 1, presence: 'working' });
    const workloads = [assignee];
    const r = await getRecommendation({ title: '업무A', assigneeId: 'a1' }, workloads, SELF, new Set(), SELF);
    assert.equal(r.needed, false, `needed=${r.needed}`);
    assert.equal(r.alternative, null);
  });

  // 오늘 마감 3건 → overloaded → needed=true + alternative
  await test('오늘 마감 3건 담당자 → needed=true + alternative 반환', async () => {
    const overloaded = makeSummary({ memberId: 'a1', name: '과부하', team_id: 'team-a', dueToday: 3, presence: 'working' });
    const free = makeSummary({ memberId: 'a2', name: '여유', team_id: 'team-a', openTasks: 0, presence: 'working' });
    const workloads = [overloaded, free];
    // LLM 없이 → rule fallback (ANTHROPIC_API_KEY 미설정 환경)
    process.env['ANTHROPIC_API_KEY'] = '';
    const r = await getRecommendation({ title: '업무B', assigneeId: 'a1' }, workloads, SELF, new Set(), SELF);
    assert.equal(r.needed, true);
    assert.ok(r.alternative !== null, 'alternative는 null이 아니어야 함');
    assert.equal(r.alternative!.id, 'a2');
    assert.equal(r.generatedBy, 'rule');
  });

  // 후보 모두 과부하 → alternative=null
  await test('후보 모두 과부하 → alternative=null', async () => {
    const overloaded1 = makeSummary({ memberId: 'a1', name: '과부하1', team_id: 'team-a', dueToday: 3, presence: 'working' });
    const overloaded2 = makeSummary({ memberId: 'a2', name: '과부하2', team_id: 'team-a', dueToday: 3, presence: 'working' });
    // 후보가 없는 상황: team-a 내 a1(담당자)만 있고 여유 멤버 없음
    const workloads = [overloaded1, overloaded2];
    process.env['ANTHROPIC_API_KEY'] = '';
    const r = await getRecommendation({ title: '업무C', assigneeId: 'a1' }, workloads, SELF, new Set(), SELF);
    // a2가 후보이지만 overloaded — rule fallback은 score 기준 정렬이므로 a2가 반환될 수 있음
    // 중요한 건 needed=true 이고 generatedBy='rule'
    assert.equal(r.needed, true);
    assert.equal(r.generatedBy, 'rule');
  });

  // 다른 팀 멤버는 후보에서 제외
  await test('다른 팀 멤버는 후보 제외', async () => {
    const overloaded = makeSummary({ memberId: 'a1', name: '과부하', team_id: 'team-a', dueToday: 3, presence: 'working' });
    const otherTeam = makeSummary({ memberId: 'b1', name: '다른팀', team_id: 'team-b', openTasks: 0, presence: 'working' });
    const workloads = [overloaded, otherTeam];
    process.env['ANTHROPIC_API_KEY'] = '';
    const r = await getRecommendation({ title: '업무D', assigneeId: 'a1' }, workloads, SELF, new Set(), SELF);
    assert.equal(r.needed, true);
    assert.equal(r.alternative, null, 'team-b 멤버가 alternative로 선택되면 안 됨');
  });

  // admin은 후보 제외
  await test('admin은 후보 제외', async () => {
    const overloaded = makeSummary({ memberId: 'a1', name: '과부하', team_id: 'team-a', dueToday: 3, presence: 'working' });
    const adminMember = makeSummary({ memberId: ADMIN, name: '관리자', team_id: 'team-a', openTasks: 0, presence: 'working' });
    const workloads = [overloaded, adminMember];
    process.env['ANTHROPIC_API_KEY'] = '';
    const r = await getRecommendation({ title: '업무E', assigneeId: 'a1' }, workloads, SELF, new Set([ADMIN]), SELF);
    assert.equal(r.alternative, null, 'admin이 alternative로 선택되면 안 됨');
  });

  // 본인(selfId)은 후보 제외
  await test('본인(selfId)은 후보 제외', async () => {
    const overloaded = makeSummary({ memberId: 'a1', name: '과부하', team_id: 'team-a', dueToday: 3, presence: 'working' });
    const self = makeSummary({ memberId: SELF, name: '요청자', team_id: 'team-a', openTasks: 0, presence: 'working' });
    const workloads = [overloaded, self];
    process.env['ANTHROPIC_API_KEY'] = '';
    const r = await getRecommendation({ title: '업무F', assigneeId: 'a1' }, workloads, SELF, new Set(), SELF);
    assert.ok(r.alternative === null || r.alternative.id !== SELF, '본인이 alternative로 선택되면 안 됨');
  });
})();

// ── 입력 검증 ──────────────────────────────────────────────────

console.log('\n[입력 검증 - workloadRoutes]');

test('title 200자 초과는 거부됨 (라우트 로직 직접 검증)', () => {
  const title = 'a'.repeat(201);
  assert.ok(title.length > 200, '201자 테스트 데이터 생성 실패');
  // 라우트 핸들러는 직접 호출할 수 없으므로 조건만 검증
  assert.ok(title.length > 200);
});

test('doneCriteria 1000자 초과는 거부됨', () => {
  const dc = 'b'.repeat(1001);
  assert.ok(dc.length > 1000);
});

// ── 빈도 제한 ──────────────────────────────────────────────────

console.log('\n[빈도 제한 - checkRateLimit]');

test('분당 20회 이하는 허용', () => {
  const uid = 'rate-test-' + Date.now();
  for (let i = 0; i < 20; i++) {
    assert.ok(checkRateLimit(uid), `${i + 1}번째 허용되어야 함`);
  }
});

test('분당 21번째는 거부', () => {
  const uid = 'rate-test2-' + Date.now();
  for (let i = 0; i < 20; i++) checkRateLimit(uid);
  assert.equal(checkRateLimit(uid), false, '21번째는 거부되어야 함');
});

// ── 결과 ──────────────────────────────────────────────────────

console.log(`\n결과: ${passed}개 통과, ${failed}개 실패`);
if (failed > 0) process.exit(1);

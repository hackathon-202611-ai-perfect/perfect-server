// 멤버별 업무 부하 집계 서비스.
// DB 조회(getWorkloads)와 순수 계산(computeWorkloadScore, getWorkloadLevel)을 분리한다.
import { pool } from '../db/client.ts';
import {
  PRESENCE_STALE_MS,
  WORKLOAD_DUE_TODAY_OVERLOAD,
  WORKLOAD_LEVEL_FREE_MAX,
  WORKLOAD_LEVEL_NORMAL_MAX,
  WORKLOAD_WEIGHT_DUE_TODAY,
  WORKLOAD_WEIGHT_DUE_TOMORROW,
  WORKLOAD_WEIGHT_HIGH_PRIORITY,
  WORKLOAD_WEIGHT_OPEN,
  WORKLOAD_WEIGHT_OVERDUE,
} from '../constants.ts';

export type PresenceState = 'working' | 'away' | 'meeting' | 'restroom' | 'offline' | 'unknown';
export type WorkloadLevel = 'free' | 'normal' | 'overloaded';

export interface WorkloadMetrics {
  memberId: string;
  name: string;
  role: string;
  team_id: string;
  openTasks: number;
  inProgress: number;
  dueToday: number;
  dueTomorrow: number;
  overdue: number;
  highPriorityOpen: number;
  presence: PresenceState;
  presenceSince: string | null;
}

export interface WorkloadSummary extends WorkloadMetrics {
  score: number;
  level: WorkloadLevel;
  summary: string;
}

// ── 순수 계산 함수 ─────────────────────────────────────────────

export function computeWorkloadScore(m: WorkloadMetrics): number {
  return (
    m.openTasks * WORKLOAD_WEIGHT_OPEN +
    m.dueToday * WORKLOAD_WEIGHT_DUE_TODAY +
    m.dueTomorrow * WORKLOAD_WEIGHT_DUE_TOMORROW +
    m.overdue * WORKLOAD_WEIGHT_OVERDUE +
    m.highPriorityOpen * WORKLOAD_WEIGHT_HIGH_PRIORITY
  );
}

export function getWorkloadLevel(score: number, dueToday: number): WorkloadLevel {
  if (dueToday >= WORKLOAD_DUE_TODAY_OVERLOAD) return 'overloaded';
  if (score <= WORKLOAD_LEVEL_FREE_MAX) return 'free';
  if (score <= WORKLOAD_LEVEL_NORMAL_MAX) return 'normal';
  return 'overloaded';
}

export function buildSummary(m: WorkloadMetrics): string {
  const parts: string[] = [];
  if (m.dueToday > 0) parts.push(`오늘 마감 ${m.dueToday}건`);
  if (m.dueTomorrow > 0) parts.push(`내일 마감 ${m.dueTomorrow}건`);
  if (m.overdue > 0) parts.push(`기한 초과 ${m.overdue}건`);
  if (m.openTasks > 0) parts.push(`미완료 ${m.openTasks}건`);
  const presenceLabel: Record<PresenceState, string> = {
    working: '근무 중',
    away: '자리비움',
    meeting: '회의 중',
    restroom: '잠깐 자리비움',
    offline: '오프라인',
    unknown: '상태 불명',
  };
  parts.push(presenceLabel[m.presence]);
  return parts.join(' · ');
}

function toWorkloadSummary(m: WorkloadMetrics): WorkloadSummary {
  const score = computeWorkloadScore(m);
  return {
    ...m,
    score,
    level: getWorkloadLevel(score, m.dueToday),
    summary: buildSummary(m),
  };
}

// ── DB 조회 (고정 쿼리 횟수, N+1 금지) ─────────────────────────

function todayKST(): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(new Date())
    .replace(/\. /g, '-')
    .replace('.', '');
}

function tomorrowKST(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
    .format(d)
    .replace(/\. /g, '-')
    .replace('.', '');
}

interface TaskAggRow {
  assignee_id: string;
  open_tasks: string;
  in_progress: string;
  due_today: string;
  due_tomorrow: string;
  overdue: string;
  high_priority_open: string;
}

interface PresenceRow {
  member_id: string;
  type: string;
  payload: { state?: string };
  created_at: string;
}

/**
 * 모든 멤버의 부하 지표를 한 번에 집계한다.
 * @param excludeMemberIds 결과에서 제외할 멤버 ID 목록 (본인 등)
 */
export async function getWorkloads(excludeMemberIds: string[] = []): Promise<WorkloadSummary[]> {
  const today = todayKST();
  const tomorrow = tomorrowKST();
  const staleThreshold = new Date(Date.now() - PRESENCE_STALE_MS).toISOString();

  // 쿼리 1: 멤버 목록
  const { rows: members } = await pool.query<{
    id: string;
    name: string;
    role: string;
    team_id: string;
  }>('SELECT id, name, role, team_id FROM members ORDER BY name');

  if (members.length === 0) return [];

  // 쿼리 2: 태스크 집계 (멤버별, 단일 쿼리)
  const { rows: taskAgg } = await pool.query<TaskAggRow>(
    `SELECT
       assignee_id,
       COUNT(*) FILTER (WHERE status IN ('TODO','IN_PROGRESS'))                     AS open_tasks,
       COUNT(*) FILTER (WHERE status = 'IN_PROGRESS')                               AS in_progress,
       COUNT(*) FILTER (WHERE status IN ('TODO','IN_PROGRESS') AND due = $1)        AS due_today,
       COUNT(*) FILTER (WHERE status IN ('TODO','IN_PROGRESS') AND due = $2)        AS due_tomorrow,
       COUNT(*) FILTER (WHERE status IN ('TODO','IN_PROGRESS') AND due < $1)        AS overdue,
       COUNT(*) FILTER (WHERE status IN ('TODO','IN_PROGRESS') AND priority = 'HIGH') AS high_priority_open
     FROM tasks
     WHERE assignee_id IS NOT NULL
     GROUP BY assignee_id`,
    [today, tomorrow],
  );

  const aggMap = new Map<string, TaskAggRow>();
  for (const r of taskAgg) aggMap.set(r.assignee_id, r);

  // 쿼리 3: 오늘 마지막 presence 이벤트 (멤버별, 단일 쿼리)
  const { rows: presenceRows } = await pool.query<PresenceRow>(
    `SELECT DISTINCT ON (member_id)
       member_id, type, payload, created_at
     FROM events
     WHERE type IN ('presence_changed', 'check_out', 'check_in')
       AND created_at >= $1::date AT TIME ZONE 'Asia/Seoul'
     ORDER BY member_id, created_at DESC`,
    [today],
  );

  const presenceMap = new Map<string, PresenceRow>();
  for (const r of presenceRows) presenceMap.set(r.member_id, r);

  const excludeSet = new Set(excludeMemberIds);

  const result: WorkloadSummary[] = [];
  for (const m of members) {
    if (excludeSet.has(m.id)) continue;

    const agg = aggMap.get(m.id);
    const presRow = presenceMap.get(m.id);

    let presence: PresenceState = 'unknown';
    let presenceSince: string | null = null;

    if (presRow) {
      presenceSince = presRow.created_at;
      if (presRow.type === 'check_out') {
        presence = 'offline';
      } else if (presRow.type === 'presence_changed') {
        const state = presRow.payload?.state;
        if (
          state === 'working' ||
          state === 'away' ||
          state === 'meeting' ||
          state === 'restroom'
        ) {
          // 오래된 이벤트면 unknown
          presence =
            new Date(presRow.created_at) < new Date(staleThreshold) ? 'unknown' : state;
        }
      }
      // check_in은 별도 presence 판단 없이 unknown 유지 (working으로 추론하려면 이후 확장)
    }

    const metrics: WorkloadMetrics = {
      memberId: m.id,
      name: m.name,
      role: m.role,
      team_id: m.team_id,
      openTasks: agg ? Number(agg.open_tasks) : 0,
      inProgress: agg ? Number(agg.in_progress) : 0,
      dueToday: agg ? Number(agg.due_today) : 0,
      dueTomorrow: agg ? Number(agg.due_tomorrow) : 0,
      overdue: agg ? Number(agg.overdue) : 0,
      highPriorityOpen: agg ? Number(agg.high_priority_open) : 0,
      presence,
      presenceSince,
    };

    result.push(toWorkloadSummary(metrics));
  }

  return result;
}

/** 단일 멤버의 부하 요약을 조회한다 */
export async function getWorkloadForMember(memberId: string): Promise<WorkloadSummary | null> {
  const all = await getWorkloads();
  return all.find((w) => w.memberId === memberId) ?? null;
}

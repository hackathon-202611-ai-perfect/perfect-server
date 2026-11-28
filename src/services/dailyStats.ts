// 데일리 리포트 통계 계산 서비스: 이벤트·태스크 테이블에서 DailyReportStats 를 계산합니다.
import { pool } from '../db/client.ts';
import type { DailyReportStats, DailyReportItem } from '@office/shared';

// ── KST 날짜 유틸 ──────────────────────────────────────────

/** YYYY-MM-DD(KST) → UTC 자정~자정 범위 (Asia/Seoul = UTC+9) */
export function kstDateRange(dateStr: string): { start: Date; end: Date } {
  const [y, m, d] = dateStr.split('-').map(Number);
  // KST 자정 = UTC 전일 15:00
  const start = new Date(Date.UTC(y, m - 1, d, -9, 0, 0, 0)); // = (d-1)T15:00:00Z
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end };
}

/** 현재 시각 기준 KST 날짜를 YYYY-MM-DD 로 반환 */
export function todayKSTString(): string {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// ── 통계 계산 ───────────────────────────────────────────────

/** 하루 업무 통계 계산 */
export async function computeStats(memberId: string, dateStr: string): Promise<DailyReportStats> {
  const { start, end } = kstDateRange(dateStr);

  // 오늘 배정받은 태스크 수
  const assignedRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM events
     WHERE member_id = $1 AND type = 'task_assigned'
       AND created_at >= $2 AND created_at < $3`,
    [memberId, start, end],
  );
  const assignedToday = parseInt(assignedRes.rows[0].count, 10);

  // 오늘 완료한 태스크 수
  const completedRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM events
     WHERE member_id = $1 AND type = 'task_status_changed'
       AND payload->>'to' = 'DONE'
       AND created_at >= $2 AND created_at < $3`,
    [memberId, start, end],
  );
  const completedToday = parseInt(completedRes.rows[0].count, 10);

  // 현재 진행 중인 태스크 수
  const inProgressRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM tasks
     WHERE assignee_id = $1 AND status = 'IN_PROGRESS'`,
    [memberId],
  );
  const inProgress = parseInt(inProgressRes.rows[0].count, 10);

  // 기한 지난 미완료 태스크 수 (KST 오늘 기준)
  const overdueRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM tasks
     WHERE assignee_id = $1 AND status != 'DONE' AND due < $2`,
    [memberId, dateStr],
  );
  const overdue = parseInt(overdueRes.rows[0].count, 10);

  // 오늘 반려한 태스크 수
  const rejectedRes = await pool.query<{ count: string }>(
    `SELECT COUNT(*) AS count FROM events
     WHERE member_id = $1 AND type = 'task_responded'
       AND payload->>'response' = 'REJECTED'
       AND created_at >= $2 AND created_at < $3`,
    [memberId, start, end],
  );
  const rejected = parseInt(rejectedRes.rows[0].count, 10);

  // 배정→완료 평균 소요 시간 (시간)
  const leadTimeRes = await pool.query<{ avg_hours: string | null }>(
    `SELECT AVG(EXTRACT(EPOCH FROM (done_ev.created_at - COALESCE(assign_ev.created_at, t.created_at))) / 3600) AS avg_hours
     FROM events done_ev
     JOIN tasks t ON (done_ev.payload->>'task_id')::text = t.id::text
     LEFT JOIN LATERAL (
       SELECT e2.created_at FROM events e2
       WHERE e2.member_id = $1 AND e2.type = 'task_assigned'
         AND (e2.payload->>'task_id')::text = t.id::text
       ORDER BY e2.created_at ASC LIMIT 1
     ) assign_ev ON true
     WHERE done_ev.member_id = $1 AND done_ev.type = 'task_status_changed'
       AND done_ev.payload->>'to' = 'DONE'
       AND done_ev.created_at >= $2 AND done_ev.created_at < $3`,
    [memberId, start, end],
  );
  const avgLeadTimeHours = leadTimeRes.rows[0].avg_hours
    ? parseFloat(parseFloat(leadTimeRes.rows[0].avg_hours).toFixed(1))
    : null;

  // 자리비움·회의 누적 시간 (분)
  const presenceRes = await pool.query<{ state: string; started: string; next_at: string | null }>(
    `SELECT payload->>'state' AS state,
            created_at AS started,
            LEAD(created_at) OVER (ORDER BY created_at) AS next_at
     FROM events
     WHERE member_id = $1 AND type = 'presence_changed'
       AND created_at >= $2 AND created_at < $3
     ORDER BY created_at`,
    [memberId, start, end],
  );

  // check_out 이벤트가 있으면 그 시각을, 없으면 현재 시각을 마지막 구간 종료로 사용
  const checkOutRes = await pool.query<{ created_at: string }>(
    `SELECT created_at FROM events
     WHERE member_id = $1 AND type = 'check_out'
       AND created_at >= $2 AND created_at < $3
     ORDER BY created_at DESC LIMIT 1`,
    [memberId, start, end],
  );
  const sessionEnd = checkOutRes.rows[0]
    ? new Date(checkOutRes.rows[0].created_at)
    : new Date();

  let awayMinutes = 0;
  let meetingMinutes = 0;
  for (const row of presenceRes.rows) {
    const startTime = new Date(row.started).getTime();
    const endTime = row.next_at ? new Date(row.next_at).getTime() : sessionEnd.getTime();
    const durationMin = Math.max(0, (endTime - startTime) / 60_000);
    if (row.state === 'away') awayMinutes += durationMin;
    if (row.state === 'meeting') meetingMinutes += durationMin;
  }
  awayMinutes = Math.round(awayMinutes);
  meetingMinutes = Math.round(meetingMinutes);

  // 배정 후 첫 열람까지 평균 대기 시간 (분)
  const viewDelayRes = await pool.query<{ avg_minutes: string | null }>(
    `SELECT AVG(EXTRACT(EPOCH FROM (view_ev.created_at - assign_ev.created_at)) / 60) AS avg_minutes
     FROM events assign_ev
     JOIN LATERAL (
       SELECT e2.created_at FROM events e2
       WHERE e2.member_id = $1 AND e2.type = 'task_viewed'
         AND (e2.payload->>'taskId')::text = (assign_ev.payload->>'task_id')::text
       ORDER BY e2.created_at ASC LIMIT 1
     ) view_ev ON true
     WHERE assign_ev.member_id = $1 AND assign_ev.type = 'task_assigned'
       AND assign_ev.created_at >= $2 AND assign_ev.created_at < $3`,
    [memberId, start, end],
  );
  const firstViewDelayMinutes = viewDelayRes.rows[0].avg_minutes
    ? parseFloat(parseFloat(viewDelayRes.rows[0].avg_minutes).toFixed(1))
    : null;

  return {
    assignedToday,
    completedToday,
    inProgress,
    overdue,
    rejected,
    avgLeadTimeHours,
    awayMinutes,
    meetingMinutes,
    firstViewDelayMinutes,
  };
}

// ── 항목 목록 조회 ──────────────────────────────────────────

/** 오늘 완료한 항목 (task_status_changed → DONE 이벤트 기반) */
export async function getCompletedItems(memberId: string, dateStr: string): Promise<DailyReportItem[]> {
  const { start, end } = kstDateRange(dateStr);
  const { rows } = await pool.query<{ id: string; title: string; done_criteria: string }>(
    `SELECT DISTINCT t.id, t.title, t.done_criteria
     FROM events e
     JOIN tasks t ON (e.payload->>'task_id')::text = t.id::text
     WHERE e.member_id = $1 AND e.type = 'task_status_changed'
       AND e.payload->>'to' = 'DONE'
       AND e.created_at >= $2 AND e.created_at < $3`,
    [memberId, start, end],
  );
  return rows.map((r) => ({ taskId: r.id, title: r.title, note: r.title }));
}

/** 현재 진행 중인 항목. 오늘 이벤트 없거나 기한 지남/내일 마감이면 blocker 표시 */
export async function getInProgressItems(memberId: string, dateStr: string): Promise<DailyReportItem[]> {
  const { start, end } = kstDateRange(dateStr);
  const tomorrow = new Date(new Date(dateStr).getTime() + 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);

  const { rows } = await pool.query<{ id: string; title: string; due: string | null; priority: string }>(
    `SELECT t.id, t.title, t.due::text, t.priority
     FROM tasks t
     WHERE t.assignee_id = $1 AND t.status = 'IN_PROGRESS'`,
    [memberId],
  );

  const items: DailyReportItem[] = [];
  for (const r of rows) {
    // 오늘 이벤트가 있는지 확인
    const { rows: evRows } = await pool.query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM events
       WHERE member_id = $1 AND (payload->>'task_id')::text = $2
         AND created_at >= $3 AND created_at < $4`,
      [memberId, r.id, start, end],
    );
    const hasEventsToday = parseInt(evRows[0].count, 10) > 0;

    const isOverdue = r.due !== null && r.due < dateStr;
    const isDueTomorrow = r.due === tomorrow;
    const isBlocker = !hasEventsToday || isOverdue || isDueTomorrow;

    let note = r.title;
    if (isBlocker) {
      const reasons: string[] = [];
      if (isOverdue) reasons.push('마감 지남');
      if (!hasEventsToday) reasons.push('오늘 활동 없음');
      if (isDueTomorrow) reasons.push('내일 마감');
      note = `[병목] ${r.title} (${reasons.join(', ')})`;
    }
    items.push({ taskId: r.id, title: r.title, note });
  }
  return items;
}

/** 내일 예정 항목: TODO 중 우선순위 높거나 마감 임박 */
export async function getTomorrowItems(memberId: string, dateStr: string): Promise<DailyReportItem[]> {
  const tomorrow = new Date(new Date(dateStr).getTime() + 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);
  const threeDaysLater = new Date(new Date(dateStr).getTime() + 3 * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10);

  const { rows } = await pool.query<{ id: string; title: string; due: string | null; priority: string }>(
    `SELECT t.id, t.title, t.due::text, t.priority
     FROM tasks t
     WHERE t.assignee_id = $1 AND t.status = 'TODO'
       AND (t.priority = 'HIGH' OR (t.due IS NOT NULL AND t.due <= $2))
     ORDER BY t.priority ASC, t.due ASC NULLS LAST`,
    [memberId, threeDaysLater],
  );

  return rows.map((r) => ({
    taskId: r.id,
    title: r.title,
    note: r.title,
  }));
}

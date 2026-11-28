// 데일리 리포트 및 기여도 요약 API 라우터
import { Router, type Request, type Response } from 'express';
import { requireMember, type MemberContext } from '../auth/middleware.ts';
import { generateReport, getReport, getReportHistory, isOnCooldown } from '../services/dailyReportService.ts';
import { todayKSTString, kstDateRange } from '../services/dailyStats.ts';
import { pool } from '../db/client.ts';
import { REPORT_HISTORY_MAX_DAYS, CONTRIBUTION_MAX_DAYS } from '../constants.ts';
import type { ContributionRow, ContributionSummary } from '@office/shared';

// ── 날짜 검증 유틸 ──────────────────────────────────────────

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(str: string): boolean {
  if (!DATE_REGEX.test(str)) return false;
  const d = new Date(str + 'T00:00:00Z');
  return !isNaN(d.getTime()) && d.toISOString().startsWith(str);
}

function daysBetween(from: string, to: string): number {
  const a = new Date(from + 'T00:00:00Z').getTime();
  const b = new Date(to + 'T00:00:00Z').getTime();
  return Math.round((b - a) / (24 * 60 * 60 * 1000));
}

// ── 권한 확인 ────────────────��──────────────────────────────

type PermResult = { ok: true } | { ok: false; status: number; error: string };

async function checkViewPermission(
  viewer: MemberContext,
  targetMemberId: string,
): Promise<PermResult> {
  if (viewer.role === 'admin') return { ok: true };
  if (viewer.id === targetMemberId) return { ok: true };
  if (viewer.role === 'lead') {
    const { rows } = await pool.query<{ team_id: string }>(
      'SELECT team_id FROM members WHERE id = $1',
      [targetMemberId],
    );
    if (rows[0] && rows[0].team_id === viewer.team_id) return { ok: true };
  }
  return { ok: false, status: 403, error: '다른 멤버의 리포트를 조회할 권한이 없습니다' };
}

// ── POST /api/reports/daily ─────────────────────────────────

async function handleGenerateReport(req: Request, res: Response): Promise<void> {
  const member = req.member!;
  const dateStr = todayKSTString();

  try {
    // 쿨다운 확인
    const existing = await isOnCooldown(member.id, dateStr);
    if (existing) {
      res.json(existing);
      return;
    }

    const report = await generateReport(member.id, member.name, dateStr);
    res.json(report);
  } catch (err) {
    console.error('[reportRoutes] POST /api/reports/daily 오류:', err);
    res.status(500).json({ error: '리포트 생성에 실패했습니다' });
  }
}

// ── GET /api/reports/daily ──────────────────────────────────

async function handleGetReport(req: Request, res: Response): Promise<void> {
  const member = req.member!;
  const date = (req.query.date as string) ?? todayKSTString();
  const targetMemberId = (req.query.memberId as string) ?? member.id;

  if (!isValidDate(date)) {
    res.status(400).json({ error: '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)' });
    return;
  }

  const perm = await checkViewPermission(member, targetMemberId);
  if (!perm.ok) {
    res.status(perm.status).json({ error: perm.error });
    return;
  }

  try {
    const report = await getReport(targetMemberId, date);
    if (!report) {
      res.status(404).json({ error: '해당 날짜의 리포트가 없습니다' });
      return;
    }
    res.json(report);
  } catch (err) {
    console.error('[reportRoutes] GET /api/reports/daily 오류:', err);
    res.status(500).json({ error: '리포트 조회에 실패했습니다' });
  }
}

// ── GET /api/reports/daily/history ──────────────────────────

async function handleGetHistory(req: Request, res: Response): Promise<void> {
  const member = req.member!;
  const targetMemberId = (req.query.memberId as string) ?? member.id;
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;

  if (!from || !to) {
    res.status(400).json({ error: 'from 과 to 파라미터가 필요합니다 (YYYY-MM-DD)' });
    return;
  }
  if (!isValidDate(from) || !isValidDate(to)) {
    res.status(400).json({ error: '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)' });
    return;
  }
  if (from > to) {
    res.status(400).json({ error: '시작일은 종료일 이전이어야 합니다' });
    return;
  }
  if (daysBetween(from, to) > REPORT_HISTORY_MAX_DAYS) {
    res.status(400).json({ error: `조회 기간은 최대 ${REPORT_HISTORY_MAX_DAYS}일입니다` });
    return;
  }

  const perm = await checkViewPermission(member, targetMemberId);
  if (!perm.ok) {
    res.status(perm.status).json({ error: perm.error });
    return;
  }

  try {
    const reports = await getReportHistory(targetMemberId, from, to);
    res.json(reports);
  } catch (err) {
    console.error('[reportRoutes] GET /api/reports/daily/history 오류:', err);
    res.status(500).json({ error: '리포트 이력 조회에 실패했습니다' });
  }
}

// ── GET /api/reports/contribution ───────────────────────────

async function handleGetContribution(req: Request, res: Response): Promise<void> {
  const member = req.member!;
  const from = req.query.from as string | undefined;
  const to = req.query.to as string | undefined;
  const teamId = (req.query.teamId as string) || null;

  if (!from || !to) {
    res.status(400).json({ error: 'from 과 to 파라미터가 필요합니다 (YYYY-MM-DD)' });
    return;
  }
  if (!isValidDate(from) || !isValidDate(to)) {
    res.status(400).json({ error: '날짜 형식이 올바르지 않습니다 (YYYY-MM-DD)' });
    return;
  }
  if (from > to) {
    res.status(400).json({ error: '시작일은 종료일 이전이어야 합니다' });
    return;
  }
  if (daysBetween(from, to) > CONTRIBUTION_MAX_DAYS) {
    res.status(400).json({ error: `조회 기간은 최대 ${CONTRIBUTION_MAX_DAYS}일입니다` });
    return;
  }

  // 권한 확인
  if (member.role === 'lead' && teamId && teamId !== member.team_id) {
    res.status(403).json({ error: '다른 팀의 기여도를 조회할 권한이 없습니다' });
    return;
  }

  try {
    const { start } = kstDateRange(from);
    const { end } = kstDateRange(to);
    // end 는 to 날짜의 KST 자정(익일 UTC 15:00) 이므로 to+1 일의 KST 시작까지 포함해야 함
    // kstDateRange(to).end 가 정확히 to+1 일의 UTC 15:00 이므로 그대로 사용

    // 멤버 목록 필터
    let memberFilter = '';
    const memberParams: unknown[] = [];
    if (teamId) {
      memberFilter = 'WHERE m.team_id = $1';
      memberParams.push(teamId);
    }

    const { rows: members } = await pool.query<{ id: string; name: string; team_id: string; role: string }>(
      `SELECT id, name, team_id, role FROM members ${memberFilter} ORDER BY name`,
      memberParams,
    );

    const rows: ContributionRow[] = [];
    for (const m of members) {
      // 완료 수
      const { rows: compRows } = await pool.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM events
         WHERE member_id = $1 AND type = 'task_status_changed'
           AND payload->>'to' = 'DONE'
           AND created_at >= $2 AND created_at < $3`,
        [m.id, start, end],
      );

      // 배정 수
      const { rows: assignRows } = await pool.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM events
         WHERE member_id = $1 AND type = 'task_assigned'
           AND created_at >= $2 AND created_at < $3`,
        [m.id, start, end],
      );

      // 반려 수
      const { rows: rejRows } = await pool.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM events
         WHERE member_id = $1 AND type = 'task_responded'
           AND payload->>'response' = 'REJECTED'
           AND created_at >= $2 AND created_at < $3`,
        [m.id, start, end],
      );

      // 평균 리드타임
      const { rows: ltRows } = await pool.query<{ avg_hours: string | null }>(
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
        [m.id, start, end],
      );

      // 자리비움·회의 시간
      const { rows: presRows } = await pool.query<{ state: string; started: string; next_at: string | null }>(
        `SELECT payload->>'state' AS state,
                created_at AS started,
                LEAD(created_at) OVER (ORDER BY created_at) AS next_at
         FROM events
         WHERE member_id = $1 AND type = 'presence_changed'
           AND created_at >= $2 AND created_at < $3
         ORDER BY created_at`,
        [m.id, start, end],
      );

      let awayMin = 0;
      let meetingMin = 0;
      for (const p of presRows) {
        const s = new Date(p.started).getTime();
        const e = p.next_at ? new Date(p.next_at).getTime() : end.getTime();
        const dur = Math.max(0, (e - s) / 60_000);
        if (p.state === 'away') awayMin += dur;
        if (p.state === 'meeting') meetingMin += dur;
      }

      // 리포트 일수
      const { rows: repRows } = await pool.query<{ count: string }>(
        `SELECT COUNT(*) AS count FROM daily_reports
         WHERE member_id = $1 AND report_date >= $2 AND report_date <= $3`,
        [m.id, from, to],
      );

      rows.push({
        memberId: m.id,
        memberName: m.name,
        teamId: m.team_id,
        role: m.role,
        completed: parseInt(compRows[0].count, 10),
        assigned: parseInt(assignRows[0].count, 10),
        rejected: parseInt(rejRows[0].count, 10),
        avgLeadTimeHours: ltRows[0].avg_hours
          ? parseFloat(parseFloat(ltRows[0].avg_hours).toFixed(1))
          : null,
        awayMinutes: Math.round(awayMin),
        meetingMinutes: Math.round(meetingMin),
        reportDays: parseInt(repRows[0].count, 10),
      });
    }

    // 권한 필터
    let filteredRows = rows;
    if (member.role === 'member') {
      filteredRows = rows.filter((r) => r.memberId === member.id);
    } else if (member.role === 'lead') {
      filteredRows = rows.filter((r) => r.teamId === member.team_id);
    }
    // admin: 전부

    const summary: ContributionSummary = {
      from,
      to,
      teamId,
      rows: filteredRows,
      generatedAt: new Date().toISOString(),
    };

    res.json(summary);
  } catch (err) {
    console.error('[reportRoutes] GET /api/reports/contribution 오류:', err);
    res.status(500).json({ error: '기여도 요약 조회에 실패했습니다' });
  }
}

// ── 라우터 조립 ─────────────────────────────────────────────

export function createReportRouter(): Router {
  const router = Router();
  router.post('/reports/daily', requireMember, (req, res) => void handleGenerateReport(req, res));
  router.get('/reports/daily/history', requireMember, (req, res) => void handleGetHistory(req, res));
  router.get('/reports/daily', requireMember, (req, res) => void handleGetReport(req, res));
  router.get('/reports/contribution', requireMember, (req, res) => void handleGetContribution(req, res));
  return router;
}

// 업무지시 체크리스트 라우터: /api/instruct, /api/tasks/*, /api/members, /api/workload
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { pool } from '../db/client.ts';
import { requireMember } from '../auth/middleware.ts';
import { decomposeInstruction } from '../services/claudeInstructService.ts';
import { getWorkloads } from '../services/workloadService.ts';
import { logEvent } from '../store/eventStore.ts';
import type { AssignResult, AssignRequest, InstructRequest, Member, SavedTask, TaskDraft } from '../types/task.ts';

function todayKST(): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).replace(/\. /g, '-').replace('.', '');
}

// ── GET /api/members ───────────────────────────────────────

async function handleGetMembers(_req: Request, res: Response): Promise<void> {
  try {
    const { rows } = await pool.query<{ id: string; name: string; role: string; team_id: string }>(
      'SELECT id, name, role, team_id FROM members ORDER BY name',
    );
    const { rows: taskCounts } = await pool.query<{ assignee_id: string }>(
      "SELECT assignee_id FROM tasks WHERE status != 'DONE'",
    );
    const countMap = new Map<string, number>();
    for (const row of taskCounts) {
      if (row.assignee_id) countMap.set(row.assignee_id, (countMap.get(row.assignee_id) ?? 0) + 1);
    }

    // 부하 지표 추가 (선택 필드 — 실패해도 기존 응답은 그대로)
    let workloadMap = new Map<string, { workloadLevel: string; dueToday: number; presence: string }>();
    try {
      const workloads = await getWorkloads();
      for (const w of workloads) {
        workloadMap.set(w.memberId, { workloadLevel: w.level, dueToday: w.dueToday, presence: w.presence });
      }
    } catch {
      // workload 집계 실패는 무시 — 기존 필드만 반환
    }

    const members = rows.map((m) => ({
      ...m,
      desk_position: null,
      currentTaskCount: countMap.get(m.id) ?? 0,
      ...workloadMap.get(m.id),
    }));
    res.json(members);
  } catch (err) {
    console.error('[taskRoutes] GET /api/members 오류:', err);
    res.status(500).json({ error: '멤버 목록 조회 실패' });
  }
}

// ── GET /api/workload ──────────────────────────────────────

async function handleGetWorkload(req: Request, res: Response): Promise<void> {
  const selfId = req.member!.id;
  try {
    const workloads = await getWorkloads([selfId]);
    // 민감 필드(password_hash 등)는 workloadService가 SELECT하지 않으므로 그대로 반환
    res.json(workloads);
  } catch (err) {
    console.error('[taskRoutes] GET /api/workload 오류:', err);
    res.status(500).json({ error: '부하 목록 조회 실패' });
  }
}

// ── GET /api/tasks/my ──────────────────────────────────────

async function handleGetMyTasks(req: Request, res: Response): Promise<void> {
  const memberId = req.member!.id;
  try {
    const { rows } = await pool.query<SavedTask & { authorName: string | null }>(
      `SELECT t.id, t.instruction_id, t.assignee_id, t.title, t.priority,
              t.done_criteria, t.due, t.status, t.attached_files AS "attachedFiles", t.created_at,
              m.name AS "authorName"
       FROM tasks t
       LEFT JOIN instructions i ON t.instruction_id = i.id
       LEFT JOIN members m ON i.author_id = m.id::text
       WHERE t.assignee_id = $1
       ORDER BY t.created_at DESC`,
      [memberId],
    );
    res.json(rows);
  } catch (err) {
    console.error('[taskRoutes] GET /api/tasks/my 오류:', err);
    res.status(500).json({ error: '내 업무 목록 조회 실패' });
  }
}

// ── PATCH /api/tasks/:id/status ────────────────────────────

async function handleUpdateTaskStatus(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { status } = req.body as { status?: string };
  const memberId = req.member!.id;

  if (!['TODO', 'IN_PROGRESS', 'DONE'].includes(status ?? '')) {
    res.status(400).json({ error: "status는 'TODO' | 'IN_PROGRESS' | 'DONE' 이어야 합니다" });
    return;
  }

  try {
    const { rows, rowCount } = await pool.query<SavedTask>(
      `UPDATE tasks SET status = $1
       WHERE id = $2 AND assignee_id = $3
       RETURNING id, instruction_id, assignee_id, title, priority, done_criteria, due, status, created_at`,
      [status, id, memberId],
    );
    if (rowCount === 0) {
      res.status(404).json({ error: '태스크를 찾을 수 없거나 권한이 없습니다' });
      return;
    }
    res.json(rows[0]);
  } catch (err) {
    console.error('[taskRoutes] PATCH /api/tasks/:id/status 오류:', err);
    res.status(500).json({ error: '태스크 상태 변경 실패' });
  }
}

// ── GET /api/tasks ─────────────────────────────────────────

async function handleGetTasks(req: Request, res: Response): Promise<void> {
  const { assigneeName } = req.query as { assigneeName?: string };
  try {
    let query: string;
    let params: unknown[];
    if (assigneeName) {
      query = `SELECT t.id, t.instruction_id, t.assignee_id, t.title, t.priority, t.done_criteria, t.due, t.status, t.created_at
               FROM tasks t JOIN members m ON t.assignee_id = m.id
               WHERE m.name = $1 ORDER BY t.created_at DESC`;
      params = [assigneeName];
    } else {
      query = 'SELECT id, instruction_id, assignee_id, title, priority, done_criteria, due, status, created_at FROM tasks ORDER BY created_at DESC';
      params = [];
    }
    const { rows } = await pool.query<SavedTask>(query, params);
    res.json(rows);
  } catch (err) {
    console.error('[taskRoutes] GET /api/tasks 오류:', err);
    res.status(500).json({ error: '태스크 목록 조회 실패' });
  }
}

// ── POST /api/instruct ─────────────────────────────────────

async function handleInstruct(req: Request, res: Response): Promise<void> {
  const { text, attachedFileNames } = req.body as Partial<InstructRequest>;
  const authorId = req.member!.id;

  if (!text || typeof text !== 'string' || text.trim().length === 0) {
    res.status(400).json({ error: 'text가 필요합니다' });
    return;
  }

  try {
    const { rows: members } = await pool.query<{ id: string; name: string; role: string; team_id: string; desk_position: unknown }>(
      'SELECT id, name, role, team_id, desk_position FROM members',
    );

    if (members.length === 0) {
      res.status(400).json({ error: '등록된 팀원이 없습니다' });
      return;
    }

    const { rows: taskCounts } = await pool.query<{ assignee_id: string }>(
      "SELECT assignee_id FROM tasks WHERE status != 'DONE'",
    );
    const countMap = new Map<string, number>();
    for (const row of taskCounts) {
      if (row.assignee_id) countMap.set(row.assignee_id, (countMap.get(row.assignee_id) ?? 0) + 1);
    }

    // 부하 지표 추가 (실패 시 무시)
    let workloadMap = new Map<string, { dueToday: number; dueTomorrow: number; overdue: number; level: string; presence: string }>();
    try {
      const workloads = await getWorkloads();
      for (const w of workloads) {
        workloadMap.set(w.memberId, { dueToday: w.dueToday, dueTomorrow: w.dueTomorrow, overdue: w.overdue, level: w.level, presence: w.presence });
      }
    } catch { /* workload 집계 실패는 무시 */ }

    const enrichedMembers: Member[] = members.map((m) => ({
      ...m,
      currentTaskCount: countMap.get(m.id) ?? 0,
      ...workloadMap.get(m.id),
    }));

    const drafts = await decomposeInstruction(
      enrichedMembers,
      todayKST(),
      text.trim(),
      attachedFileNames ?? [],
    );
    res.json(drafts);
  } catch (err) {
    const message = err instanceof Error ? err.message : '알 수 없는 오류';
    console.error('[taskRoutes] POST /api/instruct 오류:', err);
    res.status(500).json({ error: message });
  }
}

// ── POST /api/tasks/assign ─────────────────────────────────

async function handleAssign(req: Request, res: Response, io: Server): Promise<void> {
  const { instructionText, tasks, recommendation } = req.body as Partial<AssignRequest>;
  const authorId = req.member!.id;

  if (!instructionText || typeof instructionText !== 'string') {
    res.status(400).json({ error: 'instructionText가 필요합니다' });
    return;
  }
  if (!Array.isArray(tasks) || tasks.length === 0) {
    res.status(400).json({ error: 'tasks 배열이 필요합니다' });
    return;
  }

  try {
    const { rows: authorRows } = await pool.query<{ name: string }>(
      'SELECT name FROM members WHERE id = $1',
      [authorId],
    );
    const author = authorRows[0] ?? null;

    const { rows: instrRows } = await pool.query<{ id: string }>(
      "INSERT INTO instructions (author_id, text, source) VALUES ($1, $2, 'manual') RETURNING id",
      [authorId, instructionText],
    );
    const instruction = instrRows[0];
    if (!instruction) {
      res.status(500).json({ error: '지시 저장 실패' });
      return;
    }

    const saved: SavedTask[] = [];
    for (const t of tasks as TaskDraft[]) {
      const { rows } = await pool.query<SavedTask>(
        `INSERT INTO tasks (instruction_id, assignee_id, title, priority, done_criteria, due, status, attached_files)
         VALUES ($1, $2, $3, $4, $5, $6, 'TODO', $7)
         RETURNING id, instruction_id, assignee_id, title, priority, done_criteria, due, status,
                   attached_files AS "attachedFiles", created_at`,
        [instruction.id, t.assigneeId, t.title, t.priority ?? 'MEDIUM', t.done_criteria, t.due,
         t.attachedFiles ?? []],
      );
      if (rows[0]) saved.push(rows[0]);
    }

    for (const t of saved) {
      if (!t.assignee_id) continue;
      await pool.query(
        'INSERT INTO events (member_id, type, payload) VALUES ($1, $2, $3)',
        [t.assignee_id, 'task_assigned', JSON.stringify({ task_id: t.id, instruction_id: instruction.id, assigned_by: authorId })],
      ).catch((err) => console.warn('[taskRoutes] events 기록 오류 (무시):', (err as Error).message));
    }

    const assigneeIds = [...new Set(saved.map((t) => t.assignee_id).filter(Boolean))];
    const deskMap = new Map<string, unknown>();
    if (assigneeIds.length > 0) {
      const placeholders = assigneeIds.map((_, i) => `$${i + 1}`).join(', ');
      const { rows: deskData } = await pool.query<{ id: string; desk_position: unknown }>(
        `SELECT id, desk_position FROM members WHERE id IN (${placeholders})`,
        assigneeIds,
      );
      for (const row of deskData) deskMap.set(row.id, row.desk_position);
    }

    // recommendation 이벤트 기록 (선택 필드)
    if (recommendation && typeof recommendation.shownAlternativeId !== 'undefined') {
      const eventType = recommendation.accepted
        ? 'workload_recommendation_accepted'
        : 'workload_recommendation_declined';
      await logEvent(authorId, eventType, {
        shownAlternativeId: recommendation.shownAlternativeId,
        accepted: recommendation.accepted,
      });
    }

    const result: AssignResult = { instruction_id: instruction.id, tasks: saved };
    io.emit('task:assigned', {
      ...result,
      authorName: author?.name ?? authorId,
      deskPositions: Object.fromEntries(deskMap),
    });

    res.status(201).json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : '알 수 없는 오류';
    console.error('[taskRoutes] POST /api/tasks/assign 오류:', err);
    res.status(500).json({ error: message });
  }
}

// ── POST /api/tasks/:id/respond ────────────────────────────

async function handleRespondTask(req: Request, res: Response): Promise<void> {
  const { id } = req.params;
  const { response, reason } = req.body as { response?: string; reason?: string };
  if (!['ACCEPTED', 'REJECTED'].includes(response ?? '')) {
    res.status(400).json({ error: "response는 'ACCEPTED' 또는 'REJECTED' 여야 합니다" });
    return;
  }
  try {
    const { rowCount } = await pool.query(
      "UPDATE tasks SET status = $1 WHERE id = $2 AND status = 'TODO'",
      [response === 'ACCEPTED' ? 'IN_PROGRESS' : 'TODO', id],
    );
    if (rowCount === 0) { res.status(404).json({ error: '태스크를 찾을 수 없거나 이미 처리됐습니다' }); return; }
    if (reason) {
      await pool.query('INSERT INTO events (member_id, type, payload) VALUES ($1, $2, $3)', [
        req.member!.id, 'task_responded', JSON.stringify({ task_id: id, response, reason }),
      ]).catch((e) => console.warn('[taskRoutes] events 기록 오류 (무시):', (e as Error).message));
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[taskRoutes] POST /api/tasks/:id/respond 오류:', err);
    res.status(500).json({ error: '태스크 응답 처리 실패' });
  }
}

// ── 라우터 조립 ────────────────────────────────────────────

export function createTaskRouter(io: Server): Router {
  const router = Router();
  router.get('/members', requireMember, (req, res) => void handleGetMembers(req, res));
  router.get('/workload', requireMember, (req, res) => void handleGetWorkload(req, res));
  router.get('/tasks/my', requireMember, (req, res) => void handleGetMyTasks(req, res));
  router.patch('/tasks/:id/status', requireMember, (req, res) => void handleUpdateTaskStatus(req, res));
  router.get('/tasks', requireMember, (req, res) => void handleGetTasks(req, res));
  router.post('/tasks/:id/respond', requireMember, (req, res) => void handleRespondTask(req, res));
  router.post('/instruct', requireMember, (req, res) => void handleInstruct(req, res));
  router.post('/tasks/assign', requireMember, (req, res) => void handleAssign(req, res, io));
  return router;
}

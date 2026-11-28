// 업무지시 체크리스트 라우터: POST /api/instruct, POST /api/tasks/assign
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { pool } from '../db/client.ts';
import { decomposeInstruction } from '../services/claudeInstructService.ts';
import type { AssignRequest, AssignResult, InstructRequest, Member, SavedTask, TaskDraft } from '../types/task.ts';

function todayKST(): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).replace(/\. /g, '-').replace('.', '');
}

// ── POST /api/instruct ─────────────────────────────────────

async function handleInstruct(req: Request, res: Response): Promise<void> {
  const { authorId, text, attachedFileNames } = req.body as Partial<InstructRequest>;

  if (!authorId || typeof authorId !== 'string') {
    res.status(400).json({ error: 'authorId가 필요합니다' });
    return;
  }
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
      if (row.assignee_id) {
        countMap.set(row.assignee_id, (countMap.get(row.assignee_id) ?? 0) + 1);
      }
    }

    const enrichedMembers: Member[] = members.map((m) => ({
      ...m,
      currentTaskCount: countMap.get(m.id) ?? 0,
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
  const { authorId, instructionText, tasks } = req.body as Partial<AssignRequest>;

  if (!authorId || typeof authorId !== 'string') {
    res.status(400).json({ error: 'authorId가 필요합니다' });
    return;
  }
  if (!instructionText || typeof instructionText !== 'string') {
    res.status(400).json({ error: 'instructionText가 필요합니다' });
    return;
  }
  if (!Array.isArray(tasks) || tasks.length === 0) {
    res.status(400).json({ error: 'tasks 배열이 필요합니다' });
    return;
  }

  try {
    const { rows: authorRows } = await pool.query<{ name: string; desk_position: unknown }>(
      'SELECT name, desk_position FROM members WHERE id = $1',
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
        `INSERT INTO tasks (instruction_id, assignee_id, title, priority, done_criteria, due, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'TODO')
         RETURNING id, instruction_id, assignee_id, title, priority, done_criteria, due, status, created_at`,
        [instruction.id, t.assigneeId, t.title, t.priority ?? 'MEDIUM', t.done_criteria, t.due],
      );
      if (rows[0]) saved.push(rows[0]);
    }

    const eventRows = saved.map((t) => [t.assignee_id, 'task_assigned', JSON.stringify({ task_id: t.id, instruction_id: instruction.id, assigned_by: authorId })]);
    for (const [memberId, type, payload] of eventRows) {
      await pool.query(
        'INSERT INTO events (member_id, type, payload) VALUES ($1, $2, $3)',
        [memberId, type, payload],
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

// ── 라우터 조립 ────────────────────────────────────────────

export function createTaskRouter(io: Server): Router {
  const router = Router();
  router.post('/instruct', (req, res) => void handleInstruct(req, res));
  router.post('/tasks/assign', (req, res) => void handleAssign(req, res, io));
  return router;
}

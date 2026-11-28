// 업무지시 체크리스트 라우터: POST /api/instruct, POST /api/tasks/assign
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { supabase } from '../instruct/supabaseClient.ts';
import { decomposeInstruction } from '../services/claudeInstructService.ts';
import { canAssign, getRoleLevel } from '../utils/roleAuth.ts';
import type { AssignRequest, AssignResult, InstructRequest, Member, MemberRole, SavedTask, TaskDraft } from '../types/task.ts';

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

  // 지시자 직급 조회 + member 차단
  const { data: author, error: authorErr } = await supabase
    .from('members')
    .select('id, name, role')
    .eq('id', authorId)
    .single();

  if (authorErr || !author) {
    res.status(400).json({ error: '지시자 정보를 찾을 수 없습니다' });
    return;
  }
  if (author.role === 'member') {
    res.status(403).json({ error: '팀원(member) 직급은 업무를 지시할 수 없습니다' });
    return;
  }

  // 전체 팀원 목록 조회 → 지시자보다 직급이 낮은 팀원만 필터링
  const { data: allMembers, error: memberErr } = await supabase
    .from('members')
    .select('id, name, role, team_id, desk_position');

  if (memberErr) {
    console.error('[taskRoutes] 팀원 조회 오류:', memberErr);
    res.status(500).json({ error: `팀원 조회 실패: ${memberErr.message}` });
    return;
  }

  const lowerMembers = (allMembers ?? []).filter((m) => canAssign(author.role as MemberRole, m.role as MemberRole));

  if (lowerMembers.length === 0) {
    res.status(400).json({ error: '배정 가능한 하위 팀원이 없습니다' });
    return;
  }

  // 팀원별 미완료 태스크 수 집계
  const { data: taskCounts, error: countErr } = await supabase
    .from('tasks')
    .select('assignee_id')
    .neq('status', 'DONE');

  if (countErr) {
    console.error('[taskRoutes] 태스크 수 조회 오류:', countErr);
  }

  const countMap = new Map<string, number>();
  for (const row of taskCounts ?? []) {
    if (row.assignee_id) {
      countMap.set(row.assignee_id, (countMap.get(row.assignee_id) ?? 0) + 1);
    }
  }

  const enrichedMembers: Member[] = (lowerMembers as Omit<Member, 'currentTaskCount'>[]).map((m) => ({
    ...m,
    currentTaskCount: countMap.get(m.id) ?? 0,
  }));

  try {
    const drafts = await decomposeInstruction(
      enrichedMembers,
      todayKST(),
      text.trim(),
      attachedFileNames ?? [],
    );
    res.json(drafts);
  } catch (err) {
    const message = err instanceof Error ? err.message : '알 수 없는 오류';
    console.error('[taskRoutes] Claude 호출 오류:', err);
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

  // 지시자 직급 재조회 + RBAC 재검증
  const { data: author, error: authorErr } = await supabase
    .from('members')
    .select('name, role, desk_position')
    .eq('id', authorId)
    .single();

  if (authorErr || !author) {
    res.status(400).json({ error: '지시자 정보를 찾을 수 없습니다' });
    return;
  }
  if (author.role === 'member') {
    res.status(403).json({ error: '팀원(member) 직급은 업무를 지시할 수 없습니다' });
    return;
  }

  // 모든 assigneeId의 직급 조회
  const assigneeIds = [...new Set((tasks as TaskDraft[]).map((t) => t.assigneeId).filter((id): id is string => !!id))];
  if (assigneeIds.length > 0) {
    const { data: assignees, error: assigneeErr } = await supabase
      .from('members')
      .select('id, role')
      .in('id', assigneeIds);

    if (assigneeErr) {
      res.status(500).json({ error: `담당자 조회 실패: ${assigneeErr.message}` });
      return;
    }

    const roleMap = new Map<string, string>((assignees ?? []).map((m) => [m.id, m.role]));
    const forbidden = assigneeIds.find((id) => {
      const targetRole = roleMap.get(id) ?? 'member';
      return getRoleLevel(author.role) <= getRoleLevel(targetRole);
    });

    if (forbidden) {
      res.status(403).json({ error: '지시자보다 직급이 높거나 동일한 대상자에게는 배정할 수 없습니다' });
      return;
    }
  }

  // instructions 저장
  const { data: instruction, error: instrErr } = await supabase
    .from('instructions')
    .insert({ author_id: authorId, text: instructionText, source: 'manual' })
    .select('id')
    .single();

  if (instrErr || !instruction) {
    console.error('[taskRoutes] instruction 저장 오류:', instrErr);
    res.status(500).json({ error: `지시 저장 실패: ${instrErr?.message ?? '알 수 없는 오류'}` });
    return;
  }

  // tasks 저장
  const rows = (tasks as TaskDraft[]).map((t) => ({
    instruction_id: instruction.id,
    assignee_id: t.assigneeId,
    title: t.title,
    priority: t.priority ?? 'MEDIUM',
    done_criteria: t.done_criteria,
    due: t.due,
    status: 'TODO' as const,
  }));

  const { data: saved, error: taskErr } = await supabase
    .from('tasks')
    .insert(rows)
    .select('id, instruction_id, assignee_id, title, priority, done_criteria, due, status, created_at');

  if (taskErr || !saved) {
    console.error('[taskRoutes] tasks 저장 오류:', taskErr);
    res.status(500).json({ error: `태스크 저장 실패: ${taskErr?.message ?? '알 수 없는 오류'}` });
    return;
  }

  // events 로그
  const eventRows = (saved as SavedTask[]).map((t) => ({
    member_id: t.assignee_id,
    type: 'task_assigned',
    payload: { task_id: t.id, instruction_id: instruction.id, assigned_by: authorId },
  }));
  const { error: evtErr } = await supabase.from('events').insert(eventRows);
  if (evtErr) console.warn('[taskRoutes] events 기록 오류 (무시):', evtErr.message);

  // 담당자별 desk_position 조회
  const savedAssigneeIds = [...new Set((saved as SavedTask[]).map((t) => t.assignee_id).filter(Boolean))];
  const { data: deskData } = await supabase
    .from('members')
    .select('id, desk_position')
    .in('id', savedAssigneeIds as string[]);

  const deskMap = new Map<string, unknown>();
  for (const row of deskData ?? []) deskMap.set(row.id, row.desk_position);

  // task:assigned 브로드캐스트
  const result: AssignResult = { instruction_id: instruction.id, tasks: saved as SavedTask[] };
  io.emit('task:assigned', {
    ...result,
    authorName: author?.name ?? authorId,
    deskPositions: Object.fromEntries(deskMap),
  });

  res.status(201).json(result);
}

// ── 라우터 조립 ────────────────────────────────────────────

export function createTaskRouter(io: Server): Router {
  const router = Router();
  router.post('/instruct', (req, res) => void handleInstruct(req, res));
  router.post('/tasks/assign', (req, res) => void handleAssign(req, res, io));
  return router;
}

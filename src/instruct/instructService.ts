// 업무지시 서비스: DB 조회, Claude 호출, 저장 로직
import { supabase } from './supabaseClient.ts';
import { decomposeInstruction } from './claudeService.ts';
import type { AssignRequest, InstructRequest, Member, SavedTask, TaskDraft } from './types.ts';

function todayKST(): string {
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date()).replace(/\. /g, '-').replace('.', '');
}

export async function createDraft(req: InstructRequest): Promise<TaskDraft[]> {
  if (!supabase) throw new Error('Supabase 미설정 — 업무지시 기능을 사용할 수 없습니다');
  const { data: members, error } = await supabase
    .from('members')
    .select('id, name, role, team_id, desk_position');

  if (error) throw new Error(`팀원 조회 실패: ${error.message}`);
  if (!members || members.length === 0) throw new Error('등록된 팀원이 없습니다');

  return decomposeInstruction(
    members as Member[],
    todayKST(),
    req.text,
    req.attachedFileNames ?? [],
  );
}

export async function assignTasks(req: AssignRequest): Promise<SavedTask[]> {
  if (!supabase) throw new Error('Supabase 미설정 — 업무지시 기능을 사용할 수 없습니다');
  // instructions 삽입
  const { data: instruction, error: instrErr } = await supabase
    .from('instructions')
    .insert({ author_id: req.authorId, text: req.instructionText, source: 'manual' })
    .select('id')
    .single();

  if (instrErr || !instruction) throw new Error(`지시 저장 실패: ${instrErr?.message}`);

  const rows = req.tasks.map((t) => ({
    instruction_id: instruction.id,
    assignee_id: t.assigneeId,
    title: t.title,
    done_criteria: t.done_criteria,
    due: t.due,
    status: 'TODO' as const,
  }));

  const { data: saved, error: taskErr } = await supabase
    .from('tasks')
    .insert(rows)
    .select('id, instruction_id, assignee_id, title, done_criteria, due, status');

  if (taskErr || !saved) throw new Error(`태스크 저장 실패: ${taskErr?.message}`);

  return saved as SavedTask[];
}

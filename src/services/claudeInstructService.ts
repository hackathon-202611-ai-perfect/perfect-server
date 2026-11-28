// Claude API 호출 서비스: 자연어 지시 → 스마트 체크리스트 JSON 분해
import Anthropic from '@anthropic-ai/sdk';
import type { Member, TaskDraft } from '../types/task.ts';

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY가 설정되지 않았습니다. 서버 .env 파일을 확인해 주세요.');
  return new Anthropic({ apiKey });
}

// ── JSON 파싱 유틸 ─────────────────────────────────────────

export function extractJson(raw: string): string {
  // ```json ... ``` 혹은 ``` ... ``` 블록
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();

  // 첫 번째 [ ... ] 범위
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start !== -1 && end > start) return raw.slice(start, end + 1);

  return raw.trim();
}

function parseTaskDrafts(raw: string): TaskDraft[] {
  const json = extractJson(raw);

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    throw new Error(`JSON 파싱 실패: ${e instanceof Error ? e.message : String(e)}\n원문: ${json.slice(0, 200)}`);
  }

  if (!Array.isArray(parsed)) throw new Error('Claude 응답이 배열 형식이 아닙니다');

  return (parsed as Record<string, unknown>[]).map((item, i) => {
    if (typeof item.title !== 'string') throw new Error(`tasks[${i}].title 누락`);
    if (typeof item.assigneeName !== 'string') throw new Error(`tasks[${i}].assigneeName 누락`);
    if (typeof item.done_criteria !== 'string') throw new Error(`tasks[${i}].done_criteria 누락`);

    const priority = item.priority === 'HIGH' || item.priority === 'MEDIUM' || item.priority === 'LOW'
      ? item.priority
      : 'MEDIUM';

    return {
      title: item.title,
      assigneeId: typeof item.assigneeId === 'string' ? item.assigneeId : null,
      assigneeName: item.assigneeName,
      priority,
      due: typeof item.due === 'string' ? item.due : null,
      done_criteria: item.done_criteria,
      attachedFiles: Array.isArray(item.attachedFiles)
        ? (item.attachedFiles as unknown[]).filter((f): f is string => typeof f === 'string')
        : [],
      needs_confirm: Boolean(item.needs_confirm),
      workload_warning: typeof item.workload_warning === 'string' ? item.workload_warning : null,
    } satisfies TaskDraft;
  });
}

// ── 프롬프트 빌더 ──────────────────────────────────────────

function buildSystemPrompt(members: Member[], todayKST: string): string {
  const memberList = members
    .map((m) => {
      let line = `- id: ${m.id}, 이름: ${m.name}, 역할: ${m.role}, 현재 미완료 업무: ${m.currentTaskCount}개`;
      if (m.dueToday !== undefined) line += `, 오늘 마감: ${m.dueToday}건`;
      if (m.dueTomorrow !== undefined) line += `, 내일 마감: ${m.dueTomorrow}건`;
      if (m.overdue !== undefined) line += `, 기한 초과: ${m.overdue}건`;
      if (m.level) line += `, 부하 등급: ${m.level}`;
      if (m.presence) line += `, 자리 상태: ${m.presence}`;
      return line;
    })
    .join('\n');

  return `당신은 업무 지시를 체크리스트로 분해하는 AI 어시스턴트입니다.
오늘 날짜(KST): ${todayKST}

팀원 목록:
${memberList}

규칙:
1. 담당자가 불분명하면 역할 기반으로 추천하고 needs_confirm을 true로 설정.
2. 마감일이 명시되지 않았어도 문맥상 긴급도를 추론해 priority와 due를 결정.
3. done_criteria는 화면 공유 시 AI가 시각적으로 완료 여부를 판정할 수 있는 구체적 기준으로 작성.
4. attachedFiles는 첨부파일 목록 중 해당 업무와 연관된 파일명만 매핑.
5. 배정된 팀원의 currentTaskCount가 3개 이상이면 workload_warning에 경고 문구와 여유 있는 팀원 추천을 작성. 그렇지 않으면 null.
6. 반드시 순수 JSON 배열만 출력. 설명, 마크다운, 코드블록 금지.

출력 스키마(배열):
[{
  "title": string,
  "assigneeId": string | null,
  "assigneeName": string,
  "priority": "HIGH" | "MEDIUM" | "LOW",
  "due": string | null,
  "done_criteria": string,
  "attachedFiles": string[],
  "needs_confirm": boolean,
  "workload_warning": string | null
}]`;
}

// ── 공개 함수 ──────────────────────────────────────────────

export async function decomposeInstruction(
  members: Member[],
  todayKST: string,
  text: string,
  fileNames: string[],
): Promise<TaskDraft[]> {
  const userContent = fileNames.length > 0
    ? `첨부 파일: ${fileNames.join(', ')}\n\n업무 지시:\n${text}`
    : `업무 지시:\n${text}`;

  const client = getClient();

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const message = await client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: 4096,
        system: buildSystemPrompt(members, todayKST),
        messages: [{ role: 'user', content: userContent }],
      });

      const textBlock = message.content.find((b) => b.type === 'text');
      if (!textBlock || textBlock.type !== 'text') throw new Error('텍스트 응답이 없습니다');

      return parseTaskDrafts(textBlock.text);
    } catch (err) {
      if (attempt === 2) throw err;
      console.warn(`[claudeInstructService] 1차 시도 실패, 재시도:`, err instanceof Error ? err.message : err);
    }
  }

  throw new Error('체크리스트 분해 실패');
}

// Claude API 호출 서비스: 자연어 지시 → 체크리스트 JSON 분해
import Anthropic from '@anthropic-ai/sdk';
import type { Member, TaskDraft } from './types.ts';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function buildPrompt(members: Member[], todayKST: string, text: string, fileNames: string[]): string {
  const memberList = members.map((m) => `- id: ${m.id}, 이름: ${m.name}, 역할: ${m.role}`).join('\n');
  const files = fileNames.length > 0 ? `첨부 파일: ${fileNames.join(', ')}\n` : '';

  return `오늘 날짜(KST): ${todayKST}
${files}
팀원 목록:
${memberList}

아래 업무 지시를 체크리스트 JSON 배열로 분해해 줘.
담당자가 불분명하면 역할 기반으로 추천하고 needs_confirm을 true로 설정해.
done_criteria는 화면 공유 시 AI가 시각적으로 완료 여부를 판정할 수 있는 구체적 기준으로 작성해.

출력 형식(순수 JSON만, 설명 없이):
[{"title":"...","assigneeId":"<id 또는 null>","assigneeName":"...","due":"<ISO 8601 또는 null>","done_criteria":"...","needs_confirm":<true|false>}]

업무 지시:
${text}`;
}

function extractJson(raw: string): string {
  // ```json ... ``` 혹은 ``` ... ``` 블록 추출
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) return fenced[1].trim();

  // 첫 번째 [ ... ] 범위 추출
  const start = raw.indexOf('[');
  const end = raw.lastIndexOf(']');
  if (start !== -1 && end > start) return raw.slice(start, end + 1);

  return raw.trim();
}

function parseTaskDrafts(raw: string): TaskDraft[] {
  const json = extractJson(raw);
  const parsed = JSON.parse(json);
  if (!Array.isArray(parsed)) throw new Error('응답이 배열이 아닙니다');

  return parsed.map((item: Record<string, unknown>, i: number) => {
    if (typeof item.title !== 'string') throw new Error(`tasks[${i}].title 누락`);
    if (typeof item.assigneeName !== 'string') throw new Error(`tasks[${i}].assigneeName 누락`);
    if (typeof item.done_criteria !== 'string') throw new Error(`tasks[${i}].done_criteria 누락`);
    return {
      title: item.title,
      assigneeId: typeof item.assigneeId === 'string' ? item.assigneeId : null,
      assigneeName: item.assigneeName,
      due: typeof item.due === 'string' ? item.due : null,
      done_criteria: item.done_criteria,
      needs_confirm: Boolean(item.needs_confirm),
    } satisfies TaskDraft;
  });
}

export async function decomposeInstruction(
  members: Member[],
  todayKST: string,
  text: string,
  fileNames: string[],
): Promise<TaskDraft[]> {
  const prompt = buildPrompt(members, todayKST, text, fileNames);

  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const message = await client.messages.create({
        model: 'claude-opus-4-5',
        max_tokens: 2048,
        messages: [{ role: 'user', content: prompt }],
      });

      const textBlock = message.content.find((b) => b.type === 'text');
      if (!textBlock || textBlock.type !== 'text') throw new Error('텍스트 응답이 없습니다');

      return parseTaskDrafts(textBlock.text);
    } catch (err) {
      if (attempt === 2) throw err;
      console.warn(`[claudeService] 1차 시도 실패, 재시도 중:`, err);
    }
  }

  // 도달 불가 — TS 만족용
  throw new Error('분해 실패');
}

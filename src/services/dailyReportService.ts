// 데일리 리포트 생성 서비스: Claude LLM 요약 + 규칙 기반 폴백
import Anthropic from '@anthropic-ai/sdk';
import { jsonSchemaOutputFormat } from '@anthropic-ai/sdk/helpers/json-schema';
import type { DailyReport, DailyReportStats, DailyReportItem } from '@office/shared';
import { pool } from '../db/client.ts';
import { computeStats, getCompletedItems, getInProgressItems, getTomorrowItems, todayKSTString, kstDateRange } from './dailyStats.ts';
import { logEvent } from '../store/eventStore.ts';
import { REPORT_MODEL, REPORT_TIMEOUT_MS, REPORT_REGENERATE_COOLDOWN_MS } from '../constants.ts';

// ── LLM 스키마 ──────────────────────────────────────────────

const REPORT_SCHEMA = {
  name: 'daily_report',
  strict: true,
  schema: {
    type: 'object' as const,
    properties: {
      lines: {
        type: 'object' as const,
        properties: {
          completed: { type: 'string' as const, description: '오늘 완료한 일 요약 (80자 이내)' },
          blockers: { type: 'string' as const, description: '진행 중/병목 요약 (80자 이내)' },
          tomorrow: { type: 'string' as const, description: '내일 우선 업무 요약 (80자 이내)' },
        },
        required: ['completed', 'blockers', 'tomorrow'] as const,
        additionalProperties: false,
      },
      completedNotes: {
        type: 'array' as const,
        items: {
          type: 'object' as const,
          properties: {
            taskId: { type: 'string' as const },
            note: { type: 'string' as const },
          },
          required: ['note'] as const,
          additionalProperties: false,
        },
      },
      inProgressNotes: {
        type: 'array' as const,
        items: {
          type: 'object' as const,
          properties: {
            taskId: { type: 'string' as const },
            note: { type: 'string' as const },
          },
          required: ['note'] as const,
          additionalProperties: false,
        },
      },
      tomorrowNotes: {
        type: 'array' as const,
        items: {
          type: 'object' as const,
          properties: {
            taskId: { type: 'string' as const },
            note: { type: 'string' as const },
          },
          required: ['note'] as const,
          additionalProperties: false,
        },
      },
    },
    required: ['lines', 'completedNotes', 'inProgressNotes', 'tomorrowNotes'] as const,
    additionalProperties: false,
  },
};

const SYSTEM_PROMPT = `당신은 업무 데일리 리포트를 작성하는 AI 어시스턴트입니다.
입력으로 오늘의 업무 통계와 업무 목록이 주어집니다.

규칙:
1. 숫자는 입력에 있는 값만 사용하고 새로운 숫자를 만들지 마세요.
2. lines의 각 줄은 80자 이내 한 문장으로 작성하세요.
3. 병목은 이유(마감 지남, 오래 멈춤, 반려 등)를 함께 적으세요.
4. 내일 우선은 마감일이나 우선순위를 근거로 작성하세요.
5. 개인 평가나 감시 표현 없이 사실만 기술하세요.
6. 입력에 없는 업무를 만들어내지 마세요.
7. 각 업무에 대한 note는 한줄 요약으로 작성하세요.`;

// ── LLM 타입 ────────────────────────────────────────────────

interface LLMNoteItem {
  taskId?: string;
  note: string;
}

interface LLMResponse {
  lines: { completed: string; blockers: string; tomorrow: string };
  completedNotes: LLMNoteItem[];
  inProgressNotes: LLMNoteItem[];
  tomorrowNotes: LLMNoteItem[];
}

// ── 규칙 기반 폴백 ──────────────────────────────────────────

function buildRuleFallback(
  stats: DailyReportStats,
  completed: DailyReportItem[],
  inProgressItems: DailyReportItem[],
  tomorrowItems: DailyReportItem[],
): {
  lines: DailyReport['lines'];
  completedItems: DailyReportItem[];
  inProgressItems: DailyReportItem[];
  tomorrowItems: DailyReportItem[];
} {
  const linesCompleted = stats.completedToday > 0
    ? `완료 ${stats.completedToday}건`
    : '완료 없음';

  let linesBlockers = '진행 중 이슈 없음';
  if (stats.overdue > 0 && stats.inProgress > 0) {
    linesBlockers = `진행 중 ${stats.inProgress}건, 기한 초과 ${stats.overdue}건`;
  } else if (stats.overdue > 0) {
    linesBlockers = `기한 초과 ${stats.overdue}건`;
  } else if (stats.inProgress > 0) {
    linesBlockers = `진행 중 ${stats.inProgress}건`;
  }

  let linesTomorrow = '예정된 업무 없음';
  if (tomorrowItems.length > 0) {
    linesTomorrow = `내일 우선 ${tomorrowItems.length}건: ${tomorrowItems.slice(0, 2).map((t) => t.title).join(', ')}`;
    if (linesTomorrow.length > 80) linesTomorrow = linesTomorrow.slice(0, 77) + '...';
  }

  return {
    lines: { completed: linesCompleted, blockers: linesBlockers, tomorrow: linesTomorrow },
    completedItems: completed.map((c) => ({ ...c, note: c.title })),
    inProgressItems: inProgressItems.map((ip) => ({ ...ip })),
    tomorrowItems: tomorrowItems.map((t) => ({ ...t, note: t.title })),
  };
}

// ── LLM 호출 ────────────────────────────────────────────────

function buildUserPrompt(
  stats: DailyReportStats,
  completed: DailyReportItem[],
  inProgressItems: DailyReportItem[],
  tomorrowItems: DailyReportItem[],
): string {
  const safeItems = (items: DailyReportItem[]) =>
    items.map((i) => ({ taskId: i.taskId, title: i.title }));

  return JSON.stringify({
    stats,
    completed: safeItems(completed),
    inProgress: safeItems(inProgressItems),
    tomorrow: safeItems(tomorrowItems),
  });
}

function mergeNotes(
  items: DailyReportItem[],
  notes: LLMNoteItem[],
): DailyReportItem[] {
  return items.map((item) => {
    const matched = notes.find((n) => n.taskId && n.taskId === item.taskId);
    return {
      ...item,
      note: matched?.note ?? item.note,
    };
  });
}

async function callLLM(
  stats: DailyReportStats,
  completed: DailyReportItem[],
  inProgressItems: DailyReportItem[],
  tomorrowItems: DailyReportItem[],
): Promise<LLMResponse | null> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    console.info('[dailyReport] ANTHROPIC_API_KEY 미설정: 규칙 기반 폴백 사용');
    return null;
  }

  try {
    const client = new Anthropic({ apiKey });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REPORT_TIMEOUT_MS);

    const message = await client.messages.create(
      {
        model: REPORT_MODEL,
        max_tokens: 2048,
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: buildUserPrompt(stats, completed, inProgressItems, tomorrowItems) }],
        output_config: {
          effort: 'medium',
          format: jsonSchemaOutputFormat(REPORT_SCHEMA.schema),
        },
      },
      { signal: controller.signal },
    );

    clearTimeout(timer);

    if (message.stop_reason === 'refusal') {
      console.warn('[dailyReport] LLM 거부: 규칙 기반 폴백 사용');
      return null;
    }

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') return null;

    const parsed = JSON.parse(textBlock.text) as LLMResponse;
    if (!parsed.lines || !parsed.completedNotes || !parsed.inProgressNotes || !parsed.tomorrowNotes) {
      console.warn('[dailyReport] LLM 응답 스키마 불일치: 규칙 기반 폴백 사용');
      return null;
    }

    return parsed;
  } catch (err) {
    console.warn('[dailyReport] LLM 호출 실패: 규칙 기반 폴백 사용 -', (err as Error).message);
    return null;
  }
}

// ── 공개 함수 ───────────────────────────────────────────────

/** 데일리 리포트 생성 (LLM 시도 → 규칙 폴백 → DB 저장) */
export async function generateReport(
  memberId: string,
  memberName: string,
  dateStr?: string,
): Promise<DailyReport> {
  const reportDate = dateStr ?? todayKSTString();

  const [stats, completed, inProgress, tomorrow] = await Promise.all([
    computeStats(memberId, reportDate),
    getCompletedItems(memberId, reportDate),
    getInProgressItems(memberId, reportDate),
    getTomorrowItems(memberId, reportDate),
  ]);

  let lines: DailyReport['lines'];
  let completedItems: DailyReportItem[];
  let inProgressItems: DailyReportItem[];
  let tomorrowItems: DailyReportItem[];
  let generatedBy: 'llm' | 'rule';
  let model: string | null = null;

  const llmResult = await callLLM(stats, completed, inProgress, tomorrow);

  if (llmResult) {
    lines = llmResult.lines;
    completedItems = mergeNotes(completed, llmResult.completedNotes);
    inProgressItems = mergeNotes(inProgress, llmResult.inProgressNotes);
    tomorrowItems = mergeNotes(tomorrow, llmResult.tomorrowNotes);
    generatedBy = 'llm';
    model = REPORT_MODEL;
  } else {
    const fallback = buildRuleFallback(stats, completed, inProgress, tomorrow);
    lines = fallback.lines;
    completedItems = fallback.completedItems;
    inProgressItems = fallback.inProgressItems;
    tomorrowItems = fallback.tomorrowItems;
    generatedBy = 'rule';
  }

  // UPSERT
  const { rows } = await pool.query<{ id: string; created_at: string; updated_at: string }>(
    `INSERT INTO daily_reports (member_id, report_date, lines, completed, in_progress, tomorrow, stats, generated_by, model)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (member_id, report_date)
     DO UPDATE SET lines = $3, completed = $4, in_progress = $5, tomorrow = $6,
                   stats = $7, generated_by = $8, model = $9, updated_at = NOW()
     RETURNING id, created_at, updated_at`,
    [
      memberId,
      reportDate,
      JSON.stringify(lines),
      JSON.stringify(completedItems),
      JSON.stringify(inProgressItems),
      JSON.stringify(tomorrowItems),
      JSON.stringify(stats),
      generatedBy,
      model,
    ],
  );

  const row = rows[0];

  // 퇴근 이벤트 기록
  await logEvent(memberId, 'check_out', { report_id: row.id, date: reportDate });

  return {
    id: row.id,
    memberId,
    memberName,
    date: reportDate,
    lines,
    completed: completedItems,
    inProgress: inProgressItems,
    tomorrow: tomorrowItems,
    stats,
    generatedBy,
    generatedAt: row.updated_at,
  };
}

/** 특정 날짜의 리포트 조회 */
export async function getReport(memberId: string, dateStr: string): Promise<DailyReport | null> {
  const { rows } = await pool.query<{
    id: string;
    member_id: string;
    report_date: string;
    lines: DailyReport['lines'];
    completed: DailyReportItem[];
    in_progress: DailyReportItem[];
    tomorrow: DailyReportItem[];
    stats: DailyReportStats;
    generated_by: 'llm' | 'rule';
    updated_at: string;
  }>(
    `SELECT r.id, r.member_id, r.report_date::text, r.lines, r.completed, r.in_progress, r.tomorrow,
            r.stats, r.generated_by, r.updated_at,
            m.name AS member_name
     FROM daily_reports r
     JOIN members m ON r.member_id = m.id
     WHERE r.member_id = $1 AND r.report_date = $2`,
    [memberId, dateStr],
  );

  if (!rows[0]) return null;
  const r = rows[0] as typeof rows[0] & { member_name: string };

  return {
    id: r.id,
    memberId: r.member_id,
    memberName: r.member_name,
    date: r.report_date,
    lines: r.lines,
    completed: r.completed,
    inProgress: r.in_progress,
    tomorrow: r.tomorrow,
    stats: r.stats,
    generatedBy: r.generated_by,
    generatedAt: r.updated_at,
  };
}

/** 리포트 이력 조회 (최대 31일) */
export async function getReportHistory(
  memberId: string,
  from: string,
  to: string,
): Promise<DailyReport[]> {
  const { rows } = await pool.query<{
    id: string;
    member_id: string;
    report_date: string;
    lines: DailyReport['lines'];
    completed: DailyReportItem[];
    in_progress: DailyReportItem[];
    tomorrow: DailyReportItem[];
    stats: DailyReportStats;
    generated_by: 'llm' | 'rule';
    updated_at: string;
    member_name: string;
  }>(
    `SELECT r.id, r.member_id, r.report_date::text, r.lines, r.completed, r.in_progress, r.tomorrow,
            r.stats, r.generated_by, r.updated_at,
            m.name AS member_name
     FROM daily_reports r
     JOIN members m ON r.member_id = m.id
     WHERE r.member_id = $1 AND r.report_date >= $2 AND r.report_date <= $3
     ORDER BY r.report_date DESC`,
    [memberId, from, to],
  );

  return rows.map((r) => ({
    id: r.id,
    memberId: r.member_id,
    memberName: r.member_name,
    date: r.report_date,
    lines: r.lines,
    completed: r.completed,
    inProgress: r.in_progress,
    tomorrow: r.tomorrow,
    stats: r.stats,
    generatedBy: r.generated_by,
    generatedAt: r.updated_at,
  }));
}

/** 리포트 쿨다운 확인: 오늘 리포트가 있고 1분 내 갱신이면 true */
export async function isOnCooldown(memberId: string, dateStr: string): Promise<DailyReport | null> {
  const report = await getReport(memberId, dateStr);
  if (!report) return null;

  const updatedAt = new Date(report.generatedAt).getTime();
  if (Date.now() - updatedAt < REPORT_REGENERATE_COOLDOWN_MS) {
    return report;
  }
  return null;
}

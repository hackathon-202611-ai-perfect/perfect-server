// AI 균형 배정 추천 서비스: LLM 기반 대안 추천 + 규칙 기반 fallback
import Anthropic from '@anthropic-ai/sdk';
import {
  WORKLOAD_ADVISOR_TIMEOUT_MS,
  WORKLOAD_CACHE_TTL_MS,
  WORKLOAD_MODEL,
  WORKLOAD_RATE_LIMIT_PER_MIN,
} from '../constants.ts';
import { logEvent } from '../store/eventStore.ts';
import { getWorkloadLevel, type WorkloadSummary } from './workloadService.ts';

// ── 타입 ───────────────────────────────────────────────────────

export interface RecommendRequest {
  title: string;
  doneCriteria?: string;
  priority?: 'HIGH' | 'MEDIUM' | 'LOW';
  due?: string | null;
  assigneeId: string;
}

export interface RecommendResult {
  needed: boolean;
  assignee: { id: string; name: string; level: string; presence: string };
  alternative: { id: string; name: string; level: string; presence: string } | null;
  message: string;
  reasons: string[];
  generatedBy: 'ai' | 'rule';
}

// ── 캐시·빈도 제한 ─────────────────────────────────────────────

interface CacheEntry {
  result: RecommendResult;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

function cacheKey(req: RecommendRequest): string {
  return `${req.assigneeId}|${req.title}|${req.due ?? ''}|${req.priority ?? ''}`;
}

function getCached(req: RecommendRequest): RecommendResult | null {
  const entry = cache.get(cacheKey(req));
  if (!entry || Date.now() > entry.expiresAt) return null;
  return entry.result;
}

function setCached(req: RecommendRequest, result: RecommendResult): void {
  cache.set(cacheKey(req), { result, expiresAt: Date.now() + WORKLOAD_CACHE_TTL_MS });
}

// memberId → 분당 호출 기록
const rateLimitMap = new Map<string, number[]>();

export function checkRateLimit(memberId: string): boolean {
  const now = Date.now();
  const windowStart = now - 60000;
  const calls = (rateLimitMap.get(memberId) ?? []).filter((t) => t > windowStart);
  if (calls.length >= WORKLOAD_RATE_LIMIT_PER_MIN) return false;
  calls.push(now);
  rateLimitMap.set(memberId, calls);
  return true;
}

// ── 추천 필요 여부 판단 ────────────────────────────────────────

function needsRecommendation(assignee: WorkloadSummary): boolean {
  return assignee.level === 'overloaded' || assignee.presence === 'offline' || assignee.presence === 'away';
}

// ── 후보 선택 ──────────────────────────────────────────────────

function pickCandidates(
  workloads: WorkloadSummary[],
  assignee: WorkloadSummary,
  selfId: string,
  excludeIds: Set<string>,
): WorkloadSummary[] {
  return workloads
    .filter(
      (w) =>
        w.memberId !== assignee.memberId &&
        w.memberId !== selfId &&
        !excludeIds.has(w.memberId) &&
        w.team_id === assignee.team_id,
    )
    .sort((a, b) => a.score - b.score)
    .slice(0, 3);
}

// ── 규칙 기반 fallback ─────────────────────────────────────────

function ruleFallback(
  assignee: WorkloadSummary,
  candidates: WorkloadSummary[],
  reasons: string[],
): RecommendResult {
  const best = candidates[0] ?? null;
  return {
    needed: true,
    assignee: { id: assignee.memberId, name: assignee.name, level: assignee.level, presence: assignee.presence },
    alternative: best
      ? { id: best.memberId, name: best.name, level: best.level, presence: best.presence }
      : null,
    message: best
      ? `${assignee.name}님 대신 ${best.name}님(${best.level})을 추천합니다.`
      : `${assignee.name}님이 과부하이지만 같은 팀의 여유 담당자가 없습니다.`,
    reasons,
    generatedBy: 'rule',
  };
}

// ── LLM 추천 ──────────────────────────────────────────────────

interface LlmOutput {
  recommendedMemberId: string | null;
  message: string;
  reasons: string[];
}

async function callLlm(
  req: RecommendRequest,
  assignee: WorkloadSummary,
  candidates: WorkloadSummary[],
): Promise<LlmOutput> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY 미설정');

  const client = new Anthropic({ apiKey });

  const candidateList = candidates
    .map(
      (c) =>
        `  - id: ${c.memberId}, 이름: ${c.name}, 역할: ${c.role}, 부하: ${c.level}(점수 ${c.score}), 자리: ${c.presence}, 오늘마감: ${c.dueToday}건`,
    )
    .join('\n');

  const systemPrompt = `당신은 업무 배정 최적화 AI입니다. 담당자의 현재 부하와 자리 상태를 보고, 같은 팀 후보 중 가장 적합한 대안을 추천합니다.

규칙:
1. recommendedMemberId는 반드시 후보 목록의 id 중 하나이거나 null이어야 합니다.
2. 모든 후보가 overloaded이면 null을 반환합니다.
3. reasons는 2-3문장 이내 한국어로 작성합니다.
4. JSON만 출력하세요.`;

  const userPrompt = `업무: "${req.title}"
우선순위: ${req.priority ?? 'MEDIUM'}
마감: ${req.due ?? '없음'}

현재 담당자:
  - id: ${assignee.memberId}, 이름: ${assignee.name}, 부하: ${assignee.level}(점수 ${assignee.score}), 자리: ${assignee.presence}, 오늘마감: ${assignee.dueToday}건

같은 팀 후보 (최대 3명):
${candidateList || '  (후보 없음)'}

추천 결과를 JSON으로 출력하세요:
{"recommendedMemberId": string | null, "message": string, "reasons": string[]}`;

  const schema = {
    type: 'object' as const,
    properties: {
      recommendedMemberId: { type: ['string', 'null'] },
      message: { type: 'string' },
      reasons: { type: 'array', items: { type: 'string' } },
    },
    required: ['recommendedMemberId', 'message', 'reasons'],
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WORKLOAD_ADVISOR_TIMEOUT_MS);

  try {
    // structured outputs via beta
    const response = await (client.beta.messages as any).create(
      {
        model: WORKLOAD_MODEL,
        max_tokens: 512,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
        output_config: { effort: 'low' },
        betas: ['output-schema-2025-10-22'],
        output_schema: schema,
      },
      { signal: controller.signal },
    ).catch(() =>
      // beta 미지원 시 일반 호출로 fallback
      client.messages.create(
        {
          model: WORKLOAD_MODEL,
          max_tokens: 512,
          system: systemPrompt,
          messages: [{ role: 'user', content: userPrompt }],
        },
        { signal: controller.signal },
      ),
    );

    if (response.stop_reason === 'end_turn' || response.stop_reason === 'stop_sequence') {
      const textBlock = response.content.find((b: any) => b.type === 'text');
      if (!textBlock || textBlock.type !== 'text') throw new Error('텍스트 응답 없음');

      let parsed: LlmOutput;
      try {
        const raw = textBlock.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
        parsed = JSON.parse(raw) as LlmOutput;
      } catch {
        throw new Error(`JSON 파싱 실패: ${textBlock.text.slice(0, 200)}`);
      }
      return parsed;
    }

    throw new Error(`LLM stop_reason: ${response.stop_reason}`);
  } finally {
    clearTimeout(timer);
  }
}

// ── 공개 함수 ──────────────────────────────────────────────────

export async function getRecommendation(
  req: RecommendRequest,
  workloads: WorkloadSummary[],
  selfId: string,
  adminIds: Set<string>,
  requesterId: string,
): Promise<RecommendResult> {
  const assignee = workloads.find((w) => w.memberId === req.assigneeId);
  if (!assignee) {
    return {
      needed: false,
      assignee: { id: req.assigneeId, name: '알 수 없음', level: 'unknown', presence: 'unknown' },
      alternative: null,
      message: '담당자 정보를 찾을 수 없습니다.',
      reasons: [],
      generatedBy: 'rule',
    };
  }

  // 추천 불필요
  if (!needsRecommendation(assignee)) {
    const result: RecommendResult = {
      needed: false,
      assignee: { id: assignee.memberId, name: assignee.name, level: assignee.level, presence: assignee.presence },
      alternative: null,
      message: `${assignee.name}님은 현재 여유 있습니다.`,
      reasons: [],
      generatedBy: 'rule',
    };
    return result;
  }

  // 캐시 확인
  const cached = getCached(req);
  if (cached) return cached;

  const excludeIds = new Set([...adminIds, selfId]);
  const candidates = pickCandidates(workloads, assignee, selfId, excludeIds);

  const reasons: string[] = [];
  if (assignee.level === 'overloaded') reasons.push(`${assignee.name}님은 현재 과부하 상태입니다 (점수 ${assignee.score}).`);
  if (assignee.presence === 'offline') reasons.push(`${assignee.name}님이 현재 오프라인입니다.`);
  if (assignee.presence === 'away') reasons.push(`${assignee.name}님이 현재 자리를 비웠습니다.`);

  let result: RecommendResult;

  try {
    const llmOutput = await callLlm(req, assignee, candidates);
    const candidateIds = new Set(candidates.map((c) => c.memberId));
    let recommended =
      llmOutput.recommendedMemberId && candidateIds.has(llmOutput.recommendedMemberId)
        ? workloads.find((w) => w.memberId === llmOutput.recommendedMemberId) ?? null
        : null;

    // 후보 밖 id → 1순위로 교체
    if (llmOutput.recommendedMemberId && !candidateIds.has(llmOutput.recommendedMemberId)) {
      recommended = candidates[0] ?? null;
    }

    result = {
      needed: true,
      assignee: { id: assignee.memberId, name: assignee.name, level: assignee.level, presence: assignee.presence },
      alternative: recommended
        ? { id: recommended.memberId, name: recommended.name, level: recommended.level, presence: recommended.presence }
        : null,
      message: llmOutput.message,
      reasons: [...reasons, ...llmOutput.reasons],
      generatedBy: 'ai',
    };
  } catch (err) {
    console.warn('[workloadAdvisor] LLM 실패, 규칙 기반 fallback:', err instanceof Error ? err.message : String(err));
    result = ruleFallback(assignee, candidates, reasons);
  }

  setCached(req, result);

  await logEvent(requesterId, 'workload_recommended', {
    assigneeId: req.assigneeId,
    alternativeId: result.alternative?.id ?? null,
    generatedBy: result.generatedBy,
    needed: result.needed,
  }).catch((e) => console.warn('[workloadAdvisor] logEvent 실패 (무시):', (e as Error).message));

  return result;
}

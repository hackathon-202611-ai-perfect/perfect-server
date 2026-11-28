// 워크로드 추천 라우터: POST /api/workload/recommend
import { Router, type Request, type Response } from 'express';
import { requireMember } from '../auth/middleware.ts';
import { pool } from '../db/client.ts';
import { checkRateLimit, getRecommendation, type RecommendRequest } from '../services/workloadAdvisor.ts';
import { getWorkloads } from '../services/workloadService.ts';

// ── POST /api/workload/recommend ───────────────────────────────

async function handleRecommend(req: Request, res: Response): Promise<void> {
  const selfId = req.member!.id;

  // 빈도 제한
  if (!checkRateLimit(selfId)) {
    res.status(429).json({ error: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' });
    return;
  }

  const { title, doneCriteria, priority, due, assigneeId } = req.body as Partial<RecommendRequest>;

  // 입력 검증
  if (!title || typeof title !== 'string' || title.trim().length === 0) {
    res.status(400).json({ error: 'title이 필요합니다' });
    return;
  }
  if (title.length > 200) {
    res.status(400).json({ error: 'title은 200자 이하여야 합니다' });
    return;
  }
  if (doneCriteria !== undefined && typeof doneCriteria === 'string' && doneCriteria.length > 1000) {
    res.status(400).json({ error: 'doneCriteria는 1000자 이하여야 합니다' });
    return;
  }
  if (!assigneeId || typeof assigneeId !== 'string') {
    res.status(400).json({ error: 'assigneeId가 필요합니다' });
    return;
  }
  if (priority !== undefined && !['HIGH', 'MEDIUM', 'LOW'].includes(priority)) {
    res.status(400).json({ error: "priority는 'HIGH' | 'MEDIUM' | 'LOW' 이어야 합니다" });
    return;
  }

  try {
    // admin 멤버 ID 목록 (역할이 'admin'인 멤버는 추천 제외)
    const { rows: adminRows } = await pool.query<{ id: string }>(
      "SELECT id FROM members WHERE role = 'admin'",
    );
    const adminIds = new Set(adminRows.map((r) => r.id));

    const workloads = await getWorkloads();

    const recommendReq: RecommendRequest = {
      title: title.trim(),
      doneCriteria: typeof doneCriteria === 'string' ? doneCriteria : undefined,
      priority: priority as RecommendRequest['priority'],
      due: typeof due === 'string' ? due : null,
      assigneeId,
    };

    const result = await getRecommendation(recommendReq, workloads, selfId, adminIds, selfId);
    res.json(result);
  } catch (err) {
    console.error('[workloadRoutes] POST /api/workload/recommend 오류:', err);
    res.status(500).json({ error: '추천 조회 실패' });
  }
}

// ── 라우터 조립 ────────────────────────────────────────────────

export function createWorkloadRouter(): Router {
  const router = Router();
  router.post('/workload/recommend', requireMember, (req, res) => void handleRecommend(req, res));
  return router;
}

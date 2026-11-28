// 업무지시 라우터: POST /api/instruct, POST /api/tasks/assign
import { Router, type Request, type Response } from 'express';
import type { Server } from 'socket.io';
import { createDraft, assignTasks } from './instructService.ts';
import type { AssignRequest, InstructRequest } from './types.ts';

export function createInstructRouter(io: Server): Router {
  const router = Router();

  // POST /api/instruct — 체크리스트 초안 생성 (저장 없음)
  router.post('/instruct', async (req: Request, res: Response) => {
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
      const drafts = await createDraft({ authorId, text: text.trim(), attachedFileNames });
      res.json(drafts);
    } catch (err) {
      const message = err instanceof Error ? err.message : '알 수 없는 오류';
      console.error('[instruct] POST /api/instruct 오류:', err);
      res.status(500).json({ error: message });
    }
  });

  // POST /api/tasks/assign — 체크리스트 확정 및 배정
  router.post('/tasks/assign', async (req: Request, res: Response) => {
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
      const saved = await assignTasks({ authorId, instructionText, tasks });
      io.emit('task:created', { tasks: saved });
      res.status(201).json(saved);
    } catch (err) {
      const message = err instanceof Error ? err.message : '알 수 없는 오류';
      console.error('[instruct] POST /api/tasks/assign 오류:', err);
      res.status(500).json({ error: message });
    }
  });

  return router;
}

// 파일 업로드/다운로드 라우터: /api/tasks/files
// POST /api/tasks/files/:instructionId — 파일 업로드 (multipart/form-data, field: "file")
// GET  /api/tasks/files/:instructionId/:filename — 파일 다운로드
import path from 'node:path';
import fs from 'node:fs';
import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import { requireMember } from '../auth/middleware.ts';

const UPLOADS_DIR = process.env.DATA_FILE
  ? path.join(path.dirname(process.env.DATA_FILE), 'uploads')
  : path.join(process.cwd(), 'data', 'uploads');

/** instruction_id별 디렉터리에 원래 파일명으로 저장 */
function storageFor(instructionId: string) {
  return multer.diskStorage({
    destination(_req, _file, cb) {
      const dir = path.join(UPLOADS_DIR, instructionId);
      fs.mkdirSync(dir, { recursive: true });
      cb(null, dir);
    },
    filename(_req, file, cb) {
      // 중복 방지: 같은 이름이면 덮어씀 (동일 지시 내 파일 재업로드 허용)
      cb(null, file.originalname);
    },
  });
}

// ── POST /api/tasks/files/:instructionId ───────────────────

async function handleUpload(req: Request, res: Response): Promise<void> {
  const { instructionId } = req.params;
  if (!instructionId || !/^[0-9a-f-]{36}$/.test(instructionId)) {
    res.status(400).json({ error: '유효하지 않은 instructionId 입니다' });
    return;
  }

  const upload = multer({
    storage: storageFor(instructionId),
    limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  }).single('file');

  upload(req, res, (err) => {
    if (err instanceof multer.MulterError) {
      res.status(400).json({ error: err.message });
      return;
    }
    if (err) {
      console.error('[fileRoutes] 업로드 오류:', err);
      res.status(500).json({ error: '파일 업로드 실패' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'file 필드가 없습니다' });
      return;
    }
    res.status(201).json({ name: req.file.originalname, size: req.file.size });
  });
}

// ── GET /api/tasks/files/:instructionId/:filename ──────────

async function handleDownload(req: Request, res: Response): Promise<void> {
  const { instructionId, filename } = req.params;
  if (!instructionId || !/^[0-9a-f-]{36}$/.test(instructionId)) {
    res.status(400).json({ error: '유효하지 않은 instructionId 입니다' });
    return;
  }

  // path traversal 방어: 파일명에 슬래시·점점 허용하지 않음
  const safe = path.basename(filename ?? '');
  if (!safe || safe !== filename) {
    res.status(400).json({ error: '유효하지 않은 파일명입니다' });
    return;
  }

  const filePath = path.join(UPLOADS_DIR, instructionId, safe);
  if (!fs.existsSync(filePath)) {
    res.status(404).json({ error: '파일을 찾을 수 없습니다' });
    return;
  }

  res.download(filePath, safe, (err) => {
    if (err && !res.headersSent) {
      console.error('[fileRoutes] 다운로드 오류:', err);
      res.status(500).json({ error: '파일 전송 실패' });
    }
  });
}

// ── 라우터 조립 ────────────────────────────────────────────

export function createFileRouter(): Router {
  const router = Router();
  router.post('/tasks/files/:instructionId', requireMember, (req, res) => void handleUpload(req, res));
  router.get('/tasks/files/:instructionId/:filename', requireMember, (req, res) => void handleDownload(req, res));
  return router;
}

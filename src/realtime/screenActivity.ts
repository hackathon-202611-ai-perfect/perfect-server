// 화면 활동 감지: screen:frame 수신 → Claude Vision 분석 → player:activity 브로드캐스트
import type { Socket } from 'socket.io';
import type { ClientToServerEvents, PlayerState, ScreenFramePayload, ServerToClientEvents } from '@office/shared';
import { analyzeScreen } from '../services/screenAnalysisService.ts';

type OfficeSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const ANALYSIS_INTERVAL_MS = 10_000;
const MAX_FRAME_LENGTH = 1_398_102; // ~1MB base64

const lastAnalysis = new Map<string, number>();

export function registerScreenActivity(
  socket: OfficeSocket,
  getContext: () => { mapId: string; player: PlayerState } | undefined,
) {
  socket.on('screen:frame', (raw: unknown) => {
    try {
      const ctx = getContext();
      if (!ctx || !ctx.player.sit) return;

      const payload = raw as Partial<ScreenFramePayload>;
      if (!payload || typeof payload.frame !== 'string') return;
      if (payload.frame.length > MAX_FRAME_LENGTH) return;

      const now = Date.now();
      const last = lastAnalysis.get(socket.id) ?? 0;
      if (now - last < ANALYSIS_INTERVAL_MS) return;
      lastAnalysis.set(socket.id, now);

      void analyzeScreen(payload.frame).then((label) => {
        const current = getContext();
        if (!current || !current.player.sit) return;
        const activity = label ? { label, detectedAt: new Date().toISOString() } : null;
        current.player.activity = activity ?? undefined;
        socket.to(current.mapId).emit('player:activity', { id: socket.id, activity });
      });
    } catch (err) {
      console.warn('[screenActivity] screen:frame 처리 오류:', err);
    }
  });
}

export function clearPlayerActivity(
  socket: OfficeSocket,
  mapId: string,
  player: PlayerState,
) {
  lastAnalysis.delete(socket.id);
  if (player.activity) {
    player.activity = undefined;
    socket.to(mapId).emit('player:activity', { id: socket.id, activity: null });
  }
}

// 화면 공유 썸네일: screen:frame 수신 → player:screen 릴레이
import type { Socket } from 'socket.io';
import type { ClientToServerEvents, PlayerState, ScreenFramePayload, ServerToClientEvents } from '@office/shared';

type OfficeSocket = Socket<ClientToServerEvents, ServerToClientEvents>;

const RELAY_INTERVAL_MS = 3_000;
const MAX_FRAME_LENGTH = 1_400_000; // ~1MB base64

const lastRelay = new Map<string, number>();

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
      const last = lastRelay.get(socket.id) ?? 0;
      if (now - last < RELAY_INTERVAL_MS) return;
      lastRelay.set(socket.id, now);

      ctx.player.screenFrame = payload.frame;
      socket.to(ctx.mapId).emit('player:screen', { id: socket.id, frame: payload.frame });
    } catch (err) {
      console.warn('[screenActivity] screen:frame 처리 오류:', err);
    }
  });

  socket.on('screen:stop', () => {
    try {
      const ctx = getContext();
      if (!ctx) return;
      clearPlayerScreen(socket, ctx.mapId, ctx.player);
    } catch (err) {
      console.warn('[screenActivity] screen:stop 처리 오류:', err);
    }
  });
}

export function clearPlayerScreen(
  socket: OfficeSocket,
  mapId: string,
  player: PlayerState,
) {
  lastRelay.delete(socket.id);
  if (player.screenFrame) {
    player.screenFrame = undefined;
    socket.to(mapId).emit('player:screen', { id: socket.id, frame: null });
  }
}

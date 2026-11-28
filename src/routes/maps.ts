// 맵 REST 라우터: /api/maps CRUD. 계약(shared/src/index.ts 의 REST 주석)을 그대로 따릅니다.
import { Router } from 'express';
import { validateMapInput, type MapInput, type MapSummary } from '@office/shared';
import { MAX_MAPS } from '../constants.ts';
import type { Rooms } from '../realtime/rooms.ts';
import type { MapStore } from '../store/mapStore.ts';

const NOT_FOUND = { error: '맵을 찾을 수 없습니다' };

export function createMapsRouter(store: MapStore, rooms: Rooms): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    const list: MapSummary[] = store.list().map((m) => ({
      id: m.id,
      name: m.name,
      width: m.width,
      height: m.height,
      updatedAt: m.updatedAt,
      online: rooms.onlineCount(m.id),
    }));
    res.json(list);
  });

  router.post('/', (req, res) => {
    const error = validateMapInput(req.body);
    if (error) return void res.status(400).json({ error });
    if (store.size >= MAX_MAPS) {
      return void res.status(409).json({ error: `맵은 최대 ${MAX_MAPS}개까지 만들 수 있습니다. 안 쓰는 맵을 지워 주세요` });
    }
    res.status(201).json(store.create(req.body as MapInput));
  });

  router.get('/:id', (req, res) => {
    const map = store.get(req.params.id);
    if (!map) return void res.status(404).json(NOT_FOUND);
    res.json(map);
  });

  router.put('/:id', (req, res) => {
    if (!store.get(req.params.id)) return void res.status(404).json(NOT_FOUND);
    const error = validateMapInput(req.body);
    if (error) return void res.status(400).json({ error });
    const map = store.update(req.params.id, req.body as MapInput)!;
    rooms.broadcastMapUpdate(map);
    res.json(map);
  });

  router.delete('/:id', (req, res) => {
    // 저장소에서 먼저 지워 이후 입장이 막히게 한 뒤, 접속자에게 알리고 방을 비움
    if (store.delete(req.params.id)) rooms.closeRoom(req.params.id);
    res.status(204).end();
  });

  return router;
}

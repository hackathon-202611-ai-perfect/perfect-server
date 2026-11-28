// 재화·퀘스트·인벤토리 REST 라우터. 클라이언트 UUID(client_id) 기반으로 player_wallets 테이블을 사용한다.
import { Router, type RequestHandler } from 'express';
import { pool } from '../db/client.ts';

const wrap =
  (fn: (...a: Parameters<RequestHandler>) => Promise<void>): RequestHandler =>
  (req, res, next) =>
    void fn(req, res, next).catch(next);

const CLIENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

interface WalletRow {
  client_id: string;
  coins: number;
  claimed_quests: string[];
  owned_items: string[];
  last_idle_at: Date;
}

async function ensureWallet(clientId: string): Promise<WalletRow> {
  const { rows } = await pool.query<WalletRow>(
    `INSERT INTO player_wallets (client_id) VALUES ($1)
     ON CONFLICT (client_id) DO UPDATE SET client_id = player_wallets.client_id
     RETURNING *`,
    [clientId],
  );
  return rows[0];
}

export function createWalletRouter(): Router {
  const router = Router();

  router.use((_req, res, next) => {
    if (!process.env.DATABASE_URL) return void res.status(503).json({ error: 'DB 미설정' });
    next();
  });

  // GET /api/wallet/:clientId
  router.get(
    '/:clientId',
    wrap(async (req, res) => {
      const { clientId } = req.params;
      if (!CLIENT_ID_RE.test(clientId)) return void res.status(400).json({ error: '잘못된 클라이언트 ID' });
      const w = await ensureWallet(clientId);
      res.json({ coins: w.coins, claimedQuests: w.claimed_quests, ownedItems: w.owned_items });
    }),
  );

  // POST /api/wallet/:clientId/claim  body: { questId, reward }
  router.post(
    '/:clientId/claim',
    wrap(async (req, res) => {
      const { clientId } = req.params;
      if (!CLIENT_ID_RE.test(clientId)) return void res.status(400).json({ error: '잘못된 클라이언트 ID' });
      const { questId, reward } = (req.body ?? {}) as { questId?: string; reward?: number };
      if (typeof questId !== 'string' || typeof reward !== 'number' || reward <= 0) {
        return void res.status(400).json({ error: '잘못된 요청' });
      }
      const w = await ensureWallet(clientId);
      if (w.claimed_quests.includes(questId)) return void res.json({ coins: w.coins, already: true });
      const { rows } = await pool.query<WalletRow>(
        `UPDATE player_wallets
         SET coins = coins + $2, claimed_quests = array_append(claimed_quests, $3)
         WHERE client_id = $1 RETURNING *`,
        [clientId, reward, questId],
      );
      res.json({ coins: rows[0].coins, already: false });
    }),
  );

  // POST /api/wallet/:clientId/spend  body: { amount }
  router.post(
    '/:clientId/spend',
    wrap(async (req, res) => {
      const { clientId } = req.params;
      if (!CLIENT_ID_RE.test(clientId)) return void res.status(400).json({ error: '잘못된 클라이언트 ID' });
      const { amount } = (req.body ?? {}) as { amount?: number };
      if (typeof amount !== 'number' || amount <= 0) return void res.status(400).json({ error: '잘못된 금액' });
      const w = await ensureWallet(clientId);
      if (w.coins < amount) return void res.status(400).json({ error: '코인이 부족합니다' });
      const { rows } = await pool.query<WalletRow>(
        'UPDATE player_wallets SET coins = coins - $2 WHERE client_id = $1 RETURNING *',
        [clientId, amount],
      );
      res.json({ coins: rows[0].coins });
    }),
  );

  // POST /api/wallet/:clientId/add-coins  body: { amount }
  router.post(
    '/:clientId/add-coins',
    wrap(async (req, res) => {
      const { clientId } = req.params;
      if (!CLIENT_ID_RE.test(clientId)) return void res.status(400).json({ error: '잘못된 클라이언트 ID' });
      const { amount } = (req.body ?? {}) as { amount?: number };
      if (typeof amount !== 'number' || amount <= 0) return void res.status(400).json({ error: '잘못된 금액' });
      const { rows } = await pool.query<WalletRow>(
        'UPDATE player_wallets SET coins = coins + $2 WHERE client_id = $1 RETURNING *',
        [clientId, amount],
      );
      res.json({ coins: rows[0].coins });
    }),
  );

  // POST /api/wallet/:clientId/buy-item  body: { itemId, price }
  router.post(
    '/:clientId/buy-item',
    wrap(async (req, res) => {
      const { clientId } = req.params;
      if (!CLIENT_ID_RE.test(clientId)) return void res.status(400).json({ error: '잘못된 클라이언트 ID' });
      const { itemId, price } = (req.body ?? {}) as { itemId?: string; price?: number };
      if (typeof itemId !== 'string' || typeof price !== 'number' || price < 0) {
        return void res.status(400).json({ error: '잘못된 요청' });
      }
      const w = await ensureWallet(clientId);
      if (w.owned_items.includes(itemId)) return void res.json({ coins: w.coins, already: true });
      if (w.coins < price) return void res.status(400).json({ error: '코인이 부족합니다' });
      const { rows } = await pool.query<WalletRow>(
        `UPDATE player_wallets
         SET coins = coins - $2, owned_items = array_append(owned_items, $3)
         WHERE client_id = $1 RETURNING *`,
        [clientId, price, itemId],
      );
      res.json({ coins: rows[0].coins, already: false });
    }),
  );

  return router;
}

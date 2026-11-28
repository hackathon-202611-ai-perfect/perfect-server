// PostgreSQL 연결 풀: 환경변수 DATABASE_URL 로 Pool 을 만듭니다. 실제 연결은 첫 쿼리 때 이뤄집니다.
import pg from 'pg';

const { Pool } = pg;

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });

// 유휴 연결 오류(DB 재시작 등)로 프로세스가 죽지 않도록 로그만 남깁니다.
pool.on('error', (err) => console.error('[db] 유휴 연결 오류:', err.message));

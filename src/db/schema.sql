-- DB 스키마: 앱 시작 시 init.ts 가 실행합니다. 여러 번 실행해도 안전하도록 IF NOT EXISTS 를 씁니다.
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email VARCHAR(255) UNIQUE NOT NULL,
  nickname VARCHAR(12) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  appearance JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  map_id VARCHAR(16) NOT NULL,
  user_id INTEGER REFERENCES users(id),
  nickname VARCHAR(12) NOT NULL,
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_messages_map_id ON messages(map_id, created_at DESC);

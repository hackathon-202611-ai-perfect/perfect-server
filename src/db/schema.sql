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

-- 업무지시 체크리스트 관련 테이블
CREATE TABLE IF NOT EXISTS members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  username VARCHAR(100) UNIQUE NOT NULL DEFAULT '',
  name VARCHAR(50) NOT NULL,
  email VARCHAR(255) UNIQUE,
  password_hash VARCHAR(255),
  role VARCHAR(50) NOT NULL DEFAULT '',
  team_id VARCHAR(50) NOT NULL DEFAULT '',
  desk_position JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 기존 테이블에 컬럼 추가 (이미 있으면 무시)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='members' AND column_name='username') THEN
    ALTER TABLE members ADD COLUMN username VARCHAR(100) UNIQUE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='members' AND column_name='email') THEN
    ALTER TABLE members ADD COLUMN email VARCHAR(255) UNIQUE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='members' AND column_name='password_hash') THEN
    ALTER TABLE members ADD COLUMN password_hash VARCHAR(255);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS instructions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id VARCHAR(255) NOT NULL,
  text TEXT NOT NULL,
  source VARCHAR(20) NOT NULL DEFAULT 'manual',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  instruction_id UUID REFERENCES instructions(id),
  assignee_id UUID REFERENCES members(id),
  title TEXT NOT NULL,
  priority VARCHAR(10) NOT NULL DEFAULT 'MEDIUM',
  done_criteria TEXT NOT NULL DEFAULT '',
  due DATE,
  status VARCHAR(20) NOT NULL DEFAULT 'TODO',
  attached_files TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_tasks_assignee ON tasks(assignee_id, status);

-- 기존 tasks 테이블에 attached_files 컬럼 추가 (이미 있으면 무시)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='tasks' AND column_name='attached_files') THEN
    ALTER TABLE tasks ADD COLUMN attached_files TEXT[] NOT NULL DEFAULT '{}';
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID REFERENCES members(id),
  type VARCHAR(50) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_events_member_time ON events(member_id, created_at);

CREATE TABLE IF NOT EXISTS daily_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  member_id UUID NOT NULL REFERENCES members(id),
  report_date DATE NOT NULL,
  lines JSONB NOT NULL DEFAULT '{}',
  completed JSONB NOT NULL DEFAULT '[]',
  in_progress JSONB NOT NULL DEFAULT '[]',
  tomorrow JSONB NOT NULL DEFAULT '[]',
  stats JSONB NOT NULL DEFAULT '{}',
  generated_by VARCHAR(10) NOT NULL DEFAULT 'rule',
  model VARCHAR(50),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(member_id, report_date)
);

-- 재화·퀘스트·인벤토리: 클라이언트 UUID 기반
CREATE TABLE IF NOT EXISTS player_wallets (
  client_id VARCHAR(64) PRIMARY KEY,
  coins INTEGER NOT NULL DEFAULT 500,
  claimed_quests TEXT[] NOT NULL DEFAULT '{}',
  owned_items TEXT[] NOT NULL DEFAULT '{}',
  last_idle_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

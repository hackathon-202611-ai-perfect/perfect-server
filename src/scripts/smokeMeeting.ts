// 스모크 테스트(회의실 토큰): meeting:token 핸들러 — zone 검사, 빈도 제한, 설정 없을 때 거절, 토큰 유효성 검증.
// 실제 LiveKit 서버 없이 TokenVerifier(livekit-server-sdk)로 검증합니다.
import assert from 'node:assert/strict';
import { TokenVerifier } from 'livekit-server-sdk';
import { meetingRoomName, type MeetingTokenAck } from '@office/shared';
import { type createKit, sleep } from './smokeKit.ts';

type Kit = ReturnType<typeof createKit>;
type Client = Awaited<ReturnType<Kit['client']>>;

const TEST_URL = 'ws://test-livekit';
const TEST_KEY = 'test-api-key-smoke';
const TEST_SECRET = 'test-api-secret-smoke-32chars!!';

function setTestEnv() {
  process.env.LIVEKIT_URL = TEST_URL;
  process.env.LIVEKIT_API_KEY = TEST_KEY;
  process.env.LIVEKIT_API_SECRET = TEST_SECRET;
}

function restoreEnv(saved: { url?: string; key?: string; secret?: string }) {
  if (saved.url !== undefined) process.env.LIVEKIT_URL = saved.url;
  else delete process.env.LIVEKIT_URL;
  if (saved.key !== undefined) process.env.LIVEKIT_API_KEY = saved.key;
  else delete process.env.LIVEKIT_API_KEY;
  if (saved.secret !== undefined) process.env.LIVEKIT_API_SECRET = saved.secret;
  else delete process.env.LIVEKIT_API_SECRET;
}

function requestToken(c: Client): Promise<MeetingTokenAck> {
  return new Promise((resolve) => (c.emit as (e: string, cb: (r: MeetingTokenAck) => void) => void)('meeting:token', resolve));
}

export async function runMeetingChecks({ http, client, joinRoom }: Kit) {
  const tiles = new Array(100).fill('floor');
  tiles[0] = 'spawn';
  for (let i = 10; i < 15; i++) tiles[i] = 'meeting';
  const map = (await http<{ id: string }>('POST', '/api/maps', { name: '회의 맵', width: 10, height: 10, tiles })).body;

  // ── 1. zone 밖에서 요청하면 거절 ──
  const a = await client();
  const ackA = await joinRoom(a, map.id, 'a');
  assert.ok(ackA.ok);
  const outside = await requestToken(a);
  assert.ok(!outside.ok, '회의실 밖: 토큰 거절');
  assert.ok(outside.error.includes('회의실 안에서만'), `오류 메시지: ${outside.error}`);
  console.log('✓ 회의실 밖 토큰 요청 거절');

  // ── 2. zone=meeting + 환경변수 있음 → 토큰 발급 및 TokenVerifier 검증 ──
  const saved = {
    url: process.env.LIVEKIT_URL,
    key: process.env.LIVEKIT_API_KEY,
    secret: process.env.LIVEKIT_API_SECRET,
  };
  setTestEnv();
  try {
    a.emit('player:zone', 'meeting');
    await sleep(50);
    const inside = await requestToken(a);
    assert.ok(inside.ok, `zone=meeting: 토큰 발급 실패: ${!inside.ok && inside.error}`);
    if (inside.ok) {
      assert.equal(inside.room, meetingRoomName(map.id), `room=${inside.room}`);
      assert.equal(inside.identity, ackA.self.id, `identity=${inside.identity}`);
      const verifier = new TokenVerifier(TEST_KEY, TEST_SECRET);
      const claims = await verifier.verify(inside.token);
      assert.equal(claims.video?.room, inside.room, 'grant.room 일치');
      assert.equal(claims.sub, inside.identity, 'grant.identity 일치');
      assert.ok(claims.video?.roomJoin, 'roomJoin grant');
      assert.ok(claims.video?.canPublish, 'canPublish grant');
      assert.ok(claims.video?.canSubscribe, 'canSubscribe grant');
      const sources = (claims.video?.canPublishSources ?? []) as unknown as string[];
      assert.ok(sources.includes('camera'), 'canPublishSources: camera');
      assert.ok(sources.includes('microphone'), 'canPublishSources: microphone');
      assert.ok(sources.includes('screen_share'), 'canPublishSources: screen_share');
      assert.ok(sources.includes('screen_share_audio'), 'canPublishSources: screen_share_audio');
    }
    console.log('✓ zone=meeting 토큰 발급 및 TokenVerifier 검증');
  } finally {
    restoreEnv(saved);
  }

  // ── 3. 환경변수 없으면 설정 오류로 거절 ──
  const b = await client();
  const ackB = await joinRoom(b, map.id, 'b');
  assert.ok(ackB.ok);
  b.emit('player:zone', 'meeting');
  await sleep(50);
  // env 없는 상태이므로 설정 거절
  const noConfig = await requestToken(b);
  assert.ok(!noConfig.ok, '설정 없을 때 거절');
  assert.ok(noConfig.error.includes('설정'), `오류 메시지: ${noConfig.error}`);
  console.log('✓ LiveKit 설정 없을 때 토큰 거절');

  // ── 4. 빈도 제한: 연속 2회 중 2번째는 ok:false + 빈도 오류 메시지 ──
  const c = await client();
  const ackC = await joinRoom(c, map.id, 'c');
  assert.ok(ackC.ok);
  c.emit('player:zone', 'meeting');
  await sleep(50);
  // 첫 번째 요청 (설정 없으므로 ok:false "설정" 오류)
  let firstReceived = false;
  (c.emit as (e: string, cb: (r: MeetingTokenAck) => void) => void)('meeting:token', () => { firstReceived = true; });
  await sleep(100);
  assert.ok(firstReceived, '빈도 제한: 첫 번째 요청은 응답 받음');
  // 두 번째 요청 (1초 이내): ok:false + 빈도 오류 메시지
  const rateLimited = await requestToken(c);
  assert.ok(!rateLimited.ok, '빈도 제한: 두 번째 요청은 ok:false');
  assert.ok(rateLimited.error.includes('잦'), `빈도 제한 오류 메시지: ${rateLimited.error}`);
  console.log('✓ meeting:token 빈도 제한 (ok:false + 오류 메시지)');
}

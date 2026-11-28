// 스모크 테스트(회의실 토큰): meeting:token 핸들러 — zone 검사, 빈도 제한, 설정 없을 때 거절, 토큰 유효성 검증.
// 실제 LiveKit 서버 없이 TokenVerifier(livekit-server-sdk)로 검증합니다.
import assert from 'node:assert/strict';
import { TokenVerifier } from 'livekit-server-sdk';
import { meetingRoomName, type MeetingTokenAck } from '@office/shared';
import { type createKit, floorMap, sleep } from './smokeKit.ts';

type Kit = ReturnType<typeof createKit>;
type Client = Awaited<ReturnType<Kit['client']>>;

/** meeting:token ack 를 Promise 로 래핑 */
function requestToken(c: Client): Promise<MeetingTokenAck> {
  return new Promise((resolve) => (c.emit as (e: string, cb: (r: MeetingTokenAck) => void) => void)('meeting:token', resolve));
}

export async function runMeetingChecks({ http, client, joinRoom }: Kit) {
  // ── 1. zone 밖에서 요청하면 거절 ──
  const tiles = new Array(100).fill('floor');
  tiles[0] = 'spawn';
  // meeting 타일 추가 (셀 10,0 ~ 10,4 = index 10~14)
  for (let i = 10; i < 15; i++) tiles[i] = 'meeting';
  const map = (await http<{ id: string }>('POST', '/api/maps', { name: '회의 맵', width: 10, height: 10, tiles })).body;

  const a = await client();
  const ackA = await joinRoom(a, map.id, 'a');
  assert.ok(ackA.ok);
  // zone=null(기본): 거절
  const outside = await new Promise<MeetingTokenAck>((r) => (a.emit as (e: string, cb: (res: MeetingTokenAck) => void) => void)('meeting:token', r));
  assert.ok(!outside.ok, '회의실 밖: 토큰 거절');
  assert.ok(outside.error.includes('회의실 안에서만'), `오류 메시지: ${outside.error}`);
  console.log('✓ 회의실 밖 토큰 요청 거절');

  // ── 2. zone=meeting 보낸 뒤 요청하면 ok (환경변수 있을 때) ──
  const hasConfig = Boolean(process.env.LIVEKIT_API_KEY);
  if (hasConfig) {
    a.emit('player:zone', 'meeting');
    await sleep(50);
    const inside = await new Promise<MeetingTokenAck>((r) => (a.emit as (e: string, cb: (res: MeetingTokenAck) => void) => void)('meeting:token', r));
    assert.ok(inside.ok, `zone=meeting: 토큰 발급 실패: ${!inside.ok && inside.error}`);
    if (inside.ok) {
      assert.equal(inside.room, meetingRoomName(map.id), `room=${inside.room}`);
      assert.equal(inside.identity, ackA.self.id, `identity=${inside.identity}`);
      // 토큰 유효성 검증
      const verifier = new TokenVerifier(process.env.LIVEKIT_API_KEY!, process.env.LIVEKIT_API_SECRET!);
      const claims = await verifier.verify(inside.token);
      assert.equal(claims.video?.room, inside.room, 'grant.room 일치');
      assert.equal(claims.sub, inside.identity, 'grant.identity 일치');
      assert.ok(claims.video?.roomJoin, 'roomJoin grant');
      assert.ok(claims.video?.canPublish, 'canPublish grant');
      assert.ok(claims.video?.canSubscribe, 'canSubscribe grant');
    }
    console.log('✓ zone=meeting 토큰 발급 및 TokenVerifier 검증');
  } else {
    // ── 3. 환경변수 없으면 설정 오류로 거절 ──
    a.emit('player:zone', 'meeting');
    await sleep(50);
    const noConfig = await new Promise<MeetingTokenAck>((r) => (a.emit as (e: string, cb: (res: MeetingTokenAck) => void) => void)('meeting:token', r));
    assert.ok(!noConfig.ok, '설정 없을 때 거절');
    assert.ok(noConfig.error.includes('설정'), `오류 메시지: ${noConfig.error}`);
    console.log('✓ LiveKit 설정 없을 때 토큰 거절');
  }

  // ── 4. 빈도 제한: 연속 2회 중 2번째는 ack 콜백 호출 안 됨(1초 안) ──
  const b = await client();
  const ackB = await joinRoom(b, map.id, 'b');
  assert.ok(ackB.ok);
  b.emit('player:zone', 'meeting');
  await sleep(50);
  // 첫 번째 요청: 응답 도착 여부 확인 (설정 없으면 error 응답, 있으면 ok)
  let firstReceived = false;
  (b.emit as (e: string, cb: (r: MeetingTokenAck) => void) => void)('meeting:token', () => { firstReceived = true; });
  await sleep(100);
  assert.ok(firstReceived, '빈도 제한: 첫 번째 요청은 응답 받음');
  // 두 번째 요청 (1초 이내): ack 콜백 호출 안 됨
  let secondReceived = false;
  (b.emit as (e: string, cb: () => void) => void)('meeting:token', () => { secondReceived = true; });
  await sleep(300);
  assert.ok(!secondReceived, '빈도 제한: 1초 안 두 번째 요청 무시(ack 없음)');
  console.log('✓ meeting:token 빈도 제한');
}

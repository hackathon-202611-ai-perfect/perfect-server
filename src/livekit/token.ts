// LiveKit AccessToken 발급: identity, room, grant(camera+microphone) 를 담아 서명합니다.
import { AccessToken, TrackSource } from 'livekit-server-sdk';
import { MEETING_TOKEN_TTL_S } from '../constants.ts';
import { getLiveKitConfig } from './config.ts';

export interface TokenResult {
  token: string;
  url: string;
  room: string;
  identity: string;
}

export async function createMeetingToken(room: string, identity: string, nickname: string): Promise<TokenResult | null> {
  const cfg = getLiveKitConfig();
  if (!cfg) return null;

  const at = new AccessToken(cfg.apiKey, cfg.apiSecret, {
    identity,
    name: nickname,
    ttl: MEETING_TOKEN_TTL_S,
  });

  at.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
    canPublishSources: [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO],
  });

  return {
    token: await at.toJwt(),
    url: cfg.url,
    room,
    identity,
  };
}

// LiveKit 연결 설정: 환경변수를 읽고 활성 여부를 판단합니다.
// 세 환경변수 중 하나라도 없으면 비활성 상태로 두고, 서버는 정상 기동합니다.

export interface LiveKitConfig {
  url: string;
  apiKey: string;
  apiSecret: string;
}

export function getLiveKitConfig(): LiveKitConfig | null {
  const url = process.env.LIVEKIT_URL;
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  if (!url || !apiKey || !apiSecret) return null;
  return { url, apiKey, apiSecret };
}

export const livekitEnabled = () => getLiveKitConfig() !== null;

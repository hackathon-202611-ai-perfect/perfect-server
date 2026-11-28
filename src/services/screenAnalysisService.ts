// Claude Vision API를 사용하여 컴퓨터 화면 스크린샷에서 사용자 활동을 분석
import Anthropic from '@anthropic-ai/sdk';

function getClient(): Anthropic {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY가 설정되지 않았습니다');
  return new Anthropic({ apiKey });
}

export async function analyzeScreen(base64Jpeg: string): Promise<string | null> {
  try {
    const client = getClient();
    const message = await client.messages.create({
      model: 'claude-sonnet-4-20250514',
      max_tokens: 50,
      messages: [{
        role: 'user',
        content: [
          {
            type: 'image',
            source: { type: 'base64', media_type: 'image/jpeg', data: base64Jpeg },
          },
          {
            type: 'text',
            text: '이 컴퓨터 화면 스크린샷을 보고 사용자가 무슨 활동을 하고 있는지 한국어 10자 이내로 답변해주세요. 예: "VS Code 코딩 중", "Chrome 검색 중", "문서 작성 중", "빈 화면". 활동 설명만 출력하세요.',
          },
        ],
      }],
    });

    const textBlock = message.content.find((b) => b.type === 'text');
    if (!textBlock || textBlock.type !== 'text') return null;
    return textBlock.text.trim().slice(0, 20);
  } catch (err) {
    console.warn('[screenAnalysis] Claude Vision 호출 실패:', err instanceof Error ? err.message : err);
    return null;
  }
}

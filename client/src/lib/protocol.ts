// ── 서버와 약속한 메시지 프로토콜 ──────────────────────────────
// WebSocket 자체는 형식 없는 통로라서, 양쪽이 같은 JSON 형식을 공유해야 한다.
// (server/src/index.ts 의 타입과 동일 — 실무에서는 공용 패키지로 분리해서 공유한다)

export type ChatMessage = {
  type: 'chat';
  id: string;
  author: string; // 서버가 인증 세션에서 채워주는 값 (클라이언트가 보내지 않는다)
  text: string;
  sentAt: number;
};

// 서버 → 클라이언트
export type ServerMessage =
  | ChatMessage //                        채팅 브로드캐스트
  | { type: 'presence'; count: number } // 접속자 수 변동
  | { type: 'pong' }; //                   하트비트 응답

// 클라이언트 → 서버
export type ClientMessage =
  | { type: 'chat'; text: string } // 채팅 전송
  | { type: 'ping' }; //              하트비트 요청

// 서버가 인증 실패 시 연결을 닫을 때 쓰는 커스텀 close 코드 (4000~4999는 앱 자유 범위)
export const CLOSE_UNAUTHORIZED = 4401;

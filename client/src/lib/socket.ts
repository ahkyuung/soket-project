import { CLOSE_UNAUTHORIZED } from './protocol';
import type { ClientMessage, ServerMessage } from './protocol';

// ── 재연결 + 하트비트를 갖춘 WebSocket 래퍼 ────────────────────
// 브라우저 기본 WebSocket은 (1) 끊기면 그걸로 끝이고 (2) 연결이 "조용히" 죽어도
// 알아채지 못한다. 실전에서 소켓을 쓰려면 이 두 가지를 앱에서 직접 챙겨야 한다.
//
//  - 하트비트: 주기적으로 ping을 보내고 pong이 제때 안 오면 죽은 연결로 판단
//  - 재연결: 끊기면 지수 백오프(1s → 2s → 4s → …)로 대기 후 다시 접속

export type SocketStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';

type SocketHandlers = {
  onMessage: (message: ServerMessage) => void;
  onStatusChange: (status: SocketStatus) => void;
  onAuthError: () => void; // 서버가 토큰을 거부했을 때 (재연결 대신 로그아웃 유도)
};

const HEARTBEAT_INTERVAL_MS = 10_000; // ping 주기
const PONG_TIMEOUT_MS = 5_000; //        pong을 기다리는 최대 시간
const BASE_RECONNECT_DELAY_MS = 1_000; // 첫 재연결 대기 시간
const MAX_RECONNECT_DELAY_MS = 30_000; // 백오프 상한

export const createChatSocket = (url: string, handlers: SocketHandlers) => {
  let ws: WebSocket | null = null;
  let reconnectAttempt = 0;
  let manuallyClosed = false; // 사용자가 close()를 부른 경우엔 재연결하지 않는다
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let pongTimer: ReturnType<typeof setTimeout> | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const send = (message: ClientMessage) => {
    // OPEN이 아닐 때 send하면 예외가 나므로 조용히 버린다 (연결되면 사용자가 다시 시도)
    if (ws?.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(message));
    }
  };

  // ── 하트비트 ──────────────────────────────────────────────
  // 서버도 프로토콜 레벨 ping을 보내지만(서버가 유령 클라이언트 정리용),
  // 브라우저 JS에서는 그 ping/pong이 보이지 않는다. 그래서 클라이언트는
  // 앱 레벨 JSON ping을 따로 보내 "내 쪽에서 본 연결"의 생존을 확인한다.
  const startHeartbeat = () => {
    heartbeatTimer = setInterval(() => {
      send({ type: 'ping' });
      // pong이 제한 시간 안에 안 오면 연결이 죽은 것 → 닫아서 재연결 로직으로 넘긴다
      pongTimer ??= setTimeout(() => ws?.close(), PONG_TIMEOUT_MS);
    }, HEARTBEAT_INTERVAL_MS);
  };

  const stopHeartbeat = () => {
    clearInterval(heartbeatTimer);
    clearTimeout(pongTimer);
    pongTimer = undefined;
  };

  // ── 재연결 (지수 백오프) ──────────────────────────────────
  // 서버가 죽었을 때 모든 클라이언트가 같은 간격으로 재접속을 퍼붓지 않도록
  // 실패할수록 대기 시간을 2배씩 늘린다. (1s, 2s, 4s, … 최대 30s)
  const scheduleReconnect = () => {
    const delay = Math.min(
      BASE_RECONNECT_DELAY_MS * 2 ** reconnectAttempt,
      MAX_RECONNECT_DELAY_MS,
    );
    reconnectAttempt += 1;
    handlers.onStatusChange('reconnecting');
    reconnectTimer = setTimeout(connect, delay);
  };

  // ── 연결 수립 + 이벤트 배선 ───────────────────────────────
  const connect = () => {
    handlers.onStatusChange('connecting');
    ws = new WebSocket(url);

    ws.onopen = () => {
      reconnectAttempt = 0; // 연결에 성공했으니 백오프 카운터 초기화
      handlers.onStatusChange('open');
      startHeartbeat();
    };

    ws.onmessage = (event) => {
      let message: ServerMessage;
      try {
        message = JSON.parse(event.data);
      } catch {
        return; // 약속된 형식이 아니면 무시
      }

      if (message.type === 'pong') {
        // 하트비트 응답 도착 → 연결 생존 확인, 타임아웃 해제
        clearTimeout(pongTimer);
        pongTimer = undefined;
        return;
      }
      handlers.onMessage(message);
    };

    // close는 정상 종료든 네트워크 단절이든 항상 마지막에 불린다.
    // 여기 한 곳에서 정리 + 재연결 여부를 결정하면 로직이 단순해진다.
    ws.onclose = (event) => {
      stopHeartbeat();
      if (manuallyClosed) {
        handlers.onStatusChange('closed');
        return;
      }
      // 인증 실패는 재연결해도 똑같이 실패한다 → 재연결 루프 대신 로그아웃 처리.
      // "왜 끊겼는지"에 따라 대응을 나누는 것이 close 코드를 쓰는 이유다.
      if (event.code === CLOSE_UNAUTHORIZED) {
        handlers.onStatusChange('closed');
        handlers.onAuthError();
        return;
      }
      scheduleReconnect();
    };

    ws.onerror = () => ws?.close(); // 에러는 close로 수렴시켜 한 경로로 처리
  };

  const close = () => {
    manuallyClosed = true;
    clearTimeout(reconnectTimer);
    stopHeartbeat();
    ws?.close();
  };

  connect();
  return { send, close };
};

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const PORT = 4000;

// ── 메시지 프로토콜 ─────────────────────────────────────────────
// WebSocket은 "문자열/바이너리를 주고받는 통로"일 뿐, 메시지 형식은 앱이 정해야 한다.
// 여기서는 JSON에 type 필드를 넣어 메시지 종류를 구분한다. (클라이언트와 약속된 형식)

// 클라이언트 → 서버
type ClientMessage =
  | { type: 'chat'; text: string } // 채팅 전송
  | { type: 'ping' }; //              앱 레벨 하트비트 (클라이언트가 연결 생존 확인용)

// 서버 → 클라이언트
type ServerMessage =
  | { type: 'chat'; id: string; author: string; text: string; sentAt: number }
  | { type: 'presence'; count: number } // 접속자 수 변동 알림
  | { type: 'pong' }; //                   ping에 대한 응답

// 인증 실패로 서버가 연결을 끊을 때 쓰는 커스텀 close 코드.
// 4000~4999는 앱이 자유롭게 쓸 수 있는 범위다. 클라이언트는 이 코드를 보고
// "재연결해봤자 소용없다"고 판단해 재연결을 멈추고 로그아웃 처리한다.
const CLOSE_UNAUTHORIZED = 4401;

const MAX_HISTORY = 50;

// 최근 채팅을 메모리에 보관 → 새로 접속한 클라이언트가 HTTP로 받아갈 히스토리
const recentMessages: Extract<ServerMessage, { type: 'chat' }>[] = [];

// ── 인증 (로그인 ↔ 소켓 연결의 연동) ───────────────────────────
// HTTP 로그인으로 토큰을 발급하고, 소켓은 접속할 때 그 토큰을 제시한다.
// (여기선 메모리 Map이지만 실무에선 JWT 검증이나 세션 스토어가 이 자리에 온다)
const sessions = new Map<string, string>(); // token → nickname

// 브라우저 WebSocket API는 커스텀 헤더를 붙일 수 없다.
// 그래서 토큰을 URL 쿼리로 전달받는다: ws://host:4000?token=...
const authenticate = (requestUrl: string | undefined): string | undefined => {
  const token = new URL(requestUrl ?? '', 'http://localhost').searchParams.get(
    'token',
  );
  return token ? sessions.get(token) : undefined;
};

// ── HTTP 서버 (Express) ────────────────────────────────────────
// 초기 데이터(히스토리)·로그인은 HTTP로, 실시간 데이터는 WebSocket으로.
// "과거와 인증은 REST, 현재진행형은 소켓"이라는 역할 분담을 보여준다.
const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.post('/api/login', (req, res) => {
  const nickname = typeof req.body?.nickname === 'string' ? req.body.nickname.trim() : '';
  if (!nickname) {
    res.status(400).json({ error: 'nickname is required' });
    return;
  }
  const token = randomUUID();
  sessions.set(token, nickname);
  res.json({ token, nickname });
});

app.get('/api/messages', (_req, res) => {
  res.json(recentMessages);
});

// ── WebSocket 서버 ─────────────────────────────────────────────
// Express와 같은 HTTP 서버(포트 4000)를 공유한다.
// 브라우저의 ws://localhost:4000 요청은 HTTP "Upgrade" 핸드셰이크를 거쳐
// 같은 TCP 연결이 WebSocket으로 전환된다.
const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer });

const broadcast = (message: ServerMessage) => {
  const json = JSON.stringify(message);
  for (const client of wss.clients) {
    // CLOSING/CLOSED 상태의 소켓에 send하면 에러가 나므로 OPEN만 골라 보낸다
    if (client.readyState === WebSocket.OPEN) {
      client.send(json);
    }
  }
};

const broadcastPresence = () => {
  broadcast({ type: 'presence', count: wss.clients.size });
};

// 소켓별 생존 플래그. 프로토콜 레벨 하트비트(아래 setInterval)에서 사용한다.
const aliveSockets = new WeakSet<WebSocket>();

wss.on('connection', (socket, request) => {
  // 핸드셰이크 URL의 토큰으로 로그인 여부 확인.
  // 실패하면 커스텀 코드로 닫는다 → 클라이언트가 재연결 대신 로그아웃하도록.
  const nickname = authenticate(request.url);
  if (!nickname) {
    socket.close(CLOSE_UNAUTHORIZED, 'unauthorized');
    return;
  }

  aliveSockets.add(socket);

  // pong: 서버가 보낸 프로토콜 레벨 ping에 대해 브라우저가 "자동으로" 보내는 응답.
  // 이게 도착하면 연결이 살아있다는 뜻이므로 플래그를 되살린다.
  socket.on('pong', () => {
    aliveSockets.add(socket);
  });

  socket.on('message', (data) => {
    let message: ClientMessage;
    try {
      message = JSON.parse(data.toString());
    } catch {
      return; // 약속된 JSON 형식이 아니면 무시
    }

    switch (message.type) {
      case 'chat': {
        const chat: ServerMessage = {
          type: 'chat',
          id: randomUUID(),
          author: nickname, // 보낸 사람은 클라이언트 주장이 아니라 "인증된 세션"에서 가져온다
          text: message.text,
          sentAt: Date.now(),
        };
        // 히스토리에 쌓고, 접속 중인 모든 클라이언트에게 전달 (보낸 사람 포함)
        recentMessages.push(chat);
        if (recentMessages.length > MAX_HISTORY) recentMessages.shift();
        broadcast(chat);
        break;
      }
      case 'ping':
        // 앱 레벨 하트비트: 브라우저 WebSocket API는 프로토콜 레벨 ping/pong을
        // 노출하지 않으므로, 클라이언트는 이렇게 JSON 메시지로 직접 확인한다.
        socket.send(JSON.stringify({ type: 'pong' } satisfies ServerMessage));
        break;
    }
  });

  socket.on('close', () => {
    broadcastPresence();
  });

  broadcastPresence();
});

// ── 프로토콜 레벨 하트비트 (서버 → 클라이언트) ──────────────────
// TCP 연결은 상대가 "조용히" 사라져도(전원 꺼짐, 네트워크 단절) 끊긴 걸 모른다.
// 그래서 주기적으로 ping을 보내고, 다음 주기까지 pong이 없으면 죽은 연결로 판단해
// 강제 종료(terminate)한다. 이걸 안 하면 유령 연결이 서버에 계속 쌓인다.
const HEARTBEAT_INTERVAL_MS = 30_000;

const heartbeatTimer = setInterval(() => {
  for (const socket of wss.clients) {
    if (!aliveSockets.has(socket)) {
      socket.terminate(); // 지난 주기의 ping에 pong이 없었다 → 죽은 연결
      continue;
    }
    aliveSockets.delete(socket); // 플래그를 내리고 ping → pong이 오면 다시 올라감
    socket.ping();
  }
}, HEARTBEAT_INTERVAL_MS);

wss.on('close', () => clearInterval(heartbeatTimer));

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});

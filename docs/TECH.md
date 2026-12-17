# soket-project — 프로젝트 & 기술 정리

> WebSocket을 이해하기 위한 학습용 실시간 채팅. 에코 수준을 넘어, 실전에서 소켓을 쓸 때
> 반드시 마주치는 문제(하트비트, 재연결, 인증, 렌더링 성능)를 최소한의 코드로 직접 구현했다.

---

## 1. 프로젝트 개요

| 항목 | 내용 |
|---|---|
| 무엇 | 닉네임 로그인 → 실시간 채팅 (브로드캐스트, 접속자 수, 히스토리) |
| 왜 | socket.io 같은 라이브러리가 숨겨주는 것들을 직접 구현하며 소켓을 이해 |
| 구조 | Yarn 4 workspaces 모노레포 — `client`(React) + `server`(Express) |
| 저장소 | https://github.com/ahkyuung/soket-project |

### 실행

```bash
yarn dev:server   # Express + WebSocket, http://localhost:4000
yarn dev:client   # React,             http://localhost:5173
```

브라우저 창 2개를 다른 닉네임으로 열면: 실시간 채팅, 접속자 수 갱신,
서버를 끄면 `재연결 중…` 상태 전환을 눈으로 확인할 수 있다.
(세션이 메모리에 있어 서버를 재시작하면 토큰이 무효 → `4401`로 끊기고 로그인 화면으로 돌아간다.)

### 파일 맵

```
client/src/
├── lib/protocol.ts        # 서버와 약속한 JSON 메시지 형식 (계약)
├── lib/socket.ts          # 재연결(지수 백오프) + 하트비트 WebSocket 래퍼
├── store/authStore.ts     # 로그인 상태(token) — 소켓 생명주기의 기준점
├── store/chatStore.ts     # 채팅 상태 + 배치 반영 + 목록 상한
├── hooks/useChatSocket.ts # 인증 ↔ 소켓 연동, 수신 버퍼(100ms flush)
└── App.tsx                # 로그인/채팅 UI, memo 메시지 아이템
server/src/
└── index.ts               # Express + ws (포트 공유), 토큰 인증, 서버측 하트비트
```

---

## 2. 아키텍처 원칙: "과거·인증은 HTTP, 현재진행형은 소켓"

```
[로그인]     POST /api/login        → 토큰 발급          (HTTP)
[히스토리]   GET  /api/messages     → TanStack Query 캐싱 (HTTP)
[실시간]     ws://localhost:4000?token=...               (WebSocket)
```

- WebSocket은 "이미 일어난 일"을 조회하는 데 부적합하다(접속 이전 메시지는 못 받는다).
  → 과거 데이터는 REST로 받고, 접속 이후의 실시간 분을 소켓이 이어받는다.
- 두 경로로 같은 메시지가 겹칠 수 있으므로 **id 기반 중복 제거**로 병합한다.
- Express와 WebSocket 서버는 **같은 HTTP 서버(포트 4000)를 공유**한다.
  브라우저의 `ws://` 요청은 HTTP **Upgrade 핸드셰이크**를 거쳐 같은 TCP 연결이
  WebSocket으로 전환된다 — 별도 포트가 필요 없는 이유.

## 3. 메시지 프로토콜

WebSocket 자체는 형식 없는 통로다. 메시지 형식은 앱이 정해야 하며,
여기서는 `type` 필드를 가진 JSON으로 구분한다 (`lib/protocol.ts` ↔ 서버 타입 동일).

```
클라이언트 → 서버   { type: 'chat', text }        채팅 전송
                    { type: 'ping' }               앱 레벨 하트비트
서버 → 클라이언트   { type: 'chat', id, author, text, sentAt }   브로드캐스트
                    { type: 'presence', count }    접속자 수 변동
                    { type: 'pong' }               하트비트 응답
```

- `author`는 클라이언트가 보내는 값이 아니라 **서버가 인증 세션에서 채운다** (신뢰 경계).
- 실무에서는 이 타입을 공용 패키지로 분리해 양쪽이 공유한다.

```ts
// client/src/lib/protocol.ts — 서버(server/src/index.ts)와 동일한 타입
export type ChatMessage = {
  type: 'chat';
  id: string;
  author: string; // 서버가 인증 세션에서 채워주는 값 (클라이언트가 보내지 않는다)
  text: string;
  sentAt: number;
};

export type ServerMessage =
  | ChatMessage
  | { type: 'presence'; count: number }
  | { type: 'pong' };

export type ClientMessage =
  | { type: 'chat'; text: string }
  | { type: 'ping' };
```

```ts
// server/src/index.ts — author를 서버가 채우는 신뢰 경계
case 'chat': {
  const chat: ServerMessage = {
    type: 'chat',
    id: randomUUID(),
    author: nickname, // 보낸 사람은 클라이언트 주장이 아니라 "인증된 세션"에서 가져온다
    text: message.text,
    sentAt: Date.now(),
  };
  recentMessages.push(chat);
  if (recentMessages.length > MAX_HISTORY) recentMessages.shift();
  broadcast(chat);
}
```

## 4. 하트비트 — 왜 양방향으로 두 개인가

TCP는 상대가 "조용히" 사라지면(전원 꺼짐, 네트워크 단절) 끊긴 것을 모른다.
그래서 양쪽 모두 주기적으로 생존 확인이 필요하다.

| | 서버 → 클라이언트 | 클라이언트 → 서버 |
|---|---|---|
| 방식 | 프로토콜 레벨 `ping()`/`pong` | 앱 레벨 JSON `{type:'ping'}`/`{type:'pong'}` |
| 주기 | 30초 | 10초 (pong 대기 5초) |
| 실패 시 | `terminate()` — 유령 연결 정리 | 연결 닫고 재연결 로직으로 전환 |
| 왜 이 방식 | ws 라이브러리가 지원 | **브라우저 WebSocket API는 프로토콜 ping/pong을 노출하지 않음** → 직접 구현 |

서버 쪽은 `WeakSet` 생존 플래그 패턴: ping 보내기 전에 플래그를 내리고,
pong이 오면 다시 올린다. 다음 주기에 플래그가 내려가 있으면 죽은 연결.

```ts
// server/src/index.ts — 프로토콜 레벨 하트비트 (서버 → 클라이언트)
const aliveSockets = new WeakSet<WebSocket>();

socket.on('pong', () => {
  aliveSockets.add(socket); // 브라우저가 자동으로 보내는 pong → 생존 확인
});

const heartbeatTimer = setInterval(() => {
  for (const socket of wss.clients) {
    if (!aliveSockets.has(socket)) {
      socket.terminate(); // 지난 주기의 ping에 pong이 없었다 → 죽은 연결
      continue;
    }
    aliveSockets.delete(socket); // 플래그를 내리고 ping → pong이 오면 다시 올라감
    socket.ping();
  }
}, HEARTBEAT_INTERVAL_MS); // 30초
```

```ts
// client/src/lib/socket.ts — 앱 레벨 하트비트 (클라이언트 → 서버)
// 브라우저는 프로토콜 ping/pong을 볼 수 없으므로 JSON 메시지로 직접 확인한다
const startHeartbeat = () => {
  heartbeatTimer = setInterval(() => {
    send({ type: 'ping' });
    // pong이 제한 시간(5초) 안에 안 오면 연결이 죽은 것 → 닫아서 재연결로 전환
    pongTimer ??= setTimeout(() => ws?.close(), PONG_TIMEOUT_MS);
  }, HEARTBEAT_INTERVAL_MS); // 10초
};

ws.onmessage = (event) => {
  const message = JSON.parse(event.data);
  if (message.type === 'pong') {
    clearTimeout(pongTimer); // 하트비트 응답 도착 → 연결 생존 확인
    pongTimer = undefined;
    return;
  }
  handlers.onMessage(message);
};
```

## 5. 재연결 — 지수 백오프

`lib/socket.ts`의 래퍼가 담당한다. 브라우저 기본 WebSocket은 끊기면 그걸로 끝이므로:

- 대기 시간: `1s → 2s → 4s → … 최대 30s` (`min(1000 × 2^attempt, 30000)`)
  → 서버 장애 시 모든 클라이언트가 동시에 재접속을 퍼붓는 것을 방지
- 연결 성공 시 카운터 리셋
- `onerror`는 `close()`로 수렴시켜 **모든 종료를 onclose 한 곳에서 처리** (로직 단일화)
- 사용자가 직접 닫은 경우(`manuallyClosed`)와 인증 실패(아래)는 재연결하지 않음

```ts
// client/src/lib/socket.ts — 지수 백오프 재연결
const scheduleReconnect = () => {
  const delay = Math.min(
    BASE_RECONNECT_DELAY_MS * 2 ** reconnectAttempt, // 1s, 2s, 4s, …
    MAX_RECONNECT_DELAY_MS, //                          최대 30s
  );
  reconnectAttempt += 1;
  handlers.onStatusChange('reconnecting');
  reconnectTimer = setTimeout(connect, delay);
};

ws.onopen = () => {
  reconnectAttempt = 0; // 연결에 성공했으니 백오프 카운터 초기화
  handlers.onStatusChange('open');
  startHeartbeat();
};

// close는 정상 종료든 네트워크 단절이든 항상 마지막에 불린다.
// 여기 한 곳에서 정리 + 재연결 여부를 결정하면 로직이 단순해진다.
ws.onclose = (event) => {
  stopHeartbeat();
  if (manuallyClosed) {
    handlers.onStatusChange('closed');
    return;
  }
  if (event.code === CLOSE_UNAUTHORIZED) { // 4401 → 재연결 대신 로그아웃
    handlers.onStatusChange('closed');
    handlers.onAuthError();
    return;
  }
  scheduleReconnect();
};

ws.onerror = () => ws?.close(); // 에러는 close로 수렴시켜 한 경로로 처리
```

## 6. 인증 ↔ 소켓 연동

핵심 아이디어: **소켓의 생명주기가 로그인 상태를 따라간다.**

```
로그인 성공 → token 생성 → useEffect([token])가 소켓 연결
로그아웃    → token 제거 → 같은 effect의 cleanup이 소켓 닫음
서버가 토큰 거부(4401) → onAuthError → logout() → 위 cleanup 자동 실행
```

- 브라우저 WebSocket은 커스텀 헤더를 못 붙인다 → 토큰을 **쿼리스트링**으로 전달
  (`ws://…?token=...`). 실무 대안: 쿠키, 연결 직후 첫 메시지로 인증.
- 인증 실패 시 서버는 커스텀 close 코드 **4401**로 닫는다(4000~4999는 앱 자유 범위).
  클라이언트는 이 코드를 보고 "재연결해도 소용없다"고 판단 → 재연결 루프 대신 로그아웃.
  **왜 끊겼는지에 따라 대응을 나누는 것**이 close 코드를 쓰는 이유다.
- 세션 저장소는 학습용으로 메모리 `Map<token, nickname>` — 실무에선 JWT 검증이나
  Redis 세션 스토어가 이 자리에 온다.

```ts
// server/src/index.ts — 로그인으로 토큰 발급, 소켓 접속 시 검증
const sessions = new Map<string, string>(); // token → nickname

app.post('/api/login', (req, res) => {
  const nickname = req.body?.nickname?.trim();
  if (!nickname) return res.status(400).json({ error: 'nickname is required' });
  const token = randomUUID();
  sessions.set(token, nickname);
  res.json({ token, nickname });
});

wss.on('connection', (socket, request) => {
  // 핸드셰이크 URL의 토큰으로 로그인 여부 확인
  const nickname = authenticate(request.url); // ?token=... → sessions.get(token)
  if (!nickname) {
    socket.close(CLOSE_UNAUTHORIZED, 'unauthorized'); // 4401
    return;
  }
  // ... 인증된 연결만 여기 도달
});
```

```ts
// client/src/hooks/useChatSocket.ts — 소켓 생명주기가 인증 상태를 따라간다
export const useChatSocket = () => {
  const token = useAuthStore((state) => state.token);

  useEffect(() => {
    if (!token) return; // 로그인 전에는 연결하지 않는다

    const socket = createChatSocket(`${SOCKET_URL}?token=${token}`, {
      onStatusChange: setStatus,
      onMessage: /* ... */,
      // 서버가 토큰을 거부(4401) → 재연결은 무의미하므로 로그아웃으로 전환.
      // logout()이 token을 지우면 이 effect의 cleanup이 자연스럽게 실행된다.
      onAuthError: logout,
    });

    // token이 바뀌거나(로그아웃 포함) 언마운트되면 소켓 정리
    return () => {
      socket.close();
      useChatStore.getState().reset();
    };
  }, [token]);
};
```

## 7. 실시간 렌더링 성능 — 4겹 방어

실시간 앱은 "수신 속도"와 "렌더 속도"를 분리하는 것이 핵심이다.
사람 눈에는 초당 10회 갱신이면 충분하다.

| # | 장치 | 위치 | 효과 |
|---|---|---|---|
| ① | 수신 버퍼 + 100ms 배치 flush | `useChatSocket.ts` | 초당 수백 건이 와도 리렌더 ≤ 10회/초 |
| ② | 메시지 목록 상한 200개 | `chatStore.ts` | 무한히 쌓이는 배열의 diff/메모리 비용 차단 |
| ③ | `memo` 메시지 아이템 | `App.tsx` | 새 메시지가 와도 기존 아이템은 리렌더 안 됨 |
| ④ | Zustand 필드 단위 구독 | 각 컴포넌트 | 바뀐 값을 구독한 컴포넌트만 리렌더 |

- Zustand `set()` 1회 = 리렌더 1회이므로, 묶어서 반영하면 리렌더 횟수가 배치 수로 줄어든다.
- 수천 건 규모로 가면 다음 단계는 **가상 스크롤**(보이는 것만 그리기).

```ts
// client/src/hooks/useChatSocket.ts — ① 수신 버퍼: 소켓 콜백은 쌓기만 하고,
// 타이머가 100ms마다 한 번에 스토어에 반영 → 몰려와도 리렌더 최대 10회/초
const buffer: ChatMessage[] = [];
const flushTimer = setInterval(() => {
  if (buffer.length > 0) addMessages(buffer.splice(0));
}, FLUSH_INTERVAL_MS); // 100ms

const socket = createChatSocket(url, {
  onMessage: (message) => {
    if (message.type === 'chat') buffer.push(message); // 렌더 없음, 쌓기만
    if (message.type === 'presence') setUserCount(message.count);
  },
});
```

```ts
// client/src/store/chatStore.ts — ② 배치 반영 + 목록 상한
const MAX_RENDERED_MESSAGES = 200;

addMessages: (batch) =>
  set((state) => {
    const known = new Set(state.messages.map((m) => m.id));
    const fresh = batch.filter((m) => !known.has(m.id)); // 히스토리와 중복 제거
    if (fresh.length === 0) return state; // 변화 없으면 리렌더도 없다
    return { messages: capMessages([...state.messages, ...fresh]) };
  }),
```

```tsx
// client/src/App.tsx — ③ memo: 새 메시지가 추가돼도 기존 아이템은 리렌더 안 됨
const MessageItem = memo(({ message, mine }: { message: ChatMessage; mine: boolean }) => (
  <li className={mine ? 'message mine' : 'message'}>
    <span className="message-author">{message.author}</span>
    <span className="message-text">{message.text}</span>
    <time className="message-time">{formatTime(message.sentAt)}</time>
  </li>
));

// ④ 필드 단위 구독: status가 바뀌어도 messages 구독 컴포넌트는 리렌더되지 않는다
const status = useChatStore((state) => state.status);
const messages = useChatStore((state) => state.messages);
```

## 8. 상태 관리 역할 분담

| 도구 | 담당 | 이유 |
|---|---|---|
| **Zustand** | 소켓발 실시간 상태 (연결 상태, 메시지, 접속자 수, 인증) | 소켓 이벤트는 React 밖에서 발생 → 스토어에 담으면 어떤 컴포넌트든 구독만 하면 됨 |
| **TanStack Query** | HTTP 데이터 (채팅 히스토리) | 로딩/캐싱/재요청을 선언적으로 처리, `enabled: !!token`으로 로그인 후에만 요청 |
| **useState** | 컴포넌트 로컬 (입력창 draft) | 전역일 필요가 없는 상태는 로컬에 |

```ts
// client/src/hooks/useChatSocket.ts — 히스토리는 TanStack Query가 담당
const { data } = useQuery({
  queryKey: ['messages'],
  queryFn: async (): Promise<ChatMessage[]> => {
    const res = await fetch('/api/messages'); // vite 프록시 → localhost:4000
    if (!res.ok) throw new Error('failed to load history');
    return res.json();
  },
  enabled: !!token, // 로그인한 뒤에만 요청
});

// 도착하면 스토어에 병합 — 소켓으로 이미 받은 메시지는 id로 걸러 중복 방지
useEffect(() => {
  if (data && token) seedMessages(data);
}, [data, token, seedMessages]);
```

## 9. 공급망 보안 — 설치 전 검증 프로세스

이 프로젝트는 의존성 설치 전에 다음을 확인했다:

1. **정확한 패키지명 확인** — `@tanstack/react-query`가 정품.
   스코프 없는 `tanstack-query`(v1.0.0, 정체불명)가 npm에 실제 존재 → 전형적인 타이포스쿼팅 위험.
   `expres`, `expressjs` 같은 유사 이름도 존재.
2. **메타데이터 검증** — `npm view`로 배포자·저장소·라이선스 확인
   (TanStack/pmndrs/expressjs/websockets 공식 조직, 전부 MIT)
3. **다운로드 규모** — 주간 4,900만~2.4억 다운로드 (커뮤니티 검증 지표)
4. **취약점 감사** — `yarn npm audit --all --recursive` → **0건**

| 패키지 | 버전 | 배포 조직 | 주간 다운로드 |
|---|---|---|---|
| `@tanstack/react-query` | 5.101.4 | TanStack | 6,180만 |
| `zustand` | 5.0.14 | pmndrs | 4,950만 |
| `express` | 5.2.1 | expressjs | 1억 2,780만 |
| `ws` | 8.21.1 | websockets | 2억 4,750만 |

## 10. 검증

- 클라이언트 `tsc + vite build` 통과, 서버 `tsc --noEmit` 통과
- E2E 스모크 테스트로 실제 확인:
  - 잘못된 토큰 → `4401 unauthorized`로 거부 ✓
  - 인증된 두 클라이언트 간 채팅 브로드캐스트 (author 포함) ✓
  - 접속자 수(presence) 갱신 ✓
  - 앱 레벨 ping → pong 응답 ✓
  - `GET /api/messages` 히스토리 ✓

## 11. 면접 답변용 한 줄 요약

> "초기 데이터와 인증은 HTTP로, 실시간 브로드캐스트는 WebSocket으로 역할을 나눴습니다.
> socket.io 대신 네이티브 WebSocket과 `ws`를 직접 써서, 라이브러리가 숨겨주는
> 하트비트·지수 백오프 재연결·토큰 인증·수신 배칭을 전부 직접 구현했고,
> 인증 실패(4401)와 네트워크 단절을 close 코드로 구분해 다르게 대응합니다."

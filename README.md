# soket-project

WebSocket을 이해하기 위한 학습용 사이드프로젝트. Express + `ws` 소켓 서버와 React 클라이언트로 만든 **실시간 채팅**이다. 단순한 에코를 넘어, 실전에서 소켓을 쓸 때 반드시 마주치는 문제들(하트비트, 재연결, 인증, 렌더링 성능)을 최소 코드로 구현했다.

![두 사용자가 실시간으로 채팅하는 화면](docs/screenshots/chat-two-users.png)

> 서로 다른 브라우저 세션 두 개로 접속한 화면. 한쪽에서 보낸 메시지가 새로고침 없이 다른 쪽에 바로 나타나고, 상단 배지에 연결 상태와 접속자 수가 실시간으로 표시된다.

## Screenshots

| 로그인 | 연결 끊김 → 재연결 시도 |
|:---:|:---:|
| <img src="docs/screenshots/login.png" width="400" alt="닉네임 로그인 화면" /> | <img src="docs/screenshots/reconnecting.png" width="400" alt="서버가 꺼져 재연결 중 배지가 표시된 채팅 화면" /> |
| 닉네임으로 로그인하면 토큰이 발급되고 소켓이 연결된다 | 서버가 끊기면 배지가 `재연결 중…`으로 바뀌고 전송 버튼이 비활성화된다 |

## Tech Stack

- **Client**: React 19 + TypeScript + Vite, TanStack Query, Zustand
- **Server**: Express 5 + `ws` (WebSocket), tsx로 실행
- **Package Manager**: Yarn 4 (workspaces: `client`, `server`)

## Structure

```
soket-project/
├── client/
│   └── src/
│       ├── lib/protocol.ts        # 서버와 약속한 JSON 메시지 형식
│       ├── lib/socket.ts          # 재연결(지수 백오프) + 하트비트 WebSocket 래퍼
│       ├── store/authStore.ts     # 로그인 상태 (token) — 소켓 생명주기의 기준
│       ├── store/chatStore.ts     # 채팅 상태 + 배치 반영/개수 상한 (렌더링 성능)
│       ├── hooks/useChatSocket.ts # 인증 상태 ↔ 소켓 연결, 수신 버퍼(100ms flush)
│       └── App.tsx                # 로그인/채팅 UI, memo 메시지 아이템
└── server/
    └── src/index.ts               # Express + WebSocket (포트 공유), 하트비트, 토큰 인증
```

## Getting Started

```bash
yarn install

# 터미널 1 — 소켓 서버 (http://localhost:4000)
yarn dev:server

# 터미널 2 — 클라이언트 (http://localhost:5173)
yarn dev:client
```

브라우저 창 두 개를 열고 다른 닉네임으로 입장하면 실시간 채팅을 볼 수 있다. (같은 브라우저의 일반 창 두 개로도 되고, 일반 창 + 시크릿 창으로 열어도 된다)

더 자세한 설계 배경과 기술 정리는 [docs/TECH.md](docs/TECH.md)에 있다.

## 학습 포인트

### 기본 통신
- HTTP Upgrade 핸드셰이크로 같은 포트(4000)에서 Express와 WebSocket이 공존
- 메시지는 `{ type: ... }` JSON 프로토콜로 구분 (`chat` / `presence` / `ping` / `pong`)
- 과거 데이터(히스토리)·인증은 REST + TanStack Query, 실시간은 소켓 — 역할 분담

### 하트비트 (양방향)
- **서버 → 클라이언트**: 프로토콜 레벨 `ping()`/`pong` — 30초 주기로 죽은 연결을 `terminate()` (유령 연결 방지)
- **클라이언트 → 서버**: 앱 레벨 JSON `ping`/`pong` — 브라우저는 프로토콜 ping을 볼 수 없으므로 직접 구현. 10초 주기 전송, 5초 내 응답 없으면 연결을 닫고 재연결로 전환

### 재연결
- 지수 백오프(1s → 2s → 4s → … 최대 30s)로 서버 폭주 방지, 연결 성공 시 카운터 리셋
- 서버를 끄면 상태 배지가 `재연결 중…`으로 바뀌고, 백오프 간격으로 재접속을 시도하는 것을 눈으로 확인 가능
- 단, 세션(토큰)을 서버 메모리에 보관하므로 **서버를 재시작하면** 기존 토큰이 무효가 되어 `4401`로 끊기고 로그인 화면으로 돌아간다 (아래 "인증 ↔ 소켓 연동"의 흐름 그대로)

### 인증 ↔ 소켓 연동
- `POST /api/login` → 토큰 발급 → `ws://…?token=...`으로 접속 (브라우저 WebSocket은 커스텀 헤더 불가)
- 서버는 인증 실패 시 커스텀 close 코드 **4401**로 종료 → 클라이언트는 재연결 대신 로그아웃 처리
- `token`이 생기면 연결, 사라지면 cleanup이 소켓을 닫는다 — 로그인 상태가 곧 소켓 생명주기

### 실시간 렌더링 성능
- 수신 버퍼: 소켓 메시지를 모아 100ms마다 한 번에 스토어 반영 → 폭주해도 리렌더 최대 10회/초
- 메시지 목록 상한(200개): 무한히 쌓이는 배열로 인한 메모리/diff 비용 방지
- `memo` 메시지 아이템: 새 메시지가 와도 기존 아이템은 리렌더되지 않음
- Zustand 필드 단위 구독: 바뀐 값만 리렌더 트리거

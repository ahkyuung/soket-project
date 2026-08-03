# soket-project

WebSocket을 이해하기 위한 학습용 사이드프로젝트. Express + `ws`로 만든 소켓 서버와 React 클라이언트가 실시간으로 메시지를 주고받는다.

## Tech Stack

- **Client**: React 19 + TypeScript + Vite, TanStack Query, Zustand
- **Server**: Express 5 + `ws` (WebSocket), tsx로 실행
- **Package Manager**: Yarn 4 (workspaces: `client`, `server`)

## Structure

```
soket-project/
├── client/   # Vite React 앱 (ws://localhost:4000 에 접속)
└── server/   # Express HTTP 서버 + WebSocket 서버 (포트 4000 공유)
```

## Getting Started

```bash
yarn install

# 터미널 1 — 소켓 서버 (http://localhost:4000)
yarn dev:server

# 터미널 2 — 클라이언트 (http://localhost:5173)
yarn dev:client
```

- `GET /health` — 서버 상태 확인
- `ws://localhost:4000` — WebSocket 접속 (받은 메시지를 전체 클라이언트에 브로드캐스트)

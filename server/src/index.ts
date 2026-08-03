import { createServer } from 'node:http';
import express from 'express';
import { WebSocketServer } from 'ws';

const PORT = 4000;

const app = express();
app.use(express.json());

app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// Express 앱과 WebSocket 서버가 같은 HTTP 서버(포트)를 공유한다.
// 브라우저가 ws://localhost:4000 으로 업그레이드 요청을 보내면 wss가 처리한다.
const httpServer = createServer(app);
const wss = new WebSocketServer({ server: httpServer });

wss.on('connection', (socket) => {
  console.log('client connected. total:', wss.clients.size);

  socket.on('message', (data) => {
    // 받은 메시지를 접속 중인 모든 클라이언트에게 브로드캐스트 (에코 겸 채팅 기초)
    for (const client of wss.clients) {
      if (client.readyState === client.OPEN) {
        client.send(data.toString());
      }
    }
  });

  socket.on('close', () => {
    console.log('client disconnected. total:', wss.clients.size);
  });
});

httpServer.listen(PORT, () => {
  console.log(`server listening on http://localhost:${PORT}`);
});

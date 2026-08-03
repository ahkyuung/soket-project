import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { createChatSocket } from '../lib/socket';
import type { ChatMessage, ClientMessage } from '../lib/protocol';
import { useChatStore } from '../store/chatStore';
import { useAuthStore } from '../store/authStore';

const SOCKET_URL = 'ws://localhost:4000';

// 렌더링 성능 장치 ③: 수신 버퍼의 비우기 주기.
// 소켓 메시지는 초당 수백 건도 올 수 있지만, 사람 눈에는 초당 10번 갱신이면 충분하다.
// "수신 속도"와 "렌더 속도"를 분리하는 것이 실시간 UI 성능 관리의 핵심이다.
const FLUSH_INTERVAL_MS = 100;

// ── 소켓 생명주기를 "인증 상태"에 연결하는 훅 ─────────────────
// token이 생기면 연결하고, 사라지면(로그아웃/언마운트) cleanup이 연결을 닫는다.
// 소켓을 직접 여닫는 코드가 UI에 흩어지지 않고 이 effect 하나로 모인다.
export const useChatSocket = () => {
  const token = useAuthStore((state) => state.token);
  const sendRef = useRef<(message: ClientMessage) => void>(() => {});

  useEffect(() => {
    if (!token) return; // 로그인 전에는 연결하지 않는다

    const { setStatus, setUserCount, addMessages } = useChatStore.getState();
    const { logout } = useAuthStore.getState();

    // 수신 버퍼: 소켓 콜백에서는 쌓기만 하고, 아래 타이머가 주기적으로
    // 한 번에 스토어에 반영한다 → 메시지가 몰려도 리렌더는 최대 10회/초.
    const buffer: ChatMessage[] = [];
    const flushTimer = setInterval(() => {
      if (buffer.length > 0) addMessages(buffer.splice(0));
    }, FLUSH_INTERVAL_MS);

    // 브라우저 WebSocket은 헤더를 못 붙이므로 토큰을 쿼리스트링으로 전달
    const socket = createChatSocket(`${SOCKET_URL}?token=${token}`, {
      onStatusChange: setStatus,
      onMessage: (message) => {
        if (message.type === 'chat') buffer.push(message);
        if (message.type === 'presence') setUserCount(message.count);
      },
      // 서버가 토큰을 거부(4401) → 재연결은 무의미하므로 로그아웃으로 전환.
      // logout()이 token을 지우면 이 effect의 cleanup이 자연스럽게 실행된다.
      onAuthError: logout,
    });
    sendRef.current = socket.send;

    // token이 바뀌거나(로그아웃 포함) 언마운트되면 소켓 정리.
    // StrictMode(개발 모드)는 마운트를 두 번 일으키므로 cleanup이 없으면
    // 소켓이 두 개 연결된다 — 소켓 훅에서 cleanup은 필수.
    return () => {
      clearInterval(flushTimer);
      socket.close();
      sendRef.current = () => {};
      useChatStore.getState().reset();
    };
  }, [token]);

  const sendChat = (text: string) => {
    sendRef.current({ type: 'chat', text });
  };

  return { sendChat };
};

// ── 채팅 히스토리 (HTTP + TanStack Query) ─────────────────────
// 접속 이전의 대화는 소켓으로 받을 수 없다. 과거 데이터는 REST로 가져오고
// (TanStack Query가 로딩/캐싱 담당), 이후 실시간 분은 소켓으로 이어받는다.
export const useChatHistory = () => {
  const token = useAuthStore((state) => state.token);
  const seedMessages = useChatStore((state) => state.seedMessages);

  const { data } = useQuery({
    queryKey: ['messages'],
    queryFn: async (): Promise<ChatMessage[]> => {
      const res = await fetch('/api/messages'); // vite 프록시 → localhost:4000
      if (!res.ok) throw new Error('failed to load history');
      return res.json();
    },
    enabled: !!token, // 로그인한 뒤에만 요청 (재로그인하면 stale 판정 → 다시 가져온다)
  });

  // 히스토리가 도착하면 스토어에 병합. 소켓으로 이미 받은 메시지는
  // seedMessages가 id로 걸러주므로 몇 번 실행돼도 목록이 중복되지 않는다.
  useEffect(() => {
    if (data && token) seedMessages(data);
  }, [data, token, seedMessages]);
};

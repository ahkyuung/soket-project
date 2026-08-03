import { create } from 'zustand';
import type { ChatMessage } from '../lib/protocol';
import type { SocketStatus } from '../lib/socket';

// ── 채팅 전역 상태 (Zustand) ──────────────────────────────────
// 소켓 이벤트는 React 밖(콜백)에서 발생한다. Zustand 스토어에 담아두면
// 어떤 컴포넌트든 구독만 하면 실시간 상태를 그대로 렌더링할 수 있다.

// 렌더링 성능 장치 ①: 화면에 유지하는 메시지 개수 상한.
// 실시간 앱은 데이터가 끝없이 쌓이므로, 상한이 없으면 배열이 무한히 커져
// 리렌더 비용(diff 대상)과 메모리가 계속 늘어난다. 오래된 것부터 잘라낸다.
const MAX_RENDERED_MESSAGES = 200;

const capMessages = (messages: ChatMessage[]) =>
  messages.length > MAX_RENDERED_MESSAGES
    ? messages.slice(-MAX_RENDERED_MESSAGES)
    : messages;

type ChatState = {
  status: SocketStatus; //    연결 상태 (UI 배지에 표시)
  messages: ChatMessage[]; // 화면에 보이는 채팅 목록
  userCount: number; //       현재 접속자 수

  setStatus: (status: SocketStatus) => void;
  setUserCount: (count: number) => void;
  addMessages: (batch: ChatMessage[]) => void;
  seedMessages: (history: ChatMessage[]) => void;
  reset: () => void;
};

export const useChatStore = create<ChatState>((set) => ({
  status: 'closed',
  messages: [],
  userCount: 0,

  setStatus: (status) => set({ status }),
  setUserCount: (userCount) => set({ userCount }),

  // 렌더링 성능 장치 ②: 메시지를 한 건씩이 아니라 "묶음"으로 반영한다.
  // set() 한 번 = 리렌더 한 번이므로, 100건이 몰려와도 배치당 리렌더는 1회다.
  // (묶는 쪽은 useChatSocket의 버퍼 — 소켓 수신과 렌더 주기를 분리한다)
  addMessages: (batch) =>
    set((state) => {
      const known = new Set(state.messages.map((m) => m.id));
      const fresh = batch.filter((m) => !known.has(m.id)); // 히스토리와 중복 제거
      if (fresh.length === 0) return state; // 변화 없으면 리렌더도 없다
      return { messages: capMessages([...state.messages, ...fresh]) };
    }),

  // HTTP로 받아온 히스토리를 앞쪽에 병합 (이미 실시간으로 받은 건 제외)
  seedMessages: (history) =>
    set((state) => {
      const liveIds = new Set(state.messages.map((m) => m.id));
      const merged = history.filter((m) => !liveIds.has(m.id));
      return { messages: capMessages([...merged, ...state.messages]) };
    }),

  // 로그아웃 시 이전 대화가 다음 로그인 화면에 남지 않도록 초기화
  reset: () => set({ status: 'closed', messages: [], userCount: 0 }),
}));

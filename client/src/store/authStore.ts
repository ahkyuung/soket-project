import { create } from 'zustand';

// ── 인증 상태 (Zustand) ───────────────────────────────────────
// "로그인 상태"와 "소켓 연결"의 연동이 핵심:
//  - 로그인 성공 → token이 생김 → useChatSocket이 token을 들고 소켓을 연다
//  - 로그아웃     → token이 사라짐 → 같은 훅의 cleanup이 소켓을 닫는다
//  - 서버가 토큰을 거부(4401) → 소켓 쪽에서 logout()을 호출해 로그인 화면으로 복귀
// 즉 소켓의 생명주기가 인증 상태를 "따라가게" 만든다. (새로고침 시 유지가 필요하면
// token을 sessionStorage에 persist하면 된다 — 학습용이라 생략)

type AuthState = {
  token: string | null;
  nickname: string | null;

  login: (nickname: string) => Promise<void>;
  logout: () => void;
};

export const useAuthStore = create<AuthState>((set) => ({
  token: null,
  nickname: null,

  // HTTP로 로그인 → 서버가 발급한 토큰을 보관. 이 토큰이 곧 소켓 접속 자격이 된다.
  login: async (nickname) => {
    const res = await fetch('/api/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nickname }),
    });
    if (!res.ok) throw new Error('login failed');
    const data: { token: string; nickname: string } = await res.json();
    set({ token: data.token, nickname: data.nickname });
  },

  logout: () => set({ token: null, nickname: null }),
}));

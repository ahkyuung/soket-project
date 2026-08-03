import { memo, useState } from 'react';
import { useChatSocket, useChatHistory } from './hooks/useChatSocket';
import { useChatStore } from './store/chatStore';
import { useAuthStore } from './store/authStore';
import type { ChatMessage } from './lib/protocol';
import type { SocketStatus } from './lib/socket';
import './App.css';

const STATUS_LABEL: Record<SocketStatus, string> = {
  connecting: '연결 중…',
  open: '연결됨',
  reconnecting: '재연결 중…',
  closed: '연결 종료',
};

const formatTime = (timestamp: number) =>
  new Date(timestamp).toLocaleTimeString('ko-KR');

// 렌더링 성능 장치 ④: 메시지 한 건을 memo 컴포넌트로 분리.
// 새 메시지가 추가될 때 배열은 바뀌지만 기존 메시지 객체는 그대로이므로,
// memo 덕분에 이미 그려진 아이템은 다시 렌더링되지 않는다.
// (수천 건 규모가 되면 다음 단계는 가상 스크롤 — 보이는 것만 그리기)
const MessageItem = memo(({ message, mine }: { message: ChatMessage; mine: boolean }) => (
  <li className={mine ? 'message mine' : 'message'}>
    <span className="message-author">{message.author}</span>
    <span className="message-text">{message.text}</span>
    <time className="message-time">{formatTime(message.sentAt)}</time>
  </li>
));

// ── 로그인 화면 ───────────────────────────────────────────────
// 로그인 성공 → authStore에 token 저장 → useChatSocket이 감지해 소켓을 연다.
const LoginForm = () => {
  const login = useAuthStore((state) => state.login);
  const [nickname, setNickname] = useState('');
  const [error, setError] = useState(false);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = nickname.trim();
    if (!name) return;
    try {
      await login(name);
    } catch {
      setError(true);
    }
  };

  return (
    <form className="login" onSubmit={handleSubmit}>
      <h1>soket chat</h1>
      <p>닉네임으로 로그인하면 소켓이 연결됩니다</p>
      <input
        value={nickname}
        onChange={(event) => setNickname(event.target.value)}
        placeholder="닉네임"
        autoFocus
      />
      <button type="submit">입장</button>
      {error && <p className="login-error">로그인에 실패했어요. 다시 시도해주세요.</p>}
    </form>
  );
};

// ── 채팅 화면 ─────────────────────────────────────────────────
const ChatRoom = () => {
  const { sendChat } = useChatSocket(); // 소켓 연결 + send 함수 (token 기반)
  useChatHistory(); //                     과거 메시지를 HTTP로 로드

  // 스토어를 필드 단위로 구독 → 해당 값이 바뀔 때만 리렌더된다
  const status = useChatStore((state) => state.status);
  const messages = useChatStore((state) => state.messages);
  const userCount = useChatStore((state) => state.userCount);
  const nickname = useAuthStore((state) => state.nickname);
  const logout = useAuthStore((state) => state.logout);

  const [draft, setDraft] = useState('');

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const text = draft.trim();
    if (!text) return;
    sendChat(text); // 서버가 브로드캐스트로 돌려주면 그때 목록에 추가된다
    setDraft('');
  };

  return (
    <main className="chat">
      <header className="chat-header">
        <h1>soket chat</h1>
        <div className="chat-meta">
          {/* 하트비트/재연결 상태가 그대로 드러나는 배지 — 서버를 껐다 켜보자 */}
          <span className={`status status-${status}`}>
            {STATUS_LABEL[status]}
          </span>
          <span className="user-count">{userCount}명 접속 중</span>
          <button type="button" className="logout" onClick={logout}>
            {nickname} 나가기
          </button>
        </div>
      </header>

      <ul className="messages">
        {messages.map((message) => (
          <MessageItem
            key={message.id}
            message={message}
            mine={message.author === nickname}
          />
        ))}
      </ul>

      <form className="composer" onSubmit={handleSubmit}>
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder="메시지를 입력하세요"
          autoFocus
        />
        {/* 연결이 끊긴 동안에는 전송 불가 — 소켓 상태와 UI를 연동하는 기본 패턴 */}
        <button type="submit" disabled={status !== 'open'}>
          전송
        </button>
      </form>
    </main>
  );
};

// 로그인 여부에 따라 화면 전환. ChatRoom이 마운트될 때만 소켓 훅이 동작하므로
// "로그인 상태 = 소켓 연결 상태"가 컴포넌트 트리 구조로도 드러난다.
const App = () => {
  const token = useAuthStore((state) => state.token);
  return token ? <ChatRoom /> : <LoginForm />;
};

export default App;

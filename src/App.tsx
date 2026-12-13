import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, Contact, FriendRequest, Message, ReplyRef, Requests, Screen, Theme, User, WsEvent } from './types';
import { DELETED_NAME, api, getAuthToken, loadStoredToken, normalizeReply, normalizeRequest, onTokenChange, refreshSession, setAuthToken, tokenExpiresSoon } from './api';
import { dropPushOnLogout, syncPush } from './push';
import { getAuthLink } from './authLink';
import { navigate, parseRoute, routePath, type Route } from './route';
import { useOnline } from './hooks/useOnline';
import { useMessageQueue } from './hooks/useMessageQueue';
import { useWebSocket } from './hooks/useWebSocket';
import AuthScreen, { type Form as AuthForm } from './components/AuthScreen';
import ChatScreen from './components/ChatScreen';
import SettingsScreen from './components/SettingsScreen';
import Toast from './components/Toast';
import { LS_SESSION, LS_USER, LS_TOKEN, LS_THEME, toast, dlog } from './utils';

let uid = 0;
const genId = (p: string) => `${p}${Date.now()}_${uid++}`;
const PENDING_PREFIX = 'mq';
const isPendingId = (id: string) => id.startsWith(PENDING_PREFIX);
const MAX_SEEN_IDS = 1000;

const sameId = (a: unknown, b: unknown) => a != null && b != null && String(a) === String(b);

const safeSet = (store: Storage, key: string, val: string) => {
  try { store.setItem(key, val); } catch {}
};
const safeRemove = (store: Storage, key: string) => {
  try { store.removeItem(key); } catch {}
};

const msgsOf = (res: unknown): Message[] => {
  if (Array.isArray(res)) return res as Message[];
  const m = (res as { messages?: Message[] } | null)?.messages;
  return Array.isArray(m) ? m : [];
};

const presencePatch = (u: Record<string, unknown>): Record<string, unknown> => {
  const pick = (...keys: string[]) => {
    for (const k of keys) if (k in u) return u[k];
    return undefined;
  };
  if (u.deleted === true || u.isDeleted === true) {
    return { deleted: true, name: DELETED_NAME, avatar: null, banner: null, status: 'OFFLINE', statusText: '', badges: [] };
  }
  return {
    name: u.name,
    avatar: pick('avatar', 'avatarUrl'),
    banner: pick('banner', 'bannerUrl'),
    status: u.status,
    statusText: u.statusText,
    badges: u.badges,
  };
};

const merge = <T extends object>(base: T, patch: Record<string, unknown>): T => {
  const out = { ...base } as unknown as Record<string, unknown>;
  for (const [k, v] of Object.entries(patch)) if (v !== undefined) out[k] = v;
  return out as unknown as T;
};

const sameText = (a: string, b: string) => (a ?? '').trim() === (b ?? '').trim();

const mergeFresh = (prev: Message[], fresh: Message[]): Message[] => {
  if (fresh.length === 0) return prev.filter(m => isPendingId(String(m.id)));
  const ids = new Set(fresh.map(m => String(m.id)));
  const known = new Set(prev.map(m => String(m.id)));
  const claimed = new Set<string>();
  const t = (m: Message) => new Date(m.createdAt).getTime();
  const oldest = Math.min(...fresh.map(t));
  const newest = Math.max(...fresh.map(t));
  const before = prev.filter(m => !ids.has(String(m.id)) && !isPendingId(String(m.id)) && t(m) < oldest);
  const after = prev.filter(m => !ids.has(String(m.id)) && !isPendingId(String(m.id)) && t(m) > newest);
  const pending = prev.filter(m => {
    if (!isPendingId(String(m.id))) return false;
    const match = fresh.find(f => f.dir === 'out' && !known.has(String(f.id)) && !claimed.has(String(f.id)) && sameText(f.text, m.text));
    if (!match) return true;
    claimed.add(String(match.id));
    return false;
  });
  return [...before, ...fresh, ...after, ...pending];
};

const claimPending = (list: Message[], msg: Message): Message[] | null => {
  const idx = list.findIndex(m => isPendingId(String(m.id)) && m.dir === 'out' && sameText(m.text, msg.text));
  if (idx < 0) return null;
  const next = list.slice();
  next[idx] = { ...msg, replyTo: msg.replyTo ?? list[idx].replyTo ?? null };
  return next;
};

const patchReplies = (list: Message[], targetId: string, patch: Partial<ReplyRef>): Message[] =>
  list.map(m => (m.replyTo && sameId(m.replyTo.id, targetId) ? { ...m, replyTo: { ...m.replyTo, ...patch } } : m));

interface TypingPayload {
  chatId: string;
  userId?: string;
  typing?: boolean;
  isTyping?: boolean;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [screen, setScreen] = useState<Screen>('auth');
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [chats, setChats] = useState<Chat[]>([]);
  const [conversations, setConversations] = useState<Record<string, Message[]>>({});
  const [requests, setRequests] = useState<Requests>({ incoming: [], outgoing: [] });
  const [activeChat, setActiveChat] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<string | null>(null);
  const [typing, setTyping] = useState<Record<string, boolean>>({});
  const [newMark, setNewMark] = useState<{ chatId: string; count: number; msgId: string | null } | null>(null);
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const t = localStorage.getItem(LS_THEME);
      return t === 'light' || t === 'dark' ? t : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [wsToken, setWsToken] = useState<string | null>(null);
  const [routeVersion, setRouteVersion] = useState(0);
  const pendingRoute = useRef<Route | null>(parseRoute());
  const [authPath, setAuthPath] = useState<'/login' | '/register'>(() =>
      parseRoute().kind === 'register' || getAuthLink()?.kind === 'register' ? '/register' : '/login');
  const onAuthFormChange = useCallback((f: AuthForm) => {
    setAuthPath(f === 'register' ? '/register' : '/login');
  }, []);
  const replaceUrl = useRef(true);
  const prevScreen = useRef<Screen>(screen);

  const seenMsgIds = useRef(new Set<string>());
  const sessionActive = useRef(false);
  const typingTimers = useRef<Record<string, number>>({});
  const online = useOnline();

  const ref = useRef({ activeChat, screen, contacts, chats, requests, selectedContact, user, conversations });
  useEffect(() => {
    ref.current = { activeChat, screen, contacts, chats, requests, selectedContact, user, conversations };
  }, [activeChat, screen, contacts, chats, requests, selectedContact, user, conversations]);

  const rememberId = useCallback((id: string) => {
    const s = seenMsgIds.current;
    s.add(id);
    if (s.size > MAX_SEEN_IDS) {
      const oldest = s.values().next().value;
      if (oldest !== undefined) s.delete(oldest);
    }
  }, []);

  const isViewing = useCallback((chatId: string) => {
    const r = ref.current;
    return r.screen === 'chat' && sameId(r.activeChat, chatId) && document.visibilityState === 'visible';
  }, []);

  const readTimers = useRef<Record<string, number>>({});

  const noteUnread = useCallback((chatId: string, count: number) => {
    if (count <= 0) return;
    setNewMark(prev => {
      if (prev && sameId(prev.chatId, chatId)) {
        return prev.msgId ? prev : { ...prev, count: Math.max(prev.count, count) };
      }
      return { chatId, count, msgId: null };
    });
  }, []);

  const markRead = useCallback((chatId: string, force = false) => {
    const unread = ref.current.chats.find(c => sameId(c.id, chatId))?.unread ?? 0;
    const hadUnread = unread > 0;
    noteUnread(chatId, unread);
    setChats(prev => prev.map(c => (sameId(c.id, chatId) && c.unread ? { ...c, unread: 0 } : c)));
    if (!hadUnread && !force) return;
    window.clearTimeout(readTimers.current[chatId]);
    readTimers.current[chatId] = window.setTimeout(() => {
      delete readTimers.current[chatId];
      void api.markChatAsRead(chatId);
    }, hadUnread ? 0 : 500);
  }, [noteUnread]);

  const applyRoute = useCallback((route: Route, cs: Contact[], ch: Chat[]) => {
    replaceUrl.current = true;
    setRouteVersion(v => v + 1);
    if (route.kind === 'settings') {
      setScreen('settings');
      return;
    }
    setScreen('chat');
    const chat = route.kind === 'chat' ? ch.find(c => sameId(c.id, route.chatId)) : undefined;
    if (!chat) {
      setSelectedContact(null);
      setActiveChat(null);
      return;
    }
    const contact = cs.find(c => sameId(c.id, chat.contactId) || sameId(c.userId, chat.contactId));
    setSelectedContact(contact ? String(contact.id) : String(chat.contactId));
    setActiveChat(String(chat.id));
    if (chat.unread > 0) {
      noteUnread(String(chat.id), chat.unread);
      setChats(prev => prev.map(c => (sameId(c.id, chat.id) ? { ...c, unread: 0 } : c)));
      void api.markChatAsRead(String(chat.id));
    }
  }, [noteUnread]);

  useEffect(() => {
    const onVisible = () => {
      const id = ref.current.activeChat;
      if (document.visibilityState === 'visible' && id && ref.current.screen === 'chat') markRead(id);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [markRead]);

  const handleSent = useCallback((chatId: string, localId: string, server: Message) => {
    dlog('📤 [Queue] odesláno', localId, '→', server.id);
    rememberId(String(server.id));
    setConversations(prev => {
      const list = prev[chatId] ?? [];
      const local = list.find(m => sameId(m.id, localId)) ?? list.find(m => sameId(m.id, server.id));
      const sent: Message = { ...server, dir: 'out' as const, replyTo: server.replyTo ?? local?.replyTo ?? null };
      if (!list.some(m => sameId(m.id, localId))) {
        if (list.some(m => sameId(m.id, server.id)))
          return { ...prev, [chatId]: list.map(m => (sameId(m.id, server.id) ? sent : m)) };
        return { ...prev, [chatId]: [...list, sent] };
      }
      const next = list
        .filter(m => !sameId(m.id, server.id))
        .map(m => (sameId(m.id, localId) ? sent : m));
      return { ...prev, [chatId]: next };
    });
  }, [rememberId]);

  const queue = useMessageQueue(online, handleSent);
  const queueClearRef = useRef(queue.clear);
  queueClearRef.current = queue.clear;

  useEffect(() => {
    if (newMark && !sameId(newMark.chatId, activeChat)) setNewMark(null);
  }, [newMark, activeChat]);

  useEffect(() => {
    if (!newMark || newMark.msgId) return;
    const list = conversations[newMark.chatId];
    if (!list || list.length === 0) return;
    const incoming = list.filter(m => m.dir === 'in' && !isPendingId(String(m.id)));
    const first = incoming[Math.max(0, incoming.length - newMark.count)];
    setNewMark(first ? { ...newMark, msgId: String(first.id) } : null);
  }, [newMark, conversations]);

  const newMarkId = newMark?.msgId ?? null;
  useEffect(() => {
    if (!newMarkId || screen !== 'chat') return;
    let timer = 0;
    const start = () => {
      window.clearTimeout(timer);
      if (document.visibilityState === 'visible') timer = window.setTimeout(() => setNewMark(null), 400);
    };
    start();
    document.addEventListener('visibilitychange', start);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', start);
    };
  }, [newMarkId, screen]);

  const { pending: queuedMsgs, drop: dropQueued } = queue;
  useEffect(() => {
    const gone = queuedMsgs
        .filter(p => !(conversations[p.chatId] ?? []).some(m => sameId(m.id, p.id)))
        .map(p => p.id);
    dropQueued(gone);
  }, [conversations, queuedMsgs, dropQueued]);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'light' ? '#f6f3f3' : '#0d0b0b');
    safeSet(localStorage, LS_THEME, theme);
  }, [theme]);

  const pushRequest = useCallback((r: FriendRequest) => {
    setRequests(prev =>
        prev.incoming.some(x => sameId(x.id, r.id))
            ? prev
            : { ...prev, incoming: [...prev.incoming, r] });
    toast('Nová žádost o přátelství od ' + r.name);
  }, []);

  const reloadFriends = useCallback(async () => {
    const meId = ref.current.user?.id;
    const [cs, ch] = await Promise.all([api.getFriends(), api.getChats()]);
    setContacts(cs);
    setChats(ch);
    for (const c of ch) {
      if (ref.current.conversations[c.id]) continue;
      const msgs = msgsOf(await api.getMessages(c.id, undefined, meId));
      msgs.forEach(m => rememberId(String(m.id)));
      setConversations(prev => ({ ...prev, [c.id]: msgs }));
    }
  }, [rememberId]);

  const handleWsEvent = useCallback((ev: WsEvent) => {
    dlog('📥 [WS]', ev.type);
    switch (ev.type) {
      case 'message': {
        const chatId = String(ev.chatId);
        const me = ref.current.user;
        const raw = ev as unknown as { authorId?: string };
        const authorId = raw.authorId ?? (ev.message as unknown as { authorId?: string }).authorId;
        const dir = me && sameId(authorId, me.id) ? 'out' : 'in';
        const msg: Message = { ...ev.message, dir, replyTo: normalizeReply((ev.message as { replyTo?: unknown }).replyTo) };
        const key = String(msg.id);
        if (seenMsgIds.current.has(key)) break;
        rememberId(key);

        setConversations(prev => {
          const list = prev[chatId] ?? [];
          if (list.some(m => sameId(m.id, key))) return prev;
          const claimed = dir === 'out' ? claimPending(list, msg) : null;
          return { ...prev, [chatId]: claimed ?? [...list, msg] };
        });

        if (dir === 'in') {
          if (isViewing(chatId)) markRead(chatId, true);
          else setChats(prev => prev.map(c => (sameId(c.id, chatId) ? { ...c, unread: (c.unread || 0) + 1 } : c)));
        }
        break;
      }

      case 'typing': {
        const e = ev as unknown as TypingPayload;
        const me = ref.current.user;
        if (me && e.userId && sameId(e.userId, me.id)) break;
        const chatId = String(e.chatId);
        const on = Boolean(e.typing ?? e.isTyping);
        setTyping(t => ({ ...t, [chatId]: on }));
        window.clearTimeout(typingTimers.current[chatId]);
        if (on) {
          typingTimers.current[chatId] = window.setTimeout(
              () => setTyping(t => ({ ...t, [chatId]: false })), 4000);
        }
        break;
      }

      case 'friend_request': {
        if (ev.request) pushRequest(normalizeRequest(ev.request));
        break;
      }

      case 'request_responded': {
        const e = ev as unknown as { requestId?: number; accepted?: boolean };
        if (e.requestId != null) {
          setRequests(prev => ({
            incoming: prev.incoming.filter(x => !sameId(x.id, e.requestId)),
            outgoing: prev.outgoing.filter(x => !sameId(x.id, e.requestId)),
          }));
        }
        if (e.accepted) {
          toast('Žádost o přátelství byla přijata ✔');
          void reloadFriends().catch(() => toast('Nepodařilo se načíst přátele.'));
        } else {
          toast('Žádost o přátelství byla odmítnuta.');
        }
        break;
      }

      case 'friend_added': {
        const e = ev as unknown as { friendName?: string };
        toast('Nový přítel: ' + (e.friendName || 'nový uživatel') + ' 👋');
        void reloadFriends().catch(() => toast('Nepodařilo se načíst přátele.'));
        break;
      }

      case 'blocked':
        setContacts(prev => prev.map(c => (sameId(c.userId ?? c.id, ev.byId) ? { ...c, blockedMe: true } : c)));
        toast('Uživatel tě zablokoval 🚫');
        break;

      case 'unblocked':
        setContacts(prev => prev.map(c => (sameId(c.userId ?? c.id, ev.byId) ? { ...c, blockedMe: false } : c)));
        break;

      case 'message_edited': {
        const chatId = String(ev.chatId);
        setConversations(prev => ({
          ...prev,
          [chatId]: patchReplies((prev[chatId] ?? []).map(m =>
              sameId(m.id, ev.messageId) ? { ...m, text: ev.text, edited: true } : m), String(ev.messageId), { text: ev.text, edited: true }),
        }));
        break;
      }

      case 'message_deleted': {
        const chatId = String(ev.chatId);
        setConversations(prev => ({
          ...prev,
          [chatId]: patchReplies((prev[chatId] ?? []).filter(m => !sameId(m.id, ev.messageId)), String(ev.messageId), { deleted: true, edited: false, text: '' }),
        }));
        break;
      }

      case 'presence': {
        const u = ev.user;
        if (!u) break;
        const patch = presencePatch(u as unknown as Record<string, unknown>);
        setContacts(prev => prev.map(c =>
            sameId(c.userId, u.id) || sameId(c.id, u.id) ? merge<Contact>(c, patch) : c));
        const me = ref.current.user;
        if (me && sameId(me.id, u.id)) {
          const next = merge<User>(me, patch);
          setUser(next);
          persistUser(next);
        }
        break;
      }

      case 'chat_created': {
        const c = ev.chat;
        if (!c?.id) break;
        setChats(prev => (prev.some(x => sameId(x.id, c.id)) ? prev : [...prev, c]));
        toast('Byl vytvořen nový chat: ' + c.name + ' 💬');
        break;
      }

      case 'chat_updated': {
        const c = ev.chat;
        if (!c?.id) break;
        setChats(prev => prev.map(x => (sameId(x.id, c.id)
            ? { ...x, name: c.name ?? x.name, icon: c.icon ?? null, global: c.global ?? x.global }
            : x)));
        break;
      }

      case 'chat_deleted': {
        const chatId = String(ev.chatId);
        setChats(prev => prev.filter(c => !sameId(c.id, chatId)));
        setConversations(prev => {
          const n = { ...prev };
          delete n[chatId];
          return n;
        });
        setActiveChat(prev => (sameId(prev, chatId) ? null : prev));
        break;
      }

      case 'friend_removed': {
        const byId = ev.userId;
        setContacts(prev => prev.map(c =>
            sameId(c.userId, byId) || sameId(c.id, byId) ? { ...c, removedMe: true, status: 'OFFLINE' as const, statusText: '' } : c));
        break;
      }

      default:
        break;
    }
  }, [pushRequest, reloadFriends, isViewing, markRead, rememberId]);

  const resync = useCallback(async () => {
    const meId = ref.current.user?.id;
    if (!meId) return;
    dlog('🔄 [Resync]');
    try {
      await doResync(meId);
    } catch (err) {
      console.warn('Resync selhal', err);
    }
  }, [rememberId]);

  async function doResync(meId: string) {
    const [cs, rq, ch] = await Promise.all([api.getFriends(), api.getFriendRequests(), api.getChats()]);
    setContacts(cs);
    setRequests(rq);

    const r = ref.current;
    const viewingId = r.screen === 'chat' && r.activeChat && document.visibilityState === 'visible'
        ? r.activeChat : null;
    if (viewingId) noteUnread(viewingId, ch.find(c => sameId(c.id, viewingId))?.unread ?? 0);
    setChats(ch.map(c => (viewingId && sameId(c.id, viewingId) ? { ...c, unread: 0 } : c)));
    if (viewingId) void api.markChatAsRead(viewingId);

    await Promise.all(ch.map(async c => {
      const msgs = msgsOf(await api.getMessages(c.id, undefined, meId));
      msgs.forEach(m => rememberId(String(m.id)));
      setConversations(prev => ({ ...prev, [c.id]: mergeFresh(prev[c.id] ?? [], msgs) }));
    }));
  }

  const chatIdsKey = chats.map(c => c.id).join(',');
  const allChatIds = useMemo(() => (chatIdsKey ? chatIdsKey.split(',') : []), [chatIdsKey]);
  const checkSession = useCallback(() => {
    api.me().catch(() => {});
  }, []);

  const { send: wsSend } = useWebSocket(!!user, wsToken, allChatIds, handleWsEvent, resync, checkSession);

  const sendTyping = useCallback((chatId: string, isTyping: boolean) => {
    wsSend(`/app/chat/${chatId}/typing`, isTyping);
  }, [wsSend]);

  function persistUser(u: User) {
    const store = localStorage.getItem(LS_SESSION) ? localStorage : sessionStorage;
    safeSet(store, LS_USER, JSON.stringify(u));
  }

  const logout = useCallback(() => {
    void dropPushOnLogout(getAuthToken());
    void api.logout();
    sessionActive.current = false;
    for (const key of [LS_SESSION, LS_TOKEN, LS_USER]) {
      safeRemove(localStorage, key);
      safeRemove(sessionStorage, key);
    }
    Object.values(typingTimers.current).forEach(id => window.clearTimeout(id));
    typingTimers.current = {};
    Object.values(readTimers.current).forEach(id => window.clearTimeout(id));
    readTimers.current = {};
    seenMsgIds.current.clear();
    queueClearRef.current();
    setAuthToken(null);
    setUser(null);
    setActiveChat(null);
    setSelectedContact(null);
    setWsToken(null);
    setContacts([]);
    setChats([]);
    setConversations({});
    setTyping({});
    setNewMark(null);
    setRequests({ incoming: [], outgoing: [] });
    setScreen('auth');
  }, []);

  const initApp = useCallback(async (myId: string) => {
    try {
      dlog('🚀 [InitApp]');
      const [cs, ch, rq] = await Promise.all([api.getFriends(), api.getChats(), api.getFriendRequests()]);
      setContacts(cs);
      setChats(ch);
      setRequests(rq);
      setActiveChat(null);
      const route = pendingRoute.current;
      pendingRoute.current = null;
      if (route) applyRoute(route, cs, ch);
      void syncPush();
      await Promise.all(ch.map(async c => {
        const msgs = msgsOf(await api.getMessages(c.id, undefined, myId));
        msgs.forEach(m => rememberId(String(m.id)));
        setConversations(prev => ({ ...prev, [c.id]: msgs }));
      }));
    } catch (err) {
      console.error('Chyba při načítání dat:', err);
      if (!navigator.onLine) toast('Jsi offline. Zprávy se načtou, až se znovu připojíš.');
      else if ((err as { status?: number }).status !== 401) toast('Nepodařilo se načíst data. Zkus to znovu.');
      if (pendingRoute.current) {
        pendingRoute.current = null;
        replaceUrl.current = true;
        setRouteVersion(v => v + 1);
      }
    }
  }, [rememberId, applyRoute]);

  const currentPath = useMemo(() => {
    if (screen === 'auth') return authPath;
    if (screen === 'settings') return '/me/settings';
    return routePath(activeChat);
  }, [screen, activeChat, authPath]);

  useEffect(() => {
    if (screen !== 'auth' && pendingRoute.current) return;
    const replace = replaceUrl.current || prevScreen.current === 'auth' || screen === 'auth';
    replaceUrl.current = false;
    prevScreen.current = screen;
    navigate(currentPath, replace);
  }, [currentPath, screen, routeVersion]);

  useEffect(() => {
    const onPop = () => {
      const r = ref.current;
      if (!r.user) {
        replaceUrl.current = true;
        setRouteVersion(v => v + 1);
        return;
      }
      applyRoute(parseRoute(), r.contacts, r.chats);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [applyRoute]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type !== 'qero-open' || typeof e.data.url !== 'string') return;
      const r = ref.current;
      if (!r.user) return;
      window.history.pushState(null, '', e.data.url);
      applyRoute(parseRoute(), r.contacts, r.chats);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
  }, [applyRoute]);

  useEffect(() => {
    const onUnauth = () => {
      if (!sessionActive.current) return;
      sessionActive.current = false;
      toast('Přihlášení vypršelo, přihlas se prosím znovu.');
      logout();
    };
    window.addEventListener('app-unauthorized', onUnauth);
    return () => window.removeEventListener('app-unauthorized', onUnauth);
  }, [logout]);

  useEffect(() => {
    if (getAuthLink()) return;
    const remembered = localStorage.getItem(LS_SESSION) ?? sessionStorage.getItem(LS_SESSION);
    if (remembered !== '1') return;

    let u: User | null = null;
    try {
      const raw = localStorage.getItem(LS_USER) ?? sessionStorage.getItem(LS_USER);
      u = raw ? (JSON.parse(raw) as User) : null;
    } catch {
      u = null;
    }
    const stored = loadStoredToken();
    if (!u?.id || !stored) { logout(); return; }
    const restored = u;
    const start = () => {
      sessionActive.current = true;
      setUser(restored);
      setScreen('chat');
      void initApp(restored.id);
    };

    setAuthToken(stored);
    if (!tokenExpiresSoon(stored)) { start(); return; }

    let cancelled = false;
    refreshSession()
        .then(t => {
          if (cancelled) return;
          if (!t) {
            toast('Přihlášení vypršelo, přihlas se prosím znovu.');
            logout();
            return;
          }
          start();
        })
        .catch(() => {
          if (!cancelled) toast('Server neodpovídá. Zkus to prosím později.');
        });
    return () => { cancelled = true; };
  }, [initApp, logout]);

  useEffect(() => {
    const off = onTokenChange(t => setWsToken(t));
    const onVisible = () => {
      if (document.visibilityState === 'visible' && sessionActive.current && tokenExpiresSoon()) {
        void refreshSession().catch(() => null);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  const onAuthed = (u: User, t: string, remember: boolean) => {
    setAuthPath('/login');
    sessionActive.current = true;
    const store = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    for (const key of [LS_SESSION, LS_TOKEN, LS_USER]) safeRemove(other, key);
    safeSet(store, LS_SESSION, '1');
    safeSet(store, LS_USER, JSON.stringify(u));
    setUser(u);
    setAuthToken(t);
    setScreen('chat');
    void initApp(u.id);
  };

  const onTokenRefresh = useCallback((t: string) => {
    setAuthToken(t);
  }, []);

  const openSettings = () => setScreen('settings');

  const closeSettings = () => {
    setScreen('chat');
    const id = ref.current.activeChat;
    if (id) markRead(id);
  };

  const openChat = (chatId: string) => {
    setActiveChat(chatId);
    markRead(chatId);
  };

  const openContact = (contactId: string) => {
    setSelectedContact(contactId);
    const current = ref.current.activeChat;
    const list = ref.current.chats.filter(ch => sameId(ch.contactId, contactId));
    if (list.length === 0) { setActiveChat(null); return; }
    if (list.some(ch => sameId(ch.id, current))) return;
    if (list.some(ch => ch.unread > 0)) { setActiveChat(null); return; }
    openChat(list[0].id);
  };

  const send = (text: string, replyTo: ReplyRef | null = null) => {
    const chatId = activeChat;
    if (!chatId) return;
    const ch = chats.find(c => sameId(c.id, chatId));
    const c = ch ? contacts.find(x => sameId(x.userId, ch.contactId) || sameId(x.id, ch.contactId)) : undefined;
    if (!c || c.blocked || c.blockedMe || c.deleted) {
      toast('Tomuhle uživateli nemůžeš psát 🚫');
      return;
    }
    const msgId = genId('mq');
    setConversations(prev => ({
      ...prev,
      [chatId]: [...(prev[chatId] ?? []), { id: msgId, dir: 'out' as const, text, createdAt: new Date().toISOString(), replyTo }],
    }));
    queue.enqueue({ id: msgId, chatId, text, replyToId: replyTo?.id ?? null });
  };

  const createChat = async (name: string, icon: string | null) => {
    const contactId = selectedContact;
    if (!contactId) { toast('Nejdřív vyber kontakt dole.'); return; }
    const c = contacts.find(x => sameId(x.userId, contactId) || sameId(x.id, contactId));
    if (c && (c.blockedMe || c.deleted)) { toast('Tento uživatel není k dispozici 🚫'); return; }
    try {
      await api.createChat(contactId, name, icon);
      const ch = await api.getChats();
      setChats(ch);
      const created = ch.find(x => sameId(x.contactId, contactId) && !x.global && x.name === name);
      if (created) openChat(created.id);
      toast('Chat „' + name + '“ vytvořen ✔');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Vytvoření chatu selhalo.');
    }
  };

  const loadOlder = async (chatId: string): Promise<{ hasMore: boolean; added: number }> => {
    const meId = ref.current.user?.id;
    const current = ref.current.conversations[chatId] ?? [];
    const oldest = current[0];
    if (!meId || !oldest) return { hasMore: false, added: 0 };

    const res = await api.getMessages(chatId, oldest.createdAt, meId);
    const older = msgsOf(res).filter(m => !current.some(c => sameId(c.id, m.id)));
    older.forEach(m => rememberId(String(m.id)));
    if (older.length > 0) {
      setConversations(prev => ({ ...prev, [chatId]: [...older, ...(prev[chatId] ?? [])] }));
    }
    return { hasMore: Boolean(res.hasMore), added: older.length };
  };

  const updateChat = async (chatId: string, patch: Partial<Pick<Chat, 'name' | 'icon'>>) => {
    const ch = chats.find(c => sameId(c.id, chatId));
    if (!ch) return;
    const clean = { ...patch };
    if (ch.global) delete clean.name;
    if (Object.keys(clean).length === 0) return;
    try {
      await api.updateChat(chatId, clean);
      setChats(prev => prev.map(c => (sameId(c.id, chatId) ? { ...c, ...clean } : c)));
      toast('Chat upraven ✔');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Úprava chatu selhala.');
    }
  };

  const deleteChat = async (chatId: string) => {
    const ch = chats.find(c => sameId(c.id, chatId));
    if (ch?.global) { toast('Obecný chat nejde smazat.'); return; }
    try {
      await api.deleteChat(chatId);
      setChats(prev => prev.filter(c => !sameId(c.id, chatId)));
      setConversations(prev => { const n = { ...prev }; delete n[chatId]; return n; });
      setActiveChat(prev => (sameId(prev, chatId) ? null : prev));
      toast('Chat smazán 🗑');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Smazání chatu selhalo.');
    }
  };

  const editMessage = async (msgId: string, text: string) => {
    const chatId = activeChat;
    if (!chatId) return;
    if (queue.pending.some(x => sameId(x.id, msgId))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    const original = (ref.current.conversations[chatId] ?? []).find(m => sameId(m.id, msgId));
    if (!original) return;

    setConversations(prev => ({
      ...prev,
      [chatId]: patchReplies((prev[chatId] ?? []).map(m => (sameId(m.id, msgId) ? { ...m, text, edited: true } : m)), msgId, { text, edited: true }),
    }));
    try {
      await api.editMessage(chatId, msgId, text);
    } catch {
      setConversations(prev => ({
        ...prev,
        [chatId]: patchReplies((prev[chatId] ?? []).map(m =>
            sameId(m.id, msgId) ? { ...m, text: original.text, edited: original.edited } : m), msgId, { text: original.text, edited: Boolean(original.edited) }),
      }));
      toast('Úprava zprávy se nepovedla.');
    }
  };

  const deleteMessage = async (msgId: string) => {
    const chatId = activeChat;
    if (!chatId) return;
    if (queue.pending.some(x => sameId(x.id, msgId))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    setConversations(prev => ({
      ...prev,
      [chatId]: patchReplies((prev[chatId] ?? []).filter(m => !sameId(m.id, msgId)), msgId, { deleted: true, edited: false, text: '' }),
    }));
    try {
      await api.deleteMessage(chatId, msgId);
    } catch {
      toast('Smazání zprávy se nepovedlo.');
      try {
        const res = await api.getMessages(chatId, undefined, ref.current.user?.id);
        setConversations(prev => ({ ...prev, [chatId]: msgsOf(res) }));
      } catch {
      }
    }
  };

  const block = async (contactId: string) => {
    try {
      await api.blockUser(contactId);
      const target = ref.current.contacts.find(x => sameId(x.id, contactId));
      setContacts(prev => prev.map(c => (sameId(c.id, contactId) ? { ...c, blocked: true } : c)));
      setActiveChat(prev => {
        const ch = ref.current.chats.find(c => sameId(c.id, prev));
        return ch && sameId(ch.contactId, contactId) ? null : prev;
      });
      setSelectedContact(prev => (sameId(prev, contactId) ? null : prev));
      toast('Uživatel ' + (target ? target.name : '') + ' byl zablokován 🚫');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Zablokování selhalo.');
    }
  };

  const unblock = async (contactId: string) => {
    try {
      await api.unblockUser(contactId);
      const target = ref.current.contacts.find(x => sameId(x.id, contactId));
      setContacts(prev => prev.map(c => (sameId(c.id, contactId) ? { ...c, blocked: false } : c)));
      toast('Uživatel ' + (target ? target.name : '') + ' byl odblokován ✔');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Odblokování selhalo.');
    }
  };

  const handleRemoveFriend = async (contactId: string) => {
    try {
      await api.removeFriend(contactId);
      const wasDeleted = ref.current.contacts.find(c => sameId(c.id, contactId))?.deleted;
      if (!wasDeleted) {
        setContacts(prev => prev.map(c => (sameId(c.id, contactId)
            ? { ...c, removed: true, status: 'OFFLINE' as const, statusText: '' } : c)));
        toast('Přítel byl odebrán. Psát si můžete dál 🗑');
        return;
      }
      setContacts(prev => prev.filter(c => !sameId(c.id, contactId)));
      setChats(prev => prev.filter(ch => !sameId(ch.contactId, contactId)));
      setActiveChat(prev => {
        const ch = ref.current.chats.find(c => sameId(c.id, prev));
        return ch && sameId(ch.contactId, contactId) ? null : prev;
      });
      setSelectedContact(prev => (sameId(prev, contactId) ? null : prev));
      toast('Smazaný účet odebrán ze seznamu 🗑');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Odstranění přítele selhalo.');
    }
  };

  const saveProfile = async (patch: Partial<User>) => {
    const res = await api.updateProfile(patch);
    const updated = { ...res.user, email: res.user.email ?? ref.current.user?.email };
    setUser(updated);
    persistUser(updated);
    toast('Profil uložen ✔');
  };

  const regenerateFriendCode = async () => {
    const friendCode = await api.regenerateFriendCode();
    setUser(u => {
      if (!u) return u;
      const next = { ...u, friendCode };
      persistUser(next);
      return next;
    });
    toast('Nový kód přítele je hotový ✔ Starý už nefunguje.');
  };

  const removeProfileImage = async (kind: 'avatar' | 'banner') => {
    try {
      const fresh = await api.removeProfileImage(kind);
      setUser(u => {
        if (!u) return u;
        const next = { ...u, avatar: fresh.avatar, banner: fresh.banner };
        persistUser(next);
        return next;
      });
      toast(kind === 'avatar' ? 'Profilovka odebrána ✔' : 'Banner odebrán ✔');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Odebrání se nepovedlo.');
    }
  };

  const setAvatar = (avatar: string) => setUser(u => (u ? { ...u, avatar } : u));
  const setBanner = (banner: string) => setUser(u => (u ? { ...u, banner } : u));

  const addFriend = async (code: string) => {
    const c = code.trim();
    if (c.replace(/[\s-]/g, '').length !== 8) throw new Error('Kód přítele má 8 znaků, např. QX7K-4MD2.');
    try {
      const r = await api.sendFriendRequest(c);
      setRequests(prev => ({ ...prev, outgoing: [...prev.outgoing, r] }));
      toast('Žádost o přátelství odeslána ✔');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Odeslání žádosti selhalo.');
    }
  };

  const respond = async (r: FriendRequest, accept: boolean) => {
    try {
      await api.respondRequest(r.id, accept);
      setRequests(prev => ({ ...prev, incoming: prev.incoming.filter(x => !sameId(x.id, r.id)) }));
      if (accept) {
        await reloadFriends();
        toast('Žádost přijata ✔');
      } else {
        toast('Žádost odmítnuta.');
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Zpracování žádosti selhalo.');
    }
  };

  const cancel = async (r: FriendRequest) => {
    try {
      await api.cancelRequest(r.id);
      setRequests(prev => ({ ...prev, outgoing: prev.outgoing.filter(x => !sameId(x.id, r.id)) }));
      toast('Žádost zrušena.');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Zrušení žádosti selhalo.');
    }
  };

  const contactsWithUnread = useMemo(() => contacts.map(c => {
    const ids = [String(c.id), String(c.userId)];
    const total = chats
        .filter(ch => ids.includes(String(ch.contactId)))
        .reduce((sum, ch) => sum + (ch.unread || 0), 0);
    return { ...c, unread: total };
  }), [contacts, chats]);

  return (
      <>
        {screen === 'auth' && (
            <AuthScreen onAuthed={onAuthed} initialForm={authPath === '/register' ? 'register' : 'login'} onFormChange={onAuthFormChange} />
        )}

        {screen === 'chat' && user && (
            <ChatScreen
                user={user}
                contacts={contactsWithUnread}
                chats={chats}
                conversations={conversations}
                activeChat={activeChat}
                selectedContact={selectedContact}
                typing={typing}
                reqBadge={requests.incoming.length}
                online={online}
                pendingMsgs={queue.pending}
                newFromId={newMark && sameId(newMark.chatId, activeChat) ? newMark.msgId : null}
                onRetryQueue={queue.retryFailed}
                onTyping={sendTyping}
                onOpenSettings={openSettings}
                onLogout={logout}
                onOpenContact={openContact}
                onOpenChat={openChat}
                onBlock={block}
                onRemoveFriend={handleRemoveFriend}
                onSend={send}
                onCreateChat={createChat}
                onUpdateChat={updateChat}
                onDeleteChat={deleteChat}
                onEditMessage={editMessage}
                onDeleteMessage={deleteMessage}
                onLoadOlder={loadOlder}
            />
        )}

        {screen === 'settings' && user && (
            <SettingsScreen
                user={user}
                requests={requests}
                contacts={contactsWithUnread}
                theme={theme}
                onBack={closeSettings}
                onLogout={logout}
                onSave={saveProfile}
                onAvatar={setAvatar}
                onBanner={setBanner}
                onRespond={respond}
                onCancel={cancel}
                onUnblock={unblock}
                onAddFriend={addFriend}
                onRegenerateFriendCode={regenerateFriendCode}
                onRemoveImage={removeProfileImage}
                onThemeChange={setTheme}
                onTokenRefresh={onTokenRefresh}
            />
        )}

        <Toast />
      </>
  );
}

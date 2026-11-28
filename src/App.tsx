import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Chat, Contact, FriendRequest, Message, Requests, Screen, Theme, User, WsEvent } from './types';
import { DELETED_NAME, api, normalizeRequest, setAuthToken } from './api';
import { getAuthLink } from './authLink';
import { useOnline } from './hooks/useOnline';
import { useMessageQueue } from './hooks/useMessageQueue';
import { useWebSocket } from './hooks/useWebSocket';
import AuthScreen from './components/AuthScreen';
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
  try { store.setItem(key, val); } catch { /* quota */ }
};
const safeRemove = (store: Storage, key: string) => {
  try { store.removeItem(key); } catch { /* ignore */ }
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

const mergeFresh = (prev: Message[], fresh: Message[]): Message[] => {
  if (fresh.length === 0) return prev.filter(m => isPendingId(String(m.id)));
  const ids = new Set(fresh.map(m => String(m.id)));
  const t = (m: Message) => new Date(m.createdAt).getTime();
  const oldest = Math.min(...fresh.map(t));
  const newest = Math.max(...fresh.map(t));
  const before = prev.filter(m => !ids.has(String(m.id)) && !isPendingId(String(m.id)) && t(m) < oldest);
  const after = prev.filter(m => !ids.has(String(m.id)) && !isPendingId(String(m.id)) && t(m) > newest);
  const pending = prev.filter(m => isPendingId(String(m.id)));
  return [...before, ...fresh, ...after, ...pending];
};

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
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      const t = localStorage.getItem(LS_THEME);
      return t === 'light' || t === 'dark' ? t : 'dark';
    } catch {
      return 'dark';
    }
  });
  const [wsToken, setWsToken] = useState<string | null>(null);

  const seenMsgIds = useRef(new Set<string>());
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

  const markRead = useCallback((chatId: string) => {
    const hadUnread = ref.current.chats.some(c => sameId(c.id, chatId) && c.unread > 0);
    setChats(prev => prev.map(c => (sameId(c.id, chatId) && c.unread ? { ...c, unread: 0 } : c)));
    if (hadUnread) void api.markChatAsRead(chatId);
  }, []);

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
      const sent: Message = { ...server, dir: 'out' as const };
      // Lokální zprávu nahradit na jejím místě – jinak by neodeslaná (např. 429) „utekla“ nahoru
      if (!list.some(m => sameId(m.id, localId)))
        return { ...prev, [chatId]: [...list.filter(m => !sameId(m.id, server.id)), sent] };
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
    document.documentElement.setAttribute('data-theme', theme);
    safeSet(localStorage, LS_THEME, theme);
  }, [theme]);

  const pushRequest = useCallback((r: FriendRequest) => {
    setRequests(prev =>
        prev.incoming.some(x => sameId(x.id, r.id))
            ? prev
            : { ...prev, incoming: [...prev.incoming, r] });
    toast('Nová žádost o přátelství od ' + r.name);
  }, []);

  /* Načte přátele a chaty (po přijetí žádosti) */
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

  /* ---------- WebSocket ---------- */
  const handleWsEvent = useCallback((ev: WsEvent) => {
    dlog('📥 [WS]', ev.type);
    switch (ev.type) {
      case 'message': {
        const chatId = String(ev.chatId);
        const me = ref.current.user;
        const raw = ev as unknown as { authorId?: string };
        const authorId = raw.authorId ?? (ev.message as unknown as { authorId?: string }).authorId;
        const dir = me && sameId(authorId, me.id) ? 'out' : 'in';
        const msg: Message = { ...ev.message, dir };
        const key = String(msg.id);
        if (seenMsgIds.current.has(key)) break;
        rememberId(key);

        setConversations(prev => {
          const list = prev[chatId] ?? [];
          if (list.some(m => sameId(m.id, key))) return prev;
          return { ...prev, [chatId]: [...list, msg] };
        });

        if (dir === 'in') {
          if (isViewing(chatId)) markRead(chatId);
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
        // Když už nic nepřijde, indikátor se sám vypne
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
        // Přátelství vzniklo bez žádosti (nový beta tester si tě automaticky přidal)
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
          [chatId]: (prev[chatId] ?? []).map(m =>
              sameId(m.id, ev.messageId) ? { ...m, text: ev.text, edited: true } : m),
        }));
        break;
      }

      case 'message_deleted': {
        const chatId = String(ev.chatId);
        setConversations(prev => ({
          ...prev,
          [chatId]: (prev[chatId] ?? []).filter(m => !sameId(m.id, ev.messageId)),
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
        // Druhá strana si tě odebrala z přátel (ne smazání účtu – to chodí jako presence s deleted)
        const byId = ev.userId;
        setContacts(prev => prev.map(c =>
            sameId(c.userId, byId) || sameId(c.id, byId) ? { ...c, removedMe: true, status: 'OFFLINE' as const, statusText: '' } : c));
        break;
      }

      default:
        break;
    }
    // persistUser je čistá funkce bez stavu, záměrně mimo závislosti
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pushRequest, reloadFriends, isViewing, markRead, rememberId]);

  /* Po každém (re)connectu: doplň, co se mezitím změnilo */
  const resync = useCallback(async () => {
    const meId = ref.current.user?.id;
    if (!meId) return;
    dlog('🔄 [Resync]');
    try {
      await doResync(meId);
    } catch (err) {
      // 401 řeší app-unauthorized; jinak to srovná další reconnect
      console.warn('Resync selhal', err);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rememberId]);

  async function doResync(meId: string) {
    const [cs, rq, ch] = await Promise.all([api.getFriends(), api.getFriendRequests(), api.getChats()]);
    setContacts(cs);
    setRequests(rq);

    const r = ref.current;
    const viewingId = r.screen === 'chat' && r.activeChat && document.visibilityState === 'visible'
        ? r.activeChat : null;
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
  /* WS odmítl spojení nebo odběr → ověř přes REST, jestli je token ještě platný (401 = odhlášení) */
  const checkSession = useCallback(() => {
    api.me().catch(() => { /* 401 řeší app-unauthorized, jiné chyby spraví reconnect */ });
  }, []);

  const { send: wsSend } = useWebSocket(!!user, wsToken, allChatIds, handleWsEvent, resync, checkSession);

  const sendTyping = useCallback((chatId: string, isTyping: boolean) => {
    wsSend(`/app/chat/${chatId}/typing`, isTyping);
  }, [wsSend]);

  /* ---------- session ---------- */

  /* Uloží uživatele do stejného úložiště jako session (ne do localStorage napevno) */
  function persistUser(u: User) {
    const store = localStorage.getItem(LS_SESSION) ? localStorage : sessionStorage;
    safeSet(store, LS_USER, JSON.stringify(u));
  }

  const logout = useCallback(() => {
    for (const key of [LS_SESSION, LS_TOKEN, LS_USER]) {
      safeRemove(localStorage, key);
      safeRemove(sessionStorage, key);
    }
    Object.values(typingTimers.current).forEach(id => window.clearTimeout(id));
    typingTimers.current = {};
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
      await Promise.all(ch.map(async c => {
        const msgs = msgsOf(await api.getMessages(c.id, undefined, myId));
        msgs.forEach(m => rememberId(String(m.id)));
        setConversations(prev => ({ ...prev, [c.id]: msgs }));
      }));
    } catch (err) {
      // 401 řeší listener app-unauthorized; ostatní chyby jen ukážeme
      console.error('Chyba při načítání dat:', err);
      toast('Nepodařilo se načíst data. Zkus to znovu.');
    }
  }, [rememberId]);

  useEffect(() => {
    const onUnauth = () => logout();
    window.addEventListener('app-unauthorized', onUnauth);
    return () => window.removeEventListener('app-unauthorized', onUnauth);
  }, [logout]);

  /* Obnovení přihlášení po načtení stránky.
     Odkaz z e-mailu (pozvánka, reset hesla, potvrzení e-mailu) má přednost – jinak by se
     otevřel cizí uložený účet a formulář z odkazu by se vůbec neukázal. */
  useEffect(() => {
    if (getAuthLink()) return;
    const remembered = localStorage.getItem(LS_SESSION) ?? sessionStorage.getItem(LS_SESSION);
    if (remembered !== '1') return;

    try {
      const raw = localStorage.getItem(LS_USER) ?? sessionStorage.getItem(LS_USER);
      const u = raw ? (JSON.parse(raw) as User) : null;
      const t = localStorage.getItem(LS_TOKEN) ?? sessionStorage.getItem(LS_TOKEN);
      if (!u?.id || !t) { logout(); return; }
      setUser(u);
      setAuthToken(t);
      setWsToken(t);
      setScreen('chat');
      void initApp(u.id);
    } catch {
      logout();
    }
  }, [initApp, logout]);

  const onAuthed = (u: User, t: string, remember: boolean) => {
    const store = remember ? localStorage : sessionStorage;
    const other = remember ? sessionStorage : localStorage;
    // Ať nezůstanou údaje z předchozího přihlášení v druhém úložišti
    for (const key of [LS_SESSION, LS_TOKEN, LS_USER]) safeRemove(other, key);
    safeSet(store, LS_SESSION, '1');
    safeSet(store, LS_TOKEN, t);
    safeSet(store, LS_USER, JSON.stringify(u));
    setUser(u);
    setAuthToken(t);
    setWsToken(t);
    setScreen('chat');
    void initApp(u.id);
  };

  /* Nový token od backendu (po změně hesla) – uložit tam, kde je session, a přepojit WS */
  const onTokenRefresh = useCallback((t: string) => {
    const store = localStorage.getItem(LS_SESSION) ? localStorage : sessionStorage;
    safeSet(store, LS_TOKEN, t);
    setAuthToken(t);
    setWsToken(t);
  }, []);

  /* ---------- navigace a chaty ---------- */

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
    // Už jsme v chatu tohoto kontaktu → necháme ho otevřený
    if (list.some(ch => sameId(ch.id, current))) return;
    // Nepřečtené zprávy → ať uživatel vidí čísla u jednotlivých chatů
    if (list.some(ch => ch.unread > 0)) { setActiveChat(null); return; }
    openChat(list[0].id);
  };

  const send = (text: string) => {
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
      [chatId]: [...(prev[chatId] ?? []), { id: msgId, dir: 'out' as const, text, createdAt: new Date().toISOString() }],
    }));
    queue.enqueue({ id: msgId, chatId, text });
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

  /* Starší zprávy: vrací, jestli jsou další, a kolik jich přibylo */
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

  /* Úprava zprávy: optimisticky, při chybě vrátíme původní text */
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
      [chatId]: (prev[chatId] ?? []).map(m => (sameId(m.id, msgId) ? { ...m, text, edited: true } : m)),
    }));
    try {
      await api.editMessage(chatId, msgId, text);
    } catch {
      setConversations(prev => ({
        ...prev,
        [chatId]: (prev[chatId] ?? []).map(m =>
            sameId(m.id, msgId) ? { ...m, text: original.text, edited: original.edited } : m),
      }));
      toast('Úprava zprávy se nepovedla.');
    }
  };

  /* Smazání zprávy: optimisticky, při chybě načteme chat znovu */
  const deleteMessage = async (msgId: string) => {
    const chatId = activeChat;
    if (!chatId) return;
    if (queue.pending.some(x => sameId(x.id, msgId))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    setConversations(prev => ({
      ...prev,
      [chatId]: (prev[chatId] ?? []).filter(m => !sameId(m.id, msgId)),
    }));
    try {
      await api.deleteMessage(chatId, msgId);
    } catch {
      toast('Smazání zprávy se nepovedlo.');
      try {
        const res = await api.getMessages(chatId, undefined, ref.current.user?.id);
        setConversations(prev => ({ ...prev, [chatId]: msgsOf(res) }));
      } catch {
        /* ignorujeme – další WS event nebo reconnect to srovná */
      }
    }
  };

  /* ---------- kontakty a žádosti ---------- */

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
        // Odebraný přítel zůstává v seznamu a dá se mu dál psát (na rozdíl od blokace), jen bez online stavu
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

  /* Nepřečtené u kontaktu = součet ze všech jeho chatů */
  const contactsWithUnread = useMemo(() => contacts.map(c => {
    const ids = [String(c.id), String(c.userId)];
    const total = chats
        .filter(ch => ids.includes(String(ch.contactId)))
        .reduce((sum, ch) => sum + (ch.unread || 0), 0);
    return { ...c, unread: total };
  }), [contacts, chats]);

  return (
      <>
        {screen === 'auth' && <AuthScreen onAuthed={onAuthed} />}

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

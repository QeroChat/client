import type { AuthResponse, Chat, Contact, FriendRequest, Message, ReplyRef, Requests, SessionInfo, User } from './types';
import { fmtDate, normalizeStatus, ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES, LS_SESSION, LS_TOKEN } from './utils';

export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

const REFRESH_BEFORE_MS = 60_000;
const REFRESH_RETRY_MS = 10_000;
const REFRESH_TIMEOUT_MS = 10_000;
const SERVER_DOWN = 'Server neodpovídá. Zkus to prosím později.';
const MAX_TIMER_MS = 2_147_483_647;

let authToken: string | null = null;
let refreshTimer: number | undefined;
let refreshing: Promise<string | null> | null = null;
const tokenListeners = new Set<(t: string | null) => void>();

const tokenExpiry = (t: string): number | null => {
  try {
    const part = t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const exp = JSON.parse(atob(part)).exp;
    return typeof exp === 'number' ? exp * 1000 : null;
  } catch {
    return null;
  }
};

const sessionStore = (): Storage | null => {
  try {
    if (localStorage.getItem(LS_SESSION) === '1') return localStorage;
    if (sessionStorage.getItem(LS_SESSION) === '1') return sessionStorage;
  } catch {}
  return null;
};

const readStoredToken = (): string | null => {
  try {
    return sessionStore()?.getItem(LS_TOKEN) ?? null;
  } catch {
    return null;
  }
};

const scheduleRefresh = (wait: number) => {
  window.clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => { void refreshSession().catch(() => null); }, wait);
};

const applyToken = (t: string | null) => {
  authToken = t;
  window.clearTimeout(refreshTimer);
  const exp = t ? tokenExpiry(t) : null;
  if (exp) {
    scheduleRefresh(Math.min(MAX_TIMER_MS, Math.max(5_000, exp - Date.now() - REFRESH_BEFORE_MS)));
  }
  tokenListeners.forEach(cb => cb(t));
};

export const setAuthToken = (t: string | null) => {
  const store = sessionStore();
  try {
    if (store && t) store.setItem(LS_TOKEN, t);
  } catch {}
  applyToken(t);
};
export const getAuthToken = () => authToken;
export const loadStoredToken = () => readStoredToken();

if (typeof window !== 'undefined') {
  window.addEventListener('storage', e => {
    if (e.key !== LS_TOKEN || e.storageArea !== localStorage || !e.newValue || e.newValue === authToken) return;
    if (authToken) applyToken(e.newValue);
  });
}

export const onTokenChange = (cb: (t: string | null) => void) => {
  tokenListeners.add(cb);
  return () => { tokenListeners.delete(cb); };
};

export const tokenExpiresSoon = (t: string | null = authToken) => {
  const exp = t ? tokenExpiry(t) : null;
  return exp !== null && exp - Date.now() < REFRESH_BEFORE_MS;
};

export function refreshSession(): Promise<string | null> {
  if (!refreshing) {
    const run = async (): Promise<string | null> => {
      const stored = readStoredToken();
      const current = authToken;
      if (stored && stored !== current && (tokenExpiry(stored) ?? 0) > (current ? tokenExpiry(current) ?? 0 : 0)
          && !tokenExpiresSoon(stored)) {
        return stored;
      }
      const sending = stored ?? current;
      if (!sending) return null;
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
      const res = await fetch(API_BASE + '/v1/auth/refresh', {
        method: 'POST',
        signal: controller.signal,
        headers: { Authorization: 'Bearer ' + sending },
      }).finally(() => window.clearTimeout(timeout));
      if (res.status === 401) return null;
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json().catch(() => null);
      if (typeof data?.token !== 'string') throw new Error(SERVER_DOWN);
      return data.token;
    };
    const task: Promise<string | null> = typeof navigator !== 'undefined' && navigator.locks
        ? navigator.locks.request('qero-refresh', run).then(r => r)
        : run();
    refreshing = task
        .then(t => {
          if (t && t !== authToken) setAuthToken(t);
          return t;
        })
        .catch((err: unknown) => {
          if (authToken) scheduleRefresh(REFRESH_RETRY_MS);
          throw err;
        })
        .finally(() => { refreshing = null; });
  }
  return refreshing;
}

const PAGE_LIMIT = 200;
const MAX_PAGES = 100;

async function fetchAllPages(path: string, key: string): Promise<any[]> {
  const items: any[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const query = '?limit=' + PAGE_LIMIT + (cursor ? '&cursor=' + encodeURIComponent(cursor) : '');
    const data = await authFetch(path + query);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.[key])) items.push(...data[key]);
    if (!data?.hasMore || data?.nextCursor == null) break;
    cursor = String(data.nextCursor);
  }
  return items;
}

export const normEmail = (e: string) => e.trim().toLowerCase();

export const DELETED_NAME = 'Smazaný uživatel';

const normalizeUser = (u: any): any => {
  const deleted = Boolean(u.deleted ?? u.isDeleted);
  return {
    ...u,
    id: u.id ?? u.userId,
    userId: u.id ?? u.userId,
    deleted,
    name: deleted ? DELETED_NAME : u.name,
    avatar: deleted ? null : (u.avatar ?? u.avatarUrl ?? null),
    banner: deleted ? null : (u.banner ?? u.bannerUrl ?? null),
    statusText: deleted ? '' : (u.statusText ?? ''),
    status: deleted ? 'OFFLINE' : normalizeStatus(u.status),
    memberSince: typeof u.memberSince === 'string' && u.memberSince.includes('T')
        ? fmtDate(u.memberSince) : u.memberSince,
    badges: deleted ? [] : (u.badges || u.userBadges || []).map((b: any) => ({ icon: b.icon, title: b.title })),
  };
};

export const normalizeRequest = (r: any): FriendRequest => ({
  id: r.id,
  name: r.name ?? r.userName ?? 'Neznámý uživatel',
  avatar: r.avatar ?? r.avatarUrl ?? null,
  note: r.note ?? (r.createdAt ? fmtDate(r.createdAt) : ''),
});

const normalizeChat = (c: any): Chat => ({
  id: c.id,
  contactId: c.contactId,
  name: c.name,
  global: c.global ?? c.isGlobal ?? false,
  unread: Number(c.unread ?? c.unreadCount ?? c.unreadMessages ?? 0),
  icon: c.icon ?? c.iconUrl ?? null,
});

export const normalizeReply = (r: any): ReplyRef | null => {
  if (!r || r.id == null) return null;
  const deleted = Boolean(r.deleted ?? r.isDeleted) || r.text == null;
  return {
    id: String(r.id),
    authorId: r.authorId ?? r.author?.id ?? null,
    text: deleted ? '' : String(r.text),
    edited: !deleted && Boolean(r.edited ?? r.isEdited),
    deleted,
  };
};

export async function authFetch(path: string, opts: RequestInit = {}, publicFlow = false, retried = false): Promise<any> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(API_BASE + path, {
      ...opts,
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: 'Bearer ' + authToken } : {}),
      },
    });
    clearTimeout(timeout);

    if (res.status === 401) {
      if (!publicFlow && !retried && authToken) {
        const fresh = await refreshSession().catch(() => { throw new Error(SERVER_DOWN); });
        if (fresh) return authFetch(path, opts, publicFlow, true);
      }
      if (!publicFlow) window.dispatchEvent(new CustomEvent('app-unauthorized'));
      const body = await res.json().catch(() => null);
      const err = new Error(body?.message ?? 'Neautorizováno') as Error & { status?: number };
      err.status = 401;
      throw err;
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const err = new Error(body?.message ?? 'HTTP ' + res.status) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    const text = await res.text();
    if (!text) return null;

    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  } catch (e) {
    clearTimeout(timeout);
    if (e instanceof TypeError || (e instanceof DOMException && e.name === 'AbortError')) {
      throw new Error(SERVER_DOWN);
    }
    throw e;
  }
}

export type UploadFileType = 'PROFILE_PICTURE' | 'BANNER' | 'CHAT_ICON';

export async function uploadFile(file: File, fileType: UploadFileType): Promise<string> {
  if (!ALLOWED_UPLOAD_TYPES.includes(file.type)) {
    throw new Error('Nahraj obrázek ve formátu JPG, PNG nebo WebP.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('Soubor je větší než 5 MB.');
  }
  const fd = new FormData();
  fd.append('file', file);
  fd.append('fileType', fileType);
  const send = () => fetch(API_BASE + '/v1/upload', {
    method: 'POST',
    headers: authToken ? { Authorization: 'Bearer ' + authToken } : {},
    body: fd,
  });
  try {
    let res = await send();
    if (res.status === 401 && authToken) {
      const fresh = await refreshSession().catch(() => { throw new Error(SERVER_DOWN); });
      if (fresh) res = await send();
    }
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('app-unauthorized'));
      const body = await res.json().catch(() => null);
      throw new Error(body?.message ?? 'Neautorizováno');
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      throw new Error(body?.message ?? 'HTTP ' + res.status);
    }
    return ((await res.json()) as { url: string }).url;
  } catch (e) {
    if (e instanceof TypeError) {
      throw new Error('Server není dostupný. Zkontroluj, zda běží backend.');
    }
    throw e;
  }
}

export const api = {
  async login(email: string, password: string, remember: boolean, captchaToken = ''): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/login', {
      method: 'POST', body: JSON.stringify({ email: normEmail(email), password, remember, captchaToken }),
    }, true);
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.user?.email ?? normEmail(email) } };
  },

  async adLogin(username: string, password: string, remember: boolean, captchaToken = ''): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/ad', {
      method: 'POST', body: JSON.stringify({ username: username.trim(), password, remember, captchaToken }),
    }, true);
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.user?.email ?? '' } };
  },

  async acceptInvite(token: string, name: string, password: string, remember: boolean): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/accept-invite', {
      method: 'POST', body: JSON.stringify({ token, name, password, remember }),
    }, true);
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.email ?? data.user?.email } };
  },

  async logout(): Promise<void> {
    if (!authToken) return;
    await fetch(API_BASE + '/v1/auth/logout', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + authToken },
    }).catch(() => undefined);
  },

  async me(): Promise<User> {
    const data = await authFetch('/v1/users/me');
    return normalizeUser(data.user);
  },

  async register(input: {
    name: string; email: string; password: string; agreeTerms: boolean; ageConfirmed: boolean;
    agreeNews: boolean; remember: boolean; termsVersion: string; captchaToken: string;
  }): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/register', {
      method: 'POST', body: JSON.stringify({ ...input, email: normEmail(input.email) }),
    }, true);
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.user?.email ?? normEmail(input.email) } };
  },

  async forgotPassword(email: string, captchaToken = ''): Promise<{ message: string }> {
    await authFetch('/v1/auth/forgot-password', {
      method: 'POST', body: JSON.stringify({ email: normEmail(email), captchaToken }),
    });
    return { message: 'ok' };
  },

  async resetPassword(token: string, newPassword: string): Promise<{ message: string }> {
    await authFetch('/v1/auth/reset-password', {
      method: 'POST', body: JSON.stringify({ token, newPassword }),
    }, true);
    return { message: 'ok' };
  },

  async updateProfile(patch: Partial<User>): Promise<{ user: User }> {
    const data = await authFetch('/v1/users/me', {
      method: 'PATCH',
      body: JSON.stringify({
        name: patch.name,
        status: patch.status,
        statusText: patch.statusText,
        avatarUrl: patch.avatar,
        bannerUrl: patch.banner,
      }),
    });
    return { user: normalizeUser(data.user) };
  },

  async changePassword(oldPassword: string, newPassword: string): Promise<{ message: string; token?: string }> {
    return await authFetch('/v1/users/me/change-password', {
      method: 'POST', body: JSON.stringify({ oldPassword, newPassword }),
    }, true);
  },

  async changeEmail(newEmail: string, password: string): Promise<{ message: string }> {
    return await authFetch('/v1/users/me/change-email', {
      method: 'POST', body: JSON.stringify({ newEmail: normEmail(newEmail), password }),
    }, true);
  },

  async confirmEmail(token: string): Promise<{ message: string }> {
    return await authFetch('/v1/users/me/confirm-email', {
      method: 'POST', body: JSON.stringify({ token }),
    }, true);
  },

  async getFriends(): Promise<Contact[]> {
    const data = await fetchAllPages('/v1/friends', 'contacts');
    return data.map((c: any) => ({
      ...normalizeUser(c),
      id: c.id,
      userId: c.userId ?? c.contactUser?.id ?? c.id,
      unread: c.unread ?? 0,
      blocked: !!c.blocked,
      blockedMe: !!c.blockedMe,
      removed: !!c.removed,
      removedMe: !!c.removedMe,
    }));
  },

  async getFriendRequests(): Promise<Requests> {
    const data = await authFetch('/v1/friends/requests');
    return {
      incoming: (data.incoming ?? []).map(normalizeRequest),
      outgoing: (data.outgoing ?? []).map(normalizeRequest),
    };
  },

  async sendFriendRequest(code: string): Promise<FriendRequest> {
    const data = await authFetch('/v1/friends/requests', {
      method: 'POST', body: JSON.stringify({ code: code.trim() }),
    });
    return normalizeRequest(data);
  },

  async removeProfileImage(kind: 'avatar' | 'banner'): Promise<User> {
    const data = await authFetch('/v1/users/me/' + kind, { method: 'DELETE' });
    return normalizeUser(data.user);
  },

  async regenerateFriendCode(): Promise<string> {
    const data = await authFetch('/v1/users/me/friend-code', { method: 'POST' });
    return data.friendCode;
  },

  async respondRequest(id: number, accept: boolean): Promise<{ ok: boolean }> {
    await authFetch('/v1/friends/requests/' + id + '/respond', {
      method: 'POST', body: JSON.stringify({ accept }),
    });
    return { ok: true };
  },

  async cancelRequest(id: number): Promise<{ ok: boolean }> {
    await authFetch('/v1/friends/requests/' + id, { method: 'DELETE' });
    return { ok: true };
  },

  async blockUser(id: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/users/' + id + '/block', { method: 'POST' });
    return { ok: true };
  },

  async unblockUser(id: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/users/' + id + '/unblock', { method: 'POST' });
    return { ok: true };
  },

  async getChats(): Promise<Chat[]> {
    const data = await fetchAllPages('/v1/chats', 'chats');
    return data.map(normalizeChat);
  },

  async markChatAsRead(chatId: string): Promise<{ ok: boolean }> {
    try {
      await authFetch('/v1/chats/' + chatId + '/read', { method: 'POST' });
    } catch (e) {
      console.warn('Mark chat as read failed', e);
    }
    return { ok: true };
  },

  async getMessages(id: string, before?: string | Date, myUserId?: string): Promise<{ messages: Message[]; hasMore: boolean }> {
    let path = `/v1/conversations/${id}/messages?limit=20`;
    if (before) {
      const isoBefore = before instanceof Date ? before.toISOString() : before;
      path += '&before=' + encodeURIComponent(isoBefore);
    }
    const data = await authFetch(path);
    const rawMessages = data?.messages ?? (Array.isArray(data) ? data : []);
    const hasMore = typeof data?.hasMore === 'boolean' ? data.hasMore : false;

    const messages = rawMessages.map((m: any) => ({
      id: m.id ?? m.messageId ?? `msg_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      dir: (m.author?.id === myUserId || m.authorId === myUserId) ? 'out' : 'in',
      text: m.text,
      createdAt: m.createdAt,
      edited: m.edited ?? m.isEdited ?? false,
      replyTo: normalizeReply(m.replyTo),
    }));

    return { messages, hasMore };
  },

  async sendMessage(id: string, text: string, replyToId?: string | null): Promise<Message> {
    const data = await authFetch('/v1/conversations/' + id + '/messages', {
      method: 'POST', body: JSON.stringify(replyToId ? { text, replyToId } : { text }),
    });
    return {
      id: data.id,
      dir: 'out',
      text: data.text ?? text,
      createdAt: data.createdAt ?? new Date().toISOString(),
      edited: data.edited ?? data.isEdited ?? false,
      replyTo: normalizeReply(data.replyTo),
    };
  },

  async editMessage(chatId: string, msgId: string, text: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/conversations/' + chatId + '/messages/' + msgId, {
      method: 'PATCH', body: JSON.stringify({ text }),
    });
    return { ok: true };
  },

  async deleteMessage(chatId: string, msgId: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/conversations/' + chatId + '/messages/' + msgId, { method: 'DELETE' });
    return { ok: true };
  },

  async createChat(contactId: string, name: string, icon: string | null): Promise<{ ok: boolean }> {
    await authFetch('/v1/chats', {
      method: 'POST', body: JSON.stringify({ contactId, name, icon }),
    });
    return { ok: true };
  },

  async updateChat(id: string, patch: Partial<Pick<Chat, 'name' | 'icon'>>): Promise<{ ok: boolean }> {
    await authFetch('/v1/chats/' + id, {
      method: 'PATCH', body: JSON.stringify(patch),
    });
    return { ok: true };
  },

  async deleteChat(id: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/chats/' + id, { method: 'DELETE' });
    return { ok: true };
  },

  async getSessions(): Promise<SessionInfo[]> {
    const data = await authFetch('/v1/users/me/sessions');
    const list: any[] = Array.isArray(data) ? data : Array.isArray(data?.sessions) ? data.sessions : [];
    return list.map(s => ({
      id: String(s.id),
      userAgent: s.userAgent ?? null,
      createdAt: s.createdAt,
      lastUsedAt: s.lastUsedAt ?? s.createdAt,
      current: Boolean(s.current),
    }));
  },

  async revokeSession(id: string): Promise<void> {
    await authFetch('/v1/users/me/sessions/' + encodeURIComponent(id), { method: 'DELETE' });
  },

  async revokeOtherSessions(): Promise<void> {
    await authFetch('/v1/users/me/sessions', { method: 'DELETE' });
  },

  async deleteAccount(): Promise<{ ok: boolean }> {
    await authFetch('/v1/users/me', { method: 'DELETE' });
    return { ok: true };
  },

  async removeFriend(id: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/friends/' + id, { method: 'DELETE' });
    return { ok: true };
  },
};
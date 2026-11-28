import type { AuthResponse, Chat, Contact, FriendRequest, Message, Requests, User } from './types';
import { fmtDate, normalizeStatus, ALLOWED_UPLOAD_TYPES, MAX_UPLOAD_BYTES } from './utils';

/* Prázdné = vlastní adresa (v devu přes Vite proxy), jinak plná URL backendu */
export const API_BASE: string = import.meta.env.VITE_API_BASE ?? '';

let authToken: string | null = null;
export const setAuthToken = (t: string | null) => { authToken = t; };

/* E-maily posíláme vždy malými písmeny – backend je tak porovnává a ukládá */
export const normEmail = (e: string) => e.trim().toLowerCase();

export const DELETED_NAME = 'Smazaný uživatel';

/* backend vrací avatarUrl/bannerUrl – frontend chce avatar/banner + zachytíme userId */
const normalizeUser = (u: any): any => {
  const deleted = Boolean(u.deleted ?? u.isDeleted);
  return {
    ...u,
    id: u.id ?? u.userId,       // Primární klíč user objektu
    userId: u.id ?? u.userId,   // Pro jistotu explicitně držení userId
    deleted,
    // Smazaný účet: zprávy zůstávají, profil je od nich odpojený (podmínky 2.3)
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

/* backend vrací FriendRequestDto – frontend chce { id, name, avatar, note } */
export const normalizeRequest = (r: any): FriendRequest => ({
  id: r.id,
  name: r.name ?? r.userName ?? 'Neznámý uživatel',
  avatar: r.avatar ?? r.avatarUrl ?? null,
  note: r.note ?? (r.createdAt ? fmtDate(r.createdAt) : ''),
});

/* backend vrací ChatDto – pohlídáme iconUrl/isGlobal varianty */
const normalizeChat = (c: any): Chat => ({
  id: c.id,
  contactId: c.contactId,
  name: c.name,
  global: c.global ?? c.isGlobal ?? false,
  unread: Number(c.unread ?? c.unreadCount ?? c.unreadMessages ?? 0),
  icon: c.icon ?? c.iconUrl ?? null,
});

/*
- Centrální fetch – auth header, JSON chyby, prázdné body OK.
- publicFlow = true → při 401 NEODHLAŠUJE.
*/
export async function authFetch(path: string, opts: RequestInit = {}, publicFlow = false) {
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
      if (!publicFlow) window.dispatchEvent(new CustomEvent('app-unauthorized'));
      const body = await res.json().catch(() => null);
      throw new Error(body?.message ?? 'Neautorizováno');
    }
    if (!res.ok) {
      const body = await res.json().catch(() => null);
      const err = new Error(body?.message ?? 'HTTP ' + res.status) as Error & { status?: number };
      err.status = res.status; // např. 429 = posíláš moc rychle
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
      throw new Error('Server neodpovídá. Zkus to prosím později.');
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
  try {
    const res = await fetch(API_BASE + '/v1/upload', {
      method: 'POST',
      headers: authToken ? { Authorization: 'Bearer ' + authToken } : {},
      body: fd,
    });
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
  async login(email: string, password: string): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/login', {
      method: 'POST', body: JSON.stringify({ email: normEmail(email), password }),
    }, true);
    // Backend v UserDto e-mail záměrně neposílá (ať neuniká e-mail ostatních).
    // Vlastní e-mail známe z přihlášení – drží se jen lokálně u přihlášeného uživatele.
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.user?.email ?? normEmail(email) } };
  },

  /* Pozvánka do bety: odkaz ?invite=TOKEN z e-mailu → jméno + heslo → rovnou přihlášení.
     Backend vrací stejně jako login { token, user } a navíc { email }, protože UserDto e-mail nemá. */
  async acceptInvite(token: string, name: string, password: string): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/accept-invite', {
      method: 'POST', body: JSON.stringify({ token, name, password }),
    }, true);
    return { token: data.token, user: { ...normalizeUser(data.user), email: data.email ?? data.user?.email } };
  },

  async me(): Promise<User> {
    const data = await authFetch('/v1/users/me');
    return normalizeUser(data.user);
  },

  async register(name: string, email: string, password: string): Promise<AuthResponse> {
    const data = await authFetch('/v1/auth/register', {
      method: 'POST', body: JSON.stringify({ name, email, password }),
    });
    return { token: data.token, user: normalizeUser(data.user) };
  },

  async forgotPassword(email: string): Promise<{ message: string }> {
    await authFetch('/v1/auth/forgot-password', {
      method: 'POST', body: JSON.stringify({ email: normEmail(email) }),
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

  /* Po změně hesla backend zneplatní staré tokeny a vrátí nový pro tuhle relaci */
  async changePassword(oldPassword: string, newPassword: string): Promise<{ message: string; token?: string }> {
    return await authFetch('/v1/users/me/change-password', {
      method: 'POST', body: JSON.stringify({ oldPassword, newPassword }),
    }, true); // špatné staré heslo (401) nesmí odhlásit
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
    const data = await authFetch('/v1/friends');
    return data.map((c: any) => ({
      ...normalizeUser(c),
      id: c.id,          // ID přátelství / kontaktu
      userId: c.userId ?? c.contactUser?.id ?? c.id, // Reálné uživatelské ID pro WS/presence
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

  /* Žádost o přátelství podle kódu přítele (e-mailem už to nejde). Backend toleruje pomlčku, mezery i malá písmena. */
  async sendFriendRequest(code: string): Promise<FriendRequest> {
    const data = await authFetch('/v1/friends/requests', {
      method: 'POST', body: JSON.stringify({ code: code.trim() }),
    });
    return normalizeRequest(data);
  },

  /* Odebere profilovku / banner → zobrazí se výchozí obrázek. Vrací aktualizovaný profil. */
  async removeProfileImage(kind: 'avatar' | 'banner'): Promise<User> {
    const data = await authFetch('/v1/users/me/' + kind, { method: 'DELETE' });
    return normalizeUser(data.user);
  },

  /* Nový kód přítele – starý přestane platit. Vrací nový kód ve tvaru „QX7K-4MD2“. */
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
    const data = await authFetch('/v1/chats');
    return (data ?? []).map(normalizeChat);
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
    }));

    return { messages, hasMore };
  },

  async sendMessage(id: string, text: string): Promise<Message> {
    const data = await authFetch('/v1/conversations/' + id + '/messages', {
      method: 'POST', body: JSON.stringify({ text }),
    });
    return {
      id: data.id,
      dir: 'out',
      text: data.text ?? text,
      createdAt: data.createdAt ?? new Date().toISOString(),
      edited: data.edited ?? data.isEdited ?? false,
    };
  },

  /* Chyby se propouštějí – App podle nich vrací optimistickou změnu zpět */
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

  async deleteAccount(): Promise<{ ok: boolean }> {
    await authFetch('/v1/users/me', { method: 'DELETE' });
    return { ok: true };
  },

  async removeFriend(id: string): Promise<{ ok: boolean }> {
    await authFetch('/v1/friends/' + id, { method: 'DELETE' });
    return { ok: true };
  },
};
export type Status = 'ONLINE' | 'AWAY' | 'BUSY' | 'OFFLINE';
export type Dir = 'in' | 'out';
export type Screen = 'auth' | 'chat' | 'settings';
export type Theme = 'dark' | 'light';

export interface Badge {
  icon: string;
  title: string;
}

export interface User {
  id: string;
  name: string;
  email?: string; 
  avatar: string | null;
  banner: string | null;
  badges: Badge[];
  memberSince: string;
  status: Status;
  statusText: string;
  deleted?: boolean;
  friendCode?: string;
}

export interface Contact extends User {
  userId: string;
  unread: number;
  blocked: boolean;
  blockedMe: boolean;
  removed: boolean;
  removedMe: boolean;
}

export interface Chat {
  id: string;
  contactId: string;
  name: string;
  global: boolean;
  unread: number;
  icon: string | null;
}

export interface ReplyRef {
  id: string;
  authorId: string | null;
  text: string;
  edited: boolean;
  deleted: boolean;
}

export interface Message {
  id: string;
  dir: Dir;
  text: string;
  createdAt: string;
  edited?: boolean;
  replyTo?: ReplyRef | null;
}

export interface FriendRequest {
  id: number;
  name: string;
  avatar: string | null;
  note: string;
}

export interface Requests {
  incoming: FriendRequest[];
  outgoing: FriendRequest[];
}

export interface AuthResponse { token: string; user: User; }
export interface SessionInfo { id: string; userAgent: string | null; createdAt: string; lastUsedAt: string; current: boolean; }
export interface UploadResponse { url: string; }

export type WsEvent =
    | { type: 'message'; authorId: string, chatId: string; message: Message }
    | { type: 'typing'; chatId: string; userId: string; isTyping: boolean }
    | { type: 'presence'; user: User }
    | { type: 'friend_request'; request: FriendRequest }
    | { type: 'request_responded'; requestId: number; accepted: boolean }
    | { type: 'blocked'; byId: string }
    | { type: 'unblocked'; byId: string }
    | { type: 'message_edited'; chatId: string; messageId: string; text: string }
    | { type: 'message_deleted'; chatId: string; messageId: string }
    | { type: 'chat_created'; chat: Chat }
    | { type: 'chat_updated'; chat: Chat }
    | { type: 'chat_deleted'; chatId: string }
    | { type: 'friend_removed'; userId: string }
    | { type: 'friend_added'; friendName: string }
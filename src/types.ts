export type Status = 'ONLINE' | 'AWAY' | 'BUSY' | 'OFFLINE';
export type Dir = 'in' | 'out';
export type Screen = 'auth' | 'chat' | 'settings';
export type Theme = 'dark' | 'light';

export interface Badge {
  icon: string;   // emoji NEBO URL obrázku
  title: string;  // tooltip při najetí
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
  deleted?: boolean;     // smazaný účet – zobrazuje se jako „Smazaný uživatel“
  friendCode?: string;   // kód přítele „QX7K-4MD2“ – jen u vlastního profilu, podle něj si tě ostatní přidají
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
  icon: string | null;   // emoji NEBO URL; null = fallback na profilovku
}

export interface Message {
  id: string;
  dir: Dir;
  text: string;
  createdAt: string;     // ISO string
  edited?: boolean;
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
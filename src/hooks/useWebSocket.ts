import { useCallback, useEffect, useRef } from 'react';
import { Client, type StompSubscription } from '@stomp/stompjs';
import { API_BASE } from '../api';
import type { WsEvent } from '../types';

/*
 * Destinace přesně podle backendu (NotificationService):
 *  - zprávy, typing, editace, mazání zpráv  → /topic/chat/{chatId}   (odběr per chat, viz chatIds)
 *  - blokace, žádosti, odebrání přítele, změny chatů → /user/queue/...
 *  - změny profilů a online stav             → /user/queue/presence  (jen kontaktům + sobě)
 *
 * Backend povoluje odběr jen /user/queue/** a /topic/chat/{id} chatů, kde je uživatel členem.
 * Odběr čehokoli jiného (i staré /topic/users/updates) spojení shodí – sem nic jiného nepřidávej.
 * Posílat smíme jen na /app/**.
 */
const USER_DESTINATIONS = [
  '/user/queue/blocked',
  '/user/queue/unblocked',
  '/user/queue/friend_request',
  '/user/queue/request_responded',
  '/user/queue/friend_removed',
  '/user/queue/chats',
  '/user/queue/presence',
];

/* Kontrola tokenu po chybě STOMP nejvýš jednou za 30 s, ať se při výpadku nezahlcuje API */
const AUTH_CHECK_INTERVAL = 30_000;

const chatTopic = (chatId: string) => `/topic/chat/${chatId}`;

export function useWebSocket(
    enabled: boolean,
    token: string | null,
    chatIds: string[],
    onEvent: (ev: WsEvent) => void,
    onResync: () => void,
    onAuthProblem: () => void,
) {
  const clientRef = useRef<Client | null>(null);
  const chatSubsRef = useRef(new Map<string, StompSubscription>());
  const lastAuthCheck = useRef(0);

  /* Aktuální hodnoty v refech – změna callbacku / seznamu chatů nerestartuje spojení */
  const chatIdsRef = useRef(chatIds);
  const onEventRef = useRef(onEvent);
  const onResyncRef = useRef(onResync);
  const onAuthProblemRef = useRef(onAuthProblem);
  chatIdsRef.current = chatIds;
  onEventRef.current = onEvent;
  onResyncRef.current = onResync;
  onAuthProblemRef.current = onAuthProblem;

  /* Srovná odběry /topic/chat/{id} s aktuálním seznamem chatů (diff, ne reset) */
  const syncChatSubs = useCallback(() => {
    const client = clientRef.current;
    if (!client || !client.connected) return;

    const subs = chatSubsRef.current;
    const wanted = new Set(chatIdsRef.current);

    subs.forEach((sub, id) => {
      if (!wanted.has(id)) {
        sub.unsubscribe();
        subs.delete(id);
      }
    });

    wanted.forEach(id => {
      if (!subs.has(id)) {
        subs.set(id, client.subscribe(chatTopic(id), m => handleIncoming(m, onEventRef.current)));
      }
    });
  }, []);

  /* Spojení – závisí jen na enabled + token */
  useEffect(() => {
    if (!enabled || !token) return;

    const client = new Client({
      // http→ws, https→wss; bez API_BASE (dev přes proxy) se použije vlastní adresa
      brokerURL: (API_BASE || window.location.origin).replace(/^http/, 'ws') + '/qero-websocket',
      connectHeaders: { Authorization: 'Bearer ' + token },
      /* debug jen ve vývoji a nikdy ne rámce s tokenem */
      debug: str => {
        if (import.meta.env.DEV && !/authorization/i.test(str)) console.debug('🐛 [STOMP]', str);
      },
      reconnectDelay: 5000,
      heartbeatIncoming: 4000,
      heartbeatOutgoing: 4000,
    });

    client.onConnect = () => {
      console.log('✅ [STOMP] Připojeno k WebSocketu');

      /* po reconnectu jsou staré odběry mrtvé */
      chatSubsRef.current.clear();

      for (const dest of USER_DESTINATIONS) {
        client.subscribe(dest, m => handleIncoming(m, onEventRef.current));
      }
      syncChatSubs();

      /* resync až po odběrech, ať mezi nimi nevznikne díra */
      void onResyncRef.current();
    };

    client.onStompError = frame => {
      console.error('❌ [STOMP ERROR]', frame.headers['message'], frame.body);
      /* Backend po chybě (neplatný token, zakázaný odběr) spojení zavře a stompjs se
         za 5 s připojí znovu. Když je token neplatný, REST vrátí 401 → odhlášení,
         jinak by se klient připojoval pořád dokola. */
      const now = Date.now();
      if (now - lastAuthCheck.current > AUTH_CHECK_INTERVAL) {
        lastAuthCheck.current = now;
        onAuthProblemRef.current();
      }
    };
    client.onWebSocketError = ev => {
      console.error('❌ [WS] Chyba spojení (handshake odmítnut? 429/403 → záložka Network)', ev);
    };
    client.onWebSocketClose = ev => {
      console.warn('⚠️ [WS] Spojení zavřeno, kód:', ev.code, ev.reason);
    };

    clientRef.current = client;
    client.activate();

    return () => {
      chatSubsRef.current.clear();
      clientRef.current = null;
      void client.deactivate();
    };
  }, [enabled, token, syncChatSubs]);

  /* Změna seznamu chatů → jen přidat/odebrat odběry */
  useEffect(() => {
    syncChatSubs();
  }, [chatIds, syncChatSubs]);

  const send = useCallback((destination: string, data: unknown) => {
    const client = clientRef.current;
    if (client?.connected) {
      client.publish({ destination, body: JSON.stringify(data) });
    }
  }, []);

  return { send };
}

function handleIncoming(message: { body: string }, onEvent: (ev: WsEvent) => void) {
  try {
    onEvent(JSON.parse(message.body) as WsEvent);
  } catch (e) {
    console.error('❌ [STOMP PARSE ERROR]', message.body, e);
  }
}

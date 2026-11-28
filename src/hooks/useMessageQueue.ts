import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Message } from '../types';
import { toast } from '../utils';

export interface PendingMsg {
  id: string;
  chatId: string;
  text: string;
  status: 'sending' | 'failed';
}

/* fronta zpráv – offline se řadí, po obnovení spojení se odešlou */
export function useMessageQueue(
    online: boolean,
    onSent?: (chatId: string, localId: string, server: Message) => void,
) {
  const [pending, setPending] = useState<PendingMsg[]>([]);
  // queueRef je zdroj pravdy; state jen zrcadlí pro render.
  // Díky tomu se nic neztratí, když enqueue proběhne během čekání na server.
  const queueRef = useRef<PendingMsg[]>([]);
  const processingRef = useRef(false);
  const onlineRef = useRef(online);
  onlineRef.current = online;
  const onSentRef = useRef(onSent);
  useEffect(() => { onSentRef.current = onSent; });

  const commit = useCallback((next: PendingMsg[]) => {
    queueRef.current = next;
    setPending(next);
  }, []);

  const drain = useCallback(async () => {
    if (processingRef.current) return;
    processingRef.current = true;
    try {
      while (onlineRef.current) {
        const next = queueRef.current.find(m => m.status === 'sending');
        if (!next) break;
        try {
          const server = await api.sendMessage(next.chatId, next.text);
          onSentRef.current?.(next.chatId, next.id, server);
          commit(queueRef.current.filter(m => m.id !== next.id));
        } catch (err) {
          // 429 = limit zpráv proti spamu: ukázat „Píšeš moc rychle…“, zprávu jde poslat znovu
          if ((err as { status?: number }).status === 429) toast((err as Error).message);
          commit(queueRef.current.map(m => (m.id === next.id ? { ...m, status: 'failed' as const } : m)));
          break;
        }
      }
    } finally {
      processingRef.current = false;
    }
  }, [commit]);

  const enqueue = useCallback((msg: Omit<PendingMsg, 'status'>) => {
    commit([...queueRef.current, { ...msg, status: 'sending' }]);
    void drain();
  }, [commit, drain]);

  const retryFailed = useCallback(() => {
    commit(queueRef.current.map(m => ({ ...m, status: 'sending' as const })));
    void drain();
  }, [commit, drain]);

  // Po obnovení spojení zkus znovu i zprávy, které mezitím selhaly
  useEffect(() => {
    if (online) retryFailed();
  }, [online, retryFailed]);

  const clear = useCallback(() => commit([]), [commit]);

  return { pending, enqueue, retryFailed, clear };
}

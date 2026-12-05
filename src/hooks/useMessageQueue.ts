import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Message } from '../types';
import { toast } from '../utils';

export interface PendingMsg {
  id: string;
  chatId: string;
  text: string;
  replyToId?: string | null;
  status: 'sending' | 'failed';
}

export function useMessageQueue(
    online: boolean,
    onSent?: (chatId: string, localId: string, server: Message) => void,
) {
  const [pending, setPending] = useState<PendingMsg[]>([]);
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
          const server = await api.sendMessage(next.chatId, next.text, next.replyToId);
          onSentRef.current?.(next.chatId, next.id, server);
          commit(queueRef.current.filter(m => m.id !== next.id));
        } catch (err) {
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

  useEffect(() => {
    if (online) retryFailed();
  }, [online, retryFailed]);

  const clear = useCallback(() => commit([]), [commit]);

  const drop = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    commit(queueRef.current.filter(m => !ids.includes(m.id)));
  }, [commit]);

  return { pending, enqueue, retryFailed, clear, drop };
}

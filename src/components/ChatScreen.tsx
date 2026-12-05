import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type UIEvent as RUIEvent } from 'react';
import type { Chat, Contact, Message, ReplyRef, User } from '../types';
import {
  STATUS_CS, fmtBadge, fmtDay, fmtTime, isValidChatIcon, safeImageUrl, toast, visibleStatus,
} from '../utils';
import { uploadFile } from '../api';
import { squareIcon } from '../image';
import Avatar from './Avatar';
import BetaNotice from './BetaNotice';
import { LeaveDialog, LinkText } from './LinkText';
import Orbit from './Orbit';
import Tour, { isTourDone, type TourStep } from './Tour';

const TOUR_STEPS: TourStep[] = [
  { selector: '.contacts-wrap', text: 'Svůj seznam kontaktů vidíš dole, tak na co čekáš?' },
  { selector: '.chats-sidebar', text: 'S každým kontaktem můžeš mít víc chatů. Nový přidáš přes +.' },
  { selector: '#btn-settings', text: 'Svůj profil upravuješ v nastavení. Je čas na tuning!' },
  { selector: '.composer', text: 'Klikni na kontakt, nebo chat a zprávy posíláš tady.' },
];
import { useDialog } from '../hooks/useDialog';

interface PendingInfo { id: string; chatId: string; status: 'sending' | 'failed'; }

interface Props {
  user: User;
  contacts: Contact[];
  chats: Chat[];
  conversations: Record<string, Message[]>;
  activeChat: string | null;
  selectedContact: string | null;
  typing: Record<string, boolean>;
  reqBadge: number;
  online: boolean;
  pendingMsgs: PendingInfo[];
  newFromId: string | null;
  onRetryQueue: () => void;
  onTyping: (chatId: string, isTyping: boolean) => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  onOpenContact: (contactId: string) => void;
  onOpenChat: (chatId: string) => void;
  onBlock: (contactId: string) => void;
  onRemoveFriend: (contactId: string) => void;
  onSend: (text: string, replyTo: ReplyRef | null) => void;
  onCreateChat: (name: string, icon: string | null) => void;
  onUpdateChat: (chatId: string, patch: Partial<Pick<Chat, 'name' | 'icon'>>) => void;
  onDeleteChat: (chatId: string) => void;
  onEditMessage: (msgId: string, text: string) => void;
  onDeleteMessage: (msgId: string) => void;
  onLoadOlder: (chatId: string) => Promise<{ hasMore: boolean; added: number }>;
}

const MAX_MSG = 1000;
const MAX_NAME = 40;
const PAGE = 20;
const TYPING_RESEND_MS = 3000;
const TYPING_STOP_MS = 2000;
const EMOJIS = ['😀', '😂', '😍', '👍', '🙏', '🎉', '❤️', '😎', '🤔', '💀', '🚀', '🎮', '✨', '👀', '🤝', '😴','😭'];

const isUrlish = (s: string) => /^(https?:|data:|\/)/i.test(s);

function ChatIcon({ icon, fallback }: { icon: string | null; fallback: ReactNode }) {
  const src = safeImageUrl(icon);
  if (src) return <img className="chat-ico-img" src={src} alt="" referrerPolicy="no-referrer" loading="lazy" />;
  if (icon && !isUrlish(icon) && isValidChatIcon(icon)) {
    return <span className="chat-ico-emoji" aria-hidden="true">{icon}</span>;
  }
  return <>{fallback}</>;
}

function BadgeIcon({ icon, title }: { icon: string; title: string }) {
  const src = safeImageUrl(icon);
  if (src) return <img className="pp-badge-img" src={src} alt={title} referrerPolicy="no-referrer" loading="lazy" />;
  if (isUrlish(icon)) return null;
  return <span className="pp-badge" aria-hidden="true">{icon}</span>;
}

const COMPOSER_MAX_H = 160;

function autoGrow(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = Math.min(el.scrollHeight, COMPOSER_MAX_H) + 'px';
  el.style.overflowY = el.scrollHeight > COMPOSER_MAX_H ? 'auto' : 'hidden';
}

const enterSends = () => !window.matchMedia('(pointer: coarse)').matches;

export default function ChatScreen(p: Props) {
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [modal, setModal] = useState<'create' | 'rename' | null>(null);
  const [mName, setMName] = useState('');
  const [mIcon, setMIcon] = useState('');
  const [uploading, setUploading] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMoreServer, setHasMoreServer] = useState(true);
  const [chatLimit, setChatLimit] = useState(PAGE);
  const [tourOpen, setTourOpen] = useState(false);
  useEffect(() => {
    if (isTourDone()) return;
    const t = setTimeout(() => setTourOpen(true), 700);
    return () => clearTimeout(t);
  }, []);
  const [actionsFor, setActionsFor] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<Message | null>(null);

  const boxRef = useRef<HTMLElement>(null);
  const emojiRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const keepDistRef = useRef<number | null>(null);
  const loadingRef = useRef(false);
  const typingTimerRef = useRef<number | undefined>(undefined);
  const typingSentAtRef = useRef(0);

  const rawChat = p.chats.find(c => String(c.id) === String(p.activeChat)) ?? null;
  const rawContact = rawChat ? (p.contacts.find(c => String(c.id) === String(rawChat.contactId)) ?? null) : null;
  const chat = rawContact?.blocked ? null : rawChat;
  const contact = rawContact?.blocked ? null : rawContact;
  const chatId = chat?.id ?? null;

  const isRestricted = Boolean(contact?.blockedMe || contact?.deleted);
  const selectedData = p.selectedContact
      ? p.contacts.find(c => String(c.id) === String(p.selectedContact))
      : undefined;
  const selectedRestricted = Boolean(selectedData?.blockedMe || selectedData?.deleted);

  const visibleChats = p.chats.filter(ch => {
    if (String(ch.contactId) !== String(p.selectedContact)) return false;
    const c = p.contacts.find(x => String(x.id) === String(ch.contactId));
    return !!c && !c.blocked && !(c.removed && c.deleted);
  });

  const all: Message[] = chat ? (p.conversations[chat.id] ?? []) : [];
  const firstId = all[0]?.id;
  const lastId = all[all.length - 1]?.id;
  const pendingIds = new Set(p.pendingMsgs.map(x => String(x.id)));
  const tooLong = text.length > MAX_MSG;

  const contactTyping: Record<string, boolean> = {};
  for (const ch of p.chats) {
    if (p.typing[ch.id]) contactTyping[ch.contactId] = true;
  }

  const chatIdRef = useRef<string | null>(chatId);
  chatIdRef.current = chatId;

  useEffect(() => {
    stickRef.current = true;
    keepDistRef.current = null;
    setHasMoreServer(true);
    setEditing(null);
    setReplyTo(null);
    setEmojiOpen(false);
    setActionsFor(null);
    return () => {
      window.clearTimeout(typingTimerRef.current);
      if (typingSentAtRef.current && chatId) {
        typingSentAtRef.current = 0;
        p.onTyping(chatId, false);
      }
    };
  }, [chatId]);

  useEffect(() => { setChatLimit(PAGE); }, [p.selectedContact]);

  const replyGone = replyTo !== null && !all.some(m => String(m.id) === String(replyTo.id));
  useEffect(() => {
    if (replyGone) setReplyTo(null);
  }, [replyGone]);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    if (keepDistRef.current !== null) {
      el.scrollTop = el.scrollHeight - keepDistRef.current;
      keepDistRef.current = null;
      return;
    }
    if (stickRef.current) el.scrollTop = el.scrollHeight;
  }, [chatId, firstId, lastId]);

  const scrolledMarkRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || !p.newFromId || scrolledMarkRef.current === p.newFromId) return;
    const sep = el.querySelector<HTMLElement>('.new-sep');
    if (!sep) return;
    scrolledMarkRef.current = p.newFromId;
    const delta = sep.getBoundingClientRect().top - el.getBoundingClientRect().top;
    if (delta < 0) {
      el.scrollTop += delta - 12;
      stickRef.current = false;
    }
  }, [p.newFromId, lastId]);

  useEffect(() => {
    if (!emojiOpen) return;
    const onDown = (e: MouseEvent) => {
      if (emojiRef.current && !emojiRef.current.contains(e.target as Node)) setEmojiOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [emojiOpen]);

  const modalRef = useRef<HTMLFormElement>(null);
  useDialog(modalRef, Boolean(modal), () => setModal(null));

  const [leaveUrl, setLeaveUrl] = useState<string | null>(null);

  const loadMore = async () => {
    if (!chat || loadingRef.current || !hasMoreServer) return;
    const id = chat.id;
    const el = boxRef.current;
    if (el) keepDistRef.current = el.scrollHeight - el.scrollTop;
    loadingRef.current = true;
    setLoadingOlder(true);
    try {
      const { hasMore, added } = await p.onLoadOlder(id);
      if (chatIdRef.current !== id) return;
      setHasMoreServer(hasMore);
      if (added === 0) keepDistRef.current = null;
    } catch {
      keepDistRef.current = null;
      toast('Starší zprávy se nepodařilo načíst.');
    } finally {
      loadingRef.current = false;
      setLoadingOlder(false);
    }
  };

  const onMessagesScroll = (e: RUIEvent<HTMLElement>) => {
    const el = e.currentTarget;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 60 && hasMoreServer) void loadMore();
  };

  const onSidebarScroll = (e: RUIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 30 && chatLimit < visibleChats.length) {
      setChatLimit(l => l + PAGE);
    }
  };

  const handleTyping = () => {
    if (!chat) return;
    const id = chat.id;
    const now = Date.now();
    if (now - typingSentAtRef.current > TYPING_RESEND_MS) {
      typingSentAtRef.current = now;
      p.onTyping(id, true);
    }
    window.clearTimeout(typingTimerRef.current);
    typingTimerRef.current = window.setTimeout(() => {
      typingSentAtRef.current = 0;
      p.onTyping(id, false);
    }, TYPING_STOP_MS);
  };

  const composerRef = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => { autoGrow(composerRef.current); }, [text]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || !chat || tooLong || isRestricted) return;
    window.clearTimeout(typingTimerRef.current);
    if (typingSentAtRef.current) {
      typingSentAtRef.current = 0;
      p.onTyping(chat.id, false);
    }
    setText('');
    stickRef.current = true;
    p.onSend(t, replyTo ? { id: String(replyTo.id), authorId: replyTo.dir === 'out' ? p.user.id : (contact?.userId ?? null), text: replyTo.text, edited: Boolean(replyTo.edited), deleted: false } : null);
    setReplyTo(null);
  };

  const replyName = (authorId: string | null, dir?: Message['dir']) => {
    if (dir === 'out' || (authorId && String(authorId) === String(p.user.id))) return p.user.name;
    return contact?.name ?? '';
  };

  const startReply = (m: Message) => {
    if (pendingIds.has(String(m.id))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    setActionsFor(null);
    setEditing(null);
    setReplyTo(m);
    composerRef.current?.focus();
  };

  const jumpTo = (id: string) => {
    const el = boxRef.current?.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(id)}"]`);
    if (!el) {
      toast('Původní zpráva je moc stará, nebo byla smazaná.');
      return;
    }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.remove('flash');
    void el.offsetWidth;
    el.classList.add('flash');
    window.setTimeout(() => el.classList.remove('flash'), 1600);
  };

  const startEdit = (m: Message) => {
    if (pendingIds.has(String(m.id))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    setActionsFor(null);
    setReplyTo(null);
    setEditing({ id: m.id, text: m.text });
  };

  const saveEdit = () => {
    if (!editing) return;
    const original = all.find(x => String(x.id) === String(editing.id));
    const t = editing.text.trim();
    if (!original) { setEditing(null); return; }
    if (!t) { toast('Zpráva nesmí být prázdná.'); return; }
    if (t.length > MAX_MSG) { toast(`Zpráva může mít nejvýše ${MAX_MSG} znaků.`); return; }
    if (t !== original.text) p.onEditMessage(editing.id, t);
    setEditing(null);
  };

  const removeMessage = (m: Message) => {
    if (pendingIds.has(String(m.id))) {
      toast('Zpráva se pořád odesílá, počkej.');
      return;
    }
    setActionsFor(null);
    if (window.confirm('Opravdu smazat zprávu?')) p.onDeleteMessage(m.id);
  };

  const msgStatus = (m: Message) => {
    if (m.dir !== 'out') return null;
    const pm = p.pendingMsgs.find(x => String(x.id) === String(m.id));
    if (!pm) return <span className="msg-status" aria-label="doručeno">✓</span>;
    if (pm.status === 'sending') return <span className="msg-status" aria-label="odesílá se">⏳</span>;
    return (
        <button className="retry-btn" title="Znovu odeslat" aria-label="Znovu odeslat" onClick={p.onRetryQueue}>!</button>
    );
  };

  const openCreate = () => {
    if (!p.selectedContact) { toast('Nejdřív vyber kontakt dole.'); return; }
    if (selectedRestricted) { toast('S tímto uživatelem nelze spravovat chaty.'); return; }
    setMName('');
    setMIcon('');
    setModal('create');
  };

  const openRename = () => {
    if (!chat || isRestricted) return;
    setMName(chat.name);
    setMIcon(chat.icon ?? '');
    setModal('rename');
  };

  const submitModal = (e: FormEvent) => {
    e.preventDefault();
    if (uploading || !modal) return;
    const n = mName.trim();
    const icon = mIcon.trim() || null;
    if (icon && !isValidChatIcon(icon)) {
      toast('Ikona musí být emoji, nebo nahraný obrázek.');
      return;
    }
    if (modal === 'create') {
      if (!n || n.length > MAX_NAME) { toast(`Název chatu musí mít 1–${MAX_NAME} znaků.`); return; }
      p.onCreateChat(n, icon);
    } else if (chat) {
      const patch: Partial<Pick<Chat, 'name' | 'icon'>> = { icon };
      if (!chat.global) {
        if (!n || n.length > MAX_NAME) { toast(`Název chatu musí mít 1–${MAX_NAME} znaků.`); return; }
        patch.name = n;
      }
      p.onUpdateChat(chat.id, patch);
    }
    setModal(null);
  };

  const onPickFile = async (file: File) => {
    setUploading(true);
    try {
      setMIcon(await uploadFile(await squareIcon(file), 'CHAT_ICON'));
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Nahrání selhalo.');
    } finally {
      setUploading(false);
    }
  };

  const delChat = () => {
    if (!chat || isRestricted) return;
    if (chat.global) { toast('Obecný chat nejde smazat.'); return; }
    if (window.confirm(`Smazat chat „${chat.name}“?`)) p.onDeleteChat(chat.id);
  };

  return (
      <div id="screen-chat" className="screen active">
        <header className="chat-header">
          <button
              className="btn small"
              id="btn-settings"
              title="Nastavení"
              aria-label={p.reqBadge ? `Nastavení, nevyřízené žádosti: ${p.reqBadge}` : 'Nastavení'}
              onClick={p.onOpenSettings}
          >
            <Avatar user={p.user} cls="av-head" />⚙
            {p.reqBadge > 0 && <span className="badge gear-badge">{fmtBadge(p.reqBadge)}</span>}
          </button>

          {chat && (
              <div className="chat-title">
                <b># {chat.name}</b>
                <span>{contact ? contact.name : ''}</span>
              </div>
          )}

          {chat && (
              <div className="chat-tools">
                <button
                    className="btn small"
                    title={isRestricted ? 'Nelze upravovat chat' : 'Upravit chat (název, ikona)'}
                    aria-label="Upravit chat"
                    onClick={openRename}
                    disabled={isRestricted}
                >✏️</button>
                <button
                    className="btn small danger"
                    title={chat.global ? 'Obecný chat nejde smazat' : (isRestricted ? 'Nelze mazat chat' : 'Smazat chat')}
                    aria-label="Smazat chat"
                    onClick={delChat}
                    disabled={chat.global || isRestricted}
                >🗑</button>
              </div>
          )}

          <div className="spacer" />
          <button className="btn small" onClick={p.onLogout}>Odhlásit</button>
        </header>

        {!p.online ? (
            <div className="offline-banner" role="status">
              📴 Jsi offline. Zprávy se odešlou automaticky, až se připojíš.
            </div>
        ) : (
            <BetaNotice />
        )}

        <div className="chat-body">
          <aside className="chats-sidebar" onScroll={onSidebarScroll} aria-label="Seznam chatů">
            <div className="sidebar-head">
              Chaty
              <button
                  className="btn small accent"
                  title={selectedRestricted ? 'Nelze vytvořit chat s tímto uživatelem' : 'Vytvořit nový chat'}
                  aria-label="Vytvořit nový chat"
                  onClick={openCreate}
                  disabled={selectedRestricted}
              >+</button>
            </div>

            {visibleChats.slice(0, chatLimit).map(ch => {
              const c = p.contacts.find(x => String(x.id) === String(ch.contactId));
              if (!c) return null;
              const arr = p.conversations[ch.id] ?? [];
              const last = arr[arr.length - 1];
              const isTyping = p.typing[ch.id];
              const active = ch.id === p.activeChat;
              return (
                  <button
                      key={ch.id}
                      className={'chat-item' + (active ? ' active' : '')}
                      aria-current={active ? 'true' : undefined}
                      onClick={() => p.onOpenChat(ch.id)}
                  >
                    <ChatIcon icon={ch.icon} fallback={<Avatar user={c} cls="av-head" />} />
                    <span className="ci-names">
                      <b>{ch.name}{ch.global ? ' ⭐' : ''}</b>
                      <i className={isTyping ? 'typing-preview' : ''}>
                        {isTyping ? 'píše…' : (last ? (last.dir === 'out' ? 'Ty: ' : '') + last.text : 'Žádné zprávy')}
                      </i>
                    </span>
                    {ch.unread > 0 && <span className="badge chat-badge">{fmtBadge(ch.unread)}</span>}
                  </button>
              );
            })}

            {visibleChats.length > chatLimit && (
                <button className="btn small load-more" onClick={() => setChatLimit(l => l + PAGE)}>Zobrazit další</button>
            )}
          </aside>

          <div className="chat-center">
            <main className="messages" ref={boxRef} onScroll={onMessagesScroll} role="log" aria-label="Zprávy">
              {chat ? (
                  <>
                    {loadingOlder && <div className="day-sep"><span>Načítám starší…</span></div>}
                    {!loadingOlder && hasMoreServer && all.length >= PAGE && (
                        <button className="load-more" onClick={() => void loadMore()}>↑ Načíst starší zprávy</button>
                    )}
                    {!hasMoreServer && all.length > 0 && (
                        <div className="day-sep"><span>Žádné další zprávy</span></div>
                    )}

                    {all.map((m, i) => {
                      const prev = all[i - 1];
                      const newDay = !prev || new Date(prev.createdAt).toDateString() !== new Date(m.createdAt).toDateString();
                      const mine = m.dir === 'out';
                      return (
                          <Fragment key={m.id}>
                            {newDay && <div className="day-sep"><span>{fmtDay(m.createdAt)}</span></div>}
                            {p.newFromId === String(m.id) && (
                                <div className="new-sep" role="separator">
                                  <span>Nové zprávy</span>
                                </div>
                            )}
                            <div className={'msg ' + m.dir} data-msg-id={String(m.id)}>
                              {mine
                                  ? <Avatar user={p.user} cls="av-msg" />
                                  : contact ? <Avatar user={contact} cls="av-msg" /> : null}

                              <div className="msg-content">
                                {m.replyTo && (
                                    <button type="button" className="reply-quote" onClick={() => jumpTo(m.replyTo!.id)}>
                                      <span className="reply-quote-name">{replyName(m.replyTo.authorId)}</span>
                                      {m.replyTo.deleted
                                          ? (
                                              <span className="reply-quote-text deleted">Původní zpráva byla smazána</span>
                                          )
                                          : (
                                              <span className="reply-quote-text">
                                                {m.replyTo.text}
                                                {m.replyTo.edited && <span className="edited"> (upraveno)</span>}
                                              </span>
                                          )}
                                    </button>
                                )}
                                {editing && String(editing.id) === String(m.id) ? (
                                    <div className="edit-row">
                                      <textarea
                                          value={editing.text}
                                          autoFocus
                                          rows={1}
                                          ref={autoGrow}
                                          aria-label="Upravit zprávu"
                                          onChange={e => { setEditing({ id: editing.id, text: e.target.value }); autoGrow(e.target); }}
                                          onKeyDown={e => {
                                            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) { e.preventDefault(); saveEdit(); }
                                            if (e.key === 'Escape') setEditing(null);
                                          }}
                                      />
                                      <button className="btn small accent" onClick={saveEdit} aria-label="Uložit úpravu">💾</button>
                                      <button className="btn small" onClick={() => setEditing(null)} aria-label="Zrušit úpravu">✖</button>
                                    </div>
                                ) : (
                                    <div
                                        className={'bubble' + (actionsFor === String(m.id) ? ' show-actions' : '')}
                                        onClick={!pendingIds.has(String(m.id))
                                            ? e => {
                                              if ((e.target as HTMLElement).closest('.msg-actions')) return;
                                              const id = String(m.id);
                                              setActionsFor(cur => (cur === id ? null : id));
                                            }
                                            : undefined}
                                    >
                                      <LinkText text={m.text} onOpen={setLeaveUrl} />
                                      {m.edited && <span className="edited"> (upraveno)</span>}
                                      {!pendingIds.has(String(m.id)) && (!isRestricted || mine) && (
                                          <span className="msg-actions">
                                            {!isRestricted && (
                                                <button title="Odpovědět" aria-label="Odpovědět na zprávu" onClick={() => startReply(m)}>↩️</button>
                                            )}
                                            {mine && (
                                                <>
                                                  <button title="Upravit" aria-label="Upravit zprávu" onClick={() => startEdit(m)}>✏️</button>
                                                  <button title="Smazat" aria-label="Smazat zprávu" onClick={() => removeMessage(m)}>🗑</button>
                                                </>
                                            )}
                                          </span>
                                      )}
                                    </div>
                                )}

                                <div className="time">
                                  <time dateTime={m.createdAt} title={new Date(m.createdAt).toLocaleString('cs-CZ')}>
                                    {fmtTime(m.createdAt)}
                                  </time>
                                  {' '}{msgStatus(m)}
                                </div>
                              </div>
                            </div>
                          </Fragment>
                      );
                    })}
                  </>
              ) : (
                  <div className="chat-empty">
                    Vyber chat vlevo, klikni na profilovku dole,<br />nebo vytvoř nový chat tlačítkem +.
                  </div>
              )}
            </main>

            <div id="typing-line" className={chat && p.typing[String(chat.id)] ? '' : 'hidden'} aria-live="polite">
              <span id="typing-name">{contact ? contact.name : ''}</span>
              <span className="tdots"><span /><span /><span /></span>
              <span>píše…</span>
            </div>

            {contact?.blockedMe ? (
                <div className="blocked-notice">
                  🚫 {contact.name} si tě zablokoval(a). Zprávy si můžeš prohlížet, ale nemůžeš mu psát.
                </div>
            ) : (
                <>
                {replyTo && chat && (
                    <div className="reply-wrap">
                    <div className="reply-bar">
                      <div className="reply-bar-body">
                        <span className="reply-bar-label">
                          {replyTo.dir === 'out'
                              ? 'Odpovídáš sám sobě'
                              : <>Odpovídáš uživateli: <strong>{replyName(null, replyTo.dir)}</strong></>}
                        </span>
                        <span className="reply-bar-text">{replyTo.text}</span>
                      </div>
                      <button type="button" className="btn small" aria-label="Zrušit odpověď" onClick={() => setReplyTo(null)}>✖</button>
                    </div>
                    </div>
                )}
                <form className="composer" onSubmit={submit}>
                  <div className="emoji-wrap" ref={emojiRef}>
                    <button
                        type="button"
                        className="btn small"
                        title="Emoji"
                        aria-label="Vložit emoji"
                        aria-expanded={emojiOpen}
                        onClick={() => setEmojiOpen(o => !o)}
                        disabled={!chat || contact?.deleted}
                    >😊</button>
                    {emojiOpen && (
                        <div className="emoji-pop">
                          {EMOJIS.map(e => (
                              <button key={e} type="button" aria-label={`Vložit ${e}`} onClick={() => setText(t => t + e)}>{e}</button>
                          ))}
                        </div>
                    )}
                  </div>

                  <textarea
                      id="inp-send"
                      ref={composerRef}
                      rows={1}
                      value={text}
                      onChange={e => { setText(e.target.value); handleTyping(); }}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && enterSends()) {
                          e.preventDefault();
                          e.currentTarget.form?.requestSubmit();
                        }
                        if (e.key === 'Escape' && replyTo) setReplyTo(null);
                      }}
                      autoComplete="off"
                      aria-label="Napiš zprávu"
                      placeholder={
                        !chat ? 'Vyber chat…' :
                            contact?.deleted ? 'Tento účet byl smazán.' :
                                'Napiš zprávu do #' + chat.name + '…'
                      }
                      disabled={!chat || contact?.deleted}
                      className={tooLong ? 'inp-over' : undefined}
                  />

                  {!contact?.deleted && (
                      <span className={'char-count' + (tooLong ? ' over' : '')}>{text.length}/{MAX_MSG}</span>
                  )}

                  <button className="btn accent" type="submit" disabled={!chat || tooLong || contact?.deleted}>
                    Odeslat
                  </button>
                </form>
                </>
            )}
          </div>

          <aside className="profile-panel" aria-label="Profil kontaktu">
            {contact ? (
                <>
                  {(() => {
                    const bannerSrc = safeImageUrl(contact.banner);
                    return (
                        <div
                            className="pp-banner"
                            style={bannerSrc ? { backgroundImage: `url("${bannerSrc}")` } : undefined}
                        />
                    );
                  })()}
                  <div className="pp-body">
                    <div className="pp-avatar">
                      <Avatar user={contact} cls="av-pp" />
                      <span className={'pp-dot dot ' + visibleStatus(contact)} />
                    </div>
                    <h3>{contact.name}</h3>

                    {(contact.badges ?? []).length > 0 && (
                        <div className="pp-badges">
                          {(contact.badges ?? []).map((b, i) => (
                              <span key={i} className="pp-badge-wrap" data-title={b.title} title={b.title}>
                                <BadgeIcon icon={b.icon} title={b.title} />
                              </span>
                          ))}
                        </div>
                    )}

                    <div className="pp-line">
                      <span className={'dot ' + visibleStatus(contact)} />
                      {STATUS_CS[visibleStatus(contact)]}
                      {!contact.blockedMe && contact.statusText ? ' · ' + contact.statusText : ''}
                    </div>
                    <div className="pp-section"><b>Členem od</b><span>{contact.memberSince}</span></div>
                  </div>
                </>
            ) : (
                <div className="pp-empty">Vyber kontakt</div>
            )}
          </aside>
        </div>

        <Orbit
            contacts={p.contacts}
            activeId={p.selectedContact ?? (chat ? chat.contactId : null)}
            typing={contactTyping}
            onOpenChat={p.onOpenContact}
            onRemoveFriend={p.onRemoveFriend}
            onBlock={p.onBlock}
        />

        {tourOpen && <Tour steps={TOUR_STEPS} onDone={() => setTourOpen(false)} />}
        <LeaveDialog key={leaveUrl ?? ''} href={leaveUrl} onClose={() => setLeaveUrl(null)} />

        {modal && (
            <div className="modal-back" onClick={() => setModal(null)}>
              <form
                  ref={modalRef}
                  tabIndex={-1}
                  className="modal"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="modal-title"
                  onClick={e => e.stopPropagation()}
                  onSubmit={submitModal}
              >
                <h3 id="modal-title">{modal === 'create' ? 'Vytvořit nový chat' : 'Upravit chat'}</h3>

                {modal === 'create' && contact && (
                    <div className="modal-info">Vytváříš chat s <b>{contact.name}</b></div>
                )}
                {modal === 'rename' && chat?.global && (
                    <div className="modal-info">Obecný chat ⭐ nejde přejmenovat, ale ikonu změnit můžeš.</div>
                )}

                <label>
                  Název chatu
                  <input
                      value={mName}
                      maxLength={MAX_NAME}
                      onChange={e => setMName(e.target.value)}
                      placeholder="např. projekt 🚀"
                      disabled={modal === 'rename' && !!chat?.global}
                      autoFocus
                  />
                </label>

                <label>
                  Ikona (emoji, nebo nahraný obrázek)
                  <input
                      value={mIcon}
                      maxLength={255}
                      onChange={e => setMIcon(e.target.value)}
                      placeholder="např. 🎮"
                  />
                </label>

                <div className="modal-icon-row">
                  <label className="btn small" style={{ cursor: uploading ? 'wait' : 'pointer' }}>
                    {uploading ? 'Nahrávám…' : 'Nahrát obrázek'}
                    <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        hidden
                        disabled={uploading}
                        onChange={e => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) void onPickFile(f);
                        }}
                    />
                  </label>
                  {mIcon && (
                      <button type="button" className="btn small" onClick={() => setMIcon('')}>Odebrat ikonu</button>
                  )}
                </div>

                {mIcon && (
                    <div className="chat-ico-preview">
                      <ChatIcon icon={mIcon} fallback={null} />
                    </div>
                )}

                <div className="modal-btns">
                  <button type="button" className="btn" onClick={() => setModal(null)}>Zrušit</button>
                  <button type="submit" className="btn accent" disabled={uploading}>
                    {modal === 'create' ? 'Vytvořit' : 'Uložit'}
                  </button>
                </div>
              </form>
            </div>
        )}
      </div>
  );
}

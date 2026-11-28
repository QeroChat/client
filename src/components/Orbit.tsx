import { useEffect, useRef, useState, type MouseEvent as RMouseEvent, type TouchEvent as RTouchEvent, type WheelEvent as RWheelEvent } from 'react';
import type { Contact } from '../types';
import { visibleStatus, fmtBadge } from '../utils';
import Avatar from './Avatar';

interface Props {
  contacts: Contact[];
  activeId: string | null;
  typing: Record<string, boolean>;
  onOpenChat: (contactId: string) => void;
  onBlock: (userId: string) => void;
  onRemoveFriend: (friendshipId: string) => void;
}

const LONG_PRESS_MS = 500;
const MENU_W = 210;
const MENU_H = 140; // 3 položky + případná poznámka „nejste přátelé“

export default function Orbit({ contacts, activeId, typing, onOpenChat, onBlock, onRemoveFriend }: Props) {
  const listRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const pressTimerRef = useRef<number | undefined>(undefined);
  const pressedRef = useRef(false);
  const [menu, setMenu] = useState<{ contact: Contact; x: number; y: number } | null>(null);
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const [sb, setSb] = useState({ left: 0, width: 100 });

  // Odebraný přítel zůstává (dá se mu psát), skrývá se jen blokovaný a smazaný účet odebraný ze seznamu
  const visible = contacts.filter(c => !c.blocked && !(c.removed && c.deleted));
  const notFriend = (c: Contact) => !c.deleted && (c.removed || c.removedMe);
  const active = activeId ? contacts.find(c => c.id === activeId) : undefined;

  const updateSb = () => {
    const el = listRef.current;
    if (!el) return;
    const sw = Math.max(el.scrollWidth, el.clientWidth);
    setSb({ left: (el.scrollLeft / sw) * 100, width: (el.clientWidth / sw) * 100 });
  };

  const contactsStatusKey = contacts.map(c => `${c.id}:${c.status}:${c.statusText}:${c.unread}:${c.blocked}`).join('|');

  useEffect(() => {
    updateSb();
  }, [contacts, contactsStatusKey]);

  useEffect(() => {
    window.addEventListener('resize', updateSb);
    return () => window.removeEventListener('resize', updateSb);
  }, []);

  // Menu se zavře klepnutím/kliknutím mimo něj. Používáme pointerdown, ne click,
  // aby se menu nezavřelo hned po dlouhém stisku (synthetic click po zvednutí prstu).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return;
      setMenu(null);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [menu]);

  useEffect(() => () => window.clearTimeout(pressTimerRef.current), []);

  const openMenu = (c: Contact, x: number, y: number) => {
    setTip(null);
    setMenu({
      contact: c,
      x: Math.min(x, window.innerWidth - MENU_W),
      y: Math.min(y, window.innerHeight - MENU_H),
    });
  };

  const onWheel = (e: RWheelEvent<HTMLDivElement>) => {
    const el = listRef.current;
    if (el) el.scrollLeft += e.deltaY;
  };

  const showTip = (e: RMouseEvent<HTMLButtonElement>, text: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    setTip({ text, x: r.left + r.width / 2, y: r.top - 10 });
  };

  const startPress = (e: RTouchEvent<HTMLButtonElement>, c: Contact) => {
    pressedRef.current = false;
    const t = e.touches[0];
    if (!t) return;
    const x = t.clientX;
    const y = t.clientY;
    window.clearTimeout(pressTimerRef.current);
    pressTimerRef.current = window.setTimeout(() => {
      pressedRef.current = true;
      openMenu(c, x, y);
    }, LONG_PRESS_MS);
  };

  const cancelPress = () => window.clearTimeout(pressTimerRef.current);

  return (
      <div className="contacts-wrap">
        {/* Jméno vybraného kontaktu – na dotykových zařízeních, kde se tip nezobrazí */}
        <div className="orbit-name" aria-live="polite">
          {active ? (
              <>
                <span className={'dot ' + visibleStatus(active)} />
                <b>{active.name}</b>
                {notFriend(active)
                    ? <i>· nejste přátelé</i>
                    : !active.blockedMe && active.statusText && <i>· {active.statusText}</i>}
              </>
          ) : (
              <b>Vyber kontakt</b>
          )}
        </div>

        <div className="contacts-bar" ref={listRef} role="radiogroup" aria-label="Kontakty"
             onScroll={() => { updateSb(); setTip(null); }} onWheel={onWheel}>
          {visible.map(c => {
            const tipText = c.name + (notFriend(c) ? ' · nejste přátelé' : (!c.blockedMe && c.statusText ? ' · ' + c.statusText : ''));
            return (
                <button
                    key={c.id}
                    className={'contact' + (activeId === c.id ? ' selected' : '') + (notFriend(c) ? ' not-friend' : '')}
                    role="radio"
                    aria-checked={activeId === c.id}
                    aria-label={c.name}
                    onMouseEnter={e => showTip(e, tipText)}
                    onMouseLeave={() => setTip(null)}
                    onClick={() => {
                      // po dlouhém stisku se otevřelo menu, klik na chat nechceme
                      if (pressedRef.current) { pressedRef.current = false; return; }
                      onOpenChat(c.id);
                    }}
                    onTouchStart={e => startPress(e, c)}
                    onTouchMove={cancelPress}
                    onTouchEnd={cancelPress}
                    onTouchCancel={cancelPress}
                    onContextMenu={e => {
                      e.preventDefault();
                      cancelPress();
                      openMenu(c, e.clientX, e.clientY);
                    }}
                >
                  <Avatar user={c} cls="av-sm" />
                  {typing[c.id]
                      ? <span className="typing-pip" title="píše…"><i /><i /><i /></span>
                      : <span className={'status-pip dot ' + visibleStatus(c)} />}

                  {c.unread > 0 && <span className="badge">{fmtBadge(c.unread)}</span>}
                </button>
            );
          })}
          {visible.length === 0 && <div className="contacts-empty">Žádné kontakty.</div>}
        </div>

        <div className="scroll-line">
          <div className="scroll-thumb" style={{ left: sb.left + '%', width: sb.width + '%' }} />
        </div>

        {tip && (
            <div className="orbit-tip" style={{ left: tip.x, top: tip.y }}>{tip.text}</div>
        )}

        {menu && (
            <div id="ctx-menu" ref={menuRef} style={{ left: menu.x, top: menu.y }}>
              <button onClick={() => { onOpenChat(menu.contact.id); setMenu(null); }}>💬 Otevřít chat</button>
              {/* Smazaný účet se blokovat nedá (backend vrátí 400), jde ho jen odebrat ze seznamu. */}
              {!menu.contact.deleted && (
                  <button className="ban" onClick={() => {
                    if (window.confirm(`Opravdu zablokovat ${menu.contact.name}?`)) onBlock(menu.contact.id);
                    setMenu(null);
                  }}>🚫 Zablokovat</button>
              )}
              {/* Přátelství je oboustranné – když ho zrušila kterákoli strana, není co odebírat */}
              {(menu.contact.deleted || !notFriend(menu.contact)) && (
              <button className="ban" onClick={() => {
                const question = menu.contact.deleted
                    ? 'Odebrat smazaný účet ze seznamu? Společné chaty se ti přestanou zobrazovat.'
                    : `Opravdu odebrat ${menu.contact.name} z přátel? Psát si budete moct dál, jen neuvidíte online stav. Pokud si nechceš psát, použij Zablokovat.`;
                if (window.confirm(question)) onRemoveFriend(menu.contact.id);
                setMenu(null);
              }}>{menu.contact.deleted ? '🗑 Odebrat ze seznamu' : '🗑 Odstranit přítele'}</button>
              )}
              {notFriend(menu.contact) && <div className="ctx-note">Nejste přátelé · psát si můžete dál</div>}
            </div>
        )}
      </div>
  );
}

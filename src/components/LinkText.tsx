import { useMemo, useRef, useState, type MouseEvent } from 'react';
import { isOwnHost, splitLinks } from '../linkify';
import { useDialog } from '../hooks/useDialog';

const LS_TRUSTED = 'chatapp.trustedDomains';

function readTrusted(): string[] {
  try {
    const raw = localStorage.getItem(LS_TRUSTED);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function trustHost(host: string) {
  try {
    const list = readTrusted();
    if (!list.includes(host)) localStorage.setItem(LS_TRUSTED, JSON.stringify([...list, host]));
  } catch { /* bez úložiště se prostě budeme ptát dál */ }
}

const openExternal = (href: string) => window.open(href, '_blank', 'noopener,noreferrer');

/* Text zprávy s klikacími odkazy. Klik na odkaz nejdřív ukáže upozornění (onOpen). */
export function LinkText({ text, onOpen }: { text: string; onOpen: (href: string) => void }) {
  const parts = useMemo(() => splitLinks(text), [text]);

  const handle = (e: MouseEvent, href: string) => {
    e.preventDefault();
    e.stopPropagation(); // klik na odkaz nemá otevírat akce bubliny
    const host = new URL(href).hostname;
    if (isOwnHost(host) || readTrusted().includes(host)) openExternal(href);
    else onOpen(href);
  };

  return (
      <>
        {parts.map((p, i) => p.type === 'text' ? p.value : (
            <a
                key={i}
                className="msg-link"
                href={p.href}
                title={p.href}
                target="_blank"
                rel="noopener noreferrer nofollow ugc"
                onClick={e => handle(e, p.href)}
                // prostřední tlačítko by jinak upozornění obešlo
                onAuxClick={e => { if (e.button === 1) handle(e, p.href); }}
            >
              {p.label}
            </a>
        ))}
      </>
  );
}

/* Upozornění před opuštěním aplikace – ochrana proti phishingu v chatu */
export function LeaveDialog({ href, onClose }: { href: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [trust, setTrust] = useState(false);
  useDialog(ref, Boolean(href), onClose);

  if (!href) return null;
  const url = new URL(href);
  // URL API převádí mezinárodní domény na punycode (xn--) → podvržené znaky jsou vidět
  const suspicious = url.hostname.split('.').some(l => l.startsWith('xn--'));

  const go = () => {
    if (trust) trustHost(url.hostname);
    openExternal(href);
    setTrust(false);
    onClose();
  };

  return (
      <div className="modal-back" onClick={onClose}>
        <div
            ref={ref}
            tabIndex={-1}
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-title"
            onClick={e => e.stopPropagation()}
        >
          <h3 id="leave-title">Opouštíš QeroChat</h3>
          <p className="leave-text">Odkaz tě zavede na web:</p>
          <div className="leave-host">{url.hostname}</div>
          <div className="leave-url">{href}</div>
          {suspicious && (
              <div className="modal-info leave-warn">
                Adresa obsahuje neobvyklé znaky a může se vydávat za jiný web. Zkontroluj ji, než budeš pokračovat.
              </div>
          )}
          <p className="leave-text">Nezadávej tam heslo od QeroChatu ani jiné údaje, pokud nevíš jistě, kam odkaz vede.</p>
          <label className="chk leave-trust">
            <input type="checkbox" checked={trust} onChange={e => setTrust(e.target.checked)} />
            U {url.hostname} se už neptat
          </label>
          <div className="modal-btns">
            <button type="button" className="btn" onClick={onClose} autoFocus>Zpět</button>
            <button type="button" className="btn accent" onClick={go}>Pokračovat</button>
          </div>
        </div>
      </div>
  );
}

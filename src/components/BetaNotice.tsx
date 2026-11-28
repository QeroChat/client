import { useState } from 'react';
import { SUPPORT_EMAIL } from '../utils';

/*
 * Lišta s poděkováním za betu. Sedí na stejném místě jako hláška „Jsi offline“ a ChatScreen
 * vykreslí vždy jen jednu z nich (offline má přednost), takže se nikdy nepřekryjí.
 * Křížkem jde skrýt – zapamatuje se v prohlížeči (localStorage může být zakázané → pak jen do reloadu).
 */
const LS_KEY = 'chatapp.betaNoticeHidden';

function readHidden(): boolean {
  try {
    return localStorage.getItem(LS_KEY) === '1';
  } catch {
    return false;
  }
}

export default function BetaNotice() {
  const [hidden, setHidden] = useState(readHidden);
  if (hidden) return null;

  const hide = () => {
    setHidden(true);
    try { localStorage.setItem(LS_KEY, '1'); } catch { /* jen do reloadu */ }
  };

  return (
      <div className="beta-notice" role="note">
        <span className="beta-notice-text">
          Díky za připojení do bety, veškeré dotazy, nebo feedback piš mně přímo do PM v aplikaci, nebo na
          náš <a href={`mailto:${SUPPORT_EMAIL}`}>email</a> - Rob
        </span>
        <button type="button" className="beta-notice-close" onClick={hide} aria-label="Skrýt poděkování" title="Skrýt">×</button>
      </div>
  );
}

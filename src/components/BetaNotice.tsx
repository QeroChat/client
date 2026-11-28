import { useState } from 'react';
import { SUPPORT_EMAIL } from '../utils';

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
    try { localStorage.setItem(LS_KEY, '1'); } catch {}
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

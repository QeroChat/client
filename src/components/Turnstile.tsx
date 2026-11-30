import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

type TurnstileApi = {
  render(el: HTMLElement, opts: Record<string, unknown>): string;
  reset(id?: string): void;
  remove(id?: string): void;
};

declare global {
  interface Window { turnstile?: TurnstileApi }
}

const SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();
export const CAPTCHA_MISSING = 'Počkej, než se dokončí ověření, že nejsi robot.';

let loader: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (!loader) {
    loader = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = SCRIPT_SRC;
      s.async = true;
      s.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error('turnstile')));
      s.onerror = () => {
        loader = null;
        s.remove();
        reject(new Error('turnstile'));
      };
      document.head.appendChild(s);
    });
  }
  return loader;
}

export type TurnstileHandle = { reset(): void };

type Props = {
  action: string;
  onToken(token: string): void;
  theme?: 'light' | 'dark' | 'auto';
};

const Turnstile = forwardRef<TurnstileHandle, Props>(function Turnstile({ action, onToken, theme = 'auto' }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const tokenCb = useRef(onToken);
  tokenCb.current = onToken;
  const [failed, setFailed] = useState(false);

  useImperativeHandle(ref, () => ({
    reset() {
      tokenCb.current('');
      if (widgetId.current && window.turnstile) window.turnstile.reset(widgetId.current);
    },
  }), []);

  useEffect(() => {
    if (!TURNSTILE_SITE_KEY) return;
    let cancelled = false;
    setFailed(false);
    loadTurnstile()
      .then(ts => {
        if (cancelled || !box.current) return;
        widgetId.current = ts.render(box.current, {
          sitekey: TURNSTILE_SITE_KEY,
          action,
          theme,
          size: 'flexible',
          'refresh-expired': 'auto',
          callback: (t: string) => tokenCb.current(t),
          'expired-callback': () => tokenCb.current(''),
          'error-callback': () => tokenCb.current(''),
        });
      })
      .catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      tokenCb.current('');
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
  }, [action, theme]);

  if (!TURNSTILE_SITE_KEY) return null;

  return (
    <div className="captcha-box">
      <div ref={box} />
      {failed && (
        <p className="captcha-fail">
          Nepodařilo se načíst ověření, že nejsi robot. Zkontroluj připojení nebo vypni blokovač reklam a obnov stránku.
        </p>
      )}
    </div>
  );
});

export default Turnstile;

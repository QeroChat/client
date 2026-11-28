import type { Status, Contact } from './types';

export const LS_SESSION = 'chatapp.session';
export const LS_USER = 'chatapp.user';
export const LS_TOKEN = 'chatapp.token';
export const LS_THEME = 'chatapp.theme';

/* Logy jen ve vývoji – v produkci nevypisujeme obsah zpráv ani e-maily */
export const dlog = (...args: unknown[]) => {
  if (import.meta.env.DEV) console.log(...args);
};

/* Hosty, odkud smíme načítat obrázky (např. "minio.qero.chat") */
const EXTRA_IMG_HOSTS: string[] = String(import.meta.env.VITE_IMG_HOSTS ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

/*
 * Vrátí bezpečnou URL obrázku nebo null.
 * Povoleno: vlastní origin (relativní cesty) a https hosty z VITE_IMG_HOSTS.
 * Zakázáno: data:, javascript:, cizí domény → nezvedáme IP ani tracking.
 */
export const safeImageUrl = (url: string | null | undefined): string | null => {
  if (!url) return null;
  // Jen absolutní http(s) URL nebo cesta začínající jedním lomítkem
  if (!/^(https?:\/\/|\/(?!\/))/i.test(url)) return null;
  let u: URL;
  try {
    u = new URL(url, window.location.origin);
  } catch {
    return null;
  }
  if (u.origin === window.location.origin) return u.href;
  const httpOk = u.protocol === 'https:' || (import.meta.env.DEV && u.protocol === 'http:');
  if (httpOk && EXTRA_IMG_HOSTS.includes(u.host)) return u.href;
  return null;
};

export const initials = (n: string) =>
    n.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase();

/* UPPERCASE klíče = sedí s backend enumem UserState */
export const STATUS_CS: Record<Status, string> = {
  ONLINE: 'Online',
  AWAY: 'Pryč',
  BUSY: 'Nerušit',
  OFFLINE: 'Offline',
};

/* fallback normalizace – kdyby backend vrátil lowercase nebo null */
export const normalizeStatus = (s: unknown): Status => {
  const upper = String(s || '').toUpperCase();
  if (upper === 'ONLINE' || upper === 'AWAY' || upper === 'BUSY' || upper === 'OFFLINE') {
    return upper as Status;
  }
  return 'OFFLINE';
};

/* Pokud je uživatel zablokovaný (buď já jeho, nebo on mě),
   zobrazujeme ho jako OFFLINE pro bezpečnost */
export const visibleStatus = (c: Contact): Status => {
  // Online stav vidí jen přátelé: blokace i odebrání z přátel ho skryje
  if (c.blocked || c.blockedMe || c.removed || c.removedMe) return 'OFFLINE';
  return c.status;
};

/* ISO datetime → "11. 8. 2026" (pro memberSince) */
export const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString('cs-CZ', { day: 'numeric', month: 'numeric', year: 'numeric' });

export const fmtTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('cs-CZ', { hour: '2-digit', minute: '2-digit' });

export const fmtDay = (iso: string) => {
  const d = new Date(iso);
  const today = new Date();
  const yest = new Date(); yest.setDate(today.getDate() - 1);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return 'Dnes';
  if (same(d, yest)) return 'Včera';
  return d.toLocaleDateString('cs-CZ');
};

export function toast(msg: string) {
  window.dispatchEvent(new CustomEvent<string>('app-toast', { detail: msg }));
}

export const fmtBadge = (n: number) => (n > 99 ? '99+' : String(n));

/* Ikona chatu: buď emoji (krátký text bez URL), nebo bezpečná URL obrázku */
export const isValidChatIcon = (icon: string): boolean => {
  if (/^https?:\/\//i.test(icon) || /^data:/i.test(icon)) return safeImageUrl(icon) !== null;
  return Array.from(icon).length <= 8;
};

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

/* Podmínky a GDPR jsou na landing page – musí být dostupné i z aplikace (čl. 12 GDPR) */
export const TERMS_URL = 'https://qero.chat/conditions';
export const PRIVACY_URL = 'https://qero.chat/conditions#gdpr';
export const SUPPORT_EMAIL = 'support@qero.chat';

/* Délky polí – musí sedět s @Size na backendu */
export const NAME_MIN = 3;
export const NAME_MAX = 20;
export const STATUS_TEXT_MAX = 100;
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 50;

/* Společná kontrola nového hesla (reset, pozvánka, změna v nastavení) */
export const passwordError = (pass: string, again: string): string | null => {
  if (pass.length < PASSWORD_MIN) return `Heslo musí mít aspoň ${PASSWORD_MIN} znaků.`;
  if (pass.length > PASSWORD_MAX) return `Heslo může mít nejvýš ${PASSWORD_MAX} znaků.`;
  // Emoji ne: na jiném zařízení/klávesnici se nemusí napsat stejně (stejné pravidlo hlídá backend)
  if (/\p{Extended_Pictographic}/u.test(pass)) return 'Emoji v hesle nepoužívej, na jiném zařízení by se nemusely napsat stejně.';
  // BCrypt na serveru zpracuje max. 72 bajtů – diakritika (2 B) a emoji (4 B) zabírají víc než písmeno
  if (new TextEncoder().encode(pass).length > 72) return 'Heslo je moc dlouhé. Diakritika a emoji zabírají víc místa, zkus kratší.';
  if (pass !== again) return 'Hesla se neshodují.';
  return null;
};

export const nameError = (name: string): string | null => {
  const n = name.trim();
  if (n.length < NAME_MIN || n.length > NAME_MAX) return `Jméno musí mít ${NAME_MIN}–${NAME_MAX} znaků.`;
  return null;
};
export const ALLOWED_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

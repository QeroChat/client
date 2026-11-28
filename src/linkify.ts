export type TextPart =
  | { type: 'text'; value: string }
  | { type: 'link'; href: string; label: string };

const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const TRAILING_PUNCT = /[.,!?;:'"…]+$/;
const MAX_LABEL = 60;

function trimUrl(raw: string): string {
  let url = raw;
  for (;;) {
    const before = url;
    url = url.replace(TRAILING_PUNCT, '');
    for (const [open, close] of [['(', ')'], ['[', ']']] as const) {
      if (url.endsWith(close) && count(url, open) < count(url, close)) url = url.slice(0, -1);
    }
    if (url === before) return url;
  }
}

const count = (s: string, ch: string) => s.split(ch).length - 1;

export function toSafeUrl(raw: string): URL | null {
  try {
    const u = new URL(/^www\./i.test(raw) ? 'https://' + raw : raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.hostname.includes('.')) return null;
    return u;
  } catch {
    return null;
  }
}

function shorten(s: string): string {
  if (s.length <= MAX_LABEL) return s;
  return s.slice(0, MAX_LABEL - 15) + '…' + s.slice(-12);
}

export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(URL_RE)) {
    const start = m.index ?? 0;
    const raw = trimUrl(m[0]);
    const url = toSafeUrl(raw);
    if (!url) continue;
    if (start > last) parts.push({ type: 'text', value: text.slice(last, start) });
    parts.push({ type: 'link', href: url.href, label: shorten(raw) });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}

export const isOwnHost = (host: string) => host === 'qero.chat' || host.endsWith('.qero.chat');

export type Route =
  | { kind: 'login' }
  | { kind: 'register' }
  | { kind: 'home' }
  | { kind: 'settings' }
  | { kind: 'chat'; chatId: string };

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

export function parseRoute(pathname = window.location.pathname): Route {
  const parts = pathname.split('/').filter(Boolean).map(decode);
  if (parts[0] === 'login') return { kind: 'login' };
  if (parts[0] === 'register') return { kind: 'register' };
  if (parts[0] !== 'me' || parts.length === 1) return { kind: 'home' };
  if (parts[1] === 'settings') return { kind: 'settings' };
  return { kind: 'chat', chatId: parts[1] };
}

export function routePath(chatId: string | null): string {
  return chatId ? '/me/' + encodeURIComponent(chatId) : '/me';
}

export function navigate(path: string, replace = false) {
  if (window.location.pathname === path) return;
  const url = path + window.location.hash;
  if (replace) window.history.replaceState(null, '', url);
  else window.history.pushState(null, '', url);
}

export type AuthLinkKind = 'invite' | 'reset' | 'confirm-email';

export interface AuthLink {
  kind: AuthLinkKind;
  token: string;
}

function readAuthLink(): AuthLink | null {
  const params = new URLSearchParams(window.location.search);
  const kinds: AuthLinkKind[] = ['invite', 'reset', 'confirm-email'];
  const kind = kinds.find(k => params.get(k));
  if (!kind) return null;
  const token = params.get(kind) ?? '';
  window.history.replaceState(null, '', window.location.pathname + window.location.hash);
  return { kind, token };
}

let current: AuthLink | null = readAuthLink();

export const getAuthLink = (): AuthLink | null => current;

export const consumeAuthLink = (): void => {
  current = null;
};

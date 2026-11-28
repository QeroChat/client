/*
 * Odkazy z e-mailů: ?invite=TOKEN (pozvánka do bety), ?reset=TOKEN (obnova hesla),
 * ?confirm-email=TOKEN (potvrzení nového e-mailu).
 *
 * Token přečteme jednou při načtení modulu a hned ho smažeme z adresního řádku,
 * ať nezůstane v historii prohlížeče, na screenshotu ani v záložkách.
 */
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

/** Odkaz z e-mailu, dokud není vyřízený. */
export const getAuthLink = (): AuthLink | null => current;

/**
 * Odkaz je vyřízený (pozvánka přijatá, heslo změněné, e-mail potvrzený, nebo se uživatel přihlásil jinak).
 * Bez toho by si ho modul pamatoval až do obnovení stránky a po odhlášení by se znovu
 * ukázal formulář pozvánky / resetu s už použitým tokenem.
 */
export const consumeAuthLink = (): void => {
  current = null;
};

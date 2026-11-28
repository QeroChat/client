import { useState, useEffect, type FormEvent } from 'react';
import { api } from '../api';
import { consumeAuthLink, getAuthLink } from '../authLink';
import {
  NAME_MAX, PASSWORD_MAX, PASSWORD_MIN, PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL, nameError, passwordError, toast,
} from '../utils';
import type { User } from '../types';

// Zrušena možnost 'register' z typů formuláře
type Form = 'login' | 'forgot' | 'reset' | 'invite';

/* Potvrzení e-mailu spustit jen jednou (StrictMode v devu volá efekty dvakrát) */
let confirmStarted = false;

const IcoPerson = () => (
    <svg className="inp-ico" viewBox="0 0 24 24"><path d="M12 12a4 4 0 1 0-4-4 4 4 0 0 0 4 4zm0 2c-4.4 0-8 2.2-8 5v1h16v-1c0-2.8-3.6-5-8-5z" /></svg>
);
const IcoMail = () => (
    <svg className="inp-ico" viewBox="0 0 24 24"><path d="M20 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 4-8 5-8-5V6l8 5 8-5z" /></svg>
);
const IcoLock = () => (
    <svg className="inp-ico" viewBox="0 0 24 24"><path d="M17 9V7a5 5 0 0 0-10 0v2H5v13h14V9zm-8 0V7a3 3 0 0 1 6 0v2z" /></svg>
);
const IcoEye = ({ off }: { off: boolean }) => (
    <svg viewBox="0 0 24 24">
      <path d="M12 5C5 5 2 12 2 12s3 7 10 7 10-7 10-7-3-7-10-7zm0 11a4 4 0 1 1 0-8 4 4 0 0 1 0 8z" />
      {off && <path d="M3 3l18 18" stroke="currentColor" strokeWidth="2" fill="none" />}
    </svg>
);

export default function AuthScreen({ onAuthed }: { onAuthed: (u: User, t: string, remember: boolean) => void }) {
  /* odkaz z e-mailu (?reset=TOKEN / ?invite=TOKEN) → rovnou příslušný formulář.
     Token už je z adresy smazaný (authLink.ts), držíme ho jen v paměti. */
  const [link] = useState(getAuthLink);
  const [form, setForm] = useState<Form>(() =>
      link?.kind === 'reset' ? 'reset' : link?.kind === 'invite' ? 'invite' : 'login'
  );
  const resetToken = link?.kind === 'reset' ? link.token : '';
  const inviteToken = link?.kind === 'invite' ? link.token : '';

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  const [remember, setRemember] = useState(false); // výchozí vypnuto – volba musí být aktivní souhlas

  /* --- REGISTRACE ZAKOMENTOVÁNA PRO BETHU --- */
  /*
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPass, setRegPass] = useState('');
  const [regPass2, setRegPass2] = useState('');
  const [regErr, setRegErr] = useState('');
  const [showReg, setShowReg] = useState(false);
  */

  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotErr, setForgotErr] = useState('');

  const [resetPass, setResetPass] = useState('');
  const [resetPass2, setResetPass2] = useState('');
  const [resetErr, setResetErr] = useState('');
  const [showReset, setShowReset] = useState(false);

  const [inviteName, setInviteName] = useState('');
  const [invitePass, setInvitePass] = useState('');
  const [invitePass2, setInvitePass2] = useState('');
  const [inviteErr, setInviteErr] = useState('');
  const [showInvite, setShowInvite] = useState(false);
  const [inviteRemember, setInviteRemember] = useState(false);
  const [busy, setBusy] = useState(false);

  // --- AUTOMATICKÉ POTVRZENÍ E-MAILU Z URL (?confirm-email=TOKEN) ---
  useEffect(() => {
    if (link?.kind !== 'confirm-email' || confirmStarted) return;
    confirmStarted = true;
    consumeAuthLink();
    api.confirmEmail(link.token)
        .then(() => toast('E-mail byl úspěšně ověřen ✔ Nyní se můžeš přihlásit.'))
        .catch((err: unknown) => {
          setLoginErr(err instanceof Error ? err.message : 'Ověření e-mailu selhalo.');
        });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const errText = (e: unknown, fallback: string) =>
      e instanceof Error ? e.message : fallback;

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault(); setLoginErr('');
    if (!loginEmail || !loginPass) { setLoginErr('Vyplň e-mail i heslo.'); return; }
    try {
      const res = await api.login(loginEmail, loginPass);
      consumeAuthLink(); // přihlásil se jinak → odkaz z e-mailu už po odhlášení nenabízet
      onAuthed(res.user, res.token, remember);
    } catch (err) {
      setLoginErr(errText(err, 'Přihlášení selhalo.'));
    }
  };

  /* --- REGISTRAČNÍ FUNKCE ZAKOMENTOVÁNA --- */
  /*
  const submitRegister = async (e: FormEvent) => {
    e.preventDefault(); setRegErr('');
    if (!regName || !regEmail) { setRegErr('Vyplň jméno i e-mail.'); return; }
    if (regPass.length < 6) { setRegErr('Heslo musí mít aspoň 6 znaků.'); return; }
    if (regPass !== regPass2) { setRegErr('Hesla se neshodují.'); return; }
    try {
      const res = await api.register(regName, regEmail, regPass);
      onAuthed(res.user, res.token, true);
      toast('Účet vytvořen 🎉');
    } catch (err) {
      setRegErr(errText(err, 'Registrace selhala.'));
    }
  };
  */

  const submitForgot = async (e: FormEvent) => {
    e.preventDefault(); setForgotErr('');
    if (!forgotEmail) { setForgotErr('Vyplň e-mail.'); return; }
    try {
      await api.forgotPassword(forgotEmail);
      toast('Pokud účet existuje, poslali jsme resetovací odkaz na ' + forgotEmail);
      setForm('login');
    } catch (err) {
      setForgotErr(errText(err, 'Odeslání selhalo.'));
    }
  };

  const submitReset = async (e: FormEvent) => {
    e.preventDefault(); setResetErr('');
    if (!resetToken) { setResetErr('Chybí reset token – použij odkaz z e-mailu.'); return; }
    const passErr = passwordError(resetPass, resetPass2);
    if (passErr) { setResetErr(passErr); return; }
    try {
      await api.resetPassword(resetToken, resetPass);
      consumeAuthLink();
      toast('Heslo změněno ✔ Přihlas se.');
      setForm('login');
    } catch (err) {
      setResetErr(errText(err, 'Reset hesla selhal.'));
    }
  };

  const submitInvite = async (e: FormEvent) => {
    e.preventDefault(); setInviteErr('');
    if (busy) return;
    if (!inviteToken) { setInviteErr('Chybí pozvánka – použij odkaz z e-mailu.'); return; }
    const err = nameError(inviteName) ?? passwordError(invitePass, invitePass2);
    if (err) { setInviteErr(err); return; }
    setBusy(true);
    try {
      const res = await api.acceptInvite(inviteToken, inviteName.trim(), invitePass);
      consumeAuthLink(); // pozvánka je použitá → po odhlášení už login, ne znovu pozvánka
      toast('Vítej v QeroChatu 🎉');
      onAuthed(res.user, res.token, inviteRemember);
    } catch (err) {
      setInviteErr(errText(err, 'Aktivace účtu selhala.'));
      setBusy(false);
    }
  };

  const eye = (shown: boolean, toggle: () => void) => (
      <button
          type="button"
          className="inp-eye"
          onClick={toggle}
          aria-label={shown ? 'Skrýt heslo' : 'Zobrazit heslo'}
          aria-pressed={shown}
      >
        <IcoEye off={!shown} />
      </button>
  );

  return (
      <div id="screen-auth" className="screen active">
        <div className="auth-card">

          <div className="auth-logo">
            <img src="/icon.png" alt="QeroChat Logo" />
          </div>

          <h1 className="auth-title">QeroChat</h1>
          <p className="auth-sub">
            {form === 'login' && 'Vítej zpět! Přihlas se ke svému účtu.'}
            {form === 'forgot' && 'Pošleme ti odkaz pro obnovu hesla.'}
            {form === 'reset' && 'Zadej nové heslo pro svůj účet.'}
            {form === 'invite' && 'Vítej v betě! Vyber si jméno a heslo a můžeš začít.'}
          </p>

          {form === 'invite' && (
              <form onSubmit={submitInvite} noValidate>
                <div className="inp-wrap">
                  <IcoPerson />
                  <input type="text" value={inviteName} maxLength={NAME_MAX} onChange={e => setInviteName(e.target.value)} placeholder="Jméno (3–20 znaků)" aria-label="Jméno" autoComplete="nickname" autoFocus />
                </div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input type={showInvite ? 'text' : 'password'} value={invitePass} maxLength={PASSWORD_MAX} onChange={e => setInvitePass(e.target.value)} placeholder={`Heslo (min. ${PASSWORD_MIN} znaků)`} aria-label="Heslo" autoComplete="new-password" />
                  {eye(showInvite, () => setShowInvite(s => !s))}
                </div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input type={showInvite ? 'text' : 'password'} value={invitePass2} maxLength={PASSWORD_MAX} onChange={e => setInvitePass2(e.target.value)} placeholder="Heslo znovu" aria-label="Heslo znovu" autoComplete="new-password" />
                </div>
                <p className="auth-hint">Heslo nepoužívej nikde jinde.</p>
                <div className="auth-row">
                  <label className="chk"><input type="checkbox" checked={inviteRemember} onChange={e => setInviteRemember(e.target.checked)} />Zapamatuj si mě</label>
                </div>
                <div className="form-err" role="alert">{inviteErr}</div>
                <button className="btn-gradient" type="submit" disabled={busy}>{busy ? 'Aktivuji účet…' : 'Vstoupit do QeroChatu'}</button>
                <p className="auth-hint">
                  Odkaz z pozvánky platí jen omezenou dobu. Pokud vypršel, napiš nám na{' '}
                  <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> a pošleme nový.
                </p>
                <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('login')}>Už mám účet – přihlásit se</button></p>
              </form>
          )}

          {form === 'login' && (
              <form onSubmit={submitLogin} noValidate>
                <div className="inp-wrap"><IcoPerson /><input type="email" value={loginEmail} onChange={e => setLoginEmail(e.target.value.trim())} placeholder="E-mail" aria-label="E-mail" autoComplete="username" /></div>
                <div className="inp-wrap"><IcoLock /><input type={showLogin ? 'text' : 'password'} value={loginPass} onChange={e => setLoginPass(e.target.value)} placeholder="Heslo" aria-label="Heslo" autoComplete="current-password" />{eye(showLogin, () => setShowLogin(s => !s))}</div>
                <div className="auth-row">
                  <label className="chk"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />Zapamatuj si mě</label>
                  <button type="button" className="link-btn" onClick={() => setForm('forgot')}>Zapomenuté heslo?</button>
                </div>
                <div className="form-err" role="alert">{loginErr}</div>
                <button className="btn-gradient" type="submit">Přihlásit se</button>
                {/* Odkaz na registraci byl odstraněn/zakomentován, protože v betě se uživatelé registrují přes webový waitlist */}
              </form>
          )}

          {/* --- REGISTRAČNÍ FORMULÁŘ ZAKOMENTOVÁN --- */}
          {/*
          {form === 'register' && (
              <form onSubmit={submitRegister} noValidate>
                <div className="inp-wrap"><IcoPerson /><input type="text" value={regName} onChange={e => setRegName(e.target.value.trim())} placeholder="Jméno" /></div>
                <div className="inp-wrap"><IcoMail /><input type="email" value={regEmail} onChange={e => setRegEmail(e.target.value.trim())} placeholder="E-mail" /></div>
                <div className="inp-wrap"><IcoLock /><input type={showReg ? 'text' : 'password'} value={regPass} onChange={e => setRegPass(e.target.value)} placeholder="Heslo (min. 6 znaků)" />{eye(showReg, () => setShowReg(s => !s))}</div>
                <div className="inp-wrap"><IcoLock /><input type={showReg ? 'text' : 'password'} value={regPass2} onChange={e => setRegPass2(e.target.value)} placeholder="Heslo znovu" />{eye(showReg, () => setShowReg(s => !s))}</div>
                <div className="form-err">{regErr}</div>
                <button className="btn-gradient" type="submit">Vytvořit účet</button>
                <p className="auth-switch">Už máš účet? <a onClick={() => setForm('login')}>Přihlas se</a></p>
              </form>
          )}
          */}

          {form === 'forgot' && (
              <form onSubmit={submitForgot} noValidate>
                <div className="inp-wrap"><IcoMail /><input type="email" value={forgotEmail} onChange={e => setForgotEmail(e.target.value.trim())} placeholder="E-mail" aria-label="E-mail" autoComplete="email" /></div>
                <div className="form-err" role="alert">{forgotErr}</div>
                <button className="btn-gradient" type="submit">Poslat resetovací odkaz</button>
                <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('login')}>Zpět na přihlášení</button></p>
              </form>
          )}

          {form === 'reset' && (
              <form onSubmit={submitReset} noValidate>
                <div className="inp-wrap">
                  <IcoLock />
                  <input type={showReset ? 'text' : 'password'} value={resetPass} maxLength={PASSWORD_MAX} onChange={e => setResetPass(e.target.value)} placeholder={`Nové heslo (min. ${PASSWORD_MIN} znaků)`} aria-label="Nové heslo" autoComplete="new-password" />
                  {eye(showReset, () => setShowReset(s => !s))}
                </div>
                <div className="inp-wrap"><IcoLock /><input type={showReset ? 'text' : 'password'} value={resetPass2} maxLength={PASSWORD_MAX} onChange={e => setResetPass2(e.target.value)} placeholder="Heslo znovu" aria-label="Nové heslo znovu" autoComplete="new-password" /></div>
                <div className="form-err" role="alert">{resetErr}</div>
                <button className="btn-gradient" type="submit">Nastavit nové heslo</button>
                <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('login')}>Zpět na přihlášení</button></p>
              </form>
          )}

          <p className="legal-links">
            <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">Podmínky používání</a>
            <span aria-hidden="true">·</span>
            <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Zpracování osobních údajů</a>
          </p>
        </div>
      </div>
  );
}
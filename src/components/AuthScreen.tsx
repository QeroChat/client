import { useState, useEffect, useRef, type FormEvent } from 'react';
import { api } from '../api';
import { consumeAuthLink, getAuthLink } from '../authLink';
import {
  NAME_MAX, PASSWORD_MAX, PASSWORD_MIN, PRIVACY_URL, SUPPORT_EMAIL, TERMS_URL, TERMS_VERSION, nameError, passwordError, toast,
} from '../utils';
import type { User } from '../types';
import Turnstile, { CAPTCHA_MISSING, TURNSTILE_SITE_KEY, type TurnstileHandle } from './Turnstile';

export type Form = 'login' | 'register' | 'forgot' | 'reset' | 'invite';

const AD_MODE = import.meta.env.VITE_AUTH_MODE === 'ad';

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

export default function AuthScreen({ onAuthed, initialForm = 'login', onFormChange }: {
  onAuthed: (u: User, t: string, remember: boolean) => void;
  initialForm?: 'login' | 'register';
  onFormChange?: (form: Form) => void;
}) {
  const [link] = useState(getAuthLink);
  const [form, setForm] = useState<Form>(() =>
      AD_MODE ? 'login' : link?.kind === 'reset' ? 'reset' : link?.kind === 'invite' ? 'invite' : link?.kind === 'register' ? 'register' : initialForm
  );

  useEffect(() => { onFormChange?.(form); }, [form, onFormChange]);
  const resetToken = link?.kind === 'reset' ? link.token : '';
  const inviteToken = link?.kind === 'invite' ? link.token : '';

  const [loginEmail, setLoginEmail] = useState('');
  const [loginPass, setLoginPass] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [showLogin, setShowLogin] = useState(false);
  const [remember, setRemember] = useState(false);

  const [loginCaptcha, setLoginCaptcha] = useState('');
  const [loginBusy, setLoginBusy] = useState(false);
  const loginCaptchaRef = useRef<TurnstileHandle>(null);

  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotErr, setForgotErr] = useState('');
  const [forgotCaptcha, setForgotCaptcha] = useState('');
  const forgotCaptchaRef = useRef<TurnstileHandle>(null);
  const captchaTheme = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';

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

  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPass, setRegPass] = useState('');
  const [regPass2, setRegPass2] = useState('');
  const [regTerms, setRegTerms] = useState(false);
  const [regAge, setRegAge] = useState(false);
  const [regNews, setRegNews] = useState(false);
  const [regRemember, setRegRemember] = useState(false);
  const [showReg, setShowReg] = useState(false);
  const [regErr, setRegErr] = useState('');
  const [regCaptcha, setRegCaptcha] = useState('');
  const regCaptchaRef = useRef<TurnstileHandle>(null);

  useEffect(() => {
    if (link?.kind !== 'confirm-email' || confirmStarted) return;
    confirmStarted = true;
    consumeAuthLink();
    api.confirmEmail(link.token)
        .then(() => toast('E-mail byl úspěšně ověřen ✔ Nyní se můžeš přihlásit.'))
        .catch((err: unknown) => {
          setLoginErr(err instanceof Error ? err.message : 'Ověření e-mailu selhalo.');
        });
  }, []);

  const errText = (e: unknown, fallback: string) =>
      e instanceof Error ? e.message : fallback;

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault(); setLoginErr('');
    if (loginBusy) return;
    if (AD_MODE) {
      if (!loginEmail || !loginPass) { setLoginErr('Vyplň uživatelské jméno i heslo.'); return; }
    } else {
      if (!loginEmail || !loginPass) { setLoginErr('Vyplň e-mail i heslo.'); return; }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(loginEmail.trim())) { setLoginErr('Pro přihlášení je potřeba zadat e-mail.'); return; }
    }
    if (TURNSTILE_SITE_KEY && !loginCaptcha) { setLoginErr(CAPTCHA_MISSING); return; }
    setLoginBusy(true);
    try {
      const res = AD_MODE
          ? await api.adLogin(loginEmail, loginPass, remember, loginCaptcha)
          : await api.login(loginEmail, loginPass, remember, loginCaptcha);
      consumeAuthLink();
      onAuthed(res.user, res.token, remember);
    } catch (err) {
      setLoginErr(errText(err, 'Přihlášení selhalo.'));
      loginCaptchaRef.current?.reset();
      setLoginBusy(false);
    }
  };

  const submitRegister = async (e: FormEvent) => {
    e.preventDefault(); setRegErr('');
    if (busy) return;
    const err = nameError(regName)
        ?? (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(regEmail.trim()) ? 'Zadej platný e-mail.' : null)
        ?? passwordError(regPass, regPass2)
        ?? (!regTerms ? 'Pro registraci musíš souhlasit s podmínkami používání.' : null)
        ?? (!regAge ? 'Pro registraci musíš mít alespoň 15 let (v SR 16 let), nebo souhlas zákonného zástupce.' : null);
    if (err) { setRegErr(err); return; }
    if (TURNSTILE_SITE_KEY && !regCaptcha) { setRegErr(CAPTCHA_MISSING); return; }
    setBusy(true);
    try {
      const res = await api.register({
        name: regName.trim(), email: regEmail, password: regPass,
        agreeTerms: regTerms, ageConfirmed: regAge, agreeNews: regNews, remember: regRemember,
        termsVersion: TERMS_VERSION, captchaToken: regCaptcha,
      });
      consumeAuthLink();
      toast('Vítej v QeroChatu 🎉');
      onAuthed(res.user, res.token, regRemember);
    } catch (err) {
      setRegErr(errText(err, 'Registrace selhala.'));
      regCaptchaRef.current?.reset();
      setBusy(false);
    }
  };

  const submitForgot = async (e: FormEvent) => {
    e.preventDefault(); setForgotErr('');
    if (!forgotEmail) { setForgotErr('Vyplň e-mail.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(forgotEmail.trim())) { setForgotErr('Zadej e-mail, který máš u účtu.'); return; }
    if (TURNSTILE_SITE_KEY && !forgotCaptcha) { setForgotErr(CAPTCHA_MISSING); return; }
    try {
      await api.forgotPassword(forgotEmail, forgotCaptcha);
      toast('Pokud účet existuje, poslali jsme resetovací odkaz na ' + forgotEmail);
      setForm('login');
    } catch (err) {
      setForgotErr(errText(err, 'Odeslání selhalo.'));
      forgotCaptchaRef.current?.reset();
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
      const res = await api.acceptInvite(inviteToken, inviteName.trim(), invitePass, inviteRemember);
      consumeAuthLink();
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
            {form === 'login' && (AD_MODE ? 'Testovací verze. Přihlas se účtem z Active Directory.' : 'Vítej zpět! Přihlas se ke svému účtu.')}
            {form === 'register' && 'Založ si účet a můžeš začít psát.'}
            {form === 'forgot' && 'Pošleme ti odkaz pro obnovu hesla.'}
            {form === 'reset' && 'Zadej nové heslo pro svůj účet.'}
            {form === 'invite' && 'Vítej v betě! Vyber si jméno a heslo a můžeš začít.'}
          </p>

          {form === 'invite' && (
              <form onSubmit={submitInvite} noValidate>
                <div className="inp-wrap">
                  <IcoPerson />
                  <input id="invite-name" name="nickname" type="text" value={inviteName} maxLength={NAME_MAX} onChange={e => setInviteName(e.target.value)} placeholder="Jméno (3–20 znaků)" aria-label="Jméno" autoComplete="nickname" autoFocus />
                </div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input id="invite-password" name="new-password" type={showInvite ? 'text' : 'password'} value={invitePass} maxLength={PASSWORD_MAX} onChange={e => setInvitePass(e.target.value)} placeholder={`Heslo (min. ${PASSWORD_MIN} znaků)`} aria-label="Heslo" autoComplete="new-password" />
                  {eye(showInvite, () => setShowInvite(s => !s))}
                </div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input id="invite-password-confirm" name="confirm-password" type={showInvite ? 'text' : 'password'} value={invitePass2} maxLength={PASSWORD_MAX} onChange={e => setInvitePass2(e.target.value)} placeholder="Heslo znovu" aria-label="Heslo znovu" autoComplete="new-password" />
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
                {AD_MODE
                    ? <div className="inp-wrap"><IcoPerson /><input id="login-username" name="username" type="text" value={loginEmail} onChange={e => setLoginEmail(e.target.value.trim())} placeholder="Uživatelské jméno" aria-label="Uživatelské jméno v Active Directory" autoComplete="username" autoCapitalize="none" spellCheck={false} /></div>
                    : <div className="inp-wrap"><IcoPerson /><input id="login-email" name="email" type="email" value={loginEmail} onChange={e => setLoginEmail(e.target.value.trim())} placeholder="E-mail" aria-label="E-mail" autoComplete="username" /></div>}
                <div className="inp-wrap"><IcoLock /><input id="login-password" name="password" type={showLogin ? 'text' : 'password'} value={loginPass} onChange={e => setLoginPass(e.target.value)} placeholder="Heslo" aria-label="Heslo" autoComplete="current-password" />{eye(showLogin, () => setShowLogin(s => !s))}</div>
                <div className="auth-row">
                  <label className="chk"><input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} />Zapamatuj si mě</label>
                  {!AD_MODE && <button type="button" className="link-btn" onClick={() => setForm('forgot')}>Zapomenuté heslo?</button>}
                </div>
                <Turnstile ref={loginCaptchaRef} action="login" theme={captchaTheme} onToken={setLoginCaptcha} />
                <div className="form-err" role="alert">{loginErr}</div>
                <button className="btn-gradient" type="submit" disabled={loginBusy || (Boolean(TURNSTILE_SITE_KEY) && !loginCaptcha)}>
                  {loginBusy ? 'Přihlašuji…' : TURNSTILE_SITE_KEY && !loginCaptcha ? 'Ověřuji, že nejsi robot…' : 'Přihlásit se'}
                </button>
                {!AD_MODE && <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('register')}>Nemáš účet? Zaregistruj se</button></p>}
              </form>
          )}

          {form === 'register' && (
              <form onSubmit={submitRegister} noValidate>
                <div className="inp-wrap">
                  <IcoPerson />
                  <input id="register-name" name="nickname" type="text" value={regName} maxLength={NAME_MAX} onChange={e => setRegName(e.target.value)} placeholder="Jméno (3–20 znaků)" aria-label="Jméno" autoComplete="nickname" autoFocus />
                </div>
                <div className="inp-wrap"><IcoMail /><input id="register-email" name="email" type="email" value={regEmail} onChange={e => setRegEmail(e.target.value.trim())} placeholder="E-mail" aria-label="E-mail" autoComplete="email" /></div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input id="register-password" name="new-password" type={showReg ? 'text' : 'password'} value={regPass} maxLength={PASSWORD_MAX} onChange={e => setRegPass(e.target.value)} placeholder={`Heslo (min. ${PASSWORD_MIN} znaků)`} aria-label="Heslo" autoComplete="new-password" />
                  {eye(showReg, () => setShowReg(s => !s))}
                </div>
                <div className="inp-wrap">
                  <IcoLock />
                  <input id="register-password-confirm" name="confirm-password" type={showReg ? 'text' : 'password'} value={regPass2} maxLength={PASSWORD_MAX} onChange={e => setRegPass2(e.target.value)} placeholder="Heslo znovu" aria-label="Heslo znovu" autoComplete="new-password" />
                </div>
                <p className="auth-hint">Heslo nepoužívej nikde jinde.</p>
                <div className="auth-consents">
                  <label className="chk"><input type="checkbox" checked={regTerms} onChange={e => setRegTerms(e.target.checked)} /><span>Souhlasím s <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">podmínkami používání</a> a beru na vědomí <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">zpracování osobních údajů</a></span></label>
                  <label className="chk"><input type="checkbox" checked={regAge} onChange={e => setRegAge(e.target.checked)} /><span>Je mi alespoň 15 let (v SR 16 let), nebo mám souhlas zákonného zástupce</span></label>
                  <label className="chk"><input type="checkbox" checked={regNews} onChange={e => setRegNews(e.target.checked)} /><span>Chci dostávat e-maily o novinkách a vývoji (nepovinné)</span></label>
                  <label className="chk"><input type="checkbox" checked={regRemember} onChange={e => setRegRemember(e.target.checked)} /><span>Zapamatuj si mě</span></label>
                </div>
                <Turnstile ref={regCaptchaRef} action="register" theme={captchaTheme} onToken={setRegCaptcha} />
                <div className="form-err" role="alert">{regErr}</div>
                <button className="btn-gradient" type="submit" disabled={busy || (Boolean(TURNSTILE_SITE_KEY) && !regCaptcha)}>
                  {busy ? 'Zakládám účet…' : TURNSTILE_SITE_KEY && !regCaptcha ? 'Ověřuji, že nejsi robot…' : 'Vytvořit účet'}
                </button>
                <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('login')}>Už mám účet – přihlásit se</button></p>
              </form>
          )}

          {form === 'forgot' && (
              <form onSubmit={submitForgot} noValidate>
                <div className="inp-wrap"><IcoMail /><input id="forgot-email" name="email" type="email" value={forgotEmail} onChange={e => setForgotEmail(e.target.value.trim())} placeholder="E-mail" aria-label="E-mail" autoComplete="email" /></div>
                <Turnstile ref={forgotCaptchaRef} action="forgot_password" theme={captchaTheme} onToken={setForgotCaptcha} />
                <div className="form-err" role="alert">{forgotErr}</div>
                <button className="btn-gradient" type="submit" disabled={Boolean(TURNSTILE_SITE_KEY) && !forgotCaptcha}>
                  {TURNSTILE_SITE_KEY && !forgotCaptcha ? 'Ověřuji, že nejsi robot…' : 'Poslat resetovací odkaz'}
                </button>
                <p className="auth-switch"><button type="button" className="link-btn" onClick={() => setForm('login')}>Zpět na přihlášení</button></p>
              </form>
          )}

          {form === 'reset' && (
              <form onSubmit={submitReset} noValidate>
                <div className="inp-wrap">
                  <IcoLock />
                  <input id="reset-password" name="new-password" type={showReset ? 'text' : 'password'} value={resetPass} maxLength={PASSWORD_MAX} onChange={e => setResetPass(e.target.value)} placeholder={`Nové heslo (min. ${PASSWORD_MIN} znaků)`} aria-label="Nové heslo" autoComplete="new-password" />
                  {eye(showReset, () => setShowReset(s => !s))}
                </div>
                <div className="inp-wrap"><IcoLock /><input id="reset-password-confirm" name="confirm-password" type={showReset ? 'text' : 'password'} value={resetPass2} maxLength={PASSWORD_MAX} onChange={e => setResetPass2(e.target.value)} placeholder="Heslo znovu" aria-label="Nové heslo znovu" autoComplete="new-password" /></div>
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
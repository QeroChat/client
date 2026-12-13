import { useEffect, useState, type ChangeEvent, type FormEvent, useRef } from 'react';
import ReactCrop, { type Crop, centerCrop, makeAspectCrop } from 'react-image-crop';
import 'react-image-crop/dist/ReactCrop.css';

import type { Contact, FriendRequest, Requests, SessionInfo, Status, Theme, User } from '../types';
import { DEVICE_ICON, parseUserAgent } from '../device';
import { api, uploadFile } from '../api';
import {
  NAME_MAX, PASSWORD_MAX, PRIVACY_URL, STATUS_TEXT_MAX, STATUS_CS, SUPPORT_EMAIL, TERMS_URL,
  fmtDate, fmtTime, nameError, passwordError, safeImageUrl, toast,
} from '../utils';
import {
  AVATAR_MAX, AVATAR_MIN, BANNER_ASPECT, BANNER_MAX_W, BANNER_MIN_W, clamp, renderJpeg, sourceFileError,
} from '../image';

type CropKind = 'PROFILE_PICTURE' | 'BANNER';
const CROP_ASPECT: Record<CropKind, number> = { PROFILE_PICTURE: 1, BANNER: BANNER_ASPECT };
import Avatar from './Avatar';
import { resetTour } from './Tour';
import { useDialog } from '../hooks/useDialog';

interface Props {
  user: User;
  requests: Requests;
  contacts: Contact[];
  theme: Theme;
  onBack: () => void;
  onLogout: () => void;
  onSave: (patch: Partial<User>) => Promise<void>;
  onAvatar: (url: string) => void;
  onBanner: (url: string) => void;
  onRespond: (r: FriendRequest, accept: boolean) => void;
  onCancel: (r: FriendRequest) => void;
  onUnblock: (id: string) => void;
  onAddFriend: (code: string) => Promise<void>;
  onRegenerateFriendCode: () => Promise<void>;
  onRemoveImage: (kind: 'avatar' | 'banner') => Promise<void>;
  onThemeChange: (t: Theme) => void;
  onTokenRefresh: (token: string) => void;
}

const SNAP_PCT = 2;
const CENTER_EPS = 0.05;

function cropCentering(c: Crop | undefined) {
  if (!c || c.unit !== '%') return { x: false, y: false };
  return {
    x: Math.abs(c.x + c.width / 2 - 50) < CENTER_EPS,
    y: Math.abs(c.y + c.height / 2 - 50) < CENTER_EPS,
  };
}

function snapToCenter(next: Crop, prev: Crop | undefined): Crop {
  const moving = prev?.unit === '%'
      && Math.abs(prev.width - next.width) < 0.01 && Math.abs(prev.height - next.height) < 0.01;
  if (!moving) return next;
  const out = { ...next };
  if (Math.abs(out.x + out.width / 2 - 50) < SNAP_PCT) out.x = 50 - out.width / 2;
  if (Math.abs(out.y + out.height / 2 - 50) < SNAP_PCT) out.y = 50 - out.height / 2;
  return out;
}

function centerAspectCrop(mediaWidth: number, mediaHeight: number, aspect: number) {
  return centerCrop(
      makeAspectCrop({ unit: '%', width: 90 }, aspect, mediaWidth, mediaHeight),
      mediaWidth,
      mediaHeight
  );
}

export default function SettingsScreen(p: Props) {
  const [name, setName] = useState(p.user.name);
  const [status, setStatus] = useState<Status>(p.user.status);
  const [statusText, setStatusText] = useState(p.user.statusText);
  const [oldP, setOldP] = useState('');
  const [newP, setNewP] = useState('');
  const [newP2, setNewP2] = useState('');
  const [passErr, setPassErr] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [emailPass, setEmailPass] = useState('');
  const [emailErr, setEmailErr] = useState('');
  const [inLimit, setInLimit] = useState(10);
  const [outLimit, setOutLimit] = useState(10);
  const [profileErr, setProfileErr] = useState('');
  const [addCode, setAddCode] = useState('');
  const [codeBusy, setCodeBusy] = useState(false);
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [sessionsHidden, setSessionsHidden] = useState(false);
  const [sessionBusy, setSessionBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    api.getSessions()
        .then(list => { if (!cancelled) setSessions(list); })
        .catch((err: unknown) => {
          if (cancelled) return;
          if ((err as { status?: number }).status === 404) setSessionsHidden(true);
          else setSessions([]);
        });
    return () => { cancelled = true; };
  }, []);

  const deviceLabel = (s: SessionInfo) => {
    const d = parseUserAgent(s.userAgent);
    return d.browser + ' · ' + d.os;
  };

  const revokeSession = (s: SessionInfo) => {
    if (!window.confirm(`Odhlásit zařízení ${deviceLabel(s)}?`)) return;
    setSessionBusy(true);
    api.revokeSession(s.id)
        .then(() => {
          setSessions(list => (list ?? []).filter(x => x.id !== s.id));
          toast('Zařízení odhlášeno ✔');
        })
        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Zařízení se nepodařilo odhlásit.'))
        .finally(() => setSessionBusy(false));
  };

  const revokeOtherSessions = () => {
    if (!window.confirm('Odhlásit všechna ostatní zařízení? Na nich se budeš muset přihlásit znovu.')) return;
    setSessionBusy(true);
    api.revokeOtherSessions()
        .then(() => {
          setSessions(list => (list ?? []).filter(x => x.current));
          toast('Ostatní zařízení odhlášena ✔');
        })
        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Zařízení se nepodařilo odhlásit.'))
        .finally(() => setSessionBusy(false));
  };

  const sortedSessions = [...(sessions ?? [])].sort((a, b) =>
      Number(b.current) - Number(a.current) || Date.parse(b.lastUsedAt) - Date.parse(a.lastUsedAt));
  const [addErr, setAddErr] = useState('');
  const blocked = p.contacts.filter(c => c.blocked);
  const bannerSrc = safeImageUrl(p.user.banner);
  const [deleteErr, setDeleteErr] = useState('');

  const [cropModalSrc, setCropModalSrc] = useState<string | null>(null);
  const [cropKind, setCropKind] = useState<CropKind>('PROFILE_PICTURE');
  const [crop, setCrop] = useState<Crop>();
  const [uploading, setUploading] = useState(false);

  const imgRef = useRef<HTMLImageElement | null>(null);
  const cropDialogRef = useRef<HTMLDivElement>(null);
  useDialog(cropDialogRef, Boolean(cropModalSrc), () => setCropModalSrc(null));

  const handleDeleteAccount = () => {
    if (!window.confirm(
        'Opravdu chceš smazat svůj účet? Tato akce je nevratná.\n\n' +
        'Profil, kontakty a žádosti smažeme. Zprávy ve společných chatech zůstanou ostatním, ' +
        'ale už u nich nebude tvoje jméno a místo toho uvidí „Smazaný uživatel“.'
    )) {
      return;
    }
    setDeleteErr('');
    api.deleteAccount()
        .then(() => {
          toast('Účet byl úspěšně smazán');
          p.onLogout();
        })
        .catch((err: unknown) => {
          setDeleteErr(err instanceof Error ? err.message : 'Smazání účtu selhalo.');
        });
  };

  const save = async () => {
    setProfileErr('');
    const nErr = nameError(name);
    if (nErr) { setProfileErr(nErr); return; }
    try {
      await p.onSave({
        name: name.trim(),
        status,
        statusText: (statusText ?? '').trim(),
        avatar: p.user.avatar,
        banner: p.user.banner,
      });
    } catch (err: unknown) {
      setProfileErr(err instanceof Error ? err.message : 'Uložení profilu selhalo.');
    }
  };

  const savePass = () => {
    setPassErr('');
    if (!oldP) { setPassErr('Zadej aktuální heslo.'); return; }
    const err = passwordError(newP, newP2);
    if (err) { setPassErr(err); return; }
    api.changePassword(oldP, newP)
        .then(res => {
          setOldP(''); setNewP(''); setNewP2('');
          if (res?.token) p.onTokenRefresh(res.token);
          toast('Heslo změněno ✔ Ostatní zařízení se budou muset přihlásit znovu.');
        })
        .catch((err: unknown) => {
          setPassErr(err instanceof Error ? err.message : 'Změna hesla selhala.');
        });
  };

  const changeEmail = () => {
    setEmailErr('');
    if (!newEmail.trim()) { setEmailErr('Zadej nový e-mail.'); return; }
    if (!emailPass) { setEmailErr('Pro změnu e-mailu zadej aktuální heslo.'); return; }
    api.changeEmail(newEmail.trim(), emailPass)
        .then(() => {
          toast('Potvrzovací e-mail byl odeslán na ' + newEmail + '. Nyní se přihlas znovu.');
          p.onLogout();
        })
        .catch((err: unknown) => {
          const msg = err instanceof Error ? err.message : 'Změna e-mailu selhala.';
          setEmailErr(msg);
        });
  };

  useEffect(() => () => { if (cropModalSrc) URL.revokeObjectURL(cropModalSrc); }, [cropModalSrc]);

  const handleUpload = (file: File, fileType: CropKind) => {
    const err = sourceFileError(file);
    if (err) { toast(err); return; }
    setCrop(undefined);
    setCropKind(fileType);
    setCropModalSrc(URL.createObjectURL(file));
  };

  const executeUpload = (file: File, fileType: CropKind) => {
    setUploading(true);
    void uploadFile(file, fileType)
        .then(url => p.onSave({
          name: name.trim(),
          status,
          statusText: (statusText ?? '').trim(),
          avatar: fileType === 'PROFILE_PICTURE' ? url : p.user.avatar,
          banner: fileType === 'BANNER' ? url : p.user.banner,
        }))
        .then(() => setCropModalSrc(null))
        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Nahrání selhalo 🚫'))
        .finally(() => setUploading(false));
  };

  const onImageLoad = (e: React.SyntheticEvent<HTMLImageElement>) => {
    const { width, height } = e.currentTarget;
    setCrop(centerAspectCrop(width, height, CROP_ASPECT[cropKind]));
  };

  const centered = cropCentering(crop);

  const handleCropConfirm = () => {
    const image = imgRef.current;
    if (!image || !crop) return;

    const scaleX = image.naturalWidth / image.width;
    const scaleY = image.naturalHeight / image.height;

    const pct = crop.unit === '%';
    const cropX = pct ? (crop.x / 100) * image.naturalWidth : crop.x * scaleX;
    const cropY = pct ? (crop.y / 100) * image.naturalHeight : crop.y * scaleY;
    const cropW = pct ? (crop.width / 100) * image.naturalWidth : crop.width * scaleX;
    const cropH = pct ? (crop.height / 100) * image.naturalHeight : crop.height * scaleY;
    if (cropW <= 0 || cropH <= 0 || uploading) return;

    let outW: number, outH: number;
    if (cropKind === 'PROFILE_PICTURE') {
      outW = outH = Math.round(clamp(Math.min(cropW, cropH), AVATAR_MIN, AVATAR_MAX));
    } else {
      outW = Math.round(clamp(cropW, BANNER_MIN_W, BANNER_MAX_W));
      outH = Math.round(outW / BANNER_ASPECT);
    }

    renderJpeg(image, cropX, cropY, cropW, cropH, outW, outH)
        .then(file => executeUpload(file, cropKind))
        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Obrázek se nepodařilo připravit.'));
  };

  const submitAdd = (e: FormEvent) => {
    e.preventDefault();
    setAddErr('');
    const n = addCode.trim();
    if (!n) { setAddErr('Vyplň kód přítele.'); return; }
    p.onAddFriend(n)
        .then(() => setAddCode(''))
        .catch((err: unknown) => {
          setAddErr(err instanceof Error ? err.message : 'Odeslání žádosti selhalo.');
        });
  };

  const copyFriendCode = () => {
    if (!p.user.friendCode) return;
    navigator.clipboard.writeText(p.user.friendCode)
        .then(() => toast('Kód zkopírován ✔'))
        .catch(() => toast('Kopírování se nepovedlo, opiš si ho ručně.'));
  };

  const regenerateFriendCode = () => {
    if (!window.confirm('Vygenerovat nový kód? Starý přestane fungovat a kdo ho má, už ti přes něj žádost nepošle.')) return;
    setCodeBusy(true);
    p.onRegenerateFriendCode()
        .catch((err: unknown) => toast(err instanceof Error ? err.message : 'Nový kód se nepodařilo vygenerovat.'))
        .finally(() => setCodeBusy(false));
  };

  return (
      <div id="screen-settings" className="screen active">
        <header className="top-bar">
          <button className="btn small" onClick={p.onBack}>← Zpět</button>
          <h2>Nastavení</h2>
          <button className="btn small danger" onClick={p.onLogout}>Odhlásit se</button>
        </header>

        <div className="settings-scroll">
          <section className="card">
            <h3>Vzhled</h3>
            <label>Režim
              <select value={p.theme} onChange={e => p.onThemeChange(e.target.value as Theme)}>
                <option value="dark">Tmavý</option>
                <option value="light">Světlý</option>
              </select>
            </label>
          </section>

          <section className="card">
            <h3>Nápověda</h3>
            <p className="legal-text">Ztratil ses? Průvodce ti znovu ukáže, kde co najdeš.</p>
            <button type="button" className="btn small" onClick={() => { resetTour(); p.onBack(); }}>
              Znovu ukázat návod
            </button>
          </section>

          <section className="card">
            <h3>Profil</h3>
            <div className="profile-row">
              <Avatar user={p.user} cls="av-lg" />
              <div>
                {p.user.badges && p.user.badges.length > 0 && (
                    <div className="pp-badges" style={{ marginBottom: '8px' }}>
                      {p.user.badges.map((b, i) => (
                          <span key={i} className="pp-badge-wrap" data-title={b.title}>
                        {safeImageUrl(b.icon) ? (
                            <img className="pp-badge-img" src={safeImageUrl(b.icon)!} alt={b.title} referrerPolicy="no-referrer" />
                        ) : /^(https?:|data:|\/)/i.test(b.icon) ? null : (
                            <span className="pp-badge">{b.icon}</span>
                        )}
                      </span>
                      ))}
                    </div>
                )}

                <div className="my-statustext" style={{ marginBottom: '8px' }}>
                  {STATUS_CS[status]}{statusText ? ' · ' + statusText : ''}
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <label className="btn small" style={{ margin: 0, cursor: 'pointer' }}>
                    Změnit profilovku
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleUpload(f, 'PROFILE_PICTURE');
                    }} />
                  </label>
                  <label className="btn small" style={{ margin: 0, cursor: 'pointer' }}>
                    Změnit banner
                    <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e: ChangeEvent<HTMLInputElement>) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handleUpload(f, 'BANNER');
                    }} />
                  </label>
                  {p.user.avatar && (
                      <button type="button" className="btn small" onClick={() => {
                        if (window.confirm('Odebrat profilovku? Zobrazí se výchozí.')) void p.onRemoveImage('avatar');
                      }}>Odebrat profilovku</button>
                  )}
                  {p.user.banner && (
                      <button type="button" className="btn small" onClick={() => {
                        if (window.confirm('Odebrat banner? Zobrazí se výchozí.')) void p.onRemoveImage('banner');
                      }}>Odebrat banner</button>
                  )}
                </div>
              </div>
            </div>
            {bannerSrc && <div className="banner-preview" style={{ backgroundImage: `url("${bannerSrc}")` }} />}
            <label>Jméno<input type="text" value={name} maxLength={NAME_MAX} onChange={e => setName(e.target.value)} /></label>
            <label>E-mail (pro změnu použij sekci níže)
              <input
                  type="email"
                  value={p.user.email ?? ''}
                  placeholder="Pro zobrazení e-mailu se odhlas a přihlas znovu"
                  readOnly
                  aria-readonly="true"
                  style={{ opacity: 0.7, cursor: 'not-allowed' }}
              />
            </label>
            <label>Status
              <select value={status} onChange={e => setStatus(e.target.value as Status)}>
                <option value="ONLINE">Online</option>
                <option value="AWAY">Pryč</option>
                <option value="BUSY">Nerušit</option>
                <option value="OFFLINE">Offline</option>
              </select>
            </label>
            <label>Status text<input value={statusText ?? ''} maxLength={STATUS_TEXT_MAX} onChange={e => setStatusText(e.target.value)} placeholder="např. Ve schůzce do 15:00" /></label>
            <button className="btn accent" onClick={save}>Uložit změny</button>
            <div className="form-err">{profileErr}</div>
          </section>

          <section className="card">
            <h3>Změna hesla</h3>
            <label>Aktuální heslo<input type="password" value={oldP} maxLength={PASSWORD_MAX} autoComplete="current-password" onChange={e => setOldP(e.target.value)} /></label>
            <label>Nové heslo<input type="password" value={newP} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={e => setNewP(e.target.value)} /></label>
            <label>Nové heslo znovu<input type="password" value={newP2} maxLength={PASSWORD_MAX} autoComplete="new-password" onChange={e => setNewP2(e.target.value)} /></label>
            <div className="form-err">{passErr}</div>
            <button className="btn accent" onClick={savePass}>Změnit heslo</button>
          </section>

          <section className="card">
            <h3>Změna e-mailu</h3>
            <p style={{ fontSize: '13px', color: 'var(--muted)', marginBottom: '12px' }}>
              Pro změnu e-mailu ti pošleme potvrzovací odkaz na novou adresu.
            </p>
            <label>Nový e-mail
              <input type="email" value={newEmail} onChange={e => setNewEmail(e.target.value.trim())} placeholder="novy@email.cz" />
            </label>
            <label>Aktuální heslo (pro ověření)
              <input type="password" value={emailPass} onChange={e => setEmailPass(e.target.value)} placeholder="Zadej své současné heslo" />
            </label>
            <div className="form-err">{emailErr}</div>
            <button className="btn accent" onClick={changeEmail}>Změnit e-mail</button>
          </section>

          {!sessionsHidden && (
              <section className="card">
                <h3>Přihlášená zařízení</h3>
                <p className="legal-text" style={{ marginBottom: 12 }}>
                  Zařízení, na kterých jsi v Qeru přihlášený. Pokud nějaké nepoznáváš, odhlas ho a změň si heslo.
                </p>
                {sessions === null && <div className="req-empty">Načítám…</div>}
                {sessions !== null && sortedSessions.length === 0 && <div className="req-empty">Seznam zařízení se nepodařilo načíst.</div>}
                {sortedSessions.map(s => {
                  const d = parseUserAgent(s.userAgent);
                  return (
                      <div className="req-item" key={s.id}>
                        <div className="device-ico" aria-hidden="true">{DEVICE_ICON[d.kind]}</div>
                        <div className="who">
                          <b>{d.browser} · {d.os}{s.current && <span className="device-tag">Toto zařízení</span>}</b>
                          <span>{s.current ? 'Aktivní teď' : 'Naposledy aktivní ' + fmtDate(s.lastUsedAt) + ', ' + fmtTime(s.lastUsedAt)}</span>
                        </div>
                        {!s.current && (
                            <button className="btn small danger" disabled={sessionBusy} onClick={() => revokeSession(s)}>Odhlásit</button>
                        )}
                      </div>
                  );
                })}
                {sortedSessions.some(s => !s.current) && (
                    <button className="btn small danger" disabled={sessionBusy} onClick={revokeOtherSessions}>Odhlásit ostatní zařízení</button>
                )}
              </section>
          )}

          <section className="card">
            <h3>Přátelé a tvůj kód</h3>
            <div className="friend-code">
              <span className="friend-code-label">Tvůj kód přítele</span>
              <code className="friend-code-value">{p.user.friendCode ?? '…'}</code>
              <button type="button" className="btn small" onClick={copyFriendCode} disabled={!p.user.friendCode}>Kopírovat</button>
              <button type="button" className="btn small" onClick={regenerateFriendCode} disabled={codeBusy}>Nový kód</button>
            </div>
            <p className="friend-code-hint">Pošli kód tomu, s kým si chceš psát.</p>
            <form className="add-friend" onSubmit={submitAdd}>
              <input value={addCode} onChange={e => setAddCode(e.target.value)} placeholder="Kód přítele, např. QX7K-4MD2" aria-label="Kód přítele" maxLength={12} autoCapitalize="characters" autoComplete="off" spellCheck={false} />
              <button className="btn accent" type="submit">Odeslat žádost</button>
            </form>
            <div className="form-err">{addErr}</div>
          </section>

          <section className="card">
            <h3>Žádosti o přátelství</h3>

            <h4>Příchozí</h4>
            {p.requests.incoming.length === 0 && <div className="req-empty">Žádné příchozí žádosti.</div>}
            {p.requests.incoming.slice(0, inLimit).map(r => (
                <div className="req-item" key={r.id}>
                  <Avatar user={r} cls="av-head" />
                  <div className="who"><b>{r.name}</b><span>{r.note}</span></div>
                  <button className="btn small accent" onClick={() => p.onRespond(r, true)}>Přijmout</button>
                  <button className="btn small danger" onClick={() => p.onRespond(r, false)}>Odmítnout</button>
                </div>
            ))}
            {p.requests.incoming.length > inLimit && (
                <button className="btn small load-more" onClick={() => setInLimit(l => l + 10)}>Zobrazit další</button>
            )}

            <h4>Odchozí</h4>
            {p.requests.outgoing.length === 0 && <div className="req-empty">Žádné odchozí žádosti.</div>}
            {p.requests.outgoing.slice(0, outLimit).map(r => (
                <div className="req-item" key={r.id}>
                  <Avatar user={r} cls="av-head" />
                  <div className="who"><b>{r.name}</b><span>{r.note}</span></div>
                  <button className="btn small danger" onClick={() => p.onCancel(r)}>Zrušit</button>
                </div>
            ))}
            {p.requests.outgoing.length > outLimit && (
                <button className="btn small load-more" onClick={() => setOutLimit(l => l + 10)}>Zobrazit další</button>
            )}
          </section>

          <section className="card">
            <h3>Zablokovaní uživatelé</h3>
            {blocked.length === 0 && <div className="req-empty">Nikdo není zablokován.</div>}
            {blocked.map(c => (
                <div className="req-item" key={c.id}>
                  <Avatar user={c} cls="av-head" />
                  <div className="who"><b>{c.name}</b><span>zablokován</span></div>
                  <button className="btn small" onClick={() => p.onUnblock(c.id)}>Odblokovat</button>
                </div>
            ))}
          </section>

          <section className="card danger-zone" style={{ border: '1px solid var(--danger, #ff4d4f)' }}>
            <h3 style={{ color: 'var(--danger, #ff4d4f)' }}>Odstranění účtu</h3>
            <p style={{ fontSize: '13px', color: 'var(--muted)', marginBottom: '12px' }}>
              Smažeme tvůj profil, kontakty a žádosti o přátelství. Tvoje zprávy ve společných chatech
              ostatním zůstanou, ale už se u nich nezobrazí tvoje jméno ani profilovka. Uvidí
              „Smazaný uživatel“. Akci nelze vzít zpět.
            </p>
            <div className="form-err">{deleteErr}</div>
            <button className="btn danger" onClick={handleDeleteAccount}>
              Smazat účet
            </button>
          </section>

          <section className="card">
            <h3>Podmínky a soukromí</h3>
            <p className="legal-text">
              Jak s tvými údaji zacházíme a jaká máš práva, najdeš v podmínkách. Export dat, nebo jiné žádosti
              vyřídíme na <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
            </p>
            <p className="legal-links legal-links-start">
              <a href={TERMS_URL} target="_blank" rel="noopener noreferrer">Podmínky používání</a>
              <span aria-hidden="true">·</span>
              <a href={PRIVACY_URL} target="_blank" rel="noopener noreferrer">Zpracování osobních údajů</a>
            </p>
          </section>
        </div>

        {cropModalSrc && (
            <div className="modal-backdrop" style={{
              position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
              background: 'rgba(0,0,0,0.7)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 9999
            }}>
              <div
                  ref={cropDialogRef}
                  tabIndex={-1}
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="crop-title"
                  className="card crop-dialog" style={{ textAlign: 'center', background: 'var(--bg-card, #222)', padding: '20px', borderRadius: '12px' }}>
                <h3 id="crop-title">{cropKind === 'BANNER' ? 'Upravit banner (3:1)' : 'Upravit profilovou fotku (1:1)'}</h3>
                <p style={{ fontSize: '12px', color: 'var(--muted)', marginBottom: '15px' }}>
                  Označ oblast, kterou chceš vyříznout.
                </p>
                <div className="crop-area">
                  <div className="crop-wrap">
                    <ReactCrop
                        crop={crop}
                        onChange={(_, pc) => setCrop(prev => snapToCenter(pc, prev))}
                        aspect={CROP_ASPECT[cropKind]}
                    >
                      <img
                          ref={imgRef}
                          src={cropModalSrc}
                          alt="Náhled výřezu"
                          onLoad={onImageLoad}
                          className="crop-img"
                      />
                    </ReactCrop>
                    {centered.x && <span className="crop-guide crop-guide-v" aria-hidden="true" />}
                    {centered.y && <span className="crop-guide crop-guide-h" aria-hidden="true" />}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
                  <button className="btn" onClick={() => setCropModalSrc(null)}>Zrušit</button>
                  <button className="btn accent" onClick={handleCropConfirm} disabled={uploading}>
                    {uploading ? 'Nahrávám…' : cropKind === 'BANNER' ? 'Uložit banner' : 'Uložit profilovku'}
                  </button>
                </div>
              </div>
            </div>
        )}
      </div>
  );
}
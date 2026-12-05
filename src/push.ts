import { API_BASE, authFetch } from './api';

export type PushState = 'unsupported' | 'denied' | 'on' | 'off';

const VAPID_PUBLIC_KEY = (import.meta.env.VITE_VAPID_PUBLIC_KEY ?? '').trim();
const SUBSCRIPTIONS_PATH = '/v1/push/subscriptions';

const browserSupportsPush = () =>
  'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!VAPID_PUBLIC_KEY || !browserSupportsPush()) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

function vapidKeyBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(padded.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function subscriptionBody(sub: PushSubscription) {
  const json = sub.toJSON();
  return JSON.stringify({ endpoint: json.endpoint, keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth } });
}

export async function getPushState(): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  return (await reg.pushManager.getSubscription()) ? 'on' : 'off';
}

export async function enablePush(): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';
  const sub = (await reg.pushManager.getSubscription())
      ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyBytes(VAPID_PUBLIC_KEY) });
  try {
    await authFetch(SUBSCRIPTIONS_PATH, { method: 'POST', body: subscriptionBody(sub) });
  } catch (e) {
    await sub.unsubscribe().catch(() => undefined);
    throw e;
  }
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'unsupported';
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    await authFetch(SUBSCRIPTIONS_PATH, { method: 'DELETE', body: JSON.stringify({ endpoint: sub.endpoint }) }).catch(() => undefined);
    await sub.unsubscribe().catch(() => undefined);
  }
  return 'off';
}

export async function syncPush(): Promise<void> {
  try {
    const reg = await registration();
    if (!reg || Notification.permission !== 'granted') return;
    const sub = await reg.pushManager.getSubscription();
    if (sub) await authFetch(SUBSCRIPTIONS_PATH, { method: 'POST', body: subscriptionBody(sub) });
  } catch {
    return;
  }
}

export async function dropPushOnLogout(token: string | null): Promise<void> {
  try {
    const reg = await registration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (!sub) return;
    if (token) {
      await fetch(API_BASE + SUBSCRIPTIONS_PATH, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      }).catch(() => undefined);
    }
    await sub.unsubscribe();
  } catch {
    return;
  }
}

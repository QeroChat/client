/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE?: string;
  readonly VITE_IMG_HOSTS?: string;
  readonly VITE_CSP_CONNECT?: string;
  readonly VITE_CSP_IMG?: string;
  readonly VITE_TURNSTILE_SITE_KEY?: string;
  readonly VITE_VAPID_PUBLIC_KEY?: string;
  readonly VITE_AUTH_MODE?: string;
}

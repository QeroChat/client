export type DeviceKind = 'desktop' | 'mobile' | 'tablet';

export interface DeviceInfo {
  kind: DeviceKind;
  os: string;
  browser: string;
}

const OS_RULES: [RegExp, string][] = [
  [/iPad/, 'iPadOS'],
  [/iPhone|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/CrOS/, 'ChromeOS'],
  [/Windows/, 'Windows'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Linux/, 'Linux'],
];

const BROWSER_RULES: [RegExp, string][] = [
  [/Edg(A|iOS)?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/Firefox\/|FxiOS\//, 'Firefox'],
  [/Chrome\/|CriOS\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

export function parseUserAgent(ua: string | null | undefined): DeviceInfo {
  const s = ua ?? '';
  const os = OS_RULES.find(([re]) => re.test(s))?.[1] ?? 'Neznámý systém';
  const browser = BROWSER_RULES.find(([re]) => re.test(s))?.[1] ?? 'Neznámý prohlížeč';
  const tablet = /iPad|Tablet/.test(s) || (/Android/.test(s) && !/Mobile/.test(s));
  const mobile = !tablet && /Mobi|iPhone|iPod|Android/.test(s);
  return { kind: tablet ? 'tablet' : mobile ? 'mobile' : 'desktop', os, browser };
}

export const DEVICE_ICON: Record<DeviceKind, string> = {
  desktop: '💻',
  mobile: '📱',
  tablet: '📱',
};

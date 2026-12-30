export type TelegramHomeScreenStatus = 'unsupported' | 'unknown' | 'missed' | 'added';

export interface TelegramWebAppUser {
  id: number;
  is_bot?: boolean;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
}

export interface TelegramWebApp {
  initData?: string;
  initDataUnsafe?: {
    user?: TelegramWebAppUser;
    start_param?: string;
    auth_date?: number;
    hash?: string;
  };
  version?: string;
  platform?: string;
  colorScheme?: 'light' | 'dark';
  isExpanded?: boolean;
  ready?: () => void;
  expand?: () => void;
  close?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  openLink?: (url: string, options?: { try_instant_view?: boolean }) => void;
  openTelegramLink?: (url: string) => void;
  addToHomeScreen?: () => void;
  checkHomeScreenStatus?: (callback: (status: TelegramHomeScreenStatus) => void) => void;
  onEvent?: (eventType: string, callback: (payload?: unknown) => void) => void;
  offEvent?: (eventType: string, callback: (payload?: unknown) => void) => void;
  isVersionAtLeast?: (version: string) => boolean;
}

export const DEFAULT_PUBLIC_APP_URL = 'https://app8898504704.tgcloud.ai';
export const DEFAULT_TELEGRAM_BOT_USERNAME = 'genoption_bot';

export const getPublicAppUrl = (): string => {
  const configured = (import.meta.env.VITE_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (
    configured &&
    /^https?:\/\//i.test(configured) &&
    !configured.includes('yourdomain.com') &&
    !configured.includes('hostingersite.com')
  ) {
    return configured;
  }
  if (typeof window !== 'undefined' && window.location.origin) {
    const origin = window.location.origin.replace(/\/+$/, '');
    if (!origin.includes('hostingersite.com')) {
      return origin;
    }
  }
  return DEFAULT_PUBLIC_APP_URL;
};

export const getTelegramBotUsername = (): string => {
  const raw = (import.meta.env.VITE_TELEGRAM_BOT_USERNAME || DEFAULT_TELEGRAM_BOT_USERNAME)
    .trim()
    .replace(/^@+/, '');
  return raw || DEFAULT_TELEGRAM_BOT_USERNAME;
};

export const getTelegramMiniAppBaseUrl = (): string => {
  const configured = (import.meta.env.VITE_TELEGRAM_MINI_APP_URL || '').trim().replace(/\/+$/, '');
  if (configured && /^https:\/\/(t|telegram)\.me\//i.test(configured)) {
    return configured;
  }
  return `https://t.me/${getTelegramBotUsername()}/app`;
};

export const buildTelegramBotReferralLink = (refCode: string): string => {
  const bot = getTelegramBotUsername();
  return `https://t.me/${bot}?start=${encodeURIComponent(refCode.trim())}`;
};

export const buildTelegramDotMeBotReferralLink = (refCode: string): string => {
  const bot = getTelegramBotUsername();
  return `https://telegram.me/${bot}?start=${encodeURIComponent(refCode.trim())}`;
};

export const buildDirectWebsiteReferralLink = (refCode: string): string => {
  const base = getPublicAppUrl();
  return `${base}/?startapp=${encodeURIComponent(refCode.trim())}`;
};

export const buildTelegramMiniAppReferralLink = (refCode: string): string => {
  const base = getTelegramMiniAppBaseUrl();
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}startapp=${encodeURIComponent(refCode.trim())}`;
};

export const buildTelegramDotMeMiniAppReferralLink = (refCode: string): string => {
  const bot = getTelegramBotUsername();
  return `https://telegram.me/${bot}/app?startapp=${encodeURIComponent(refCode.trim())}`;
};

export const getTelegramWebApp = (): TelegramWebApp | null => {
  if (typeof window === 'undefined') return null;
  return (window.Telegram?.WebApp as unknown as TelegramWebApp | undefined) || null;
};

export const isTelegramMiniApp = (): boolean => {
  const tg = getTelegramWebApp();
  if (!tg) return false;
  if (typeof tg.initData === 'string' && tg.initData.trim().length > 0) {
    return true;
  }
  if (tg.initDataUnsafe?.user?.id || tg.initDataUnsafe?.start_param) {
    return true;
  }
  const platform = (tg.platform || '').toLowerCase();
  return Boolean(platform && platform !== 'unknown');
};

export const getTelegramInitData = (): string => {
  const tg = getTelegramWebApp();
  return typeof tg?.initData === 'string' ? tg.initData.trim() : '';
};

export const getTelegramStartParam = (): string => {
  const tg = getTelegramWebApp();
  const raw = tg?.initDataUnsafe?.start_param;
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').trim().slice(0, 64);
};

export const initTelegramWebApp = (): void => {
  const tg = getTelegramWebApp();
  if (!tg) return;
  try {
    tg.ready?.();
    if (isTelegramMiniApp()) {
      tg.expand?.();
      tg.setHeaderColor?.('#07090e');
      tg.setBackgroundColor?.('#07090e');
    }
  } catch {
    // ignore Telegram bridge initialization errors outside Mini App
  }
};

export const openExternalUrlSafely = (url: string): boolean => {
  const tg = getTelegramWebApp();
  if (isTelegramMiniApp() && tg) {
    if (/^https:\/\/t\.me\//i.test(url) && typeof tg.openTelegramLink === 'function') {
      try {
        tg.openTelegramLink(url);
        return true;
      } catch {
        // fallback below
      }
    }
    if (typeof tg.openLink === 'function') {
      try {
        tg.openLink(url, { try_instant_view: false });
        return true;
      } catch {
        // fallback below
      }
    }
  }

  try {
    const popup = window.open(url, '_blank', 'noopener,noreferrer');
    if (popup) return true;
  } catch {
    // fallback below
  }

  return false;
};

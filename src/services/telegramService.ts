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
  disableVerticalSwipes?: () => void;
  enableVerticalSwipes?: () => void;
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

export const DEFAULT_PUBLIC_APP_URL = 'https://app9065036747.tgcloud.ai';
export const DEFAULT_TELEGRAM_BOT_USERNAME = 'bynextraderbot';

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
  if (platform && platform !== 'unknown') {
    return true;
  }
  if (typeof window !== 'undefined') {
    const hash = window.location.hash || '';
    if (hash.includes('tgWebAppData=') || hash.includes('tgWebAppPlatform=')) {
      return true;
    }
    const w = window as unknown as {
      TelegramWebviewProxy?: unknown;
      TelegramWebview?: unknown;
    };
    if ((w.TelegramWebviewProxy || w.TelegramWebview) && platform !== 'unknown') {
      return true;
    }
  }
  return false;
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

let externalInterceptorInstalled = false;

export const installTelegramExternalLinkInterceptor = (): void => {
  if (typeof document === 'undefined' || externalInterceptorInstalled) return;
  externalInterceptorInstalled = true;

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || !isTelegramMiniApp()) return;
    const target = event.target as HTMLElement | null;
    const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!anchor) return;

    const rawHref = (anchor.getAttribute('href') || '').trim();
    if (!rawHref || !/^https?:\/\//i.test(rawHref)) return;

    const isBlank = anchor.getAttribute('target') === '_blank';
    let isExternalOrigin = false;
    try {
      const parsed = new URL(anchor.href, window.location.origin);
      isExternalOrigin = parsed.origin !== window.location.origin;
    } catch {
      return;
    }

    if (isBlank || isExternalOrigin) {
      event.preventDefault();
      openExternalUrlSafely(anchor.href);
    }
  });
};

export const initTelegramWebApp = (): void => {
  installTelegramExternalLinkInterceptor();
  const tg = getTelegramWebApp();
  if (!tg) return;
  try {
    tg.ready?.();
    if (isTelegramMiniApp()) {
      tg.expand?.();
      tg.disableVerticalSwipes?.();
      tg.setHeaderColor?.('#07090e');
      tg.setBackgroundColor?.('#07090e');
    }
  } catch {
    // ignore Telegram bridge initialization errors outside Mini App
  }
};

export const openExternalUrlSafely = (rawUrl: string): boolean => {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!/^https?:\/\//i.test(url)) return false;

  const tg = getTelegramWebApp();
  const hash = typeof window !== 'undefined' ? (window.location.hash || '') : '';
  const platform = (tg?.platform || '').toLowerCase();
  const hasRealTelegramBridge =
    Boolean(tg) &&
    (Boolean(getTelegramInitData()) ||
      (Boolean(platform) && platform !== 'unknown') ||
      hash.includes('tgWebAppData=') ||
      hash.includes('tgWebAppPlatform='));

  if (hasRealTelegramBridge && tg) {
    if (/^https:\/\/(t|telegram)\.me\//i.test(url) && typeof tg.openTelegramLink === 'function') {
      try {
        const normalizedTelegramUrl = url.replace(/^https:\/\/telegram\.me\//i, 'https://t.me/');
        tg.openTelegramLink(normalizedTelegramUrl);
        return true;
      } catch {
        // fallback below
      }
    }
    const supportsOpenLink =
      typeof tg.openLink === 'function' &&
      (typeof tg.isVersionAtLeast !== 'function' || tg.isVersionAtLeast('6.0'));
    if (supportsOpenLink && tg.openLink) {
      try {
        tg.openLink(url, { try_instant_view: false });
        return true;
      } catch {
        try {
          (tg.openLink as (u: string) => void)(url);
          return true;
        } catch {
          // fallback below
        }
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

export const handleExternalLinkClick = (
  event: { preventDefault: () => void },
  rawUrl?: string | null
): boolean => {
  const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!/^https?:\/\//i.test(url)) return false;

  if (isTelegramMiniApp()) {
    event.preventDefault();
    return openExternalUrlSafely(url);
  }

  return false;
};

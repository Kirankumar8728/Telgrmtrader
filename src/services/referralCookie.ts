export const REFERRAL_ATTRIBUTION_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
export const REFERRAL_ATTRIBUTION_STORAGE_KEY = 'bynex_ref_attribution';
export const REFERRAL_CLIENT_COOKIE_NAME = 'bynex_ref_client';
export const REFERRAL_PERMANENT_STORAGE_KEY = 'bynex_ref_permanent';

export interface ReferralAttribution {
  referrerId: string;
  source: string;
  visitorId: string;
  clickedAt: number;
  expiresAt: number;
}

const sanitizeReferrerId = (raw: unknown): string => {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').trim().slice(0, 64);
};

const sanitizeSource = (raw: unknown): string => {
  if (typeof raw !== 'string') return 'direct';
  const cleaned = raw.replace(/[\r\n<>;"']/g, '').trim().slice(0, 64);
  return cleaned || 'direct';
};

export const generateReferralVisitorId = (): string => {
  const bytes = new Uint8Array(8);
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `vis_${hex}`;
};

const readCookieValue = (name: string): string | null => {
  if (typeof document === 'undefined') return null;
  const pairs = document.cookie ? document.cookie.split(';') : [];
  const prefix = `${name}=`;
  for (const part of pairs) {
    const trimmed = part.trim();
    if (trimmed.startsWith(prefix)) {
      try {
        return decodeURIComponent(trimmed.slice(prefix.length));
      } catch {
        return null;
      }
    }
  }
  return null;
};

const writeClientCookie = (name: string, value: string, maxAgeSec: number) => {
  if (typeof document === 'undefined') return;
  const clampedAge = Math.max(0, Math.floor(maxAgeSec));
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'path=/',
    `max-age=${clampedAge}`,
    isHttps ? 'SameSite=None; Secure' : 'SameSite=Lax',
  ];
  document.cookie = attrs.join('; ');
};

const parseValidAttribution = (rawJson: string | null): { attr: ReferralAttribution | null; expired: boolean } => {
  if (!rawJson) return { attr: null, expired: false };
  try {
    const parsed = JSON.parse(rawJson) as Partial<ReferralAttribution>;
    const referrerId = sanitizeReferrerId(parsed?.referrerId);
    const visitorId =
      typeof parsed?.visitorId === 'string' && /^vis_[a-f0-9]{8,32}$/i.test(parsed.visitorId.trim())
        ? parsed.visitorId.trim()
        : '';
    const clickedAt = Number(parsed?.clickedAt);
    const expiresAt = Number(parsed?.expiresAt);
    if (!referrerId || !Number.isFinite(clickedAt) || !Number.isFinite(expiresAt) || clickedAt <= 0) {
      return { attr: null, expired: false };
    }
    if (expiresAt - clickedAt > REFERRAL_ATTRIBUTION_WINDOW_MS + 5000) {
      return { attr: null, expired: false };
    }
    if (expiresAt <= Date.now()) {
      return { attr: null, expired: true };
    }
    return {
      attr: {
        referrerId,
        source: sanitizeSource(parsed?.source),
        visitorId: visitorId || generateReferralVisitorId(),
        clickedAt,
        expiresAt,
      },
      expired: false,
    };
  } catch {
    return { attr: null, expired: false };
  }
};

export const saveClientReferralAttribution = (input: {
  referrerId: string;
  source?: string;
  visitorId?: string;
  clickedAt?: number;
  expiresAt?: number;
}): ReferralAttribution | null => {
  const referrerId = sanitizeReferrerId(input.referrerId);
  if (!referrerId) return null;

  const clickedAt =
    typeof input.clickedAt === 'number' && Number.isFinite(input.clickedAt) && input.clickedAt > 0
      ? input.clickedAt
      : Date.now();
  const maxExpires = clickedAt + REFERRAL_ATTRIBUTION_WINDOW_MS;
  const expiresAt =
    typeof input.expiresAt === 'number' && Number.isFinite(input.expiresAt) && input.expiresAt > Date.now()
      ? Math.min(input.expiresAt, maxExpires)
      : maxExpires;

  const attr: ReferralAttribution = {
    referrerId,
    source: sanitizeSource(input.source),
    visitorId:
      typeof input.visitorId === 'string' && /^vis_[a-f0-9]{8,32}$/i.test(input.visitorId.trim())
        ? input.visitorId.trim()
        : generateReferralVisitorId(),
    clickedAt,
    expiresAt,
  };

  const serialized = JSON.stringify(attr);
  try {
    localStorage.setItem(REFERRAL_ATTRIBUTION_STORAGE_KEY, serialized);
    localStorage.setItem('referral_code', attr.referrerId);
    localStorage.setItem('desi_ref', attr.referrerId);
    localStorage.setItem('desi_ref_source', attr.source);
  } catch {
    // ignore storage errors
  }

  const remainingSec = Math.max(1, Math.ceil((attr.expiresAt - Date.now()) / 1000));
  writeClientCookie(REFERRAL_CLIENT_COOKIE_NAME, serialized, remainingSec);
  return attr;
};

export const clearClientReferralAttribution = (options?: { clearPermanent?: boolean }) => {
  const clearPermanent = Boolean(options?.clearPermanent);
  let isPermanent = false;
  try {
    isPermanent = localStorage.getItem(REFERRAL_PERMANENT_STORAGE_KEY) === '1';
    localStorage.removeItem(REFERRAL_ATTRIBUTION_STORAGE_KEY);
    if (clearPermanent || !isPermanent) {
      localStorage.removeItem('desi_ref');
      localStorage.removeItem('referral_code');
      localStorage.removeItem('desi_ref_source');
    }
    if (clearPermanent) {
      localStorage.removeItem(REFERRAL_PERMANENT_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  writeClientCookie(REFERRAL_CLIENT_COOKIE_NAME, '', 0);
};

export const markPermanentReferral = (referrerId: string) => {
  const clean = sanitizeReferrerId(referrerId);
  if (!clean) return;
  try {
    localStorage.setItem(REFERRAL_PERMANENT_STORAGE_KEY, '1');
    localStorage.setItem('desi_ref', clean);
    localStorage.setItem('referral_code', clean);
  } catch {
    // ignore storage errors
  }
};

export const loadClientReferralAttribution = (): {
  attribution: ReferralAttribution | null;
  expired: boolean;
} => {
  let lsRaw: string | null = null;
  try {
    lsRaw = localStorage.getItem(REFERRAL_ATTRIBUTION_STORAGE_KEY);
  } catch {
    lsRaw = null;
  }

  const fromStorage = parseValidAttribution(lsRaw);
  if (fromStorage.attr) {
    return { attribution: fromStorage.attr, expired: false };
  }

  const cookieRaw = readCookieValue(REFERRAL_CLIENT_COOKIE_NAME);
  const fromCookie = parseValidAttribution(cookieRaw);
  if (fromCookie.attr) {
    // Re-hydrate localStorage from the 24h client cookie
    saveClientReferralAttribution(fromCookie.attr);
    return { attribution: fromCookie.attr, expired: false };
  }

  const hadExpired = fromStorage.expired || fromCookie.expired;
  if (hadExpired) {
    clearClientReferralAttribution();
  }

  return { attribution: null, expired: hadExpired };
};

export const formatRemaining24hWindow = (expiresAt: number, nowMs = Date.now()): string => {
  const remainingMs = Math.max(0, expiresAt - nowMs);
  if (remainingMs <= 0) return 'Expired';
  const totalMinutes = Math.ceil(remainingMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
};

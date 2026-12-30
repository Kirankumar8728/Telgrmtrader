export const DEFAULT_BACKEND_API_BASE_URL = 'https://steadfast-magenta-sheep-61.hostingersite.com';
export const DEFAULT_TGCLOUD_APP_URL = 'https://app8898504704.tgcloud.ai';

const LOCAL_HOSTNAME_RE = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;

/**
 * Resolves the backend base URL for `/api/*` requests.
 * - Local dev, AI Studio previews (`*.run.app`), and direct Hostinger visits stay same-origin (`""`).
 * - Static deployments on `*.tgcloud.ai` (or any configured custom frontend origin) route `/api/*` to the Hostinger backend.
 */
export const getApiBaseUrl = (): string => {
  const configured = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

  if (typeof window === 'undefined') {
    if (configured && /^https?:\/\//i.test(configured)) {
      try {
        return new URL(configured).origin;
      } catch {
        return '';
      }
    }
    return '';
  }

  const host = window.location.hostname.toLowerCase();

  if (LOCAL_HOSTNAME_RE.test(host) || host.endsWith('.run.app')) {
    return '';
  }

  if (host === 'steadfast-magenta-sheep-61.hostingersite.com') {
    return '';
  }

  if (configured && /^https?:\/\//i.test(configured)) {
    try {
      const parsed = new URL(configured);
      if (parsed.hostname.toLowerCase() === host) {
        return '';
      }
      return parsed.origin;
    } catch {
      // Ignore malformed env value and fall back below
    }
  }

  if (host.endsWith('.tgcloud.ai')) {
    return DEFAULT_BACKEND_API_BASE_URL;
  }

  return '';
};

export const apiUrl = (path: string): string => {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const base = getApiBaseUrl();
  return base ? `${base}${normalizedPath}` : normalizedPath;
};

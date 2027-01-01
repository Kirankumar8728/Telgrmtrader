import { apiUrl } from './apiClient';

declare const __GA_MEASUREMENT_ID__: string | undefined;
declare const __GA_LINKER_DOMAINS__: string[] | undefined;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    __BYNEX_GA_IDS__?: string[];
  }
}

const DEFAULT_GA_MEASUREMENT_ID = 'G-ETYYDF6YXG';
const SAFE_GA_ID_RE = /^(?:G|GT|AW|UA)-[A-Z0-9-]{4,24}$/i;
const GA_DISABLED_VALUES = new Set(['off', 'false', '0', 'none', 'disabled']);
const DEFAULT_LINKER_DOMAINS = [
  'app9065036747.tgcloud.ai',
  'steadfast-magenta-sheep-61.hostingersite.com',
];

let spaListenersAttached = false;

const sanitizeGaId = (raw?: string | null): string | null => {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || GA_DISABLED_VALUES.has(trimmed.toLowerCase())) return null;
  if (!SAFE_GA_ID_RE.test(trimmed)) return null;
  return trimmed.toUpperCase();
};

const getBuildTimeGaId = (): { disabled: boolean; id: string | null } => {
  const candidates = [
    typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_GA_MEASUREMENT_ID as string | undefined) : undefined,
    typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_GOOGLE_ANALYTICS_ID as string | undefined) : undefined,
    typeof __GA_MEASUREMENT_ID__ !== 'undefined' ? __GA_MEASUREMENT_ID__ : undefined,
  ];

  for (const raw of candidates) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (GA_DISABLED_VALUES.has(trimmed.toLowerCase())) {
      return { disabled: true, id: null };
    }
    const valid = sanitizeGaId(trimmed);
    if (valid) return { disabled: false, id: valid };
  }

  return { disabled: false, id: DEFAULT_GA_MEASUREMENT_ID };
};

const ensureGtagScriptAndConfig = (measurementId: string, domains: string[]) => {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const validId = sanitizeGaId(measurementId);
  if (!validId) return;

  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = (...args: unknown[]) => {
      window.dataLayer?.push(args);
    };
  }
  window.__BYNEX_GA_IDS__ = window.__BYNEX_GA_IDS__ || [];

  const existingScript = document.querySelector(
    `script[src^="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(validId)}"]`
  );
  if (!existingScript) {
    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(validId)}`;
    document.head.appendChild(script);
  }

  if (!window.__BYNEX_GA_IDS__.includes(validId)) {
    const firstConfig = window.__BYNEX_GA_IDS__.length === 0;
    window.__BYNEX_GA_IDS__.push(validId);
    if (firstConfig) {
      window.gtag('js', new Date());
    }
    window.gtag('config', validId, {
      linker: { domains: domains.length > 0 ? domains : DEFAULT_LINKER_DOMAINS },
    });
  }
};

export const trackGaPageView = (pathOverride?: string) => {
  if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
  const activeIds = window.__BYNEX_GA_IDS__ || [];
  if (activeIds.length === 0) return;

  const pagePath = pathOverride || `${window.location.pathname}${window.location.search}`;
  for (const id of activeIds) {
    window.gtag('event', 'page_view', {
      send_to: id,
      page_path: pagePath,
      page_location: window.location.href,
      page_title: typeof document !== 'undefined' ? document.title : undefined,
    });
  }
};

const attachSpaRouteTracking = () => {
  if (typeof window === 'undefined' || spaListenersAttached) return;
  spaListenersAttached = true;

  let lastTrackedUrl = window.location.pathname + window.location.search;
  const notifyIfChanged = () => {
    const currentUrl = window.location.pathname + window.location.search;
    if (currentUrl !== lastTrackedUrl) {
      lastTrackedUrl = currentUrl;
      trackGaPageView(currentUrl);
    }
  };

  const origPushState = window.history.pushState.bind(window.history);
  window.history.pushState = (...args: Parameters<History['pushState']>) => {
    origPushState(...args);
    notifyIfChanged();
  };

  const origReplaceState = window.history.replaceState.bind(window.history);
  window.history.replaceState = (...args: Parameters<History['replaceState']>) => {
    origReplaceState(...args);
    notifyIfChanged();
  };

  window.addEventListener('popstate', notifyIfChanged);
};

export const initGoogleAnalytics = () => {
  if (typeof window === 'undefined') return;

  const initialDomains = Array.isArray(__GA_LINKER_DOMAINS__) && __GA_LINKER_DOMAINS__.length > 0
    ? __GA_LINKER_DOMAINS__
    : DEFAULT_LINKER_DOMAINS;

  const buildCfg = getBuildTimeGaId();
  if (!buildCfg.disabled && buildCfg.id) {
    ensureGtagScriptAndConfig(buildCfg.id, initialDomains);
  }

  attachSpaRouteTracking();

  // Also check runtime backend config so changing GA_MEASUREMENT_ID in server .env
  // works seamlessly across both frontend and backend domains without a rebuild.
  fetch(apiUrl('/api/analytics-config'))
    .then((res) => (res.ok ? res.json() : null))
    .then((data: { measurementId?: string | null; domains?: unknown } | null) => {
      if (!data) return;
      const runtimeDomains = Array.isArray(data.domains)
        ? data.domains.filter((d): d is string => typeof d === 'string' && Boolean(d.trim()))
        : initialDomains;
      if (typeof data.measurementId === 'string' && data.measurementId.trim()) {
        ensureGtagScriptAndConfig(data.measurementId, runtimeDomains);
      }
    })
    .catch(() => undefined);
};

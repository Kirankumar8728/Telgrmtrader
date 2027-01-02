import React, { useState, useEffect, useMemo, useCallback, useRef, Suspense, lazy } from 'react';
import { AppView, Timeframe, TradeType, WithdrawalRequest, canSellContract } from './types';
import { getCurrencyConfig } from './constants';
import {
  TradeTypeGroup,
  getTradeTypeGroup,
  getTradeTypeDisplayName,
  clampDurationForCapability,
  isMarketSupportedForTradeType,
} from './services/contractCapabilities';
import Navigation from './components/Navigation';
import Sidebar from './components/Sidebar';
import MarketSelector from './components/MarketSelector';
import TradeForm from './components/TradeForm';
import TradingToolbar from './components/TradingToolbar';
import { useDeriv } from './hooks/useDeriv';
import { OAUTH_CLIENT_ID, NEW_APP_ID, exchangeCodeForToken, isDemoAccount } from './src/services/derivApiService';
import { apiUrl } from './src/services/apiClient';

// Import mobile premium layout modules
import { useMobileLayout } from './hooks/useMobileLayout';
import { useDrawings } from './hooks/useDrawings';
import MobileHeader from './components/MobileHeader';
import MobileChart from './components/MobileChart';
import BottomNavigation from './components/BottomNavigation';
import TradingBottomSheet from './components/TradingBottomSheet';
import IndicatorBottomSheet from './components/IndicatorBottomSheet';
import DrawingBottomSheet from './components/DrawingBottomSheet';
import ChartSettingsSheet from './components/ChartSettingsSheet';
import AIBottomSheet from './components/AIBottomSheet';
import FloatingTradeButton from './components/FloatingTradeButton';
import { P2PView } from './components/P2PView';
import { CashierHub } from './components/CashierHub';
import { AnimatedNumber } from './components/AnimatedNumber';
import { AdminTraderPanel } from './components/AdminTraderPanel';
import { EmailOptInModal } from './components/EmailOptInModal';
import { NotificationCenter } from './components/NotificationCenter';
import { NotificationOptInModal } from './components/NotificationOptInModal';
import { KycVerificationModal } from './components/KycVerificationModal';
import { NotificationProvider } from './contexts/NotificationContext';
import { PromoLandingPage } from './components/PromoLandingPage';
import { ReferralPromotionalKit } from './components/ReferralPromotionalKit';
import { getPromoCampaignBySlug, PromoCampaign } from './src/data/promoCampaigns';
import {
  bindTelegramSession,
  clearPendingOAuthHandoff,
  getInMemoryToken,
  isEmbeddedContext,
  loadPendingOAuthHandoff,
  OAuthHandoffDetail,
  pollOAuthHandoff,
  prewarmOAuthHandoff,
  setInMemoryToken,
} from './src/services/authService';
import {
  ReferralAttribution,
  REFERRAL_ATTRIBUTION_WINDOW_MS,
  REFERRAL_PERMANENT_STORAGE_KEY,
  clearClientReferralAttribution,
  formatRemaining24hWindow,
  generateReferralVisitorId,
  loadClientReferralAttribution,
  markPermanentReferral,
  saveClientReferralAttribution,
} from './src/services/referralCookie';
import { useTelegramHomeScreen } from './hooks/useTelegramHomeScreen';
import { OfflineIndicator } from './components/TelegramDesktopButton';
import {
  buildTelegramBotReferralLink,
  buildTelegramDotMeBotReferralLink,
  buildTelegramDotMeMiniAppReferralLink,
  buildTelegramMiniAppReferralLink,
  getTelegramBotUsername,
  getTelegramInitData,
  getTelegramMiniAppBaseUrl,
  getTelegramStartParam,
  getTelegramWebApp,
  handleExternalLinkClick,
  isTelegramMiniApp,
  openExternalUrlSafely,
} from './src/services/telegramService';
import {
  WITHDRAW_METHODS,
  WithdrawMethodId,
  getWithdrawMethodLabel,
} from './src/data/withdrawMethods';
import {
  AppLanguageCode,
  APP_LANGUAGE_STORAGE_KEY,
  SUPPORTED_LANGUAGES,
  TRANSLATIONS,
  getLanguageMeta,
  getSavedLanguage,
} from './src/i18n/translations';

const TradingChart = lazy(() => import('./components/TradingChart'));
import { 
  ChevronDown, 
  User, 
  LogOut, 
  ExternalLink, 
  Copy, 
  CheckCircle2, 
  AlertCircle,
  Clock,
  ArrowUpRight,
  ArrowDownRight,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  RefreshCw,
  Eraser,
  CreditCard,
  Smartphone,
  Globe,
  Bitcoin,
  History as HistoryIcon,
  Wallet,
  Users,
  LifeBuoy,
  Lock,
  Sun,
  Moon,
  X,
  BookOpen,
  ShieldAlert,
  MessageCircle,
  FileText,
  Loader2,
  Star,
  Search,
  Zap,
  ChevronRight,
  Activity,
  Mail,
  MousePointerClick,
  UserPlus,
  MonitorDown,
  Send,
  HelpCircle,
  Languages,
  Target,
  Gauge,
  Shield
} from 'lucide-react';
import { format } from 'date-fns';
import { motion, AnimatePresence } from 'framer-motion';

import ErrorBoundary from './components/ErrorBoundary';

const TIMEFRAMES: Timeframe[] = ['1t', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '1h', '2h', '4h', '8h', '24h'];

const TRADE_PREFS_STORAGE_KEY = 'bynex_trade_prefs_v1';

interface TradePrefsState {
  timeframe: Timeframe;
  tradeType: TradeType;
  userBarrier: string;
  stake: number;
  basis: 'stake' | 'payout';
  duration: number;
  durationUnit: 't' | 's' | 'm' | 'h' | 'd';
  multiplier: number;
  takeProfitEnabled: boolean;
  takeProfit: string;
  stopLossEnabled: boolean;
  stopLoss: string;
  cancellationEnabled: boolean;
  cancellationDuration: string;
}

const DEFAULT_TRADE_PREFS: TradePrefsState = {
  timeframe: '1m',
  tradeType: 'CALL',
  userBarrier: '+1',
  stake: 10,
  basis: 'stake',
  duration: 2,
  durationUnit: 'm',
  multiplier: 100,
  takeProfitEnabled: false,
  takeProfit: '10',
  stopLossEnabled: false,
  stopLoss: '5',
  cancellationEnabled: false,
  cancellationDuration: '15m',
};

const loadTradePrefs = (): TradePrefsState => {
  try {
    const raw = localStorage.getItem(TRADE_PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_TRADE_PREFS;
    const parsed = JSON.parse(raw) as Partial<TradePrefsState>;
    return {
      timeframe: TIMEFRAMES.includes(parsed.timeframe as Timeframe) ? (parsed.timeframe as Timeframe) : DEFAULT_TRADE_PREFS.timeframe,
      tradeType: parsed.tradeType && ['CALL', 'PUT', 'HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH', 'MULTUP', 'MULTDOWN', 'MULTIPLIER'].includes(parsed.tradeType)
        ? parsed.tradeType
        : DEFAULT_TRADE_PREFS.tradeType,
      userBarrier: typeof parsed.userBarrier === 'string' ? parsed.userBarrier : DEFAULT_TRADE_PREFS.userBarrier,
      stake: typeof parsed.stake === 'number' && Number.isFinite(parsed.stake) && parsed.stake > 0 ? parsed.stake : DEFAULT_TRADE_PREFS.stake,
      basis: parsed.basis === 'payout' ? 'payout' : 'stake',
      duration: typeof parsed.duration === 'number' && Number.isFinite(parsed.duration) && parsed.duration >= 1
        ? Math.floor(parsed.duration)
        : DEFAULT_TRADE_PREFS.duration,
      durationUnit: parsed.durationUnit && ['t', 's', 'm', 'h', 'd'].includes(parsed.durationUnit)
        ? parsed.durationUnit
        : DEFAULT_TRADE_PREFS.durationUnit,
      multiplier: typeof parsed.multiplier === 'number' && Number.isFinite(parsed.multiplier) && parsed.multiplier > 0
        ? parsed.multiplier
        : DEFAULT_TRADE_PREFS.multiplier,
      takeProfitEnabled: Boolean(parsed.takeProfitEnabled),
      takeProfit: typeof parsed.takeProfit === 'string' ? parsed.takeProfit : DEFAULT_TRADE_PREFS.takeProfit,
      stopLossEnabled: Boolean(parsed.stopLossEnabled),
      stopLoss: typeof parsed.stopLoss === 'string' ? parsed.stopLoss : DEFAULT_TRADE_PREFS.stopLoss,
      cancellationEnabled: Boolean(parsed.cancellationEnabled) && !parsed.takeProfitEnabled && !parsed.stopLossEnabled,
      cancellationDuration: typeof parsed.cancellationDuration === 'string' && parsed.cancellationDuration
        ? parsed.cancellationDuration
        : DEFAULT_TRADE_PREFS.cancellationDuration,
    };
  } catch {
    return DEFAULT_TRADE_PREFS;
  }
};

interface UserReferralDashboardData {
  userId: string;
  balance: number;
  totalReferrals: number;
  clicks: number;
  visits: number;
  signups: number;
  conversionRate: number;
  totalCommissionEarned: number;
  trafficBySource: Array<{ source: string; clicks: number; signups: number }>;
  referrals: Array<{ referrerId: string; referredUserId: string; firstTradedAt: string }>;
  history: Array<{
    id: string;
    kind: 'click' | 'visit' | 'signup' | 'commission';
    referrerId: string;
    referredUserId: string | null;
    source: string;
    amount: number;
    contractId: string | null;
    timestamp: string;
  }>;
  payoutHistory?: WithdrawalRequest[];
}

const getPromoSlugFromWindow = (): string | null => {
  if (typeof window === 'undefined') return null;
  const pathMatch = window.location.pathname.match(/^\/promo\/([a-z0-9-]+)/i);
  if (pathMatch?.[1]) return pathMatch[1].toLowerCase();
  const querySlug = new URLSearchParams(window.location.search).get('promo');
  return querySlug ? querySlug.trim().toLowerCase() : null;
};

const App: React.FC = () => {
  const [isAdminRoute, setIsAdminRoute] = useState(() =>
    typeof window !== 'undefined' && window.location.pathname.toLowerCase().startsWith('/admintrader')
  );
  const [promoSlug, setPromoSlug] = useState<string | null>(() => getPromoSlugFromWindow());
  const [previewPromoCampaign, setPreviewPromoCampaign] = useState<PromoCampaign | null>(null);
  const [currentView, setCurrentView] = useState<AppView>(AppView.TRADE);

  useEffect(() => {
    const onPopState = () => {
      setIsAdminRoute(window.location.pathname.toLowerCase().startsWith('/admintrader'));
      setPromoSlug(getPromoSlugFromWindow());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Responsive layout state & hook integrations
  const { isMobile } = useMobileLayout();
  const { drawingMode, setDrawingMode } = useDrawings();

  const [mobileIndicatorsOpen, setMobileIndicatorsOpen] = useState(false);
  const [mobileDrawingsOpen, setMobileDrawingsOpen] = useState(false);
  const [mobileSettingsOpen, setMobileSettingsOpen] = useState(false);
  const [mobileAIOpen, setMobileAIOpen] = useState(false);
  const [mobileTradingOpen, setMobileTradingOpen] = useState(false);
  
  const Footer = () => (
    <div className="py-3 px-4 text-center border-t border-white/5 mt-4">
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-[9px] font-black uppercase tracking-widest text-gray-400 mb-1.5">
        <button onClick={() => setCurrentView(AppView.DISCLAIMER)} className="hover:text-white transition-colors">Risk &amp; Disclaimer</button>
        <button onClick={() => setCurrentView(AppView.PRIVACY)} className="hover:text-white transition-colors">Privacy Policy</button>
        <button onClick={() => setCurrentView(AppView.TERMS)} className="hover:text-white transition-colors">Terms &amp; Conditions</button>
        <button onClick={() => setCurrentView(AppView.CONTACT)} className="hover:text-white transition-colors">Contact</button>
      </div>
      <p className="text-[10px] font-black uppercase tracking-[0.1em] text-white leading-none">Bynex Trader</p>
      <p className="text-[10px] font-medium text-gray-400 max-w-xl mx-auto leading-relaxed mt-1.5">
        Bynex Trader is an independent charting and analytics interface, not a broker or financial advisor. All accounts, balances, deposits, and funds are managed directly by Deriv. Trading involves high risk of loss; users are responsible for complying with their local laws and applicable jurisdiction restrictions.
      </p>
    </div>
  );

  const [oauthHandoff, setOauthHandoff] = useState<OAuthHandoffDetail | null>(() => loadPendingOAuthHandoff());

  // ============================================================================
  // Deriv OAuth 2.0 PKCE Callback Handler
  // Process the '?code=...&state=...' redirect from Deriv
  // ============================================================================
  useEffect(() => {
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    const state = urlParams.get('state');
    const errorParam = urlParams.get('error');
    const errorDescription = urlParams.get('error_description');
    const isCallbackPath = window.location.pathname.startsWith('/callback');
    const currentHash = window.location.hash || '';

    const cleanCallbackParamsFromUrl = () => {
      const currentUrl = new URL(window.location.href);
      currentUrl.searchParams.delete('code');
      currentUrl.searchParams.delete('state');
      currentUrl.searchParams.delete('error');
      currentUrl.searchParams.delete('error_description');
      const basePath = currentUrl.pathname.startsWith('/callback') ? '/' : currentUrl.pathname;
      const cleanPath = basePath + (currentUrl.search || '') + currentHash;
      try {
        window.history.replaceState({}, '', cleanPath);
      } catch {
        // ignore history API errors in restricted webviews
      }
    };

    if (errorParam || errorDescription || code || state) {
      // 1. Prevent duplicate execution of the exact same code on re-render / reload
      if (code) {
        let processedCode: string | null = null;
        try {
          processedCode = sessionStorage.getItem('processed_oauth_code');
        } catch {
          processedCode = null;
        }
        if (processedCode === code) {
          cleanCallbackParamsFromUrl();
          return;
        }
        try {
          sessionStorage.setItem('processed_oauth_code', code);
        } catch {
          // ignore storage quota errors
        }
      }

      // 2. Clean URL parameters from browser bar while preserving captured code & state values
      cleanCallbackParamsFromUrl();

      const processCallback = async () => {
        try {
          const { handleOAuthCallback } = await import('./src/services/authService');
          const { token, refreshToken, expiresAt, returnTo, handoffCompleted, handoffSource } = await handleOAuthCallback(
            code,
            state,
            errorParam || errorDescription
          );

          clearPendingOAuthHandoff();
          window.dispatchEvent(new CustomEvent('OAUTH_SUCCESS_REDIRECT', {
            detail: { token, refreshToken: refreshToken || null, expiresAt }
          }));
          try {
            const targetReturn = (returnTo || '/') + (currentHash.includes('tgWebApp') ? currentHash : '');
            window.history.replaceState({}, '', targetReturn);
          } catch {
            // ignore
          }

          if (typeof BroadcastChannel !== 'undefined') {
            try {
              const ch = new BroadcastChannel('bynex_oauth_completed');
              ch.postMessage({ ok: true });
              ch.close();
            } catch {
              // ignore
            }
          }

          if (handoffCompleted && !isTelegramMiniApp()) {
            setHandoffReturnSource(handoffSource || 'telegram');
            if (handoffSource !== 'telegram') {
              try {
                if (window.opener && !window.opener.closed) {
                  window.opener.postMessage({ type: 'BYNEX_OAUTH_HANDOFF_DONE' }, window.location.origin);
                  window.close();
                }
              } catch {
                // ignore cross-origin opener errors
              }
            }
            setShowTelegramReturnModal(true);
          }
        } catch (err: unknown) {
          window.dispatchEvent(new Event('OAUTH_CALLBACK_FAILED'));
          const errorMessage = err instanceof Error ? err.message : 'Unknown error during authentication';
          if (import.meta.env.DEV) {
            console.warn('[OAuth Callback Error]', errorMessage);
          }
          if (!errorMessage.toLowerCase().includes('cancel')) {
            setCustomAlert(errorMessage);
          }
        }
      };

      void processCallback();
    } else if (isCallbackPath) {
      cleanCallbackParamsFromUrl();
      window.dispatchEvent(new Event('OAUTH_CALLBACK_FAILED'));
    }
  }, []);

  useEffect(() => {
    const handleRedirectSuccess = (event: Event) => {
      const customEvent = event as CustomEvent;
      const { token, refreshToken, expiresAt } = customEvent.detail || {};
      if (token) {
        setInMemoryToken(token, expiresAt, refreshToken || null);
        void bindTelegramSession(token, expiresAt, refreshToken || null);
      }
      clearPendingOAuthHandoff();
      setOauthHandoff(null);
      setShowLoginModal(false);
      window.dispatchEvent(new Event('AUTH_STATE_CHANGED'));
    };
    const handleOAuthHandoff = (event: Event) => {
      const customEvent = event as CustomEvent<OAuthHandoffDetail>;
      if (customEvent?.detail?.authUrl && customEvent?.detail?.state && customEvent?.detail?.pollToken) {
        setOauthHandoff(customEvent.detail);
      }
    };
    window.addEventListener('OAUTH_SUCCESS_REDIRECT', handleRedirectSuccess);
    window.addEventListener('BYNEX_OAUTH_HANDOFF', handleOAuthHandoff);

    return () => {
      window.removeEventListener('OAUTH_SUCCESS_REDIRECT', handleRedirectSuccess);
      window.removeEventListener('BYNEX_OAUTH_HANDOFF', handleOAuthHandoff);
    };
  }, []);

  useEffect(() => {
    if (!oauthHandoff) return;
    let cancelled = false;

    const checkOnce = async () => {
      const result = await pollOAuthHandoff(oauthHandoff.state, oauthHandoff.pollToken);
      if (cancelled) return;
      if (result.status === 'completed') {
        setInMemoryToken(result.token, result.expiresAt, result.refreshToken || null);
        void bindTelegramSession(result.token, result.expiresAt, result.refreshToken || null);
        clearPendingOAuthHandoff();
        setOauthHandoff(null);
        setShowLoginModal(false);
        window.dispatchEvent(new Event('AUTH_STATE_CHANGED'));
      } else if (result.status === 'expired' || result.status === 'error') {
        clearPendingOAuthHandoff();
        setOauthHandoff(null);
        setCustomAlert(result.error || 'Authentication session expired. Please try again.');
      }
    };

    void checkOnce();

    const onResume = () => {
      if (document.visibilityState === 'visible') {
        void checkOnce();
      }
    };
    const onActivate = () => {
      void checkOnce();
    };
    const tg = getTelegramWebApp();
    tg?.onEvent?.('activated', onActivate);
    window.addEventListener('focus', onActivate);
    window.addEventListener('pageshow', onActivate);
    document.addEventListener('visibilitychange', onResume);

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('bynex_oauth_completed');
        channel.onmessage = onActivate;
      } catch {
        channel = null;
      }
    }

    const interval = setInterval(() => {
      void checkOnce();
    }, 1500);

    return () => {
      cancelled = true;
      tg?.offEvent?.('activated', onActivate);
      window.removeEventListener('focus', onActivate);
      window.removeEventListener('pageshow', onActivate);
      document.removeEventListener('visibilitychange', onResume);
      if (channel) channel.close();
      clearInterval(interval);
    };
  }, [oauthHandoff]);

  const [activeReferralAttr, setActiveReferralAttr] = useState<ReferralAttribution | null>(
    () => loadClientReferralAttribution().attribution
  );

  useEffect(() => {
    let cancelled = false;
    const urlParams = new URLSearchParams(window.location.search);
    const activePromo = getPromoSlugFromWindow();
    const tgStartParam = getTelegramStartParam();
    const tgInitData = getTelegramInitData();
    const rawRef =
      urlParams.get('startapp') ||
      urlParams.get('ref') ||
      urlParams.get('referrer') ||
      urlParams.get('affiliate') ||
      tgStartParam;
    const referralCode = rawRef ? rawRef.trim() : '';
    const utmSource = (
      urlParams.get('utm_source') ||
      urlParams.get('source') ||
      (activePromo ? `promo_${activePromo}` : tgStartParam ? 'telegram_miniapp' : referralCode ? 'referral_link' : 'direct')
    ).trim();

    const verifyTelegramInit = async (): Promise<ReferralAttribution | null> => {
      if (!tgInitData) return null;
      try {
        const res = await fetch(apiUrl('/api/telegram/verify-init'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'BynexClient',
          },
          credentials: 'include',
          body: JSON.stringify({
            initData: tgInitData,
            startParam: referralCode || tgStartParam || undefined,
          }),
        });
        if (!res.ok) return null;
        const data = await res.json();
        if (cancelled) return null;
        if (data?.recoveredSession?.access_token && !getInMemoryToken().accessToken) {
          const rec = data.recoveredSession;
          setInMemoryToken(
            String(rec.access_token),
            Number(rec.expires_at) || Date.now() + 3600 * 1000,
            rec.refresh_token || null
          );
          window.dispatchEvent(new Event('AUTH_STATE_CHANGED'));
        }
        if (!data?.attribution) return null;
        const synced = saveClientReferralAttribution(data.attribution);
        if (synced) setActiveReferralAttr(synced);
        return synced;
      } catch {
        return null;
      }
    };

    if (referralCode) {
      void verifyTelegramInit();

      const existing = loadClientReferralAttribution().attribution;
      const visitorId =
        existing && existing.referrerId.toUpperCase() === referralCode.toUpperCase()
          ? existing.visitorId
          : generateReferralVisitorId();
      const clickedAt = Date.now();
      const saved = saveClientReferralAttribution({
        referrerId: referralCode,
        source: utmSource,
        visitorId,
        clickedAt,
        expiresAt: clickedAt + REFERRAL_ATTRIBUTION_WINDOW_MS,
      });
      if (saved) {
        setActiveReferralAttr(saved);
        sessionStorage.setItem(`ref_visit_logged_${saved.visitorId}`, '1');
      }

      const sessionKey = `ref_click_logged_${referralCode}_${activePromo || 'root'}`;
      if (!sessionStorage.getItem(sessionKey)) {
        sessionStorage.setItem(sessionKey, '1');
        fetch(apiUrl('/api/referrals/track'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'BynexClient',
          },
          credentials: 'include',
          body: JSON.stringify({
            eventType: 'click',
            referrerId: referralCode,
            source: utmSource,
            landingPath: window.location.pathname,
            visitorId: saved?.visitorId || visitorId,
          }),
        })
          .then((res) => (res.ok ? res.json() : null))
          .then((data) => {
            if (cancelled || !data?.attribution) return;
            const synced = saveClientReferralAttribution(data.attribution);
            if (synced) setActiveReferralAttr(synced);
          })
          .catch(() => {
            sessionStorage.removeItem(sessionKey);
          });
      }
      return () => {
        cancelled = true;
      };
    }

    // User returned back without referral query params: check Telegram Mini App /bot attribution first, then 24h cookie
    (async () => {
      const tgVerifiedAttr = await verifyTelegramInit();
      if (cancelled) return;
      if (tgVerifiedAttr) {
        setActiveReferralAttr(tgVerifiedAttr);
        return;
      }

      const clientCheck = loadClientReferralAttribution();
      let resolvedAttr: ReferralAttribution | null = clientCheck.attribution;

      try {
        const res = await fetch(apiUrl('/api/referrals/attribution'), {
          credentials: 'include',
          headers: { 'Cache-Control': 'no-cache' },
        });
        if (res.ok) {
          const data = await res.json();
          if (data?.active && data?.attribution) {
            const synced = saveClientReferralAttribution(data.attribution);
            if (synced) resolvedAttr = synced;
          } else if (data?.expired && !clientCheck.attribution) {
            clearClientReferralAttribution();
            resolvedAttr = null;
          } else if (!data?.active && clientCheck.attribution) {
            const restoreRes = await fetch(apiUrl('/api/referrals/attribution/restore'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'X-Requested-With': 'BynexClient',
              },
              credentials: 'include',
              body: JSON.stringify(clientCheck.attribution),
            });
            if (restoreRes.ok) {
              const restoreData = await restoreRes.json();
              if (restoreData?.active && restoreData?.attribution) {
                resolvedAttr = saveClientReferralAttribution(restoreData.attribution);
              } else if (restoreData?.expired) {
                clearClientReferralAttribution();
                resolvedAttr = null;
              }
            }
          }
        }
      } catch {
        // Offline / transient error: keep valid clientCheck.attribution if within 24h
      }

      if (cancelled) return;
      setActiveReferralAttr(resolvedAttr);

      const hasSessionAuth = Boolean(localStorage.getItem('deriv_access_token'));
      const isPermanent = localStorage.getItem(REFERRAL_PERMANENT_STORAGE_KEY) === '1';
      if (resolvedAttr && !hasSessionAuth && !isPermanent) {
        const visitSessionKey = `ref_visit_logged_${resolvedAttr.visitorId}`;
        if (!sessionStorage.getItem(visitSessionKey)) {
          sessionStorage.setItem(visitSessionKey, '1');
          const returnSource = resolvedAttr.source.includes('return_24h')
            ? resolvedAttr.source
            : `${resolvedAttr.source || 'direct'} (return_24h)`;
          fetch(apiUrl('/api/referrals/track'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'BynexClient',
            },
            credentials: 'include',
            body: JSON.stringify({
              eventType: 'visit',
              referrerId: resolvedAttr.referrerId,
              source: returnSource,
              landingPath: window.location.pathname,
              visitorId: resolvedAttr.visitorId,
            }),
          }).catch(() => {
            sessionStorage.removeItem(visitSessionKey);
          });
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const [selectedSymbol, setSelectedSymbol] = useState(() => localStorage.getItem('desi_selected_symbol') || '1HZ100V');

  const [favoriteSymbols, setFavoriteSymbols] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem('desi_favorite_markets') || '[]');
    } catch {
      return [];
    }
  });

  const toggleFavorite = useCallback((symbol: string) => {
    setFavoriteSymbols(prev => {
      const updated = prev.includes(symbol)
        ? prev.filter(s => s !== symbol)
        : [...prev, symbol];
      localStorage.setItem('desi_favorite_markets', JSON.stringify(updated));
      return updated;
    });
  }, []);

  const [marketSearch, setMarketSearch] = useState('');
  const [marketCategory, setMarketCategory] = useState('favorites');

  useEffect(() => {
    if (favoriteSymbols.length === 0 && marketCategory === 'favorites') {
      setMarketCategory('all');
    }
  }, [favoriteSymbols]);

  useEffect(() => {
    localStorage.setItem('desi_selected_symbol', selectedSymbol);
  }, [selectedSymbol]);
  const initialTradePrefs = useMemo(() => loadTradePrefs(), []);
  const [timeframe, setTimeframe] = useState<Timeframe>(initialTradePrefs.timeframe);
  const [tradeType, setTradeType] = useState<TradeType>(initialTradePrefs.tradeType);
  const [userBarrier, setUserBarrier] = useState<string>(initialTradePrefs.userBarrier);
  const [tradeStake, setTradeStake] = useState<number>(initialTradePrefs.stake);
  const [tradeBasis, setTradeBasis] = useState<'stake' | 'payout'>(initialTradePrefs.basis);
  const [tradeDuration, setTradeDuration] = useState<number>(initialTradePrefs.duration);
  const [tradeDurationUnit, setTradeDurationUnit] = useState<'t' | 's' | 'm' | 'h' | 'd'>(initialTradePrefs.durationUnit);
  const [tradeMultiplier, setTradeMultiplier] = useState<number>(initialTradePrefs.multiplier);
  const [tpEnabled, setTpEnabled] = useState<boolean>(initialTradePrefs.takeProfitEnabled);
  const [takeProfit, setTakeProfit] = useState<string>(initialTradePrefs.takeProfit);
  const [slEnabled, setSlEnabled] = useState<boolean>(initialTradePrefs.stopLossEnabled);
  const [stopLoss, setStopLoss] = useState<string>(initialTradePrefs.stopLoss);
  const [cancelEnabled, setCancelEnabled] = useState<boolean>(initialTradePrefs.cancellationEnabled);
  const [cancelDuration, setCancelDuration] = useState<string>(initialTradePrefs.cancellationDuration);
  const [editingLimitContractId, setEditingLimitContractId] = useState<number | null>(null);
  const [editTpInput, setEditTpInput] = useState<string>('');
  const [editSlInput, setEditSlInput] = useState<string>('');
  const [editLimitError, setEditLimitError] = useState<string | null>(null);
  const [multiplierChartVisibility, setMultiplierChartVisibility] = useState<'selected' | 'show' | 'hide'>(() => {
    try {
      const saved = localStorage.getItem('bynex_mult_chart_vis');
      return saved === 'show' || saved === 'hide' || saved === 'selected' ? saved : 'selected';
    } catch {
      return 'selected';
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('bynex_mult_chart_vis', multiplierChartVisibility);
    } catch {
      // ignore storage quota errors
    }
  }, [multiplierChartVisibility]);

  useEffect(() => {
    try {
      const payload: TradePrefsState = {
        timeframe,
        tradeType,
        userBarrier,
        stake: tradeStake,
        basis: tradeBasis,
        duration: tradeDuration,
        durationUnit: tradeDurationUnit,
        multiplier: tradeMultiplier,
        takeProfitEnabled: tpEnabled,
        takeProfit,
        stopLossEnabled: slEnabled,
        stopLoss,
        cancellationEnabled: cancelEnabled,
        cancellationDuration: cancelDuration,
      };
      localStorage.setItem(TRADE_PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [timeframe, tradeType, userBarrier, tradeStake, tradeBasis, tradeDuration, tradeDurationUnit, tradeMultiplier, tpEnabled, takeProfit, slEnabled, stopLoss, cancelEnabled, cancelDuration]);

  const handleTradeTypeChange = useCallback((nextType: TradeType) => {
    setTradeType(nextType);
    if ((nextType === 'HIGHER' || nextType === 'TOUCH') && !userBarrier.trim()) {
      setUserBarrier('+1');
    }
  }, [userBarrier]);
  const [showAccountMenu, setShowAccountMenu] = useState(false);
  const [showAllAccounts, setShowAllAccounts] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showMarketSelector, setShowMarketSelector] = useState(false);
  const [copied, setCopied] = useState(false);
  const [referralBalance, setReferralBalance] = useState(0);
  const [totalReferrals, setTotalReferrals] = useState(0);
  const [isWithdrawing, setIsWithdrawing] = useState(false);
  const [withdrawMethod, setWithdrawMethod] = useState<WithdrawMethodId>('crypto_usdt_bep20');
  const [withdrawalRequests, setWithdrawalRequests] = useState<WithdrawalRequest[]>([]);
  const [showWithdrawVerify, setShowWithdrawVerify] = useState(false);
  const [withdrawVerifyCode, setWithdrawVerifyCode] = useState('');
  const [isSendingVerify, setIsSendingVerify] = useState(false);
  const [demoTradeCount, setDemoTradeCount] = useState(0);
  const [showDemoWarning, setShowDemoWarning] = useState(false);
  const [hideDemoWarning, setHideDemoWarning] = useState<boolean>(() => {
    try {
      return localStorage.getItem('bynex_hide_demo_real_prompt') === '1';
    } catch {
      return false;
    }
  });
  const [isResetting, setIsResetting] = useState(false);
  const [customAlert, setCustomAlert] = useState<string | null>(null);
  const [showTelegramReturnModal, setShowTelegramReturnModal] = useState(false);
  const [handoffReturnSource, setHandoffReturnSource] = useState<'telegram' | 'embedded' | 'browser'>('telegram');
  const [withdrawForm, setWithdrawForm] = useState({
    name: '',
    phone: '',
    bep20Address: '',
    amount: ''
  });
  
  // Notifications, Email Opt-In & User Referral Dashboard State
  const [showEmailOptInModal, setShowEmailOptInModal] = useState(false);
  const [emailPromptTick, setEmailPromptTick] = useState(0);
  const [showNotifOptInModal, setShowNotifOptInModal] = useState(false);
  const [userReferralData, setUserReferralData] = useState<UserReferralDashboardData | null>(null);
  const [isReferralDataLoading, setIsReferralDataLoading] = useState(false);
  const [referralRefreshTick, setReferralRefreshTick] = useState(0);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [showKycModal, setShowKycModal] = useState(false);
  const [showInAppKycModal, setShowInAppKycModal] = useState(false);
  const [showDepositPromptModal, setShowDepositPromptModal] = useState(false);
  const [depositPromptTick, setDepositPromptTick] = useState(0);
  const [copiedClientId, setCopiedClientId] = useState(false);
  const hasShownDepositPromptRef = useRef(false);
  const depositPromptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isCreatingRealAccount, setIsCreatingRealAccount] = useState(false);
  const [isSyncingAccounts, setIsSyncingAccounts] = useState(false);
  const [dismissedRealBanner, setDismissedRealBanner] = useState(false);
  const [realAccountSetupPrompt, setRealAccountSetupPrompt] = useState<{ message: string } | null>(null);
  const [copiedDirectLink, setCopiedDirectLink] = useState(false);
  const {
    isAdding: isAddingDesktop,
    canShowAddToDesktop,
    addToDesktop,
  } = useTelegramHomeScreen();
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('theme');
    if (saved) return saved as 'light' | 'dark';
    return 'dark';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);

  const [appLanguage, setAppLanguage] = useState<AppLanguageCode>(() => getSavedLanguage());

  useEffect(() => {
    try {
      localStorage.setItem(APP_LANGUAGE_STORAGE_KEY, appLanguage);
    } catch {
      // ignore storage quota errors
    }
    const meta = getLanguageMeta(appLanguage);
    document.documentElement.lang = meta.code.replace('_', '-');
    document.documentElement.dir = meta.dir;
  }, [appLanguage]);

  const t = TRANSLATIONS[appLanguage] || TRANSLATIONS.en;

  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const { 
    isConnected, 
    isReconnecting,
    isAuthLoading,
    isTrading, 
    account,
    clientId,
    availableAccounts,
    lastTick, 
    markets,
    contractsForBySymbol,
    fetchContractsFor,
    prefetchContractsFor,
    proposals,
    history,
    isHistoryLoading,
    openPositions,
    accountStatus,
    accountSettings,
    kycState,
    isPoiVerified,
    isPoaVerified,
    kycLinks,
    isAccountStatusLoading,
    sellErrors,
    error,
    success,
    send, 
    login, 
    signup,
    logout, 
    switchAccount,
    subscribeProposal,
    subscribeTicks,
    unsubscribeTicks,
    getHistory,
    sellContract,
    updateContractLimitOrder,
    cancelContract,
    clearProposals,
    proposalTrigger,
    clearError,
    resetBalance,
    createNewRealAccount,
    refreshAccounts,
    refreshAccountStatus,
    setOnTradeExecuted,
    setOnTradeClosed
  } = useDeriv();

  useEffect(() => {
    if (!account && !isAuthLoading && isEmbeddedContext()) {
      void prewarmOAuthHandoff('login');
      void prewarmOAuthHandoff('signup');
    }
  }, [account, isAuthLoading]);

  const realAccount = useMemo(
    () =>
      availableAccounts.find(acc => !acc.is_virtual && acc.currency === 'USD') ||
      availableAccounts.find(acc => !acc.is_virtual),
    [availableAccounts]
  );

  const demoAccount = useMemo(
    () =>
      availableAccounts.find(acc => acc.is_virtual) ||
      (account?.is_virtual ? account : undefined),
    [availableAccounts, account]
  );

  const referralAccountId = demoAccount?.loginid || account?.loginid || realAccount?.loginid || '';

  const allOwnAccountIds = useMemo(() => {
    const ids = new Set<string>();
    if (account?.loginid) ids.add(account.loginid);
    if (demoAccount?.loginid) ids.add(demoAccount.loginid);
    if (realAccount?.loginid) ids.add(realAccount.loginid);
    if (Array.isArray(availableAccounts)) {
      availableAccounts.forEach((acc) => {
        if (acc?.loginid) ids.add(acc.loginid);
      });
    }
    return Array.from(ids);
  }, [account?.loginid, demoAccount?.loginid, realAccount?.loginid, availableAccounts]);

  const isKycVerified = useMemo(() => {
    if (!account) return false;
    return kycState === 'verified' || (isPoiVerified && isPoaVerified);
  }, [account, kycState, isPoiVerified, isPoaVerified]);

  useEffect(() => {
    if (success) {
      setCustomAlert(success);
      clearError();
    }
  }, [success, clearError]);

  useEffect(() => {
    console.log('Account Status:', accountStatus);
  }, [accountStatus]);

  const isMultiplierTradeSelected = getTradeTypeGroup(tradeType) === 'MULTIPLIER';
  const isMultiplierVisibleOnChart =
    multiplierChartVisibility === 'show' ||
    (multiplierChartVisibility === 'selected' && isMultiplierTradeSelected);

  const openMultiplierForSymbolCount = useMemo(() => {
    return Object.values(openPositions || {}).filter((p: Record<string, unknown>) => {
      if (!p || !p.contract_id) return false;
      const sym = p.underlying_symbol || p.underlying;
      if (sym !== selectedSymbol) return false;
      const isSold = p.is_sold === 1 || p.is_sold === true || p.isSold === true;
      const status = String(p.status || '').toLowerCase();
      if (isSold || (status && status !== 'open')) return false;
      const ct = String(p.contract_type || p.type || '').toUpperCase();
      return ct === 'MULTUP' || ct === 'MULTDOWN';
    }).length;
  }, [openPositions, selectedSymbol]);

  const handleToggleMultiplierChartVisibility = useCallback(() => {
    setMultiplierChartVisibility((prev) => {
      const currentlyVisible =
        prev === 'show' || (prev === 'selected' && getTradeTypeGroup(tradeType) === 'MULTIPLIER');
      if (currentlyVisible) {
        return getTradeTypeGroup(tradeType) === 'MULTIPLIER' ? 'hide' : 'selected';
      }
      return getTradeTypeGroup(tradeType) === 'MULTIPLIER' ? 'selected' : 'show';
    });
  }, [tradeType]);

  const filteredOpenPositions = useMemo(() => {
    return Object.values(openPositions || {}).filter((p: Record<string, unknown>) => {
      if (!p || !p.contract_id) return false;
      const sym = p.underlying_symbol || p.underlying;
      if (sym !== selectedSymbol) return false;
      const isSold = p.is_sold === 1 || p.is_sold === true || p.isSold === true;
      const status = String(p.status || '').toLowerCase();
      if (isSold || (status && status !== 'open')) return false;
      const ct = String(p.contract_type || p.type || '').toUpperCase();
      if ((ct === 'MULTUP' || ct === 'MULTDOWN') && !isMultiplierVisibleOnChart) {
        return false;
      }
      return true;
    });
  }, [openPositions, selectedSymbol, isMultiplierVisibleOnChart]);

  const openPositionsList = useMemo(() => {
    return Object.values(openPositions || {}).filter((p: Record<string, unknown>) => {
      if (!p || !p.contract_id) return false;
      const isSold = p.is_sold === 1 || p.is_sold === true || p.isSold === true;
      const status = String(p.status || '').toLowerCase();
      return !isSold && status === 'open';
    });
  }, [openPositions]);

  const closedHistoryList = useMemo(() => {
    return (history || []).filter((t: any) => {
      if (!t || !t.contract_id) return false;
      const status = String(t.status || '').toLowerCase();
      const isSold = t.is_sold === 1 || t.is_sold === true || t.isSold === true;
      return status !== 'open' || isSold;
    });
  }, [history]);

  const getMarketName = useCallback((symbol: string, shortcode?: string) => {
    if (shortcode) {
      // Try to find market by checking if shortcode contains the symbol
      const marketByShortcode = markets.find(m => shortcode.includes(`_${m.underlying_symbol}_`));
      if (marketByShortcode) return marketByShortcode.underlying_symbol_name;
    }
    const market = markets.find(m => m.underlying_symbol === symbol);
    return market ? market.underlying_symbol_name : symbol;
  }, [markets]);

  const getTradeTypeDisplay = useCallback((type: string, shortcode?: string) => {
    if (shortcode && (type === 'CALL' || type === 'PUT')) {
      // If the shortcode has a non-zero barrier (e.g., S10P, S-5P), it's Higher/Lower
      // S0P means it's a standard Rise/Fall trade
      const barrierMatch = shortcode.match(/_S(-?\d+(\.\d+)?)P_/);
      if (barrierMatch && barrierMatch[1] !== '0') {
        return type === 'CALL' ? 'Higher' : 'Lower';
      }
    }
    if (type === 'CALL') return 'Rise';
    if (type === 'PUT') return 'Fall';
    if (type === 'HIGHER') return 'Higher';
    if (type === 'LOWER') return 'Lower';
    if (type === 'TOUCH' || type === 'ONETOUCH') return 'Touch';
    if (type === 'NOTOUCH') return 'No Touch';
    if (type === 'MULTUP') return 'Multiplier Up';
    if (type === 'MULTDOWN') return 'Multiplier Down';
    return type?.replace('_', ' ');
  }, []);

  const manualTradeIds = useRef<Set<number>>((() => {
    try {
      const saved = JSON.parse(localStorage.getItem('bynex_manual_trades') || '[]');
      if (Array.isArray(saved)) {
        return new Set(saved.map((id) => Number(id)).filter((id) => Number.isFinite(id) && id > 0));
      }
    } catch {
      // ignore invalid stored manual trades
    }
    return new Set<number>();
  })());

  const manualTradeMetaRef = useRef<Map<number, { accountId: string; proof?: string }>>((() => {
    const map = new Map<number, { accountId: string; proof?: string }>();
    try {
      const saved = JSON.parse(localStorage.getItem('bynex_manual_trade_meta') || '{}');
      if (saved && typeof saved === 'object') {
        Object.entries(saved).forEach(([k, v]) => {
          const cid = Number(k);
          const entry = v as { accountId?: unknown; proof?: unknown } | null;
          if (Number.isFinite(cid) && cid > 0 && entry && typeof entry.accountId === 'string' && entry.accountId.trim()) {
            map.set(cid, {
              accountId: entry.accountId.trim(),
              proof: typeof entry.proof === 'string' ? entry.proof : undefined,
            });
          }
        });
      }
    } catch {
      // ignore invalid stored manual trade metadata
    }
    return map;
  })());

  const pendingTradeProofsRef = useRef<Map<number, Promise<string | null>>>(new Map());
  const processingTradeIdsRef = useRef<Set<number>>(new Set());

  const persistManualTradeIds = useCallback(() => {
    try {
      const recentIds = Array.from(manualTradeIds.current).slice(-100);
      localStorage.setItem('bynex_manual_trades', JSON.stringify(recentIds));
      const metaObj: Record<string, { accountId: string; proof?: string }> = {};
      recentIds.forEach((cid) => {
        const meta = manualTradeMetaRef.current.get(cid);
        if (meta) metaObj[String(cid)] = meta;
      });
      localStorage.setItem('bynex_manual_trade_meta', JSON.stringify(metaObj));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const isMultiplierTrade = (contractType?: unknown, shortcode?: unknown): boolean => {
    const ct = String(contractType || '').trim().toUpperCase();
    const sc = String(shortcode || '').trim().toUpperCase();
    return ct === 'MULTUP' || ct === 'MULTDOWN' || sc.startsWith('MULTUP_') || sc.startsWith('MULTDOWN_');
  };

  const registerBynexTradeOnServer = useCallback(
    async (userId: string, contractId: number, buyPrice: number, contractType?: string, shortcode?: string): Promise<string | null> => {
      const { accessToken } = getInMemoryToken();
      if (!accessToken) return null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const res = await fetch(apiUrl('/api/bynex-trades/register'), {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'BynexClient',
              Authorization: `Bearer ${accessToken}`,
            },
            credentials: 'include',
            body: JSON.stringify({
              userId,
              contractId,
              buyPrice,
              appId: NEW_APP_ID.toString(),
              contractType,
              shortcode,
            }),
          });
          if (res.ok) {
            const data = await res.json();
            if (typeof data?.tradeProof === 'string' && data.tradeProof) {
              return data.tradeProof;
            }
          }
        } catch {
          // retry once on transient network blip
        }
      }
      return null;
    },
    []
  );

  const handleTradeExecuted = useCallback((trade: {
    contract_id?: number | string;
    isManual?: boolean;
    accountId?: string;
    buy_price?: number | string;
    contractType?: string;
    shortcode?: string;
  }) => {
    const activeLoginId = (typeof trade.accountId === 'string' && trade.accountId.trim()) || account?.loginid || '';
    const isVirtualTrade = !activeLoginId || isDemoAccount(activeLoginId) || Boolean(account?.is_virtual && activeLoginId === account.loginid);

    if (trade.contract_id) {
      const contractId = Number(trade.contract_id);
      const isMultiplier = isMultiplierTrade(trade.contractType, trade.shortcode);
      if (trade.isManual === true && !isMultiplier && Number.isFinite(contractId) && contractId > 0 && activeLoginId && !isVirtualTrade) {
        manualTradeIds.current.add(contractId);
        manualTradeMetaRef.current.set(contractId, { accountId: activeLoginId });
        persistManualTradeIds();

        const buyPrice = parseFloat(String(trade.buy_price || 0)) || 0;
        const proofPromise = registerBynexTradeOnServer(activeLoginId, contractId, buyPrice, trade.contractType, trade.shortcode)
          .then((proof) => {
            if (proof) {
              const existing = manualTradeMetaRef.current.get(contractId);
              manualTradeMetaRef.current.set(contractId, {
                accountId: existing?.accountId || activeLoginId,
                proof,
              });
              persistManualTradeIds();
            }
            return proof;
          })
          .finally(() => {
            pendingTradeProofsRef.current.delete(contractId);
          });
        pendingTradeProofsRef.current.set(contractId, proofPromise);
      }

      if (isVirtualTrade) {
        // Track demo trades and show warning every 5 trades unless user opted out
        setDemoTradeCount(prev => {
          const newCount = prev + 1;
          let optedOut = hideDemoWarning;
          try {
            if (localStorage.getItem('bynex_hide_demo_real_prompt') === '1') {
              optedOut = true;
            }
          } catch {
            // ignore storage access errors
          }
          if (!optedOut && newCount % 5 === 0) {
            setShowDemoWarning(true);
          }
          return newCount;
        });
      }
    }
  }, [account, hideDemoWarning, persistManualTradeIds, registerBynexTradeOnServer]);

  const handleTradeClosed = useCallback(async (contract: Record<string, unknown>) => {
    const contractId = Number(contract.contract_id);
    if (!Number.isFinite(contractId) || contractId <= 0) return;
    if (contract.profit === undefined && contract.buy_price === undefined) return;

    // Only track commission if trade was initiated manually inside Bynex Trader (excludes deriv.com synced trades)
    if (!manualTradeIds.current.has(contractId)) {
      if (import.meta.env.DEV) {
        console.log(`[REFER] Skipping non-manual / external Deriv.com trade: ${contractId}`);
      }
      return;
    }

    if (processingTradeIdsRef.current.has(contractId)) return;

    const meta = manualTradeMetaRef.current.get(contractId);
    const tradeAccountId =
      (typeof contract.account_id === 'string' && contract.account_id.trim()) ||
      meta?.accountId ||
      account?.loginid ||
      '';

    if (!tradeAccountId || isDemoAccount(tradeAccountId) || isMultiplierTrade(contract.contract_type, contract.shortcode)) {
      manualTradeIds.current.delete(contractId);
      manualTradeMetaRef.current.delete(contractId);
      persistManualTradeIds();
      return;
    }

    processingTradeIdsRef.current.add(contractId);

    try {
      const inflightProof = pendingTradeProofsRef.current.get(contractId);
      const awaitedProof = inflightProof ? await inflightProof : undefined;
      const tradeProof = awaitedProof || manualTradeMetaRef.current.get(contractId)?.proof;

      const clientAttr = loadClientReferralAttribution().attribution;
      const rawStoredRef =
        clientAttr?.referrerId ||
        activeReferralAttr?.referrerId ||
        localStorage.getItem('desi_ref') ||
        localStorage.getItem('referral_code');
      const candidateRef = rawStoredRef ? rawStoredRef.trim() : '';
      const isSelfRef = candidateRef
        ? allOwnAccountIds.some((id) => id.toUpperCase() === candidateRef.toUpperCase())
        : false;
      const storedRef = candidateRef && !isSelfRef ? candidateRef : null;
      const { accessToken } = getInMemoryToken();

      const res = await fetch(apiUrl('/api/process-trade'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BynexClient',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          userId: tradeAccountId,
          contractId,
          profit: parseFloat(String(contract.profit || 0)),
          buyPrice: parseFloat(String(contract.buy_price || contract.amount || contract.payout || 0)),
          appId: NEW_APP_ID.toString(),
          contractType: typeof contract.contract_type === 'string' ? contract.contract_type : undefined,
          shortcode: typeof contract.shortcode === 'string' ? contract.shortcode : undefined,
          tradeProof,
          referrerId: storedRef || undefined,
          relatedAccountIds: allOwnAccountIds,
        })
      });
      const data = await res.json();
      if (data.success || data.skipped) {
        // Remove from manual set after processing or intentional exclusion
        manualTradeIds.current.delete(contractId);
        manualTradeMetaRef.current.delete(contractId);
        persistManualTradeIds();

        if (data.success && !data.skipped) {
          // Fetch updated balance and total referrals from server after successful commission recording
          const balTargetId = referralAccountId || tradeAccountId;
          const balRes = await fetch(apiUrl(`/api/referral-balance/${encodeURIComponent(balTargetId)}`), {
            headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
            credentials: 'include',
          });
          if (balRes.ok) {
            const balData = await balRes.json();
            setReferralBalance(balData.balance || 0);
            if (balData.totalReferrals !== undefined) {
              setTotalReferrals(balData.totalReferrals);
            }
          }
        }
      }
    } catch (err) {
      console.error("Failed to record trade:", err);
    } finally {
      processingTradeIdsRef.current.delete(contractId);
    }
  }, [account, referralAccountId, allOwnAccountIds, activeReferralAttr?.referrerId, persistManualTradeIds]);

  const [hasSentWelcome, setHasSentWelcome] = useState(false);

  useEffect(() => {
    if (account && !hasSentWelcome) {
      // Send welcome message
      fetch(apiUrl('/api/send-welcome-message'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: account.loginid })
      }).then(() => setHasSentWelcome(true)).catch(err => console.error("Failed to send welcome message:", err));
    }
  }, [account, hasSentWelcome]);

  useEffect(() => {
    if (setOnTradeExecuted) {
      setOnTradeExecuted(handleTradeExecuted);
    }
    if (setOnTradeClosed) {
      setOnTradeClosed(handleTradeClosed);
    }
  }, [setOnTradeExecuted, setOnTradeClosed, handleTradeExecuted, handleTradeClosed]);

  useEffect(() => {
    if (!account) {
      setReferralBalance(0);
      setTotalReferrals(0);
      setUserReferralData(null);
    }
  }, [account]);

  const fetchUserReferralDashboard = useCallback(async (userId: string) => {
    if (!userId) return;
    const { accessToken } = getInMemoryToken();
    setIsReferralDataLoading(true);
    try {
      const res = await fetch(apiUrl(`/api/referrals/user/${encodeURIComponent(userId)}?t=${Date.now()}`), {
        headers: {
          'Cache-Control': 'no-cache',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: 'include',
      });
      if (res.ok) {
        const data = await res.json();
        setUserReferralData(data);
        if (typeof data.balance === 'number') setReferralBalance(data.balance);
        if (typeof data.totalReferrals === 'number') setTotalReferrals(data.totalReferrals);
      }
    } catch {
      // ignore transient network errors
    } finally {
      setIsReferralDataLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!account?.loginid) return;

    if (referralAccountId) {
      void fetchUserReferralDashboard(referralAccountId);
    }

    // Wait until availableAccounts finishes loading so self-referrals and Real+Demo sibling IDs are evaluated together
    if (availableAccounts.length === 0) return;

    const ownUpper = new Set(allOwnAccountIds.map((id) => id.toUpperCase()));
    const clientAttr = loadClientReferralAttribution().attribution;
    const rawRef =
      activeReferralAttr?.referrerId ||
      clientAttr?.referrerId ||
      localStorage.getItem('desi_ref') ||
      localStorage.getItem('referral_code');
    const storedRef = rawRef ? rawRef.trim() : '';

    // Clear accidental self-referral if user clicked their own link across Demo or Real accounts
    if (storedRef && ownUpper.has(storedRef.toUpperCase())) {
      clearClientReferralAttribution({ clearPermanent: true });
      setActiveReferralAttr(null);
      fetch(apiUrl('/api/referrals/attribution/clear'), {
        method: 'POST',
        headers: { 'X-Requested-With': 'BynexClient' },
        credentials: 'include',
      }).catch(() => {
        // ignore cleanup error
      });
      return;
    }

    const canonicalUserId = realAccount?.loginid || account.loginid;
    const accountSetSig = [...allOwnAccountIds].sort().join(',');

    if (storedRef) {
      const signupKey = `ref_signup_synced_${canonicalUserId}`;
      const targetSig = `${storedRef}:${accountSetSig}`;
      if (localStorage.getItem(signupKey) !== targetSig) {
        localStorage.setItem(signupKey, targetSig);
        const savedSource =
          activeReferralAttr?.source ||
          clientAttr?.source ||
          localStorage.getItem('desi_ref_source') ||
          'oauth_login';
        fetch(apiUrl('/api/referrals/track'), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Requested-With': 'BynexClient',
          },
          credentials: 'include',
          body: JSON.stringify({
            eventType: 'signup',
            referrerId: storedRef,
            referredUserId: canonicalUserId,
            relatedAccountIds: allOwnAccountIds,
            source: savedSource,
            visitorId: activeReferralAttr?.visitorId || clientAttr?.visitorId,
          }),
        })
          .then((res) => {
            if (!res.ok) {
              localStorage.removeItem(signupKey);
            } else {
              markPermanentReferral(storedRef);
            }
          })
          .catch(() => {
            localStorage.removeItem(signupKey);
          });
      } else {
        markPermanentReferral(storedRef);
      }
      return;
    }

    // Sync sibling accounts OR check server-side 24h HttpOnly cookie if localStorage lost desi_ref
    const aliasSyncKey = `bynex_ref_alias_sync_${accountSetSig}`;
    if (!sessionStorage.getItem(aliasSyncKey)) {
      sessionStorage.setItem(aliasSyncKey, '1');
      const { accessToken } = getInMemoryToken();
      fetch(apiUrl('/api/referrals/sync-accounts'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BynexClient',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: 'include',
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const resolvedRef = typeof data?.referrerId === 'string' ? data.referrerId.trim() : '';
          if (resolvedRef && !ownUpper.has(resolvedRef.toUpperCase())) {
            markPermanentReferral(resolvedRef);
            if (referralAccountId) {
              void fetchUserReferralDashboard(referralAccountId);
            }
          }
        })
        .catch(() => {
          sessionStorage.removeItem(aliasSyncKey);
        });
    }
  }, [account?.loginid, referralAccountId, realAccount?.loginid, availableAccounts.length, allOwnAccountIds, activeReferralAttr, fetchUserReferralDashboard]);

  // Refresh user referral analytics when visiting Refer & Earn or when Admin restores backups
  useEffect(() => {
    if (currentView === AppView.REFER && referralAccountId) {
      void fetchUserReferralDashboard(referralAccountId);
    }
  }, [currentView, referralAccountId, fetchUserReferralDashboard, referralRefreshTick]);

  useEffect(() => {
    const triggerRefresh = () => {
      setReferralRefreshTick((t) => t + 1);
      if (referralAccountId) {
        void fetchUserReferralDashboard(referralAccountId);
      }
    };
    window.addEventListener('BYNEX_REFERRALS_RESTORED', triggerRefresh);
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel('bynex_referrals_updated');
      channel.onmessage = triggerRefresh;
    }
    return () => {
      window.removeEventListener('BYNEX_REFERRALS_RESTORED', triggerRefresh);
      if (channel) channel.close();
    };
  }, [referralAccountId, fetchUserReferralDashboard]);

  const isCallbackRoute = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const sp = new URLSearchParams(window.location.search);
    return window.location.pathname.startsWith('/callback') || sp.has('code');
  }, []);

  const isPopupBlockedRoute =
    isAdminRoute ||
    Boolean(promoSlug) ||
    Boolean(previewPromoCampaign) ||
    isCallbackRoute;

  const guardedSignup = useCallback(() => {
    void signup();
  }, [signup]);

  // Non-intrusive Email Alerts opt-in prompt after dwell time
  useEffect(() => {
    const handleOpenOptIn = () => setShowEmailOptInModal(true);
    window.addEventListener('OPEN_EMAIL_OPTIN_MODAL', handleOpenOptIn);

    if (isPopupBlockedRoute) {
      return () => window.removeEventListener('OPEN_EMAIL_OPTIN_MODAL', handleOpenOptIn);
    }
    if (localStorage.getItem('bynex_email_optin_done') || sessionStorage.getItem('bynex_email_optin_dismissed')) {
      return () => window.removeEventListener('OPEN_EMAIL_OPTIN_MODAL', handleOpenOptIn);
    }
    const timer = setTimeout(() => {
      const anotherModalOpen =
        showNotifOptInModal ||
        showKycModal ||
        showInAppKycModal ||
        showDepositPromptModal ||
        showLoginModal ||
        showDemoWarning;

      if (anotherModalOpen) {
        setEmailPromptTick((t) => t + 1);
        return;
      }

      setShowEmailOptInModal(true);
    }, emailPromptTick > 0 ? 7000 : 22000);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('OPEN_EMAIL_OPTIN_MODAL', handleOpenOptIn);
    };
  }, [
    isPopupBlockedRoute,
    emailPromptTick,
    showNotifOptInModal,
    showKycModal,
    showInAppKycModal,
    showDepositPromptModal,
    showLoginModal,
    showDemoWarning,
  ]);

  // Recurring 30-Minute KYC Verification Reminder Popup (checks Real account KYC even while in Demo)
  useEffect(() => {
    if (isPopupBlockedRoute || !account || !realAccount || isKycVerified) {
      setShowKycModal(false);
      return;
    }

    const THIRTY_MINS = 30 * 60 * 1000;
    const lastShownStr = localStorage.getItem('kyc_popup_last_shown');
    const nowTs = Date.now();

    if (!lastShownStr || nowTs - parseInt(lastShownStr, 10) >= THIRTY_MINS) {
      const initialTimer = setTimeout(() => {
        setShowKycModal(true);
        localStorage.setItem('kyc_popup_last_shown', String(Date.now()));
      }, 3500);

      return () => clearTimeout(initialTimer);
    }

    const interval = setInterval(() => {
      if (!isKycVerified && account && realAccount) {
        setShowKycModal(true);
        localStorage.setItem('kyc_popup_last_shown', String(Date.now()));
      }
    }, THIRTY_MINS);

    return () => clearInterval(interval);
  }, [isPopupBlockedRoute, account, realAccount, isKycVerified]);

  // Random-interval Deposit Prompt when Real account signup & KYC are complete and balance is 0
  const needsRealDepositPrompt = useMemo(() => {
    if (isPopupBlockedRoute || !account || !realAccount || !isKycVerified) return false;
    const realBal = Number(realAccount.balance ?? 0);
    const activeBal = account.is_virtual ? realBal : Number(account.balance ?? 0);
    return realBal <= 0 && activeBal <= 0;
  }, [isPopupBlockedRoute, account, realAccount, isKycVerified]);

  useEffect(() => {
    if (depositPromptTimerRef.current) {
      clearTimeout(depositPromptTimerRef.current);
      depositPromptTimerRef.current = null;
    }

    if (!needsRealDepositPrompt) {
      setShowDepositPromptModal(false);
      return;
    }

    if (showDepositPromptModal) {
      return;
    }

    const delayMs = hasShownDepositPromptRef.current
      ? 45000 + Math.floor(Math.random() * 75000) // Repeat after random 45s-120s
      : 18000 + Math.floor(Math.random() * 24000); // Initial prompt after random 18s-42s

    depositPromptTimerRef.current = setTimeout(() => {
      const otherModalOpen =
        showNotifOptInModal ||
        showKycModal ||
        showInAppKycModal ||
        showEmailOptInModal ||
        showLoginModal ||
        showDemoWarning ||
        currentView === AppView.CASHIER;

      if (otherModalOpen) {
        // Reschedule quietly after a shorter random window if user is busy in another dialog/cashier
        setDepositPromptTick((prev) => prev + 1);
        return;
      }

      hasShownDepositPromptRef.current = true;
      setShowDepositPromptModal(true);
    }, delayMs);

    return () => {
      if (depositPromptTimerRef.current) {
        clearTimeout(depositPromptTimerRef.current);
        depositPromptTimerRef.current = null;
      }
    };
  }, [
    needsRealDepositPrompt,
    showDepositPromptModal,
    depositPromptTick,
    showNotifOptInModal,
    showKycModal,
    showInAppKycModal,
    showEmailOptInModal,
    showLoginModal,
    showDemoWarning,
    currentView,
  ]);



  useEffect(() => {
    if (allOwnAccountIds.length === 0) {
      setWithdrawalRequests([]);
      return;
    }

    const fetchWithdrawals = async (retries = 3, delay = 2000) => {
      try {
        const { accessToken } = getInMemoryToken();
        const endpointUrl = apiUrl(`/api/w-requests?t=${Date.now()}`);
        const res = await fetch(endpointUrl, {
          headers: {
            'Accept': 'application/json',
            'Cache-Control': 'no-cache',
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          credentials: 'include',
        });

        if (res.status === 401 || res.status === 403) {
          setWithdrawalRequests([]);
          return;
        }

        if (!res.ok) {
          const contentType = res.headers.get('content-type');
          let errorInfo = '';
          if (contentType && contentType.includes('application/json')) {
            const errData = await res.json();
            errorInfo = errData.error || errData.message || '';
          } else {
            errorInfo = await res.text();
          }
          throw new Error(`Server returned ${res.status}: ${errorInfo || res.statusText}`);
        }
        
        const data = await res.json();
        if (Array.isArray(data)) {
          setWithdrawalRequests(data);
        } else {
          setWithdrawalRequests([]);
        }
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : String(err);
        const isNetworkError = errorMsg === 'Failed to fetch' || errorMsg.includes('NetworkError');
        if (retries > 0 && isNetworkError) {
          setTimeout(() => fetchWithdrawals(retries - 1, delay * 2), delay);
        } else {
          setWithdrawalRequests([]);
        }
      }
    };
    
    const initialTimer = setTimeout(() => fetchWithdrawals(3, 1000), 800);
    const interval = setInterval(() => fetchWithdrawals(1, 0), 120000); 
    
    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [allOwnAccountIds, referralRefreshTick]);

  const saveWithdrawalRequest = async (payload: {
    userId: string;
    amount: number;
    currency: string;
    method: WithdrawMethodId;
    details: string;
    methodFields: Record<string, string>;
  }): Promise<boolean> => {
    try {
      const { accessToken } = getInMemoryToken();
      const res = await fetch(apiUrl('/api/w-requests'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success && data.withdrawal) {
        setWithdrawalRequests(prev => [data.withdrawal as WithdrawalRequest, ...prev]);
        setReferralBalance(prev => Math.max(0, Number((prev - payload.amount).toFixed(2))));
        setReferralRefreshTick(t => t + 1);
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            const ch = new BroadcastChannel('bynex_referrals_updated');
            ch.postMessage({ type: 'withdrawal_created', id: data.id });
            ch.close();
          }
          window.dispatchEvent(new Event('BYNEX_REFERRALS_RESTORED'));
        } catch {
          // ignore cross-tab broadcast limitations
        }
        return true;
      } else {
        setCustomAlert(data.error || 'Failed to submit withdrawal request.');
        return false;
      }
    } catch (err) {
      console.error('Failed to save withdrawal:', err);
      setCustomAlert('Network error submitting withdrawal request.');
      return false;
    }
  };

  useEffect(() => {
    clearProposals();
  }, [selectedSymbol, clearProposals]);

  useEffect(() => {
    if ((showMarketSelector || currentView === AppView.MARKETS) && markets.length > 0 && isConnected) {
      prefetchContractsFor(markets.map((m) => m.underlying_symbol));
    }
  }, [isConnected, showMarketSelector, currentView, markets, prefetchContractsFor]);

  useEffect(() => {
    if (isConnected) {
      subscribeTicks(selectedSymbol);
    }
    return () => {
      if (isConnected) {
        unsubscribeTicks();
      }
    };
  }, [isConnected, selectedSymbol, subscribeTicks, unsubscribeTicks]);

  const [assetSupportNotice, setAssetSupportNotice] = useState<string | null>(null);
  const currentCapabilities = contractsForBySymbol[selectedSymbol];
  const prevCapSymbolRef = useRef<string>(selectedSymbol);
  const prevCapGroupRef = useRef<TradeTypeGroup>(getTradeTypeGroup(tradeType));
  const prevCapUnitRef = useRef<'t' | 's' | 'm' | 'h' | 'd'>(tradeDurationUnit);

  useEffect(() => {
    if (isConnected && selectedSymbol) {
      fetchContractsFor(selectedSymbol, Boolean(account?.loginid));
    }
  }, [isConnected, selectedSymbol, account?.loginid, fetchContractsFor]);

  useEffect(() => {
    if (!assetSupportNotice) return;
    const timer = setTimeout(() => setAssetSupportNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [assetSupportNotice]);

  useEffect(() => {
    if (!currentCapabilities) return;

    const symbolChanged = prevCapSymbolRef.current !== selectedSymbol;
    const currentGroup = getTradeTypeGroup(tradeType);
    const groupChanged = prevCapGroupRef.current !== currentGroup;
    const unitChangedToDailyOrFromDaily =
      (prevCapUnitRef.current === 'd') !== (tradeDurationUnit === 'd');

    let effectiveGroup = currentGroup;

    if (currentCapabilities.supportedTradeTypes.length > 0 && !currentCapabilities.byTradeType[currentGroup].supported) {
      const fallbackType = currentCapabilities.supportedTradeTypes[0];
      effectiveGroup = getTradeTypeGroup(fallbackType);
      setTradeType(fallbackType);
      setAssetSupportNotice(
        `${getTradeTypeDisplayName(currentGroup)} is not supported on ${selectedSymbol}. Switched to ${getTradeTypeDisplayName(effectiveGroup)}.`
      );
    } else if (symbolChanged && currentCapabilities.supportedTradeTypes.length > 0) {
      setAssetSupportNotice(null);
    }

    const cap = currentCapabilities.byTradeType[effectiveGroup];
    let resolvedUnit = tradeDurationUnit;

    if (cap?.supported) {
      if (effectiveGroup === 'MULTIPLIER') {
        if (cap.multiplierRange && cap.multiplierRange.length > 0 && !cap.multiplierRange.includes(tradeMultiplier)) {
          setTradeMultiplier(cap.multiplierRange[0]);
        }
        const cancelRange = cap.cancellationRange || [];
        if (cancelRange.length === 0) {
          if (cancelEnabled) setCancelEnabled(false);
        } else if (!cancelRange.includes(cancelDuration)) {
          setCancelDuration(cancelRange[0]);
        }
      } else {
        const clamped = clampDurationForCapability(cap, tradeDuration, tradeDurationUnit);
        resolvedUnit = clamped.unit;
        if (clamped.unit !== tradeDurationUnit) {
          setTradeDurationUnit(clamped.unit);
        }
        if (clamped.duration !== tradeDuration) {
          setTradeDuration(clamped.duration);
        }

        if (effectiveGroup === 'HIGHER' || effectiveGroup === 'TOUCH') {
          const shouldRefreshBarrier =
            symbolChanged || groupChanged || unitChangedToDailyOrFromDaily || !userBarrier.trim();
          if (shouldRefreshBarrier) {
            if (resolvedUnit === 'd') {
              if ((userBarrier.startsWith('+') || userBarrier.startsWith('-') || !userBarrier.trim()) && cap.defaultDailyBarrier) {
                setUserBarrier(cap.defaultDailyBarrier);
              }
            } else {
              const suggested =
                resolvedUnit === 't'
                  ? (cap.defaultTickBarrier || cap.defaultIntradayBarrier)
                  : (cap.defaultIntradayBarrier || cap.defaultTickBarrier);
              if (suggested && (symbolChanged || unitChangedToDailyOrFromDaily || !userBarrier.trim() || (!userBarrier.startsWith('+') && !userBarrier.startsWith('-')))) {
                setUserBarrier(suggested);
              }
            }
          }
        }
      }
    }

    prevCapSymbolRef.current = selectedSymbol;
    prevCapGroupRef.current = effectiveGroup;
    prevCapUnitRef.current = resolvedUnit;
  }, [currentCapabilities, selectedSymbol, tradeType, tradeDuration, tradeDurationUnit, userBarrier, tradeMultiplier, cancelEnabled, cancelDuration]);

  const currentMarket = useMemo(() => 
    markets.find(m => m.underlying_symbol === selectedSymbol) || { 
      underlying_symbol_name: 'Volatility 100 Index', 
      underlying_symbol: '1HZ100V',
      market: 'synthetic_index',
      submarket: 'random_index'
    }
  , [markets, selectedSymbol]);

  const activeBarrier = useMemo(() => {
    // For Rise/Fall & Multipliers, we don't show a barrier line before trade
    if (!['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType)) {
      // Only show barrier for open positions if it's a barrier trade (not Multipliers)
      const firstOpen = Object.values(openPositions || {})[0];
      const openType = String(firstOpen?.contract_type || '').toUpperCase();
      if (firstOpen && firstOpen.shortcode && openType !== 'MULTUP' && openType !== 'MULTDOWN') {
        const barrierMatch = firstOpen.shortcode.match(/_S(-?\d+(\.\d+)?)P_/);
        if (barrierMatch && barrierMatch[1] !== '0') {
          return firstOpen.barrier;
        }
      }
      return undefined;
    }

    // Use the barrier from the first open position if available, or proposal
    const firstOpen = Object.values(openPositions || {})[0];
    const openType = String(firstOpen?.contract_type || '').toUpperCase();
    if (firstOpen?.barrier && openType !== 'MULTUP' && openType !== 'MULTDOWN') return firstOpen.barrier;
    
    // For Higher/Lower and Touch/No Touch, the barrier is the same for both directions
    const p = Object.values(proposals)[0];
    return p?.barrier;
  }, [proposals, openPositions, tradeType]);

  const referralLink = referralAccountId ? buildTelegramBotReferralLink(referralAccountId) : 'Demo Account Required (Sign In / Register)';
  const telegramDotMeReferralLink = referralAccountId ? buildTelegramDotMeBotReferralLink(referralAccountId) : 'Demo Account Required (Sign In / Register)';
  const miniAppReferralLink = referralAccountId ? buildTelegramMiniAppReferralLink(referralAccountId) : '';
  const telegramDotMeMiniAppLink = referralAccountId ? buildTelegramDotMeMiniAppReferralLink(referralAccountId) : '';

  const handleSyncAccounts = useCallback(async () => {
    if (!account) return;
    setIsSyncingAccounts(true);
    try {
      const list = await refreshAccounts();
      const foundReal = list.find(a => !a.is_virtual && a.currency === 'USD') || list.find(a => !a.is_virtual);
      if (foundReal) {
        setRealAccountSetupPrompt(null);
        if (account.is_virtual) {
          await switchAccount(foundReal.loginid);
          setShowAccountMenu(false);
          setCustomAlert(`Real account (${foundReal.loginid}) synced and activated! Complete KYC verification if not already verified.`);
        } else {
          setCustomAlert(`Synced ${list.length} Deriv account(s). Real account (${foundReal.loginid}) is active.`);
        }
      } else {
        setCustomAlert('No Real account found yet. Finish setting up your Real account on Deriv Dashboard, then tap Sync (or Re-login if you just created it).');
      }
    } catch (e: unknown) {
      setCustomAlert(e instanceof Error ? e.message : 'Unable to sync accounts right now.');
    } finally {
      setIsSyncingAccounts(false);
    }
  }, [account, refreshAccounts, switchAccount]);

  const handleCreateOrOpenRealAccount = useCallback(async () => {
    if (!account) {
      setShowLoginModal(true);
      return;
    }
    if (realAccount) {
      await switchAccount(realAccount.loginid);
      setShowAccountMenu(false);
      setShowDemoWarning(false);
      return;
    }
    setIsCreatingRealAccount(true);
    try {
      await createNewRealAccount('USD');
      setShowAccountMenu(false);
      setShowDemoWarning(false);
      setRealAccountSetupPrompt(null);
      setCustomAlert('Your Real USD Account is ready! Complete KYC verification to unlock full deposits & withdrawals.');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      setShowDemoWarning(false);
      setShowAccountMenu(false);
      setRealAccountSetupPrompt({
        message: msg || 'Deriv requires your personal details (name, date of birth, address) to activate your first Real account.',
      });
    } finally {
      setIsCreatingRealAccount(false);
    }
  }, [account, realAccount, switchAccount, createNewRealAccount]);

  const copyReferralLink = () => {
    if (!referralAccountId) return;
    navigator.clipboard.writeText(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const copyTelegramDotMeLink = () => {
    if (!referralAccountId) return;
    navigator.clipboard.writeText(telegramDotMeReferralLink);
    setCopiedDirectLink(true);
    setTimeout(() => setCopiedDirectLink(false), 2000);
  };

  const [showAssistant, setShowAssistant] = useState(false);

  useEffect(() => {
    let interval: ReturnType<typeof setInterval> | undefined;
    if (currentView === AppView.HISTORY && isConnected && account) {
      getHistory();
      interval = setInterval(getHistory, 60000);
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [currentView, isConnected, account, getHistory]);

  const renderContent = () => {
    const formatTimeLeft = (seconds: number) => {
      if (seconds <= 0) return '0 Seconds';
      const d = Math.floor(seconds / (24 * 3600));
      const h = Math.floor((seconds % (24 * 3600)) / 3600);
      const m = Math.floor((seconds % 3600) / 60);
      const s = Math.floor(seconds % 60);

      const parts = [];
      if (d > 0) parts.push(`${d} Day${d > 1 ? 's' : ''}`);
      if (h > 0) parts.push(`${h} Hour${h > 1 ? 's' : ''}`);
      if (m > 0) parts.push(`${m} Min${m > 1 ? 's' : ''}`);
      if (s > 0 || parts.length === 0) parts.push(`${s} Sec${s > 1 ? 's' : ''}`);

      return parts.join(' ');
    };

    switch (currentView) {
      case AppView.TRADE:
        return (
          <div className="relative h-full w-full flex flex-col lg:flex-row bg-[#0b0e14] overflow-hidden">
            {/* Left/Top side: Dominant responsive Trading Chart */}
            <div className="flex-1 min-h-[260px] lg:h-full flex flex-col min-w-0 relative z-20 bg-[#07090e]">
              <ErrorBoundary>
                <Suspense fallback={<div className="flex h-full w-full items-center justify-center text-muted-foreground bg-[#07090e] rounded-lg">Loading Chart Engine...</div>}>
                  <TradingChart 
                    underlying_symbol={selectedSymbol} 
                    timeframe={timeframe}
                    onTimeframeChange={setTimeframe}
                    barrier={['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType) ? userBarrier : activeBarrier}
                    barrierEditable={['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType)}
                    onBarrierChange={setUserBarrier}
                    openPositions={filteredOpenPositions}
                    openMultiplierCount={openMultiplierForSymbolCount}
                    isMultiplierVisibleOnChart={isMultiplierVisibleOnChart}
                    onToggleMultiplierChartVisibility={handleToggleMultiplierChartVisibility}
                    onMarketSelectorOpen={() => setShowMarketSelector(true)}
                    onSymbolSelect={setSelectedSymbol}
                  />
                </Suspense>
              </ErrorBoundary>
            </div>

            {/* Right/Bottom side: Responsive Trade execution panel */}
            <div className="w-full lg:w-[330px] xl:w-[360px] border-t lg:border-t-0 lg:border-l border-white/5 bg-[#0b0e14] max-h-[42vh] lg:max-h-none lg:h-full flex flex-col p-3 sm:p-4 overflow-y-auto no-scrollbar flex-shrink-0 z-10 justify-between gap-4">
              <div className="space-y-4">
                <div className="flex items-center justify-between border-b border-white/5 pb-2">
                  <span className="text-[10px] font-black uppercase tracking-widest text-red-500">Order Execution</span>
                  <span className="text-[9px] font-bold text-gray-500 uppercase">{selectedSymbol}</span>
                </div>
                <TradeForm 
                  underlying_symbol={selectedSymbol}
                  onTrade={send}
                  proposals={proposals}
                  subscribeProposal={subscribeProposal}
                  clearProposals={clearProposals}
                  clearError={clearError}
                  isTrading={isTrading}
                  balance={account?.balance || 0}
                  error={error}
                  isAuthenticated={!!account}
                  onLogin={login}
                  onShowLoginModal={() => setShowLoginModal(true)}
                  barrier={userBarrier}
                  onBarrierChange={setUserBarrier}
                  lastPrice={lastTick?.underlying_symbol === selectedSymbol ? lastTick?.quote : 0}
                  tradeType={tradeType}
                  onTradeTypeChange={handleTradeTypeChange}
                  proposalTrigger={proposalTrigger}
                  currency={account?.currency}
                  isConnected={isConnected}
                  stake={tradeStake}
                  onStakeChange={setTradeStake}
                  basis={tradeBasis}
                  onBasisChange={setTradeBasis}
                  duration={tradeDuration}
                  onDurationChange={setTradeDuration}
                  durationUnit={tradeDurationUnit}
                  onDurationUnitChange={setTradeDurationUnit}
                  multiplier={tradeMultiplier}
                  onMultiplierChange={setTradeMultiplier}
                  takeProfitEnabled={tpEnabled}
                  onTakeProfitEnabledChange={setTpEnabled}
                  takeProfit={takeProfit}
                  onTakeProfitChange={setTakeProfit}
                  stopLossEnabled={slEnabled}
                  onStopLossEnabledChange={setSlEnabled}
                  stopLoss={stopLoss}
                  onStopLossChange={setStopLoss}
                  cancellationEnabled={cancelEnabled}
                  onCancellationEnabledChange={setCancelEnabled}
                  cancellationDuration={cancelDuration}
                  onCancellationDurationChange={setCancelDuration}
                  contractCapabilities={currentCapabilities}
                  assetSupportNotice={assetSupportNotice}
                  onOpenMarketSelector={() => setShowMarketSelector(true)}
                />
              </div>
              <div className="pt-2 border-t border-white/5 text-center">
                <p className="text-[8px] text-gray-500 leading-tight">
                  <span className="font-bold">Risk Warning:</span> Trading involves significant risk and can result in the loss of your invested capital. Please ensure you fully understand the risks involved before trading.
                </p>
              </div>
            </div>
          </div>
        );

      case AppView.HISTORY:
        return (
          <div className="p-4 space-y-4 relative z-10">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xl font-black italic uppercase">Trade History</h2>
              <div className="flex items-center gap-2">
                <button 
                  onClick={getHistory} 
                  disabled={isHistoryLoading}
                  className={`text-[10px] font-bold uppercase flex items-center gap-1.5 px-3 py-1.5 rounded-lg transition-all ${
                    isHistoryLoading ? 'bg-white/5 text-gray-500' : 'bg-red-500/10 text-red-500 hover:bg-red-500/20'
                  }`}
                >
                  {isHistoryLoading ? (
                    <>
                      <div className="w-3 h-3 border-2 border-gray-500 border-t-transparent rounded-full animate-spin" />
                      Refreshing...
                    </>
                  ) : (
                    <>
                      <HistoryIcon className="w-3 h-3" />
                      Refresh
                    </>
                  )}
                </button>
              </div>
            </div>

            {error && (
              <div className="bg-rose-500/10 text-rose-300 border border-rose-500/25 px-3.5 py-2.5 rounded-2xl text-xs font-semibold flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                  <span className="truncate">{error}</span>
                </div>
                <button
                  type="button"
                  onClick={clearError}
                  className="p-1 rounded-lg hover:bg-white/10 text-rose-300 shrink-0"
                  aria-label="Dismiss error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Open Positions Section */}
            {openPositionsList.length > 0 && (
              <div className="space-y-3 mb-6">
                <div className="flex flex-wrap items-center justify-between gap-2 px-2">
                  <h3 className="text-sm font-black text-white uppercase flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                    Open Positions ({openPositionsList.length})
                  </h3>
                  {openPositionsList.some((p: any) => {
                    const t = String(p.contract_type || '').toUpperCase();
                    return t === 'MULTUP' || t === 'MULTDOWN';
                  }) && (
                    <div className="flex items-center gap-1 bg-white/5 border border-white/10 rounded-lg p-0.5 text-[9px] font-black uppercase">
                      <span className="text-gray-400 px-1.5 whitespace-nowrap">Mult Chart:</span>
                      {[
                        { id: 'selected' as const, label: 'Only Mult' },
                        { id: 'show' as const, label: 'Show' },
                        { id: 'hide' as const, label: 'Hide' },
                      ].map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setMultiplierChartVisibility(opt.id)}
                          className={`px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                            multiplierChartVisibility === opt.id
                              ? 'bg-emerald-500 text-black'
                              : 'text-gray-300 hover:bg-white/10'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {openPositionsList.map((pos: any) => {
                  const canSell = canSellContract(pos);
                  const bidOrSellPrice = pos.bid_price ?? pos.sell_price;
                  const cTypeUpper = String(pos.contract_type || '').toUpperCase();
                  const isMultiplierPos = cTypeUpper === 'MULTUP' || cTypeUpper === 'MULTDOWN';
                  const canCancel = Boolean(
                    pos.is_valid_to_cancel === 1 ||
                    pos.is_valid_to_cancel === true ||
                    (pos.cancellation?.date_expiry && Number(pos.cancellation.date_expiry) > now / 1000)
                  );
                  const rawTpOrder = pos.limit_order?.take_profit?.order_amount;
                  const rawSlOrder = pos.limit_order?.stop_loss?.order_amount;
                  const tpAmountNum = rawTpOrder !== undefined && rawTpOrder !== null ? Math.abs(Number(rawTpOrder)) : undefined;
                  const slAmountNum = rawSlOrder !== undefined && rawSlOrder !== null ? Math.abs(Number(rawSlOrder)) : undefined;
                  const tpPriceVal = pos.limit_order?.take_profit?.value;
                  const slPriceVal = pos.limit_order?.stop_loss?.value;
                  const stopOutPriceVal = pos.limit_order?.stop_out?.value;
                  const stopOutOrder = pos.limit_order?.stop_out?.order_amount;
                  const isEditingThis = editingLimitContractId === Number(pos.contract_id);
                  const currencyDecimals = getCurrencyConfig(account?.currency || 'USD').decimals;
                  return (
                    <div key={pos.contract_id} className="bg-white/[0.06] border border-white/10 p-4 rounded-2xl flex flex-col gap-3 relative overflow-hidden">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-4 min-w-0">
                          <div className={`w-10 h-10 rounded-full shrink-0 flex items-center justify-center ${Number(pos.profit) >= 0 ? 'bg-green-500/20 text-green-500' : 'bg-red-500/20 text-red-500'}`}>
                            {cTypeUpper === 'CALL' || cTypeUpper === 'HIGHER' || cTypeUpper === 'TOUCH' || cTypeUpper === 'ONETOUCH' || cTypeUpper === 'MULTUP' ? <TrendingUp className="w-5 h-5" /> : <TrendingDown className="w-5 h-5" />}
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-black truncate">{getMarketName(pos.underlying_symbol || pos.underlying, pos.shortcode)}</p>
                            <div className="flex flex-col">
                              <p className="text-[10px] font-bold text-gray-400 uppercase">
                                {getTradeTypeDisplay(pos.contract_type, pos.shortcode)}
                                {pos.multiplier ? ` x${pos.multiplier}` : ''} • {pos.purchase_time ? format(pos.purchase_time * 1000, 'HH:mm:ss') : 'N/A'}
                              </p>
                              <p className="text-[9px] font-mono text-gray-500 uppercase mt-0.5 tabular-nums">
                                ID: {pos.contract_id}
                                {pos.entry_spot ? ` · Entry @ ${pos.entry_spot}` : ''}
                              </p>
                            </div>
                          </div>
                        </div>
                        <div className="text-right flex flex-col items-end gap-1.5 shrink-0">
                          <p className={`text-sm font-black tabular-nums ${Number(pos.profit) >= 0 ? 'text-green-500' : 'text-red-500'}`}>
                            <AnimatedNumber
                              value={Number(pos.profit || 0)}
                              decimals={currencyDecimals}
                              showSign
                              suffix={account?.currency ? ` ${account.currency}` : ''}
                              flashOnChange
                              springConfig={{ stiffness: 190, damping: 24, mass: 0.45 }}
                            />
                          </p>
                          <p className="text-[10px] font-bold text-yellow-500 uppercase tabular-nums">
                            {isMultiplierPos
                              ? 'OPEN · NO EXPIRY'
                              : (pos.date_expiry ? `${formatTimeLeft(Math.max(0, Math.floor(pos.date_expiry - now / 1000)))} left` : 'RUNNING')}
                          </p>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end">
                            {isMultiplierPos && !canCancel && (
                              <button
                                type="button"
                                onClick={() => {
                                  clearError();
                                  setEditLimitError(null);
                                  if (isEditingThis) {
                                    setEditingLimitContractId(null);
                                  } else {
                                    setEditingLimitContractId(Number(pos.contract_id));
                                    setEditTpInput(tpAmountNum !== undefined && Number.isFinite(tpAmountNum) && tpAmountNum > 0 ? String(tpAmountNum) : '');
                                    setEditSlInput(slAmountNum !== undefined && Number.isFinite(slAmountNum) && slAmountNum > 0 ? String(slAmountNum) : '');
                                  }
                                }}
                                className={`px-3 py-1.5 border rounded-lg text-[9px] font-black uppercase transition-all whitespace-nowrap ${
                                  isEditingThis
                                    ? 'bg-white/20 border-white/30 text-white'
                                    : 'bg-white/10 border-white/15 text-gray-200 hover:bg-white/20'
                                }`}
                              >
                                {isEditingThis ? 'Close Editor' : 'Edit TP/SL'}
                              </button>
                            )}
                            {isMultiplierPos && canCancel && (
                              <button
                                type="button"
                                onClick={() => cancelContract(pos.contract_id)}
                                className="px-3 py-1.5 bg-amber-500/20 border border-amber-500/35 rounded-lg text-[9px] font-black uppercase text-amber-300 hover:bg-amber-500 hover:text-black transition-all flex items-center gap-1 whitespace-nowrap"
                              >
                                <Shield className="w-3 h-3" />
                                Cancel Deal
                              </button>
                            )}
                            {canSell && (
                              <button 
                                type="button"
                                onClick={() => sellContract(pos.contract_id)}
                                className="px-3 py-1.5 bg-red-600/20 border border-red-600/40 rounded-lg text-[9px] font-black uppercase text-red-400 hover:bg-red-600 hover:text-white transition-all flex items-center gap-1 whitespace-nowrap tabular-nums"
                              >
                                {isMultiplierPos ? 'Close Trade' : 'Sell'} {bidOrSellPrice !== undefined && bidOrSellPrice > 0 ? `(${bidOrSellPrice.toFixed(currencyDecimals)})` : ''}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>

                      {isMultiplierPos && (
                        <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[10px] font-mono text-gray-300 tabular-nums">
                          <span>Stake: <strong className="text-white">{Number(pos.buy_price || 0).toFixed(currencyDecimals)}</strong></span>
                          {tpAmountNum !== undefined && Number.isFinite(tpAmountNum) && tpAmountNum > 0 && (
                            <span className="text-emerald-400">
                              TP: <strong>+{tpAmountNum.toFixed(currencyDecimals)}</strong>
                              {tpPriceVal ? ` (@ ${tpPriceVal})` : ''}
                            </span>
                          )}
                          {slAmountNum !== undefined && Number.isFinite(slAmountNum) && slAmountNum > 0 && (
                            <span className="text-rose-400">
                              SL: <strong>-{slAmountNum.toFixed(currencyDecimals)}</strong>
                              {slPriceVal ? ` (@ ${slPriceVal})` : ''}
                            </span>
                          )}
                          {(stopOutOrder !== undefined || stopOutPriceVal) && (
                            <span className="text-gray-400">
                              Stop Out: <strong>{stopOutOrder !== undefined ? Number(stopOutOrder).toFixed(currencyDecimals) : ''}</strong>
                              {stopOutPriceVal ? ` (@ ${stopOutPriceVal})` : ''}
                            </span>
                          )}
                          {canCancel && (
                            <span className="text-amber-300">Deal Cancellation active (TP/SL locked until cancellation ends)</span>
                          )}
                        </div>
                      )}

                      {isMultiplierPos && isEditingThis && !canCancel && (
                        <div className="pt-2.5 border-t border-white/10 flex flex-wrap items-center gap-2">
                          <div className="flex items-center gap-1.5 bg-black/35 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                            <span className="text-[9px] font-black text-emerald-400 uppercase">TP</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={editTpInput}
                              onChange={(e) => {
                                const raw = e.target.value.replace(',', '.');
                                if (raw === '' || /^\d*(\.\d*)?$/.test(raw)) {
                                  setEditTpInput(raw);
                                }
                              }}
                              placeholder="Off"
                              className="w-20 bg-transparent text-xs font-mono text-white outline-none tabular-nums"
                            />
                            {editTpInput !== '' && (
                              <button
                                type="button"
                                onClick={() => setEditTpInput('')}
                                className="text-gray-400 hover:text-white p-0.5"
                                title="Clear Take Profit"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 bg-black/35 border border-rose-500/30 rounded-lg px-2.5 py-1.5">
                            <span className="text-[9px] font-black text-rose-400 uppercase">SL</span>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={editSlInput}
                              onChange={(e) => {
                                const raw = e.target.value.replace(',', '.');
                                if (raw === '' || /^\d*(\.\d*)?$/.test(raw)) {
                                  setEditSlInput(raw);
                                }
                              }}
                              placeholder="Off"
                              className="w-20 bg-transparent text-xs font-mono text-white outline-none tabular-nums"
                            />
                            {editSlInput !== '' && (
                              <button
                                type="button"
                                onClick={() => setEditSlInput('')}
                                className="text-gray-400 hover:text-white p-0.5"
                                title="Clear Stop Loss"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              clearError();
                              setEditLimitError(null);
                              const tpTrimmed = editTpInput.trim();
                              const slTrimmed = editSlInput.trim();
                              const tpVal = tpTrimmed === '' ? null : Number(tpTrimmed);
                              const slVal = slTrimmed === '' ? null : Number(slTrimmed);
                              if (tpVal !== null && (!Number.isFinite(tpVal) || tpVal <= 0)) {
                                setEditLimitError('Take Profit must be greater than 0, or leave empty to clear.');
                                return;
                              }
                              if (slVal !== null && (!Number.isFinite(slVal) || slVal <= 0)) {
                                setEditLimitError('Stop Loss must be greater than 0, or leave empty to clear.');
                                return;
                              }
                              updateContractLimitOrder(pos.contract_id, {
                                take_profit: tpVal !== null ? Number(tpVal.toFixed(currencyDecimals)) : null,
                                stop_loss: slVal !== null ? Number(slVal.toFixed(currencyDecimals)) : null,
                              });
                              setEditingLimitContractId(null);
                            }}
                            className="px-3.5 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black rounded-lg text-[9px] font-black uppercase transition-colors whitespace-nowrap"
                          >
                            Save TP/SL
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditLimitError(null);
                              setEditingLimitContractId(null);
                            }}
                            className="px-3 py-1.5 bg-white/5 hover:bg-white/10 text-gray-300 rounded-lg text-[9px] font-black uppercase transition-colors whitespace-nowrap"
                          >
                            Cancel
                          </button>
                          {editLimitError && (
                            <p className="w-full text-[10px] font-bold text-rose-400 pt-0.5">
                              {editLimitError}
                            </p>
                          )}
                        </div>
                      )}

                      {sellErrors[pos.contract_id] && (
                        <div className="pt-2 border-t border-red-500/20 flex items-center gap-2 text-red-400 text-xs font-semibold bg-red-500/10 px-3 py-2 rounded-xl">
                          <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                          <span>{sellErrors[pos.contract_id]}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
                <div className="h-px bg-white/5 my-4" />
              </div>
            )}

            {/* Trade History */}
            <div className="space-y-3">
              <h3 className="text-xs font-black text-gray-500 uppercase px-2">Trade History</h3>
              {closedHistoryList.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 opacity-20">
                  <HistoryIcon className="w-12 h-12 mb-2" />
                  <p className="font-black uppercase text-xs">No history found</p>
                </div>
              ) : (
                closedHistoryList.map((t, i) => {
                  return (
                    <div key={i} className="bg-white/5 border border-white/5 p-4 rounded-2xl flex flex-col gap-3 group hover:bg-white/10 transition-colors">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className={`w-10 h-10 rounded-full flex items-center justify-center ${Number(t.profit || 0) > 0 ? 'bg-green-500/10 text-green-500' : Number(t.profit || 0) < 0 ? 'bg-red-500/10 text-red-500' : 'bg-gray-500/10 text-gray-400'}`}>
                            {t.type === 'CALL' || t.type === 'HIGHER' || t.type === 'TOUCH' || t.type === 'ONETOUCH' ? <TrendingUp className="w-5 h-5" /> : <TrendingDown className="w-5 h-5" />}
                          </div>
                          <div>
                            <p className="text-sm font-black">{getMarketName(t.underlying_symbol || (t as any).underlying || '', t.shortcode)}</p>
                            <div className="flex flex-col">
                              <div className="flex items-center gap-2">
                                <p className="text-[10px] font-bold text-gray-500 uppercase">{t.entry_time ? format(t.entry_time * 1000, 'MMM dd, HH:mm') : 'N/A'}</p>
                                <span className="w-1 h-1 bg-white/10 rounded-full" />
                                <p className="text-[10px] font-bold text-gray-500 uppercase">{getTradeTypeDisplay(t.type, t.shortcode)}</p>
                                {t.entry_time && t.exit_time && (
                                  <>
                                    <span className="w-1 h-1 bg-white/10 rounded-full" />
                                    <p className="text-[10px] font-bold text-gray-500 uppercase">Dur: {formatTimeLeft(t.exit_time - t.entry_time)}</p>
                                  </>
                                )}
                              </div>
                              <p className="text-[8px] font-mono text-gray-600 uppercase mt-0.5">ID: {t.contract_id}</p>
                            </div>
                          </div>
                        </div>
                        <div className="text-right flex flex-col items-end gap-1">
                          <p className={`text-sm font-black ${Number(t.profit || 0) > 0 ? 'text-green-500' : Number(t.profit || 0) < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                            {Number(t.profit || 0) > 0 ? `+${Number(t.profit || 0).toFixed(getCurrencyConfig(account?.currency || 'USD').decimals)}` : Number(t.profit || 0) < 0 ? `-${Math.abs(Number(t.profit || 0)).toFixed(getCurrencyConfig(account?.currency || 'USD').decimals)}` : '0.00'} {account?.currency}
                          </p>
                          <p className={`text-[10px] font-bold uppercase ${Number(t.profit || 0) > 0 ? 'text-green-500/50' : Number(t.profit || 0) < 0 ? 'text-red-500/50' : 'text-gray-500/50'}`}>
                            {Number(t.profit || 0) > 0 ? 'Profit' : Number(t.profit || 0) < 0 ? 'Loss' : 'Draw'}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
            <Footer />
          </div>
        );

      case AppView.CASHIER:
        return (
          <CashierHub 
            account={account} 
            send={send} 
            onNavigateToP2P={() => setCurrentView(AppView.P2P)} 
            setCustomAlert={setCustomAlert} 
          />
        );

      case AppView.P2P:
        return (
          <P2PView 
            account={account} 
            send={send} 
            onBackToCashier={() => setCurrentView(AppView.CASHIER)} 
          />
        );

      case AppView.WITHDRAW:
        return (
          <div className="p-6 space-y-6 relative z-10">
            <div className="flex items-center justify-between gap-4 mb-2">
              <div className="flex items-center gap-4">
                <button onClick={() => setCurrentView(AppView.REFER)} className="p-2 bg-white/5 rounded-full">
                  <ArrowDownRight className="w-5 h-5 rotate-135" />
                </button>
                <div>
                  <h2 className="text-xl font-black italic uppercase">Withdraw Profit</h2>
                  <p className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider">
                    Selected: {getWithdrawMethodLabel(withdrawMethod)} • Available ${referralBalance.toFixed(2)} USD
                  </p>
                </div>
              </div>
              {realAccount && (
                <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-gray-300">
                  {realAccount.loginid}
                </span>
              )}
            </div>

            {!realAccount ? (
              <div className="bg-amber-500/10 border border-amber-500/30 p-6 rounded-3xl space-y-4 text-center">
                <p className="text-xs font-black text-amber-300 uppercase">
                  A verified Real Deriv Account is required to submit referral payouts.
                </p>
                <button
                  type="button"
                  onClick={() => void handleCreateOrOpenRealAccount()}
                  className="px-6 py-3 bg-emerald-500 text-black rounded-xl font-black text-xs uppercase"
                >
                  Open / Link Real Account
                </button>
              </div>
            ) : (
            <div className="bg-white/5 border border-white/5 p-6 rounded-[2rem] space-y-6">
              <div className="space-y-4">
                <div className="p-4 bg-red-500/10 border border-red-500/20 rounded-2xl">
                  <p className="text-[10px] font-black text-red-400 uppercase leading-relaxed">
                    Minimum withdrawal is $10.00 USD. Your selected method and payout details are sent directly to the Admin Panel for verification and payout processing.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="col-span-2">
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-[10px] font-black text-gray-500 uppercase">Withdrawal Amount (USD)</label>
                      <button
                        type="button"
                        disabled={referralBalance < 10}
                        onClick={() => setWithdrawForm({ ...withdrawForm, amount: referralBalance.toFixed(2) })}
                        className="text-[10px] font-bold text-emerald-400 hover:underline disabled:opacity-40"
                      >
                        Use Max (${referralBalance.toFixed(2)})
                      </button>
                    </div>
                    <input 
                      type="number" 
                      min="10"
                      step="0.01"
                      value={withdrawForm.amount}
                      onChange={(e) => setWithdrawForm({...withdrawForm, amount: e.target.value})}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-red-500/50" 
                      placeholder="Min $10.00 USD" 
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-2">Full Name</label>
                    <input 
                      type="text" 
                      value={withdrawForm.name}
                      onChange={(e) => setWithdrawForm({...withdrawForm, name: e.target.value})}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-red-500/50" 
                      placeholder="Beneficiary Full Name" 
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black text-gray-500 uppercase mb-2">Phone (Optional)</label>
                    <input 
                      type="tel" 
                      value={withdrawForm.phone}
                      onChange={(e) => setWithdrawForm({...withdrawForm, phone: e.target.value})}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm font-bold outline-none focus:border-red-500/50" 
                      placeholder="Optional contact number" 
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-2">
                    <label className="block text-[10px] font-black text-gray-500 uppercase">Withdrawal Method</label>
                    <span className="text-[10px] font-bold text-emerald-400">Crypto USDT (BEP20) Only</span>
                  </div>
                  <div className="grid grid-cols-1 gap-2.5">
                    {WITHDRAW_METHODS.map((m) => {
                      const active = withdrawMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setWithdrawMethod(m.id)}
                          className={`text-left p-3 border rounded-xl transition-all flex flex-col gap-1 ${
                            active
                              ? 'bg-red-600/20 border-red-500 text-white shadow-md shadow-red-600/10'
                              : 'bg-emerald-500/[0.06] border-emerald-500/25 text-gray-200 hover:bg-emerald-500/10'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="flex items-center gap-1.5 text-xs font-black uppercase truncate">
                              <Bitcoin className="w-4 h-4 shrink-0" />
                              <span className="truncate">{m.label}</span>
                            </span>
                            <span className="text-[8px] font-black uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                              Active
                            </span>
                          </div>
                          <span className="text-[10px] text-gray-400">{m.speedNote}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* USDT (BEP20) Wallet Details */}
                <div className="space-y-4 animate-in fade-in slide-in-from-top-2 duration-300">
                  <div className="space-y-2">
                    <label className="block text-[10px] font-black text-gray-500 uppercase">
                      USDT (BEP20 / BNB Smart Chain) Wallet Address
                    </label>
                    <input
                      type="text"
                      value={withdrawForm.bep20Address}
                      onChange={(e) => setWithdrawForm({ ...withdrawForm, bep20Address: e.target.value })}
                      className="w-full bg-white/5 border border-white/10 rounded-xl px-4 py-3 text-sm font-bold font-mono outline-none focus:border-red-500/50"
                      placeholder="0x..."
                    />
                    <p className="text-[10px] text-amber-300 font-semibold">
                      Verify network is BEP20 (BSC) before submitting. Wrong-network transfers cannot be reversed.
                    </p>
                  </div>
                </div>
              </div>

              <button 
                disabled={isWithdrawing || referralBalance < 10 || !withdrawForm.amount || parseFloat(withdrawForm.amount) < 10 || parseFloat(withdrawForm.amount) > referralBalance}
                onClick={async () => {
                  if (!realAccount?.loginid) {
                    setCustomAlert('Please open or link a Real Deriv account first.');
                    return;
                  }
                  const parsedAmount = parseFloat(withdrawForm.amount);
                  if (!Number.isFinite(parsedAmount) || parsedAmount < 10) {
                    setCustomAlert('Minimum withdrawal is $10.00 USD.');
                    return;
                  }
                  if (parsedAmount > referralBalance) {
                    setCustomAlert('Insufficient referral balance.');
                    return;
                  }
                  if (!withdrawForm.name.trim()) {
                    setCustomAlert('Please enter your full name.');
                    return;
                  }

                  if (!/^0x[a-fA-F0-9]{40}$/.test(withdrawForm.bep20Address.trim())) {
                    setCustomAlert('Enter a valid USDT BEP20 address starting with 0x (42 characters).');
                    return;
                  }
                  const formattedDetails = `USDT (BEP20): ${withdrawForm.bep20Address.trim()}`;

                  setIsWithdrawing(true);
                  const ok = await saveWithdrawalRequest({
                    userId: referralAccountId || realAccount.loginid,
                    amount: Number(parsedAmount.toFixed(2)),
                    currency: 'USD',
                    method: 'crypto_usdt_bep20',
                    details: formattedDetails,
                    methodFields: {
                      name: withdrawForm.name.trim(),
                      bep20Address: withdrawForm.bep20Address.trim(),
                    },
                  });
                  setIsWithdrawing(false);
                  if (ok) {
                    setCustomAlert(`Withdrawal submitted via ${getWithdrawMethodLabel('crypto_usdt_bep20')}! Track live approval status below in Payout History.`);
                    setWithdrawForm(prev => ({ ...prev, amount: '' }));
                    setCurrentView(AppView.REFER);
                  }
                }}
                className="w-full py-4 bg-red-600 hover:bg-red-500 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 transition-colors"
              >
                {isWithdrawing ? (
                  <>
                    <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                    Processing...
                  </>
                ) : (
                  !withdrawForm.amount ? `Withdraw via ${getWithdrawMethodLabel('crypto_usdt_bep20')}` :
                  parseFloat(withdrawForm.amount) < 10 ? 'Min $10.00 Required' :
                  parseFloat(withdrawForm.amount) > referralBalance ? 'Insufficient Balance' :
                  `Submit ${getWithdrawMethodLabel('crypto_usdt_bep20')} Withdrawal`
                )}
              </button>
            </div>
            )}
          </div>
        );

      case AppView.REFER:
        return (
          <div className="p-4 sm:p-6 space-y-6 relative z-10 max-w-4xl mx-auto w-full">
            <div className="text-center space-y-3 mb-4">
              <div className="w-16 h-16 bg-red-600/10 rounded-full flex items-center justify-center mx-auto border border-red-500/20">
                <Users className="w-8 h-8 text-red-500" />
              </div>
              <h2 className="text-2xl sm:text-3xl font-black italic uppercase leading-none">Refer &amp; Earn</h2>
              <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">
                Live Traffic, Clicks, Signups &amp; Commission Tracking
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-white/5 border border-white/10 p-4 rounded-2xl text-center">
                <p className="text-[10px] font-black text-gray-500 uppercase mb-1">Your Earnings</p>
                <p className="text-xl font-black text-red-500 tabular-nums">
                  <AnimatedNumber
                    value={referralBalance}
                    decimals={getCurrencyConfig(account?.currency || 'USD').decimals}
                    suffix={` ${account?.currency || 'USD'}`}
                    flashOnChange
                  />
                </p>
              </div>
              <div className="bg-white/5 border border-white/10 p-4 rounded-2xl text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-black text-blue-400 uppercase mb-1">
                  <MousePointerClick className="w-3 h-3" />
                  <span>Link Clicks</span>
                </div>
                <p className="text-xl font-black text-white tabular-nums">{userReferralData?.clicks ?? 0}</p>
                {(userReferralData?.visits ?? 0) > 0 && (
                  <p className="text-[9px] font-bold text-blue-300/80 uppercase mt-0.5">
                    {userReferralData?.visits} return {userReferralData?.visits === 1 ? 'visit' : 'visits'} (24h)
                  </p>
                )}
              </div>
              <div className="bg-white/5 border border-white/10 p-4 rounded-2xl text-center">
                <div className="flex items-center justify-center gap-1 text-[10px] font-black text-emerald-400 uppercase mb-1">
                  <UserPlus className="w-3 h-3" />
                  <span>Signups</span>
                </div>
                <p className="text-xl font-black text-white tabular-nums">{userReferralData?.signups ?? 0}</p>
              </div>
              <div className="bg-white/5 border border-white/10 p-4 rounded-2xl text-center">
                <p className="text-[10px] font-black text-gray-500 uppercase mb-1">Active Referrals</p>
                <p className="text-xl font-black text-white tabular-nums">{totalReferrals}</p>
              </div>
            </div>

            {(() => {
              const activeRef = (activeReferralAttr?.referrerId || localStorage.getItem('desi_ref') || '').trim();
              if (!activeRef) return null;
              if (allOwnAccountIds.some((id) => id.toUpperCase() === activeRef.toUpperCase())) return null;
              const isPermanent = localStorage.getItem(REFERRAL_PERMANENT_STORAGE_KEY) === '1';
              return (
                <div className="bg-green-500/10 border border-green-500/20 p-4 rounded-2xl flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <ShieldCheck className="w-5 h-5 text-green-500 shrink-0" />
                    <div>
                      <p className="text-[10px] font-black text-green-500 uppercase">Active Referrer</p>
                      <p className="text-xs font-bold text-white uppercase">{activeRef}</p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold uppercase text-green-300/90 bg-green-500/15 border border-green-500/30 px-2.5 py-1 rounded-lg">
                    {isPermanent
                      ? 'Linked'
                      : activeReferralAttr
                      ? `24h Cookie · ${formatRemaining24hWindow(activeReferralAttr.expiresAt, now)}`
                      : 'Active'}
                  </span>
                </div>
              );
            })()}

            <div className="bg-white/5 border border-white/10 p-5 sm:p-6 rounded-3xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-black uppercase italic">Your Referral Links</h3>
                    {referralAccountId && (
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] font-mono font-bold text-sky-300">
                        {demoAccount ? `Demo ID: ${referralAccountId}` : `ID: ${referralAccountId}`}
                      </span>
                    )}
                  </div>
                  <p className="text-[10px] font-bold text-gray-400 mt-0.5">
                    Share Telegram Bot link (@{getTelegramBotUsername()}) or direct website link.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {referralAccountId && (
                    <button
                      onClick={() => void fetchUserReferralDashboard(referralAccountId)}
                      disabled={isReferralDataLoading}
                      className="px-3 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[10px] font-black uppercase flex items-center gap-1 text-gray-300"
                    >
                      <RefreshCw className={`w-3 h-3 ${isReferralDataLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  )}
                  <button 
                    disabled={!realAccount || referralBalance < 10}
                    onClick={() => setCurrentView(AppView.WITHDRAW)}
                    className={`px-4 py-1.5 rounded-xl text-[10px] font-black uppercase shadow-lg transition-all ${
                      realAccount && referralBalance >= 10
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-emerald-500/20'
                        : 'bg-red-600 text-white shadow-red-600/20 opacity-50 grayscale cursor-not-allowed'
                    }`}
                  >
                    {realAccount && referralBalance >= 10
                      ? `Withdraw ($${referralBalance.toFixed(2)})`
                      : 'Withdraw ($10 Min)'}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-sky-400">
                  Telegram Bot Referral Link (t.me)
                </p>
                <div className="flex items-center gap-2 bg-black/40 p-3 rounded-xl border border-sky-500/20">
                  <div
                    className={`flex-1 bg-transparent text-[10px] font-mono font-bold outline-none break-all ${!referralAccountId ? 'text-gray-600' : 'text-gray-200'}`}
                  >
                    {referralLink}
                  </div>
                  <button
                    type="button"
                    onClick={copyReferralLink}
                    disabled={!referralAccountId}
                    title="Copy t.me Referral Link"
                    className="p-2 bg-red-600 rounded-lg disabled:opacity-50 shrink-0"
                  >
                    {copied ? <CheckCircle2 className="w-4 h-4 text-white" /> : <Copy className="w-4 h-4 text-white" />}
                  </button>
                  {referralAccountId && (
                    <button
                      type="button"
                      onClick={() => {
                        const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${encodeURIComponent('Trade live markets directly on Telegram with Bynex Trader!')}`;
                        openExternalUrlSafely(shareUrl);
                      }}
                      title="Share t.me link via Telegram"
                      className="p-2 bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/30 rounded-lg text-sky-300 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-wider text-emerald-400">
                  Telegram Bot Referral Link (telegram.me)
                </p>
                <div className="flex items-center gap-2 bg-black/40 p-3 rounded-xl border border-emerald-500/20">
                  <div
                    className={`flex-1 bg-transparent text-[10px] font-mono font-bold outline-none break-all ${!referralAccountId ? 'text-gray-600' : 'text-gray-200'}`}
                  >
                    {telegramDotMeReferralLink}
                  </div>
                  <button
                    type="button"
                    onClick={copyTelegramDotMeLink}
                    disabled={!referralAccountId}
                    title="Copy telegram.me Referral Link"
                    className="p-2 bg-white/10 hover:bg-white/15 rounded-lg disabled:opacity-50 shrink-0"
                  >
                    {copiedDirectLink ? <CheckCircle2 className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-white" />}
                  </button>
                  {referralAccountId && (
                    <button
                      type="button"
                      onClick={() => {
                        const shareUrl = `https://telegram.me/share/url?url=${encodeURIComponent(telegramDotMeReferralLink)}&text=${encodeURIComponent('Trade live markets directly on Telegram with Bynex Trader!')}`;
                        openExternalUrlSafely(shareUrl);
                      }}
                      title="Share telegram.me link via Telegram"
                      className="p-2 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 rounded-lg text-emerald-300 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </div>
                {referralAccountId && (miniAppReferralLink || telegramDotMeMiniAppLink) && (
                  <div className="space-y-1 pt-1">
                    <p className="text-[9px] font-mono text-gray-400 break-all">
                      Mini App (t.me): {miniAppReferralLink}
                    </p>
                    <p className="text-[9px] font-mono text-gray-400 break-all">
                      Mini App (telegram.me): {telegramDotMeMiniAppLink}
                    </p>
                  </div>
                )}
              </div>

              <p className="text-[10px] font-bold text-gray-500 uppercase leading-relaxed">
                {!referralAccountId
                  ? 'Sign in or create a Deriv Demo account to unlock your personal referral link.'
                  : `Your referral link uses your Demo ID (${referralAccountId}). When users tap /start on @${getTelegramBotUsername()} or open the Mini App, clicks, signups, and 2% commissions on their Real options trades (excluding Multipliers) are tracked automatically.`}
              </p>
            </div>

            {/* Available Withdrawal Method Card */}
            <div className="bg-white/5 border border-white/10 p-5 sm:p-6 rounded-3xl space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-black uppercase italic text-white">Withdrawal Method</h3>
                    <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-bold text-emerald-300">
                      {getWithdrawMethodLabel(withdrawMethod)}
                    </span>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-1">
                    {!realAccount
                      ? 'Open a Real Deriv Account to unlock referral withdrawals (min $10.00).'
                      : referralBalance >= 10
                      ? `Balance $${referralBalance.toFixed(2)} unlocked! Withdraw directly via USDT (BEP20).`
                      : `Reach $10.00 to enable withdrawal ($${Math.max(0, 10 - referralBalance).toFixed(2)} remaining). Payout via USDT (BEP20).`}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={!realAccount || referralBalance < 10}
                  onClick={() => setCurrentView(AppView.WITHDRAW)}
                  className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase flex items-center gap-1.5 transition-all shrink-0 ${
                    realAccount && referralBalance >= 10
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-lg shadow-emerald-500/20'
                      : 'bg-white/5 border border-white/10 text-gray-500 cursor-not-allowed'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>
                    {realAccount && referralBalance >= 10
                      ? `Withdraw via ${getWithdrawMethodLabel(withdrawMethod)}`
                      : 'Min $10 Required'}
                  </span>
                </button>
              </div>

              <div className="grid grid-cols-1 gap-2.5">
                {WITHDRAW_METHODS.map((m) => (
                  <div
                    key={m.id}
                    className="text-left p-3.5 rounded-2xl border bg-red-600/20 border-red-500 text-white space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-black text-white">{m.label}</span>
                      <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded bg-red-600 text-white">
                        Selected
                      </span>
                    </div>
                    <p className="text-[10px] text-gray-300">{m.speedNote}</p>
                  </div>
                ))}
              </div>
            </div>

            <ReferralPromotionalKit
              referralAccountId={referralAccountId || null}
              onRequireAccount={() => {
                setShowLoginModal(true);
              }}
              onPreviewWebPage={(campaign) => setPreviewPromoCampaign(campaign)}
            />

            {(userReferralData?.trafficBySource?.length ?? 0) > 0 && (
              <div className="bg-white/5 border border-white/10 p-5 rounded-3xl space-y-3">
                <p className="text-[10px] font-black uppercase text-gray-400">Traffic Sources</p>
                <div className="flex flex-wrap gap-2">
                  {userReferralData?.trafficBySource.map((src) => (
                    <div key={src.source} className="px-3 py-1.5 bg-black/30 border border-white/10 rounded-xl text-[10px] flex items-center gap-2">
                      <span className="font-bold text-white uppercase">{src.source}</span>
                      <span className="text-blue-400 font-mono">{src.clicks} clicks</span>
                      <span className="text-emerald-400 font-mono">{src.signups} signups</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Referral History & Activity Feed */}
            <div className="space-y-3">
              <div className="flex items-center justify-between px-2">
                <h3 className="text-sm font-black uppercase italic">Referral History &amp; Traffic Logs</h3>
                <span className="text-[10px] font-bold text-gray-400 uppercase">
                  Conv: {userReferralData?.conversionRate ?? 0}%
                </span>
              </div>
              {(userReferralData?.history?.length ?? 0) === 0 ? (
                <div className="p-4 bg-white/5 rounded-2xl border border-white/5 text-center">
                  <p className="text-[10px] font-bold text-gray-500 uppercase">No referral clicks, signups, or commissions recorded yet</p>
                </div>
              ) : (
                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                  {userReferralData?.history.map((item) =>
                    item.kind === 'commission' ? (
                      <div key={item.id} className="bg-emerald-500/5 border border-emerald-500/20 p-3.5 rounded-2xl flex items-center justify-between">
                        <div>
                          <p className="text-xs font-black text-emerald-400 uppercase">2% Commission Earned</p>
                          <p className="text-[10px] font-mono text-gray-400">
                            Trader: {item.referredUserId || item.referrerId}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-sm font-black text-emerald-400 font-mono">+${Number(item.amount || 0).toFixed(4)}</p>
                          <p className="text-[9px] text-gray-500">{format(new Date(item.timestamp), 'MMM dd, HH:mm')}</p>
                        </div>
                      </div>
                    ) : (
                      <div key={item.id} className="bg-white/5 border border-white/5 p-3.5 rounded-2xl flex items-center justify-between">
                        <div>
                          <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded ${
                            item.kind === 'signup'
                              ? 'bg-emerald-500/20 text-emerald-400'
                              : 'bg-blue-500/20 text-blue-400'
                          }`}>
                            {item.kind}
                          </span>
                          <p className="text-[10px] font-bold text-gray-300 mt-1">
                            Source: {item.source} {item.referredUserId ? `• User: ${item.referredUserId}` : ''}
                          </p>
                        </div>
                        <p className="text-[10px] text-gray-500 font-mono">
                          {format(new Date(item.timestamp), 'MMM dd, HH:mm')}
                        </p>
                      </div>
                    )
                  )}
                </div>
              )}
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between px-2">
                <h3 className="text-sm font-black uppercase italic">Your Real Withdrawals</h3>
                {realAccount && (
                  <span className="text-[10px] font-mono text-gray-400">Verified Real Account: {realAccount.loginid}</span>
                )}
              </div>
              {(() => {
                const ownAccountIds = new Set<string>(allOwnAccountIds);
                if (ownAccountIds.size === 0 || !realAccount) {
                  return (
                    <div className="p-4 bg-white/5 rounded-2xl border border-white/5 text-center">
                      <p className="text-[10px] font-bold text-gray-500 uppercase">Open &amp; verify a Real account to unlock and view your real withdrawals</p>
                    </div>
                  );
                }

                const mergedMap = new Map<string, WithdrawalRequest>();
                [
                  ...(Array.isArray(userReferralData?.payoutHistory) ? userReferralData.payoutHistory : []),
                  ...(Array.isArray(withdrawalRequests) ? withdrawalRequests : []),
                ].forEach((r) => {
                  if (!r || !r.id || !ownAccountIds.has(r.userId)) return;
                  mergedMap.set(r.id, r);
                });
                const ownPayouts = Array.from(mergedMap.values()).sort(
                  (a, b) => Number(b.timestamp || 0) - Number(a.timestamp || 0)
                );

                if (ownPayouts.length === 0) {
                  return (
                    <div className="p-4 bg-white/5 rounded-2xl border border-white/5 text-center">
                      <p className="text-[10px] font-bold text-gray-500 uppercase">No real withdrawal requests submitted yet</p>
                    </div>
                  );
                }

                return ownPayouts.map(req => {
                  const statusStr = String(req.status || 'pending').toLowerCase();
                  const statusBadge =
                    statusStr === 'paid' || statusStr === 'payment_successful'
                      ? { label: 'Payment Successful', cls: 'bg-emerald-500/20 text-emerald-400' }
                      : statusStr === 'payment_sent'
                      ? { label: 'Payment Sent', cls: 'bg-blue-500/20 text-blue-400' }
                      : statusStr === 'payment_on_hold'
                      ? { label: 'Payment On Hold', cls: 'bg-orange-500/20 text-orange-400' }
                      : statusStr === 'rejected' || statusStr === 'payment_canceled'
                      ? { label: 'Payment Canceled', cls: 'bg-red-500/20 text-red-400' }
                      : { label: 'Pending', cls: 'bg-yellow-500/20 text-yellow-400' };
                  const note = req.statusNote || req.rejectionReason;
                  return (
                    <div key={req.id} className="bg-white/5 border border-white/5 p-4 rounded-2xl space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <p className="text-sm font-black text-white">
                              ${Number(req.amount || 0).toFixed(2)} {req.currency || 'USD'}
                            </p>
                            <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded bg-white/10 text-gray-200">
                              {getWithdrawMethodLabel(req.method)}
                            </span>
                          </div>
                          <p className="text-[10px] font-bold text-gray-400 uppercase mt-0.5">
                            {format(req.timestamp, 'MMM dd, yyyy HH:mm')}
                          </p>
                        </div>
                        <div className="text-right">
                          <span className={`text-[10px] font-bold uppercase px-2.5 py-0.5 rounded ${statusBadge.cls}`}>
                            {statusBadge.label}
                          </span>
                        </div>
                      </div>
                      {req.details && (
                        <p className="text-[10px] font-mono text-gray-400 break-all">{req.details}</p>
                      )}
                      {req.transactionId && (
                        <p className="text-[10px] font-mono text-blue-300 break-all">Ref / TX ID: {req.transactionId}</p>
                      )}
                      {note && (
                        <div className={`border p-2 rounded-xl ${
                          statusStr === 'rejected' || statusStr === 'payment_canceled'
                            ? 'bg-red-500/10 border-red-500/20 text-red-400'
                            : 'bg-white/5 border-white/10 text-amber-300'
                        }`}>
                          <p className="text-[10px] font-bold uppercase">Note: {note}</p>
                        </div>
                      )}
                    </div>
                  );
                });
              })()}
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-black uppercase italic px-2">How it works</h3>
              {[
                { step: '01', title: 'Invite Friends', desc: 'Share your unique link via Social Media.' },
                { step: '02', title: 'They Trade', desc: 'Your referrals sign up and start trading on Bynex Trader.' },
                { step: '03', title: 'Earn Rewards', desc: 'Get 2% commission on every real options trade they make (excludes Multipliers).' },
              ].map(s => (
                <div key={s.step} className="flex items-start gap-4 p-4 bg-white/5 rounded-2xl border border-white/5">
                  <span className="text-lg font-black text-red-500 italic">{s.step}</span>
                  <div>
                    <p className="text-xs font-black uppercase text-white mb-1">{s.title}</p>
                    <p className="text-[10px] font-bold text-gray-500 uppercase leading-relaxed">{s.desc}</p>
                  </div>
                </div>
              ))}
            </div>
            <Footer />
          </div>
        );

      case AppView.MARKETS: {
        const tradeTypeFilters: Array<{ id: string; group: TradeTypeGroup; name: string; icon: React.ReactNode }> = [
          { id: 'trade_CALL', group: 'CALL', name: 'Rise/Fall', icon: <TrendingUp className="w-4 h-4" /> },
          { id: 'trade_HIGHER', group: 'HIGHER', name: 'Higher/Lower', icon: <TrendingUp className="w-4 h-4" /> },
          { id: 'trade_TOUCH', group: 'TOUCH', name: 'Touch/No Touch', icon: <Target className="w-4 h-4" /> },
          { id: 'trade_MULTIPLIER', group: 'MULTIPLIER', name: 'Multiplier', icon: <Gauge className="w-4 h-4" /> },
        ];
        const activeTradeFilter = tradeTypeFilters.find((f) => f.id === marketCategory);

        const categories = [
          { id: 'favorites', name: 'Favorites', icon: <Star className="w-4 h-4" /> },
          ...tradeTypeFilters.map((f) => ({ id: f.id, name: f.name, icon: f.icon })),
          { id: 'all', name: 'All Markets', icon: <Globe className="w-4 h-4" /> },
          { id: 'synthetic_index', name: 'Synthetic Indices', icon: <Zap className="w-4 h-4" /> },
          { id: 'forex', name: 'Forex', icon: <Globe className="w-4 h-4" /> },
          { id: 'indices', name: 'Stock Indices', icon: <TrendingUp className="w-4 h-4" /> },
          { id: 'commodities', name: 'Commodities', icon: <Activity className="w-4 h-4" /> }
        ];

        const filteredMarketsList = (markets || []).filter(m => {
          const name = m.underlying_symbol_name || '';
          const symbol = m.underlying_symbol || '';
          const matchesSearch = 
            name.toLowerCase().includes(marketSearch.toLowerCase()) ||
            symbol.toLowerCase().includes(marketSearch.toLowerCase());
          
          let matchesCategory = false;
          if (marketCategory === 'all') {
            matchesCategory = true;
          } else if (marketCategory === 'favorites') {
            matchesCategory = favoriteSymbols.includes(m.underlying_symbol);
          } else if (activeTradeFilter) {
            matchesCategory = isMarketSupportedForTradeType(m, activeTradeFilter.group, contractsForBySymbol);
          } else {
            matchesCategory = m.market === marketCategory;
          }
          
          return matchesSearch && matchesCategory;
        });

        // Group filtered markets by submarket for organized layout
        const groupedMarkets = filteredMarketsList.reduce((acc, m) => {
          const submarketKey = m.submarket_display_name || m.submarket || 'Other';
          if (!acc[submarketKey]) acc[submarketKey] = [];
          acc[submarketKey].push(m);
          return acc;
        }, {} as Record<string, typeof markets>);

        return (
          <div className="p-6 space-y-6 h-full overflow-y-auto pb-24">
            <div className="flex items-center justify-between mb-2">
              <h2 className="text-xl font-black italic uppercase">Market Explorer</h2>
              <Globe className="w-5 h-5 text-red-500 animate-pulse" />
            </div>

            {/* Search Input */}
            <div className="relative group">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 group-focus-within:text-red-500 transition-colors" />
              <input 
                type="text" 
                placeholder="Search markets by name or symbol..." 
                value={marketSearch}
                onChange={(e) => setMarketSearch(e.target.value)}
                className="w-full bg-white/5 border border-white/10 rounded-2xl py-3.5 pl-11 pr-12 text-sm font-bold outline-none focus:border-red-500/50 focus:bg-white/[0.07] transition-all placeholder:text-gray-600"
              />
              {marketSearch && (
                <button 
                  onClick={() => setMarketSearch('')}
                  className="absolute right-4 top-1/2 -translate-y-1/2 p-1 hover:bg-white/10 rounded-full"
                >
                  <X className="w-3 h-3 text-gray-400" />
                </button>
              )}
            </div>

            {/* Category Tabs */}
            <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
              {categories.map(cat => (
                <button
                  key={cat.id}
                  onClick={() => setMarketCategory(cat.id)}
                  className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-black whitespace-nowrap shrink-0 transition-all border ${
                    marketCategory === cat.id 
                      ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-900/20' 
                      : 'bg-white/5 border-white/5 text-gray-500 hover:bg-white/10 hover:text-gray-300'
                  }`}
                >
                  {cat.id === 'favorites' ? (
                    <Star className={`w-4 h-4 ${favoriteSymbols.length > 0 ? 'text-yellow-500 fill-yellow-500 animate-pulse' : ''}`} />
                  ) : cat.icon}
                  {cat.name}
                  {cat.id === 'favorites' && favoriteSymbols.length > 0 && (
                    <span className="ml-1 bg-white/20 text-white rounded-full text-[9px] font-black px-1.5 py-0.5">
                      {favoriteSymbols.length}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {/* Markets List grouped by submarket */}
            <div className="space-y-6">
              {Object.keys(groupedMarkets).length > 0 ? (
                Object.entries(groupedMarkets).map(([submarket, submarketMarkets]) => (
                  <div key={submarket} className="space-y-3">
                    <div className="flex items-center gap-2 px-2">
                      <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{submarket}</h3>
                      <div className="flex-1 h-px bg-white/5" />
                    </div>

                    <div className="grid grid-cols-1 gap-3">
                      {submarketMarkets.map((m, idx) => (
                        <div
                          key={m.underlying_symbol || `market-list-${idx}`}
                          onClick={() => {
                            if (activeTradeFilter) {
                              handleTradeTypeChange(activeTradeFilter.group as TradeType);
                            }
                            setSelectedSymbol(m.underlying_symbol);
                            setCurrentView(AppView.TRADE);
                          }}
                          className={`p-4 rounded-2xl border transition-all flex items-center justify-between group cursor-pointer ${
                            selectedSymbol === m.underlying_symbol 
                              ? 'bg-red-600/10 border-red-600/40' 
                              : 'bg-white/5 border-white/5 hover:bg-white/10'
                          }`}
                        >
                          <div className="flex items-center gap-4">
                            <div className={`w-10 h-10 rounded-full flex items-center justify-center font-black text-xs ${
                              selectedSymbol === m.underlying_symbol ? 'bg-red-600 text-white' : 'bg-white/10 text-gray-400'
                            }`}>
                              {(m.underlying_symbol || '').substring(0, 2).toUpperCase()}
                            </div>
                            <div className="text-left">
                              <div className="flex items-center gap-2">
                                <p className="text-sm font-black text-white uppercase">{m.underlying_symbol_name}</p>
                                {m.market === 'synthetic_index' && (
                                  <span className="px-1.5 py-0.5 rounded bg-green-500/20 text-green-500 text-[8px] font-black uppercase tracking-tighter flex items-center gap-1">
                                    <Clock className="w-2 h-2" />
                                    24/7
                                  </span>
                                )}
                              </div>
                              <p className="text-[10px] font-bold text-gray-500 uppercase mt-0.5">{m.market.replace('_', ' ')} • {m.submarket.replace('_', ' ')}</p>
                            </div>
                          </div>

                          <div className="flex items-center gap-3">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleFavorite(m.underlying_symbol);
                              }}
                              className="p-2.5 hover:bg-white/10 rounded-xl transition-colors z-20"
                              aria-label={favoriteSymbols.includes(m.underlying_symbol) ? "Unfavorite" : "Favorite"}
                            >
                              <Star 
                                className={`w-4.5 h-4.5 transition-transform hover:scale-110 active:scale-95 ${
                                  favoriteSymbols.includes(m.underlying_symbol) 
                                    ? 'text-yellow-500 fill-yellow-500' 
                                    : 'text-gray-500 hover:text-gray-300'
                                }`} 
                              />
                            </button>
                            <ChevronRight className={`w-4 h-4 transition-transform group-hover:translate-x-1 ${
                              selectedSymbol === m.underlying_symbol ? 'text-red-500' : 'text-gray-600'
                            }`} />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ) : (
                <div className="flex flex-col items-center justify-center py-20 text-center">
                  <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center mb-4">
                    <Search className="w-8 h-8 text-gray-700" />
                  </div>
                  <h3 className="text-lg font-black text-gray-400">No markets found</h3>
                  <p className="text-sm text-gray-600 mt-1 max-w-[200px]">Try searching or choosing another category</p>
                  <button 
                    onClick={() => { setMarketSearch(''); setMarketCategory('all'); }}
                    className="mt-6 px-6 py-2 bg-white/5 hover:bg-white/10 rounded-xl text-xs font-black text-gray-400 transition-colors"
                  >
                    Clear Filters
                  </button>
                </div>
              )}
            </div>
            <Footer />
          </div>
        );
      }

      case AppView.PROFILE: {
        const profileChecklistItems = [
          {
            key: 'poi',
            label: t.itemPoi,
            href: kycLinks.poiUrl,
          },
          {
            key: 'poa',
            label: t.itemPoa,
            href: kycLinks.poaUrl,
          },
          {
            key: 'personalDetails',
            label: t.itemPersonalDetails,
            href: kycLinks.personalDetailsUrl,
          },
          {
            key: 'homeAddress',
            label: t.itemHomeAddress,
            href: kycLinks.homeAddressUrl,
          },
          {
            key: 'additionalInformation',
            label: t.itemAdditionalInfo,
            href: kycLinks.additionalInformationUrl,
          },
          {
            key: 'taxInformation',
            label: t.itemTaxInfo,
            href: kycLinks.taxInformationUrl,
          },
          {
            key: 'financialAssessment',
            label: t.itemFinancialAssessment,
            href: kycLinks.financialAssessmentUrl,
          },
        ];

        return (
          <div className="p-6 space-y-6">
            <div className="text-center">
              <div className="w-20 h-20 bg-red-600/10 rounded-full flex items-center justify-center mx-auto mb-4 border border-red-500/20 shadow-lg">
                <User className="w-10 h-10 text-red-500" />
              </div>
              <h2 className="text-2xl font-black italic uppercase">{t.profileTitle}</h2>
              {account && (
                <div className="mt-2 flex items-center justify-center gap-2">
                  <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                    account.is_virtual 
                      ? 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30' 
                      : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                  }`}>
                    {account.is_virtual 
                      ? `⚡ Demo Account (${account.loginid?.startsWith('DOT') ? 'DOT' : 'VRTC'})` 
                      : `💎 Real Account (${account.loginid?.startsWith('ROT') ? 'ROT' : 'CR'})`}
                  </span>
                </div>
              )}
            </div>

            {!account ? (
              <div className="space-y-3">
                <button onClick={guardedSignup} className="w-full py-4 bg-red-600 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors">{t.registerAccount}</button>
                <button onClick={login} className="w-full py-4 bg-white/5 border border-white/10 rounded-2xl font-black text-sm uppercase hover:bg-white/10 transition-colors">{t.loginAccount}</button>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Account Identity Details */}
                <div className="p-5 bg-[#141922] rounded-3xl border border-white/10 space-y-3 shadow-lg">
                  <h3 className="text-xs font-black uppercase text-gray-400 tracking-wider flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-red-500" />
                    {t.accountRecognition}
                  </h3>
                  
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="p-3 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-[10px] font-black text-gray-500 uppercase">Client ID</p>
                        <p className="text-xs font-mono font-black text-emerald-400 mt-0.5 truncate">
                          {clientId || account.loginid}
                        </p>
                        <p className="text-[9px] text-gray-500 mt-0.5">
                          {realAccount ? 'Deriv Real Client Identifier' : 'Active Demo Client Identifier'}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          const val = clientId || account.loginid;
                          if (!val) return;
                          navigator.clipboard?.writeText(val);
                          setCopiedClientId(true);
                          setTimeout(() => setCopiedClientId(false), 1800);
                        }}
                        className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[9px] font-black uppercase text-gray-200 flex items-center gap-1 shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedClientId ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    <div className="p-3 bg-white/5 rounded-2xl border border-white/5">
                      <p className="text-[10px] font-black text-gray-500 uppercase">Active Login ID</p>
                      <p className="text-xs font-mono font-black text-white mt-0.5">{account.loginid}</p>
                      <p className="text-[9px] text-gray-500 mt-0.5">
                        {account.is_virtual ? 'Currently trading on Virtual Demo' : 'Currently trading on Live Real'}
                      </p>
                    </div>

                    <div className="p-3 bg-white/5 rounded-2xl border border-white/5">
                      <p className="text-[10px] font-black text-gray-500 uppercase">Deriv Registered Email</p>
                      <p className="text-xs font-black text-white mt-0.5 break-all">{account.email || 'Connected via Deriv OAuth'}</p>
                    </div>

                    <div className="p-3 bg-white/5 rounded-2xl border border-white/5">
                      <p className="text-[10px] font-black text-gray-500 uppercase">Account Wallet Type</p>
                      <p className="text-xs font-black text-white mt-0.5">
                        {account.is_virtual ? 'Virtual Demo USD Wallet' : `Real ${account.currency || 'USD'} Trading Wallet`}
                      </p>
                    </div>

                    <div className="p-3 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between sm:col-span-2">
                      <div>
                        <p className="text-[10px] font-black text-gray-500 uppercase">Wallet Balance</p>
                        <p className="text-xs font-mono font-black text-emerald-400 mt-0.5">
                          <AnimatedNumber
                            value={Number(account.balance || 0)}
                            decimals={getCurrencyConfig(account.currency || 'USD').decimals}
                            suffix={` ${account.currency || 'USD'}`}
                            flashOnChange
                          />
                        </p>
                      </div>
                      {account.is_virtual && (
                        <button
                          onClick={() => resetBalance()}
                          title="Reset Demo Balance"
                          className="flex items-center gap-1 px-2.5 py-1 bg-yellow-500/10 border border-yellow-500/20 hover:bg-yellow-500/20 rounded-xl text-yellow-400 transition-all text-[10px] font-bold uppercase active:scale-95"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Reset</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Real Account Onboarding Card (shown when on Demo and no Real Account exists yet) */}
                {account.is_virtual && !realAccount && (
                  <div className="p-5 bg-gradient-to-br from-emerald-950/50 via-[#141922] to-amber-950/30 rounded-3xl border border-emerald-500/30 space-y-3 shadow-lg">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-black uppercase text-emerald-400 tracking-wider flex items-center gap-2">
                        <Zap className="w-4 h-4" />
                        Upgrade to Real Trading Account
                      </h3>
                      <button
                        onClick={handleSyncAccounts}
                        disabled={isSyncingAccounts}
                        className="text-[10px] font-black uppercase text-gray-300 hover:text-white flex items-center gap-1 bg-white/5 px-2.5 py-1 rounded-lg border border-white/10"
                      >
                        <RefreshCw className={`w-3 h-3 ${isSyncingAccounts ? 'animate-spin' : ''}`} />
                        <span>Sync</span>
                      </button>
                    </div>
                    <p className="text-xs text-gray-300 leading-relaxed">
                      You are currently trading on a Virtual Demo account. Create a Real USD wallet to unlock live deposits, P2P transfers, and profit withdrawals.
                    </p>
                    <button
                      onClick={handleCreateOrOpenRealAccount}
                      disabled={isCreatingRealAccount}
                      className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-black text-xs uppercase tracking-wider rounded-xl transition-all flex items-center justify-center gap-2"
                    >
                      {isCreatingRealAccount ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Zap className="w-4 h-4" />
                      )}
                      <span>{isCreatingRealAccount ? 'Creating Real Account...' : 'Create Real Account ($ USD)'}</span>
                    </button>
                  </div>
                )}

                {/* Profile & Verification Checklist (Titles & Complete Actions Only) */}
                <div className="p-5 bg-[#141922] rounded-3xl border border-white/10 space-y-3.5 shadow-lg">
                  <div>
                    <h3 className="text-xs font-black uppercase text-white tracking-wider flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      <span>{t.profileChecklistTitle}</span>
                    </h3>
                    <p className="text-[11px] text-gray-400 mt-1">
                      {t.profileChecklistSubtitle}
                    </p>
                  </div>

                  <div className="divide-y divide-white/5 border border-white/10 rounded-2xl bg-[#0d1118] overflow-hidden">
                    {profileChecklistItems.map((item) => (
                      <div
                        key={item.key}
                        className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.02] transition-colors"
                      >
                        <p className="text-xs sm:text-sm font-bold text-white truncate min-w-0">
                          {item.label}
                        </p>

                        <a
                          href={item.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => handleExternalLinkClick(e, item.href)}
                          className="px-3 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white shadow-sm shadow-red-600/20 text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 shrink-0 transition-colors whitespace-nowrap"
                        >
                          <span>{t.completeAction}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {account && (
              <div className="p-6 bg-white/5 border border-white/10 rounded-[2rem] flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-black uppercase mb-2">{t.referAndEarnTitle}</h3>
                  <p className="text-xs text-gray-400">{t.referAndEarnDesc}</p>
                </div>
                <div className="text-2xl font-black text-white shrink-0">
                  <AnimatedNumber
                    value={referralBalance}
                    decimals={getCurrencyConfig(account?.currency || 'USD').decimals}
                    suffix={` ${account?.currency || 'USD'}`}
                    flashOnChange
                  />
                </div>
              </div>
            )}

            {/* Interface Language Selector (Defaults to English) */}
            <div className="p-4 bg-white/5 border border-white/10 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-gray-300 shrink-0">
                  <Languages className="w-4 h-4 text-emerald-400" />
                </div>
                <div>
                  <p className="text-sm font-black uppercase text-white">{t.languageTitle}</p>
                  <p className="text-[11px] text-gray-400">{t.languageSubtitle}</p>
                </div>
              </div>
              <select
                aria-label={t.languageTitle}
                value={appLanguage}
                onChange={(e) => setAppLanguage(e.target.value as AppLanguageCode)}
                className="bg-[#0d1118] border border-white/15 rounded-xl px-3.5 py-2.5 text-xs font-bold text-white outline-none focus:border-red-500/60 cursor-pointer min-w-[180px]"
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.nativeName} {lang.code !== 'en' ? `(${lang.name})` : ''}
                  </option>
                ))}
              </select>
            </div>

            {/* Deriv Help Centre Link */}
            <a
              href={kycLinks.helpCentreUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => handleExternalLinkClick(e, kycLinks.helpCentreUrl)}
              className="w-full p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between group hover:bg-white/10 transition-colors"
            >
              <div className="text-left">
                <span className="text-sm font-black uppercase block text-white">{t.itemHelpCentre}</span>
                <span className="text-[11px] text-gray-400 block mt-0.5">{t.helpCentreSubtitle}</span>
              </div>
              <div className="flex items-center gap-2 shrink-0 text-emerald-400">
                <HelpCircle className="w-5 h-5" />
                <ExternalLink className="w-4 h-4 text-gray-400 group-hover:text-white transition-colors" />
              </div>
            </a>

            <button
              onClick={() => setShowEmailOptInModal(true)}
              className="w-full p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between group hover:bg-white/10 transition-colors"
            >
              <span className="text-sm font-black uppercase">{t.emailAlerts}</span>
              <Mail className="w-5 h-5 text-red-500" />
            </button>

            <button onClick={() => setCurrentView(AppView.CONTACT)} className="w-full p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between group">
              <span className="text-sm font-black uppercase">{t.contactUs}</span>
              <MessageCircle className="w-5 h-5 text-gray-500 group-hover:text-white" />
            </button>

            <button onClick={() => setShowGuideModal(true)} className="w-full p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center justify-between group mt-2">
              <span className="text-sm font-black uppercase">{t.howToGuide}</span>
              <BookOpen className="w-5 h-5 text-gray-500 group-hover:text-white" />
            </button>
            
            <div className="grid grid-cols-3 gap-2">
              <button onClick={() => setCurrentView(AppView.DISCLAIMER)} className="p-3 bg-white/5 border border-white/10 rounded-xl text-center hover:bg-white/10 transition-colors">
                <ShieldAlert className="w-4 h-4 text-gray-500 mx-auto mb-1" />
                <span className="text-[8px] font-black uppercase block">{t.riskLabel}</span>
              </button>
              <button onClick={() => setCurrentView(AppView.PRIVACY)} className="p-3 bg-white/5 border border-white/10 rounded-xl text-center hover:bg-white/10 transition-colors">
                <Lock className="w-4 h-4 text-gray-500 mx-auto mb-1" />
                <span className="text-[8px] font-black uppercase block">{t.privacyLabel}</span>
              </button>
              <button onClick={() => setCurrentView(AppView.TERMS)} className="p-3 bg-white/5 border border-white/10 rounded-xl text-center hover:bg-white/10 transition-colors">
                <FileText className="w-4 h-4 text-gray-500 mx-auto mb-1" />
                <span className="text-[8px] font-black uppercase block">{t.termsLabel}</span>
              </button>
            </div>
            <Footer />
          </div>
        );
      }

      case AppView.PRIVACY:
        return (
          <div className="p-6 space-y-6 h-full overflow-y-auto">
            <button onClick={() => setCurrentView(AppView.PROFILE)} className="p-2 bg-white/5 rounded-full mb-4">
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-black italic uppercase">Privacy Policy</h2>
            <div className="text-sm text-gray-400 space-y-6">
              <p>This Privacy Policy outlines how Bynex Trader ("we", "our", or "the Platform") manages, protects, and utilizes your data when you use our trading interface.</p>
              
              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs flex items-center gap-2">
                  <ShieldCheck className="w-3 h-3 text-green-500" />
                  1. OAuth 2.0 & Authentication Security
                </h3>
                <p>Bynex Trader utilizes the industry-standard OAuth 2.0 Authorization Code flow with PKCE (Proof Key for Code Exchange). We <strong>NEVER</strong> see, request, or store your Deriv account password. Your credentials are entered exclusively on Deriv's official authentication servers.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs flex items-center gap-2">
                  <Lock className="w-3 h-3 text-blue-500" />
                  2. Token Management
                </h3>
                <p>Upon successful authentication, the Platform receives short-lived access tokens and refresh tokens. These tokens are used solely to execute market operations on your behalf via the Deriv API. Tokens are stored securely and are only valid for the duration of your session or until revoked by you through your Deriv account settings.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs flex items-center gap-2">
                  <FileText className="w-3 h-3 text-gray-400" />
                  3. Account Data Handling
                </h3>
                <p>To provide an integrated trading experience, we retrieve and temporarily display basic account information, including:
                  <ul className="list-disc pl-5 mt-2 space-y-1">
                    <li>Account balances and currency types.</li>
                    <li>Open positions and portfolio performance.</li>
                    <li>Historical trade data for performance analysis.</li>
                  </ul>
                This data is accessed in real-time through the Deriv API and is not shared with unauthorized third parties.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">4. Data Integrity</h3>
                <p>We implement robust technical and organizational measures to safeguard your trading session from unauthorized access. Users are encouraged to enable Two-Factor Authentication (2FA) on their primary Deriv accounts for maximum security.</p>
              </section>
            </div>
            <Footer />
          </div>
        );

      case AppView.TERMS:
        return (
          <div className="p-6 space-y-6 h-full overflow-y-auto">
            <button onClick={() => setCurrentView(AppView.PROFILE)} className="p-2 bg-white/5 rounded-full mb-4">
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-black italic uppercase">Terms &amp; Conditions</h2>
            <div className="text-sm text-gray-300 space-y-6">
              <div className="p-4 bg-amber-500/10 border border-amber-500/25 rounded-2xl space-y-2">
                <p className="text-amber-300 font-black uppercase text-xs tracking-wide">
                  Important Platform Notice &amp; Legal Disclosure
                </p>
                <p className="text-xs text-gray-200 leading-relaxed">
                  <strong>Bynex Trader</strong> is an <strong>independent third-party charting, market analytics, and API interface</strong> built on top of Deriv&apos;s public API. This website and application are <strong>NOT a broker, dealer, exchange, custodian, or financial advisor</strong>. All trading accounts, client funds, deposits, withdrawals, KYC verification, and contract settlements are managed directly by <strong>Deriv</strong>. Users are solely responsible for complying with their local laws and regulations, and access in restricted or prohibited jurisdictions may be geo-restricted as required by Deriv or advised by legal counsel.
                </p>
              </div>

              <p className="text-gray-400">
                Welcome to Bynex Trader. By accessing or using this website, web terminal, or Telegram Mini App, you agree to be bound by the following Terms &amp; Conditions.
              </p>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">1. Independent Charting &amp; Analytics Interface (Not a Broker or Advisor)</h3>
                <p className="text-gray-400">
                  Bynex Trader provides technical charting, drawing tools, indicators, and informational market-analytics tools connected to Deriv&apos;s API. It is <strong>NOT</strong> an official Deriv product, broker, financial institution, or investment advisor. Any technical indicators, chart overlays, or AI-generated market insights displayed in the interface are strictly for informational and educational analysis and must never be construed as financial, investment, legal, or tax advice.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">2. Direct Account &amp; Fund Management by Deriv</h3>
                <p className="text-gray-400">
                  Bynex Trader never accepts, holds, or custodies client trading deposits or account balances. All trading accounts, real and virtual balances, deposits, withdrawals, identity verification (KYC/POI/POA), and contract pricing/execution are hosted and managed <strong>directly by Deriv</strong>. Authentication occurs via Deriv&apos;s official OAuth 2.0 servers, and we never see or store your Deriv password.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">3. Local Laws, Eligibility &amp; Restricted Jurisdictions</h3>
                <p className="text-gray-400">
                  Financial derivatives, options, and leveraged contracts are restricted or prohibited in certain countries and regions. You are solely responsible for verifying whether accessing Deriv&apos;s products and using this charting interface is permitted under the laws of your jurisdiction, and you must comply with all applicable local laws, tax rules, and regulatory requirements. Access may be geo-restricted in restricted or sanctioned jurisdictions (or additional regions if advised by legal counsel), and you agree not to circumvent any geographic or compliance controls.
                </p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">4. Adherence to Deriv Terms</h3>
                <p className="text-gray-400">By using this platform, you explicitly acknowledge that you must also strictly adhere to <strong>Deriv&apos;s official Terms and Conditions</strong> and legal framework. Any violation of Deriv&apos;s policies may lead to the suspension or restriction of your account by Deriv and loss of interface access.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs text-yellow-500">5. Commercial App Markup &amp; Referral Disclosure</h3>
                <p className="text-gray-400">Bynex Trader operates on a commercial Deriv API model where the Platform may apply an official Deriv <strong>app markup commission</strong> on executed options contracts as configured with Deriv. This markup is reflected in the contract pricing or payout quotes returned directly by Deriv. By executing a trade, you acknowledge and consent to this fee structure.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs text-red-500">6. Limitation of Liability</h3>
                <p className="text-gray-400">The developers and operators of Bynex Trader shall not be held liable for any financial losses, trading losses, missed executions, connectivity interruptions, or damages arising from your use of this interface or Deriv&apos;s services. Trading outcomes depend solely on market conditions and your own decisions. We provide no financial advice and make no guarantee of profits or uninterrupted uptime.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">7. Risk Acceptance &amp; Age Eligibility (18+)</h3>
                <p className="text-gray-400">You confirm that you are at least 18 years old (or the legal age of majority in your jurisdiction) and acknowledge that trading derivatives carries a high risk of losing all invested capital.</p>
              </section>
            </div>
            <Footer />
          </div>
        );

      case AppView.DISCLAIMER:
        return (
          <div className="p-6 space-y-6 h-full overflow-y-auto">
            <button onClick={() => setCurrentView(AppView.PROFILE)} className="p-2 bg-white/5 rounded-full mb-4">
              <X className="w-5 h-5" />
            </button>
            <h2 className="text-xl font-black italic uppercase text-red-500">Disclaimers &amp; Responsible Trading</h2>
            <div className="text-sm text-gray-400 space-y-6">
              <div className="p-4 bg-white/5 border border-white/10 rounded-2xl space-y-2 text-gray-200">
                <p className="text-white font-bold uppercase text-xs flex items-center gap-2">
                  <FileText className="w-4 h-4 text-sky-400" />
                  Independent Charting &amp; Analytics Interface Notice
                </p>
                <p className="text-xs leading-relaxed text-gray-300">
                  Bynex Trader is an <strong>independent charting and analytics interface</strong>, <strong>not a broker or financial advisor</strong>. All trading accounts, funds, deposits, and withdrawals are managed directly by <strong>Deriv</strong>. Users are solely responsible for complying with their local laws and regulations, and restricted jurisdictions may be geo-blocked as required by Deriv or applicable legal counsel.
                </p>
              </div>

              <div className="p-4 bg-red-600/10 border border-red-600/20 rounded-2xl">
                <p className="text-red-500 font-bold uppercase text-xs mb-2 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4" />
                  HIGH-RISK INVESTMENT WARNING
                </p>
                <p className="text-xs leading-relaxed">
                  Trading in financial markets, especially options, derivatives, and contracts for difference (CFDs), carries an extremely high level of risk. Most retail investor accounts lose money when trading these products.
                </p>
              </div>
              
              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">1. No Financial or Investment Advice</h3>
                <p>Technical indicators, chart patterns, drawing tools, and AI market commentary inside Bynex Trader are analytical utilities only. They do not constitute personalized financial advice, trade recommendations, or guarantees of accuracy or profit.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">2. Local Regulatory &amp; Jurisdiction Responsibility</h3>
                <p>Availability of financial trading services depends on your country or territory of residence. Always verify that trading with Deriv is permitted in your jurisdiction before opening an account or depositing funds, and follow all applicable local tax and financial laws.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">3. Capital Protection &amp; Leverage Risks</h3>
                <p>We strongly advocate for responsible trading. Never trade with money that you cannot afford to lose, such as funds intended for rent, food, or essential living expenses. Leverage and short-duration options can cause rapid capital loss.</p>
              </section>

              <section className="space-y-2">
                <h3 className="text-white font-bold uppercase text-xs">4. Practice on Demo First</h3>
                <p>Markets can fluctuate rapidly within seconds. Use your Deriv virtual Demo account to understand contract mechanics, barriers, and expiries before committing real funds.</p>
              </section>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setCurrentView(AppView.TERMS)}
                  className="px-4 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold uppercase text-white transition-colors"
                >
                  Read Full Terms &amp; Conditions
                </button>
              </div>
            </div>
            <Footer />
          </div>
        );

      case AppView.CONTACT:
        return (
          <div className="p-6 space-y-6 h-full overflow-y-auto">
            <button onClick={() => setCurrentView(AppView.PROFILE)} className="p-2 bg-white/5 rounded-full mb-4">
              <X className="w-5 h-5" />
            </button>
            <div className="text-center">
              <div className="w-20 h-20 bg-red-600/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <MessageCircle className="w-10 h-10 text-red-500" />
              </div>
              <h2 className="text-2xl font-black italic uppercase">Contact Us</h2>
              <p className="text-xs font-bold text-gray-500 uppercase mt-2">We're here to help you</p>
            </div>

            <div className="space-y-4">
              <div className="p-6 bg-white/5 border border-white/10 rounded-[2rem] text-center">
                <h3 className="text-sm font-black uppercase mb-2">Customer Support Desk</h3>
                <p className="text-xs text-gray-400 mb-6">Get professional assistance from our 24/7 support team.</p>
                <button 
                  onClick={() => setCustomAlert('Support email copied: support@bynextrader.com')}
                  className="w-full py-4 bg-red-600 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors flex items-center justify-center gap-2"
                >
                  <Globe className="w-5 h-5" />
                  support@bynextrader.com
                </button>
              </div>

              <div className="p-4 bg-white/5 border border-white/10 rounded-2xl flex items-center gap-4">
                <div className="w-10 h-10 bg-white/10 rounded-full flex items-center justify-center">
                  <Globe className="w-5 h-5 text-gray-400" />
                </div>
                <div>
                  <p className="text-[10px] font-black text-gray-500 uppercase">Response Time</p>
                  <p className="text-sm font-black text-white">Within 24 Hours</p>
                </div>
              </div>
            </div>
            <Footer />
          </div>
        );

      default:
        return null;
    }
  };

  const demoUpgradeBanner = account?.is_virtual && !realAccount && !dismissedRealBanner ? (
    <div className="bg-gradient-to-r from-emerald-950/90 via-[#141922] to-amber-950/60 border-b border-emerald-500/30 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 z-30 flex-shrink-0">
      <div className="flex items-center gap-2 min-w-0">
        <Zap className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <p className="text-[10px] sm:text-xs font-bold text-gray-200 truncate">
          Demo Mode active — create a <span className="text-emerald-400 font-black">Real USD Account</span> to trade live &amp; withdraw profits.
        </p>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          onClick={handleCreateOrOpenRealAccount}
          disabled={isCreatingRealAccount}
          className="px-2.5 py-1 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black font-black text-[9px] sm:text-[10px] uppercase tracking-wider rounded-lg transition-all flex items-center gap-1"
        >
          {isCreatingRealAccount && <Loader2 className="w-3 h-3 animate-spin" />}
          <span>{isCreatingRealAccount ? 'Creating...' : 'Create Real'}</span>
        </button>
        <button
          onClick={handleSyncAccounts}
          disabled={isSyncingAccounts}
          title="Sync newly created Deriv accounts"
          className="p-1 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 rounded-lg"
        >
          <RefreshCw className={`w-3 h-3 ${isSyncingAccounts ? 'animate-spin' : ''}`} />
        </button>
        <button
          onClick={() => setDismissedRealBanner(true)}
          aria-label="Dismiss banner"
          className="p-1 text-gray-400 hover:text-white"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  ) : null;

  const sharedGlobalModals = (
    <>
      <AnimatePresence>
        {showTelegramReturnModal && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[99999] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#141922] border border-white/10 p-6 rounded-3xl max-w-sm w-full text-center space-y-4 shadow-2xl"
            >
              <div className="w-12 h-12 bg-emerald-500/15 border border-emerald-500/30 rounded-full flex items-center justify-center mx-auto mb-2">
                <CheckCircle2 className="w-6 h-6 text-emerald-400" />
              </div>
              <h3 className="text-lg font-black uppercase text-white">Bynex Trader</h3>
              <p className="text-sm font-bold text-gray-300 leading-relaxed">
                {handoffReturnSource === 'telegram'
                  ? `Deriv authorization complete! Return to @${getTelegramBotUsername()} in Telegram now, or continue trading here.`
                  : 'Deriv authorization complete! Return to your previous Bynex Trader tab, or continue trading here.'}
              </p>
              <div className="space-y-2.5 pt-1">
                {handoffReturnSource === 'telegram' ? (
                  <a
                    href={getTelegramMiniAppBaseUrl()}
                    onClick={() => {
                      setShowTelegramReturnModal(false);
                    }}
                    className="w-full py-3 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-red-600/20 transition-colors"
                  >
                    <span>Open Telegram</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setShowTelegramReturnModal(false);
                      try {
                        window.close();
                      } catch {
                        // ignore if browser blocks window.close
                      }
                    }}
                    className="w-full py-3 bg-red-600 hover:bg-red-500 text-white rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-red-600/20 transition-colors"
                  >
                    <span>Close Tab &amp; Return</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTelegramReturnModal(false)}
                  className="w-full py-3 bg-white/10 hover:bg-white/15 border border-white/10 text-gray-200 rounded-xl font-black text-xs uppercase tracking-wider transition-colors"
                >
                  Continue Here
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {customAlert && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[99999] flex items-center justify-center p-4">
            <motion.div 
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-[#141922] border border-white/10 p-6 rounded-3xl max-w-sm w-full text-center space-y-4 shadow-2xl"
            >
              <div className="w-12 h-12 bg-red-500/10 rounded-full flex items-center justify-center mx-auto mb-2">
                <ShieldAlert className="w-6 h-6 text-red-500" />
              </div>
              <h3 className="text-lg font-black uppercase">Bynex Trader</h3>
              <p className="text-sm font-bold text-gray-400">{customAlert}</p>
              <button 
                onClick={() => setCustomAlert(null)}
                className="w-full py-3 bg-red-600 rounded-xl font-black text-xs uppercase shadow-lg shadow-red-600/20"
              >
                OK
              </button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {realAccountSetupPrompt && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[265] flex items-center justify-center p-4" onClick={() => setRealAccountSetupPrompt(null)}>
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 12 }}
              onClick={e => e.stopPropagation()}
              className="bg-[#141922] border border-emerald-500/30 p-6 rounded-3xl max-w-md w-full space-y-4 shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 to-amber-500" />
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                    <Zap className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-black uppercase text-white">Complete Real Account Setup</h3>
                    <p className="text-[11px] font-bold text-emerald-400">Demo Account Active • Upgrade to Real USD</p>
                  </div>
                </div>
                <button
                  onClick={() => setRealAccountSetupPrompt(null)}
                  className="p-2 bg-white/5 hover:bg-white/10 rounded-xl text-gray-400 hover:text-white transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 leading-relaxed">
                {realAccountSetupPrompt.message}
              </div>

              <div className="p-3.5 rounded-2xl bg-black/40 border border-white/10 space-y-2 text-xs text-gray-300">
                <p className="font-black text-white uppercase text-[10px] tracking-wider">How to finish in 3 steps:</p>
                <p>1. Open <span className="text-white font-bold">Deriv Dashboard</span> and create your Real USD account (enter name, DOB, and address).</p>
                <p>2. Return to this tab and tap <span className="text-emerald-400 font-bold">Sync Accounts Now</span> to detect &amp; switch into your Real account.</p>
                <p>3. If Deriv still needs a fresh session token, tap <span className="text-white font-bold">Re-login with Deriv</span>.</p>
              </div>

              <div className="space-y-2.5 pt-1">
                <a
                  href="https://home.deriv.com/dashboard"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => handleExternalLinkClick(e, 'https://home.deriv.com/dashboard')}
                  className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-lg shadow-emerald-500/20"
                >
                  <span>1. Open Deriv Dashboard</span>
                  <ExternalLink className="w-4 h-4" />
                </a>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSyncAccounts()}
                    disabled={isSyncingAccounts}
                    className="py-2.5 bg-white/10 hover:bg-white/15 disabled:opacity-60 border border-white/10 text-white rounded-xl font-black text-[11px] uppercase tracking-wider flex items-center justify-center gap-1.5 transition-all"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncingAccounts ? 'animate-spin' : ''}`} />
                    <span>{isSyncingAccounts ? 'Syncing...' : '2. Sync Accounts'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRealAccountSetupPrompt(null);
                      void login();
                    }}
                    className="py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-200 rounded-xl font-black text-[11px] uppercase tracking-wider transition-all"
                  >
                    Re-login with Deriv
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showDemoWarning && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/80 backdrop-blur-md z-[250] flex items-center justify-center p-4"
            onClick={() => setShowDemoWarning(false)}
          >
            <motion.div 
              initial={{ scale: 0.95, y: 20 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.95, y: 20 }}
              onClick={e => e.stopPropagation()}
              className="w-full max-w-sm bg-[#141922] rounded-3xl p-7 border border-white/10 shadow-2xl relative overflow-hidden"
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-red-500 to-emerald-500" />
              
              <div className="flex flex-col items-center text-center space-y-4">
                <div className="w-14 h-14 bg-emerald-500/10 rounded-full flex items-center justify-center mb-1 border border-emerald-500/20">
                  <TrendingUp className="w-7 h-7 text-emerald-400" />
                </div>
                
                <h3 className="text-xl font-black italic uppercase tracking-tight">
                  Ready for Real Trading?
                </h3>
                
                <p className="text-gray-400 text-xs sm:text-sm leading-relaxed">
                  {realAccount
                    ? `You've been practicing on Demo. Switch directly to your Real Account (${realAccount.loginid}) to trade for live profits!`
                    : 'You are trading on a Demo account. Create your Real USD Account in one step to unlock deposits, P2P, and withdrawals.'}
                </p>
                
                <div className="w-full space-y-2.5 mt-4">
                  <button 
                    onClick={handleCreateOrOpenRealAccount}
                    disabled={isCreatingRealAccount}
                    className="w-full py-3.5 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white rounded-xl font-bold text-xs uppercase tracking-widest transition-all active:scale-[0.98] flex items-center justify-center gap-2"
                  >
                    {isCreatingRealAccount && <Loader2 className="w-4 h-4 animate-spin" />}
                    <span>
                      {realAccount
                        ? `Switch to Real (${realAccount.loginid})`
                        : isCreatingRealAccount ? 'Creating Real Account...' : 'Create Real USD Account'}
                    </span>
                  </button>
                  <button 
                    onClick={() => setShowDemoWarning(false)}
                    className="w-full py-3 bg-white/5 hover:bg-white/10 text-gray-300 rounded-xl font-bold text-xs uppercase tracking-widest transition-all active:scale-[0.98]"
                  >
                    Continue Practice
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      try {
                        localStorage.setItem('bynex_hide_demo_real_prompt', '1');
                      } catch {
                        // ignore storage quota errors
                      }
                      setHideDemoWarning(true);
                      setShowDemoWarning(false);
                    }}
                    className="w-full py-2.5 text-gray-500 hover:text-gray-300 rounded-xl font-bold text-[11px] uppercase tracking-widest transition-colors"
                  >
                    Don&apos;t Show Again
                  </button>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {showGuideModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[260] flex items-center justify-center p-4" onClick={() => setShowGuideModal(false)}>
          <div className="bg-[#141922] rounded-3xl p-6 w-full max-w-md border border-white/10 max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-6">
              <h3 className="text-xl font-black italic uppercase">How to Guide</h3>
              <button onClick={() => setShowGuideModal(false)} className="p-2 bg-white/5 rounded-full hover:bg-white/10 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            
            <div className="space-y-6 text-sm text-gray-300">
              <section>
                <h4 className="text-white font-bold uppercase mb-2">1. Getting Started</h4>
                <p>Welcome to Bynex Trader! Sign in or register with your Deriv account. New accounts start with a free Demo balance and can create a Real USD account anytime from Account Settings.</p>
              </section>

              <section>
                <h4 className="text-white font-bold uppercase mb-2">2. Selecting a Market</h4>
                <p>Click on the market selector at the top left of the chart (e.g., &quot;Volatility 100 Index&quot;). This opens the asset list for Synthetic Indices, Forex, Cryptocurrencies, and more.</p>
              </section>

              <section>
                <h4 className="text-white font-bold uppercase mb-2">3. Using the Chart</h4>
                <ul className="list-disc pl-5 space-y-1">
                  <li><strong>Timeframe:</strong> Change candle duration (1m, 5m, 1h, etc.) using the toolbar.</li>
                  <li><strong>Indicators:</strong> Add technical indicators like RSI, MACD, ATR, or Moving Averages.</li>
                  <li><strong>Drawing Tools:</strong> Draw trendlines, horizontal levels, channels, and annotations.</li>
                </ul>
              </section>

              <section>
                <h4 className="text-white font-bold uppercase mb-2">4. Placing a Trade</h4>
                <p>Set your <strong>Stake</strong> and <strong>Duration</strong>, then choose Rise, Fall, Higher, Lower, or Touch prediction.</p>
              </section>
              
              <section>
                <h4 className="text-white font-bold uppercase mb-2">5. Real Account &amp; KYC Verification</h4>
                <p>Track your live Proof of Identity &amp; Address status from Profile &amp; Account Settings and complete official Deriv verification on Deriv&apos;s secure portal to unlock full cashier deposits, P2P, and withdrawals.</p>
              </section>
            </div>
            
            <button onClick={() => setShowGuideModal(false)} className="w-full mt-6 py-4 bg-red-600 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors">
              Got it
            </button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {showKycModal && !isKycVerified && (!isPoiVerified || !isPoaVerified) && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/85 backdrop-blur-md z-[300] flex items-center justify-center p-4"
            onClick={() => setShowKycModal(false)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              className="w-full max-w-md bg-[#141922] border border-red-500/30 rounded-3xl p-6 space-y-5 shadow-2xl relative"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                onClick={() => setShowKycModal(false)}
                className="absolute top-4 right-4 p-2 bg-white/5 hover:bg-white/10 rounded-full text-gray-400 hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-red-600/10 border border-red-500/30 rounded-2xl flex items-center justify-center text-red-500 shrink-0">
                  <ShieldAlert className="w-6 h-6 animate-pulse" />
                </div>
                <div>
                  <span className="px-2 py-0.5 bg-red-500/20 border border-red-500/30 text-red-400 font-black text-[9px] uppercase tracking-wider rounded-md">
                    Verification Reminder
                  </span>
                  <h3 className="text-lg font-black text-white italic uppercase mt-0.5">Complete Deriv KYC Verification</h3>
                </div>
              </div>

              <p className="text-xs text-gray-300 leading-relaxed font-medium">
                Your Real Account (<code className="text-emerald-400 font-mono font-bold">{realAccount?.loginid || account?.loginid}</code>) requires{' '}
                {!isPoiVerified && !isPoaVerified
                  ? 'Proof of Identity (POI) and Proof of Address (POA)'
                  : !isPoiVerified
                  ? 'Proof of Identity (POI)'
                  : 'Proof of Address (POA)'}{' '}
                verification on Deriv&apos;s official website to unlock full cashier deposits, P2P trading, and withdrawals.
              </p>

              <div className="p-3.5 bg-white/5 border border-white/10 rounded-2xl space-y-2 text-[11px] font-bold text-gray-300">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 uppercase">Client ID:</span>
                  <span className="text-emerald-400 font-mono">{clientId || realAccount?.loginid || account?.loginid || 'Deriv User'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 uppercase">Registered Email:</span>
                  <span className="text-white font-mono">{account?.email || 'Deriv User'}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 uppercase">Real KYC Status:</span>
                  <span className={`uppercase font-black px-2 py-0.5 rounded border ${
                    kycState === 'verified'
                      ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/20'
                      : 'text-amber-400 bg-amber-500/10 border-amber-500/20'
                  }`}>
                    {kycState === 'verified' ? 'Verified' : kycState === 'pending' ? 'Pending Review' : 'Complete KYC'}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                {!isPoiVerified && (
                  <a
                    href={kycLinks.poiUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalLinkClick(e, kycLinks.poiUrl)}
                    className="w-full py-3.5 bg-red-600 hover:bg-red-500 text-white rounded-2xl font-black text-xs uppercase tracking-wider shadow-lg shadow-red-600/20 transition-all flex items-center justify-center gap-2"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Verify Identity (POI) on Deriv</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                {!isPoaVerified && (
                  <a
                    href={kycLinks.poaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => handleExternalLinkClick(e, kycLinks.poaUrl)}
                    className={`w-full py-3.5 rounded-2xl font-black text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 ${
                      isPoiVerified
                        ? 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-600/20'
                        : 'bg-white/10 hover:bg-white/15 border border-white/10 text-white'
                    }`}
                  >
                    <FileText className="w-4 h-4" />
                    <span>Verify Address (POA) on Deriv</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                <button
                  onClick={async () => {
                    await refreshAccountStatus();
                  }}
                  disabled={isAccountStatusLoading}
                  className="w-full py-3 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-50 border border-emerald-500/30 text-emerald-400 rounded-2xl font-black text-xs uppercase tracking-wider transition-colors flex items-center justify-center gap-2"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isAccountStatusLoading ? 'animate-spin' : ''}`} />
                  <span>{isAccountStatusLoading ? 'Checking Deriv KYC...' : 'Re-check KYC Status'}</span>
                </button>

                <button
                  onClick={() => setShowKycModal(false)}
                  className="w-full py-3 bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-colors"
                >
                  Remind Me Later
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Random-Interval Deposit Reminder Modal when Real Account Signup + KYC Verified with Zero Balance */}
      <AnimatePresence>
        {showDepositPromptModal && realAccount && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/85 backdrop-blur-md z-[305] flex items-center justify-center p-4"
            onClick={() => setShowDepositPromptModal(false)}
          >
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 16 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.92, opacity: 0, y: 16 }}
              className="w-full max-w-md bg-[#141922] border border-emerald-500/35 rounded-3xl p-6 space-y-5 shadow-2xl relative overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-emerald-500 via-teal-400 to-red-500" />
              <button
                type="button"
                onClick={() => setShowDepositPromptModal(false)}
                className="absolute top-4 right-4 p-2 bg-white/5 hover:bg-white/10 rounded-full text-gray-400 hover:text-white transition-colors"
                aria-label="Dismiss deposit reminder"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="flex items-center gap-3">
                <div className="w-12 h-12 bg-emerald-500/15 border border-emerald-500/30 rounded-2xl flex items-center justify-center text-emerald-400 shrink-0">
                  <Wallet className="w-6 h-6" />
                </div>
                <div>
                  <span className="px-2 py-0.5 bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 font-black text-[9px] uppercase tracking-wider rounded-md">
                    KYC Verified • Live Account Ready
                  </span>
                  <h3 className="text-lg font-black text-white italic uppercase mt-0.5">
                    Fund Your Real Account
                  </h3>
                </div>
              </div>

              <p className="text-xs text-gray-300 leading-relaxed">
                Your Real account (<code className="text-emerald-400 font-mono font-bold">{realAccount.loginid}</code>) is verified and ready for live markets, but its current balance is{' '}
                <span className="text-white font-black">0.00 {realAccount.currency || 'USD'}</span>. Deposit funds now to start live trading.
              </p>

              <div className="p-3.5 bg-white/5 border border-white/10 rounded-2xl space-y-1.5 text-[11px] font-bold text-gray-300">
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 uppercase">Client ID:</span>
                  <span className="text-emerald-400 font-mono">{clientId || realAccount.loginid}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-400 uppercase">Real Balance:</span>
                  <span className="text-amber-300 font-mono">0.00 {realAccount.currency || 'USD'}</span>
                </div>
              </div>

              <div className="space-y-2.5 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    setShowDepositPromptModal(false);
                    if (account?.is_virtual && realAccount?.loginid) {
                      await switchAccount(realAccount.loginid);
                    }
                    setCurrentView(AppView.CASHIER);
                  }}
                  className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 text-black rounded-2xl font-black text-xs uppercase tracking-wider shadow-lg shadow-emerald-500/20 transition-all flex items-center justify-center gap-2"
                >
                  <ArrowUpRight className="w-4 h-4" />
                  <span>Deposit Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowDepositPromptModal(false)}
                  className="w-full py-3 bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white rounded-2xl font-black text-xs uppercase tracking-wider transition-colors"
                >
                  Remind Me Later
                </button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <EmailOptInModal
        isOpen={showEmailOptInModal}
        onClose={() => {
          setShowEmailOptInModal(false);
          sessionStorage.setItem('bynex_email_optin_dismissed', '1');
        }}
        defaultEmail={account?.email || ''}
        userId={account?.loginid}
        onSubscribed={() => {
          setCustomAlert('Email alerts subscribed! You can receive trade updates and announcements.');
        }}
      />

      <KycVerificationModal
        isOpen={showInAppKycModal}
        onClose={() => setShowInAppKycModal(false)}
      />

      <AnimatePresence>
        {oauthHandoff && (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-[320] flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="w-full max-w-sm bg-[#141922] border border-white/15 rounded-3xl p-6 text-center space-y-4 shadow-2xl"
            >
              <div className="w-12 h-12 rounded-2xl bg-red-600/15 border border-red-500/30 flex items-center justify-center mx-auto">
                <Loader2 className="w-6 h-6 text-red-500 animate-spin" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-black uppercase text-white">
                  {oauthHandoff.action === 'signup' ? 'Complete Deriv Registration' : 'Complete Deriv Sign In'}
                </h3>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Deriv authentication opens in your external browser so security verification works cleanly. Once you authorize, return here — this Mini App signs in automatically.
                </p>
              </div>
              <div className="space-y-2.5 pt-1">
                <a
                  href={oauthHandoff.authUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    if (isTelegramMiniApp()) {
                      e.preventDefault();
                      openExternalUrlSafely(oauthHandoff.authUrl);
                    }
                  }}
                  className="w-full py-3 bg-red-600 hover:bg-red-500 text-white rounded-2xl font-black text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-lg shadow-red-600/20"
                >
                  <span>Open Deriv Authorization</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => {
                    clearPendingOAuthHandoff();
                    setOauthHandoff(null);
                  }}
                  className="w-full py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 rounded-2xl font-black text-[11px] uppercase tracking-wider"
                >
                  Cancel
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <NotificationOptInModal
        isBlocked={
          isPopupBlockedRoute ||
          Boolean(oauthHandoff) ||
          showKycModal ||
          showInAppKycModal ||
          showDepositPromptModal ||
          showEmailOptInModal ||
          showLoginModal ||
          showDemoWarning
        }
        onVisibilityChange={setShowNotifOptInModal}
        onSubscribed={() => {
          setCustomAlert('Notifications enabled! You will now receive live trading updates.');
        }}
      />

      <OfflineIndicator />
    </>
  );

  if (isAdminRoute) {
    return (
      <AdminTraderPanel
        onExitToApp={() => {
          window.history.pushState({}, '', '/');
          setIsAdminRoute(false);
        }}
      />
    );
  }

  const activePromoCampaign = previewPromoCampaign || (promoSlug ? getPromoCampaignBySlug(promoSlug) : null);
  if (activePromoCampaign) {
    return (
      <>
        <PromoLandingPage
          isPreview={Boolean(previewPromoCampaign)}
          campaign={activePromoCampaign}
          referrerId={
            previewPromoCampaign
              ? (referralAccountId || account?.loginid || null)
              : (activeReferralAttr?.referrerId || (() => { try { return localStorage.getItem('desi_ref'); } catch { return null; } })() || null)
          }
          onSignup={guardedSignup}
          onLogin={login}
          onEnterTerminal={() => {
            setPreviewPromoCampaign(null);
            if (promoSlug) {
              window.history.pushState({}, '', '/');
              setPromoSlug(null);
            }
            setCurrentView(AppView.TRADE);
          }}
          onClosePreview={
            previewPromoCampaign
              ? () => setPreviewPromoCampaign(null)
              : undefined
          }
        />
        {sharedGlobalModals}
      </>
    );
  }

  if (isMobile) {
    return (
      <NotificationProvider
        userId={account?.loginid || null}
        isRealTrader={Boolean(realAccount)}
        isAdminRoute={isAdminRoute}
      >
      <div 
        className="fixed inset-0 flex flex-col w-full bg-[#07090e] text-white overflow-hidden font-sans select-none"
      >
        {/* Mobile Header with Market & Profile toggles */}
        <MobileHeader
          account={account}
          isConnected={isConnected}
          isReconnecting={isReconnecting}
          isAuthLoading={isAuthLoading}
          onAccountMenuOpen={() => setShowAccountMenu(true)}
          onLoginClick={login}
          onSignupClick={guardedSignup}
          onResetBalance={resetBalance}
          notificationSlot={<NotificationCenter onOpenEmailOptIn={() => setShowEmailOptInModal(true)} />}
        />

        {demoUpgradeBanner}

        {/* Scrollable / Flexible content view */}
        <main 
          className={`flex-1 relative min-h-0 w-full ${currentView === AppView.TRADE ? 'overflow-hidden flex flex-col' : 'overflow-y-auto pb-6'}`}
        >
          {currentView === AppView.TRADE ? (
            <div className="flex-1 flex flex-col min-h-0 w-full overflow-hidden bg-[#07090e]">
              <div className="flex-1 min-h-[200px] relative z-30 flex flex-col overflow-hidden">
                <MobileChart
                  timeframe={timeframe}
                  onTimeframeChange={setTimeframe}
                  selectedSymbol={selectedSymbol}
                  onMarketSelectorOpen={() => setShowMarketSelector(true)}
                  onIndicatorsClick={() => setMobileIndicatorsOpen(true)}
                  onDrawingsClick={() => setMobileDrawingsOpen(true)}
                  onSettingsClick={() => setMobileSettingsOpen(true)}
                  isLoading={!isConnected}
                  chartError={null}
                  onRetry={clearError}
                  lastPrice={lastTick?.underlying_symbol === selectedSymbol ? lastTick?.quote : 0}
                  drawingMode={drawingMode}
                  setDrawingMode={setDrawingMode}
                >
                  <ErrorBoundary>
                    <Suspense fallback={
                      <div className="flex h-full w-full items-center justify-center text-gray-500 bg-black/10">
                        <div className="w-6 h-6 border-2 border-red-500 border-t-transparent rounded-full animate-spin" />
                      </div>
                    }>
                      <TradingChart 
                        underlying_symbol={selectedSymbol} 
                        timeframe={timeframe}
                        onTimeframeChange={setTimeframe}
                        barrier={['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType) ? userBarrier : activeBarrier}
                        barrierEditable={['HIGHER', 'LOWER', 'TOUCH', 'NOTOUCH', 'ONETOUCH'].includes(tradeType)}
                        onBarrierChange={setUserBarrier}
                        openPositions={filteredOpenPositions}
                        openMultiplierCount={openMultiplierForSymbolCount}
                        isMultiplierVisibleOnChart={isMultiplierVisibleOnChart}
                        onToggleMultiplierChartVisibility={handleToggleMultiplierChartVisibility}
                        onMarketSelectorOpen={() => setShowMarketSelector(true)}
                        onSymbolSelect={setSelectedSymbol}
                        onIndicatorsClick={() => setMobileIndicatorsOpen(true)}
                        onDrawingsClick={() => setMobileDrawingsOpen(true)}
                        onSettingsClick={() => setMobileSettingsOpen(true)}
                        onAIClick={() => setMobileAIOpen(true)}
                      />
                    </Suspense>
                  </ErrorBoundary>
                </MobileChart>
              </div>

              {/* Compact Trade Execution Panel directly above footer in flex layout */}
              <div className="bg-[#0c0f17] border-t border-white/10 p-2.5 pb-2.5 flex-shrink-0 z-20 overflow-y-auto max-h-[44vh] no-scrollbar">
                <TradeForm 
                  underlying_symbol={selectedSymbol}
                  onTrade={send}
                  proposals={proposals}
                  subscribeProposal={subscribeProposal}
                  clearProposals={clearProposals}
                  clearError={clearError}
                  isTrading={isTrading}
                  balance={account?.balance || 0}
                  error={error}
                  isAuthenticated={!!account}
                  onLogin={login}
                  onShowLoginModal={() => setShowLoginModal(true)}
                  barrier={userBarrier}
                  onBarrierChange={setUserBarrier}
                  lastPrice={lastTick?.underlying_symbol === selectedSymbol ? lastTick?.quote : 0}
                  tradeType={tradeType}
                  onTradeTypeChange={handleTradeTypeChange}
                  proposalTrigger={proposalTrigger}
                  currency={account?.currency}
                  isConnected={isConnected}
                  compact={true}
                  stake={tradeStake}
                  onStakeChange={setTradeStake}
                  basis={tradeBasis}
                  onBasisChange={setTradeBasis}
                  duration={tradeDuration}
                  onDurationChange={setTradeDuration}
                  durationUnit={tradeDurationUnit}
                  onDurationUnitChange={setTradeDurationUnit}
                  multiplier={tradeMultiplier}
                  onMultiplierChange={setTradeMultiplier}
                  takeProfitEnabled={tpEnabled}
                  onTakeProfitEnabledChange={setTpEnabled}
                  takeProfit={takeProfit}
                  onTakeProfitChange={setTakeProfit}
                  stopLossEnabled={slEnabled}
                  onStopLossEnabledChange={setSlEnabled}
                  stopLoss={stopLoss}
                  onStopLossChange={setStopLoss}
                  cancellationEnabled={cancelEnabled}
                  onCancellationEnabledChange={setCancelEnabled}
                  cancellationDuration={cancelDuration}
                  onCancellationDurationChange={setCancelDuration}
                  contractCapabilities={currentCapabilities}
                  assetSupportNotice={assetSupportNotice}
                  onOpenMarketSelector={() => setShowMarketSelector(true)}
                />
              </div>
            </div>
          ) : (
            <div className="p-4 space-y-4">
              {renderContent()}
              <div className="py-6 px-3 text-center text-gray-400 border-t border-white/5 space-y-1.5">
                <p className="text-[10px] font-black uppercase tracking-[0.15em] text-gray-300">Powered by Deriv API</p>
                <p className="text-[10px] text-gray-400 leading-relaxed max-w-md mx-auto">
                  Independent charting &amp; analytics interface — not a broker or financial advisor. All accounts and funds are managed directly by Deriv. Users must comply with local laws and jurisdiction restrictions. 18+ • Risk of loss.
                </p>
                <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 text-[9px] font-bold uppercase tracking-wider text-gray-400 pt-1">
                  <button type="button" onClick={() => setCurrentView(AppView.DISCLAIMER)} className="hover:text-white underline underline-offset-2">Disclaimers</button>
                  <button type="button" onClick={() => setCurrentView(AppView.TERMS)} className="hover:text-white underline underline-offset-2">Terms &amp; Conditions</button>
                  <button type="button" onClick={() => setCurrentView(AppView.PRIVACY)} className="hover:text-white underline underline-offset-2">Privacy</button>
                </div>
              </div>
            </div>
          )}
        </main>

        {/* Standard 5-tab Touch Navigation */}
        <BottomNavigation 
          currentView={currentView} 
          onViewChange={setCurrentView} 
          openPositionsCount={openPositionsList.length} 
          labels={t}
        />

        {/* Premium Draggable Sliding Bottom Sheets */}
        <AnimatePresence>
          {showMarketSelector && (
            <div className="fixed inset-0 bg-black/70 backdrop-blur-sm z-[200] flex items-end justify-center">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setShowMarketSelector(false)}
                className="absolute inset-0"
              />
              <motion.div
                initial={{ y: '100%' }}
                animate={{ y: 0 }}
                exit={{ y: '100%' }}
                transition={{ type: 'spring', damping: 25, stiffness: 220 }}
                className="w-full max-w-md bg-[#141922] border-t border-white/10 rounded-t-[2rem] max-h-[85vh] overflow-y-auto z-[210] shadow-2xl"
                style={{ paddingBottom: 'calc(var(--safe-bottom) + 20px)' }}
              >
                <div className="w-12 h-1.5 bg-white/15 rounded-full mx-auto my-3" />
                <MarketSelector 
                  key="market-selector"
                  markets={markets} 
                  selectedSymbol={selectedSymbol} 
                  favoriteSymbols={favoriteSymbols}
                  onToggleFavorite={toggleFavorite}
                  contractsForBySymbol={contractsForBySymbol}
                  onTradeTypeSelect={handleTradeTypeChange}
                  onSelect={(sym) => {
                    setSelectedSymbol(sym);
                    setShowMarketSelector(false);
                  }} 
                  onClose={() => setShowMarketSelector(false)} 
                />
              </motion.div>
            </div>
          )}

          {mobileTradingOpen && (
            <TradingBottomSheet
              isOpen={mobileTradingOpen}
              onClose={() => setMobileTradingOpen(false)}
              underlying_symbol={selectedSymbol}
              onTrade={send}
              proposals={proposals}
              subscribeProposal={subscribeProposal}
              clearProposals={clearProposals}
              clearError={clearError}
              isTrading={isTrading}
              balance={account?.balance || 0}
              error={error}
              isAuthenticated={!!account}
              onLogin={login}
              onShowLoginModal={() => setShowLoginModal(true)}
              barrier={userBarrier}
              onBarrierChange={setUserBarrier}
              lastPrice={lastTick?.underlying_symbol === selectedSymbol ? lastTick?.quote : 0}
              tradeType={tradeType}
              onTradeTypeChange={handleTradeTypeChange}
              proposalTrigger={proposalTrigger}
              currency={account?.currency}
              isConnected={isConnected}
              stake={tradeStake}
              onStakeChange={setTradeStake}
              basis={tradeBasis}
              onBasisChange={setTradeBasis}
              duration={tradeDuration}
              onDurationChange={setTradeDuration}
              durationUnit={tradeDurationUnit}
              onDurationUnitChange={setTradeDurationUnit}
              multiplier={tradeMultiplier}
              onMultiplierChange={setTradeMultiplier}
              takeProfitEnabled={tpEnabled}
              onTakeProfitEnabledChange={setTpEnabled}
              takeProfit={takeProfit}
              onTakeProfitChange={setTakeProfit}
              stopLossEnabled={slEnabled}
              onStopLossEnabledChange={setSlEnabled}
              stopLoss={stopLoss}
              onStopLossChange={setStopLoss}
              cancellationEnabled={cancelEnabled}
              onCancellationEnabledChange={setCancelEnabled}
              cancellationDuration={cancelDuration}
              onCancellationDurationChange={setCancelDuration}
              contractCapabilities={currentCapabilities}
              assetSupportNotice={assetSupportNotice}
              onOpenMarketSelector={() => setShowMarketSelector(true)}
            />
          )}

          {mobileIndicatorsOpen && (
            <IndicatorBottomSheet
              isOpen={mobileIndicatorsOpen}
              onClose={() => setMobileIndicatorsOpen(false)}
            />
          )}

          {mobileDrawingsOpen && (
            <DrawingBottomSheet
              isOpen={mobileDrawingsOpen}
              onClose={() => setMobileDrawingsOpen(false)}
              drawingMode={drawingMode}
              setDrawingMode={setDrawingMode}
            />
          )}

          {mobileSettingsOpen && (
            <ChartSettingsSheet
              isOpen={mobileSettingsOpen}
              onClose={() => setMobileSettingsOpen(false)}
            />
          )}

          {mobileAIOpen && (
            <AIBottomSheet
              isOpen={mobileAIOpen}
              onClose={() => setMobileAIOpen(false)}
              symbol={selectedSymbol}
              timeframe={timeframe}
            />
          )}
        </AnimatePresence>

        {sharedGlobalModals}

        {/* Accounts menu slide sheet */}
        {showAccountMenu && (
          <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[100] flex items-end" onClick={() => setShowAccountMenu(false)}>
            <motion.div 
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 220 }}
              className="w-full bg-[#141922] rounded-t-[2.5rem] p-6 flex flex-col border border-white/10 max-h-[85vh] z-[120]" 
              onClick={e => e.stopPropagation()}
            >
              <div className="w-12 h-1.5 bg-white/10 rounded-full mx-auto mb-6 flex-shrink-0" />
              
              <div className="flex items-center justify-between mb-6 flex-shrink-0">
                <div>
                  <h3 className="text-lg font-black italic uppercase">Account Settings</h3>
                  {account?.email && (
                    <p className="text-xs text-gray-400 mt-1 lowercase">{account.email}</p>
                  )}
                </div>
                <button onClick={() => setShowAccountMenu(false)} className="p-2 bg-white/5 rounded-full hover:bg-white/10">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-4 overflow-y-auto flex-1 pb-4">
                {account && (
                  <div className="p-4 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-red-600/10 flex items-center justify-center text-red-500 font-black">
                        {account.email ? account.email.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
                      </div>
                      <div className="text-left">
                        <p className="text-[9px] font-black text-gray-500 uppercase">Logged in as</p>
                        <p className="text-sm font-black text-white">{account.loginid || 'Trader'}</p>
                        <p className="text-[10px] font-mono text-emerald-400">Client ID: {clientId || account.loginid}</p>
                      </div>
                    </div>
                    <button
                      onClick={handleSyncAccounts}
                      disabled={isSyncingAccounts}
                      className="px-2.5 py-1.5 bg-white/5 hover:bg-white/10 border border-white/10 rounded-xl text-[9px] font-black uppercase text-gray-300 flex items-center gap-1"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingAccounts ? 'animate-spin' : ''}`} />
                      <span>Sync</span>
                    </button>
                  </div>
                )}

                {/* Account selections inside menu */}
                {account && (
                  <div className="space-y-2">
                    <p className="text-[9px] font-black text-gray-400 uppercase px-1 tracking-wider">Available Account Wallets</p>
                    {(() => {
                      let accounts = JSON.parse(localStorage.getItem('deriv_accounts') || '[]');
                      if (!accounts || accounts.length === 0) {
                        accounts = availableAccounts.map(a => ({
                          id: a.loginid,
                          currency: a.currency,
                          is_virtual: a.is_virtual
                        }));
                      }
                      const ids = new Set(accounts.map((a: any) => a.id));
                      availableAccounts.forEach(a => {
                        if (!ids.has(a.loginid)) {
                          accounts.push({ id: a.loginid, currency: a.currency, is_virtual: a.is_virtual });
                          ids.add(a.loginid);
                        }
                      });
                      return accounts.map((acc: any) => {
                        const liveAcc = availableAccounts.find((a: any) => a.loginid === acc.id);
                        const isVirtual = isDemoAccount(acc.id, undefined, acc.is_virtual);
                        const isActive = account?.loginid === acc.id;
                        const realKycLabel =
                          kycState === 'verified'
                            ? 'Verified'
                            : kycState === 'pending'
                            ? 'Pending Review'
                            : kycState === 'rejected'
                            ? 'Rejected'
                            : kycState === 'loading'
                            ? 'Checking KYC...'
                            : 'Complete KYC';
                        return (
                          <button 
                            key={acc.id}
                            onClick={() => {
                              switchAccount(acc.id);
                              setShowAccountMenu(false);
                            }}
                            className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-all ${
                              isActive ? 'bg-red-600/15 border-red-600/50 shadow-md' : 'bg-white/5 border-white/10 hover:bg-white/10'
                            }`}
                          >
                            <div className="flex items-center gap-3">
                              <div className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                                isVirtual ? 'bg-yellow-500/10 text-yellow-400 border border-yellow-500/20' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'
                              }`}>
                                <ShieldCheck className="w-5 h-5" />
                              </div>
                              <div className="text-left">
                                <div className="flex items-center gap-2">
                                  <p className="text-xs font-black text-white">{acc.id}</p>
                                  <span className={`text-[8px] font-black px-1.5 py-0.5 rounded uppercase tracking-wider ${
                                    isVirtual ? 'bg-yellow-500/20 text-yellow-400 border border-yellow-500/30' : 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                                  }`}>
                                    {isVirtual ? 'Demo Account' : 'Real Account'}
                                  </span>
                                </div>
                                <p className="text-[10px] font-bold text-gray-400 mt-0.5 flex items-center gap-1.5">
                                  <span>{isVirtual ? 'Virtual USD' : `Real ${acc.currency || 'USD'} Wallet`}</span>
                                  <span className="text-gray-600">•</span>
                                  <span className={kycState === 'verified' ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                                    {isVirtual ? `Real KYC: ${realKycLabel}` : realKycLabel}
                                  </span>
                                </p>
                              </div>
                            </div>
                            <div className="text-right">
                              <p className="text-xs font-mono font-black text-white">{liveAcc?.balance !== undefined ? liveAcc.balance : '0.00'} {acc.currency || 'USD'}</p>
                              {isActive && (
                                <span className="text-[8px] font-black uppercase text-red-500 tracking-wider block mt-0.5">Active Wallet</span>
                              )}
                            </div>
                          </button>
                        );
                      });
                    })()}

                    {!realAccount ? (
                      <div className="space-y-2">
                        <button
                          onClick={handleCreateOrOpenRealAccount}
                          disabled={isCreatingRealAccount}
                          className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2 transition-all"
                        >
                          {isCreatingRealAccount ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                          <span>{isCreatingRealAccount ? 'Creating Real Account...' : 'Create Real Account ($ USD)'}</span>
                        </button>
                        <a
                          href="https://home.deriv.com/dashboard"
                          target="_blank"
                          rel="noopener noreferrer"
                          onClick={(e) => handleExternalLinkClick(e, 'https://home.deriv.com/dashboard')}
                          className="w-full py-2.5 bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300 rounded-2xl font-black text-[10px] uppercase flex items-center justify-center gap-1.5 transition-all"
                        >
                          <span>Manage Deriv Accounts</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                    ) : (
                      <div className="space-y-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountMenu(false);
                            setCurrentView(AppView.PROFILE);
                          }}
                          className="w-full py-3 bg-amber-500/20 border border-amber-500/40 text-amber-300 rounded-2xl font-black text-xs uppercase text-center hover:bg-amber-500/30 transition-colors"
                        >
                          Complete KYC
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowAccountMenu(false);
                            setCurrentView(AppView.CASHIER);
                          }}
                          className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-black rounded-2xl font-black text-xs uppercase text-center transition-colors"
                        >
                          Add Funds
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {!account && (
                  <div className="space-y-2.5">
                    <button onClick={guardedSignup} className="w-full py-3.5 bg-red-600 rounded-2xl font-black text-xs uppercase shadow-lg shadow-red-600/20">Register</button>
                    <button onClick={login} className="w-full py-3.5 bg-white/5 border border-white/10 rounded-2xl font-black text-xs uppercase">Login</button>
                  </div>
                )}

                <div className="p-4 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between">
                  <p className="text-xs font-black text-white">App Theme</p>
                  <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="p-2 bg-white/5 rounded-full">
                    {theme === 'dark' ? <Sun className="w-4 h-4 text-yellow-500" /> : <Moon className="w-4 h-4 text-gray-400" />}
                  </button>
                </div>

                {canShowAddToDesktop && (
                  <button
                    type="button"
                    disabled={isAddingDesktop}
                    onClick={() => {
                      setShowAccountMenu(false);
                      addToDesktop();
                    }}
                    className="w-full p-3.5 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {isAddingDesktop ? <Loader2 className="w-4 h-4 animate-spin" /> : <MonitorDown className="w-4 h-4" />}
                    <span>{isAddingDesktop ? 'Adding to Desktop...' : 'Add to Desktop'}</span>
                  </button>
                )}
                
                {account && (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => {
                        setCurrentView(AppView.CASHIER);
                        setShowAccountMenu(false);
                      }}
                      className="py-3.5 bg-emerald-600 text-white rounded-2xl font-black text-xs uppercase"
                    >
                      Cashier
                    </button>
                    <button onClick={logout} className="py-3.5 bg-red-600/10 border border-red-600/20 text-red-500 rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2">
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}

        {showLoginModal && (
          <div className="fixed inset-0 bg-black/85 backdrop-blur-md z-[200] flex items-center justify-center p-6">
            <div className="bg-[#141922] rounded-[2rem] p-6 w-full max-w-sm border border-white/10 text-center space-y-4">
              <div className="w-12 h-12 bg-red-600/10 rounded-full flex items-center justify-center mx-auto">
                <User className="w-6 h-6 text-red-500" />
              </div>
              <h3 className="text-md font-black uppercase">Welcome to Bynex Trader</h3>
              <p className="text-xs font-bold text-gray-400 uppercase leading-normal">Register or sign in with your Deriv account to proceed.</p>
              <div className="space-y-2 pt-2">
                <button onClick={guardedSignup} className="w-full py-3.5 bg-red-600 rounded-2xl font-black text-xs uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors">Register</button>
                <button onClick={login} className="w-full py-3 bg-white/5 border border-white/10 rounded-2xl font-black text-xs uppercase hover:bg-white/10 transition-colors">Login</button>
                <button onClick={() => setShowLoginModal(false)} className="w-full py-2 text-[10px] font-black text-gray-500 uppercase hover:text-white transition-colors">Cancel</button>
              </div>
            </div>
          </div>
        )}
      </div>
      </NotificationProvider>
    );
  }

  return (
    <NotificationProvider
      userId={account?.loginid || null}
      isRealTrader={Boolean(realAccount)}
      isAdminRoute={isAdminRoute}
    >
    <div className="flex h-screen bg-[#05070c] text-white overflow-hidden font-sans">
      {/* Premium Collapsible Sidebar (Desktop Only) */}
      <Sidebar 
        currentView={currentView} 
        onViewChange={setCurrentView} 
        isAuthenticated={!!account} 
        onLogout={logout} 
        theme={theme} 
        onThemeToggle={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        username={account?.loginid || 'Trader'}
        openPositionsCount={openPositionsList.length}
        labels={t}
      />

      {/* Main Terminal Frame */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative overflow-hidden bg-[#05070c]">
        <header className="min-h-[3.5rem] pt-[env(safe-area-inset-top)] bg-[#0c0f17] border-b border-white/5 px-6 flex items-center justify-between z-40 flex-shrink-0 shadow-lg">
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-[0.25em] text-red-500 bg-red-500/10 px-2 py-0.5 rounded-md border border-red-500/20">LIVE</span>
              <h1 className="text-sm font-extrabold tracking-tight text-white leading-none">BYNEX SECURE SHELL</h1>
            </div>
            <div className="flex items-center gap-1.5 mt-1">
              <div className={`w-1.5 h-1.5 rounded-full ${
                isConnected ? 'bg-green-500 animate-pulse' : 
                isReconnecting ? 'bg-yellow-500 animate-bounce' : 
                'bg-red-500'
              }`} />
              <span className="text-[8.5px] font-bold text-gray-500 uppercase tracking-wider">
                {isConnected ? 'Master Terminal Stream Connected' : isReconnecting ? 'Reconnecting Stream...' : 'Offline Mode'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 sm:gap-4">
            <NotificationCenter onOpenEmailOptIn={() => setShowEmailOptInModal(true)} />
            {!account && !isAuthLoading && (
              <button 
                onClick={guardedSignup}
                className="hidden sm:inline-flex px-4.5 py-2 bg-red-600 rounded-xl text-[10.5px] font-black uppercase tracking-wider shadow-lg shadow-red-600/15 hover:bg-red-500 transition-all hover:scale-102 active:scale-98"
              >
                Register Now
              </button>
            )}
            <div onClick={() => setShowAccountMenu(true)} className="flex items-center gap-3 cursor-pointer group bg-white/[0.02] hover:bg-white/[0.04] px-3.5 py-1.5 rounded-xl border border-white/5 hover:border-red-500/20 transition-all shadow-inner">
              <div className="flex flex-col items-end">
                <span className="text-xs font-mono font-extrabold tabular-nums group-hover:text-red-500 transition-colors">
                  {account ? (
                    <AnimatedNumber
                      value={Number(account.balance || 0)}
                      decimals={getCurrencyConfig(account.currency).decimals}
                      suffix={` ${account.currency}`}
                      flashOnChange
                    />
                  ) : isAuthLoading ? (
                    'Syncing...'
                  ) : (
                    '0.00 USD'
                  )}
                </span>
                <span className="text-[7.5px] font-black text-gray-400 uppercase tracking-wider leading-none mt-0.5">
                  {account ? (account.is_virtual ? 'Virtual Wallet' : 'Real Wallet') : isAuthLoading ? 'Authenticating' : 'Guest Mode'}
                </span>
              </div>
              <ChevronDown className="w-3.5 h-3.5 text-gray-400 group-hover:text-white transition-colors" />
            </div>
            <button onClick={() => setShowAccountMenu(true)} className="w-10 h-10 rounded-xl bg-white/[0.02] border border-white/5 flex items-center justify-center hover:border-red-500/30 hover:bg-white/[0.05] transition-all shadow-inner">
              <User className="w-4 h-4 text-gray-400" />
            </button>
          </div>
        </header>

        {demoUpgradeBanner}

        <main className={`flex-1 relative ${currentView === AppView.TRADE ? 'overflow-hidden flex flex-col' : 'overflow-y-auto pb-20'}`}>
          {renderContent()}
          {currentView !== AppView.TRADE && (
            <div className="py-8 px-4 text-center border-t border-white/5 space-y-2">
              <p className="text-[10px] font-black uppercase tracking-[0.22em] text-gray-300">Powered by Deriv API</p>
              <p className="text-[11px] text-gray-400 max-w-2xl mx-auto leading-relaxed">
                Bynex Trader is an independent charting and analytics interface, not a broker or financial advisor. All accounts and funds are managed directly by Deriv. Users are responsible for complying with their local laws and applicable jurisdiction restrictions. 18+ • Trading involves significant risk of loss.
              </p>
              <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[10px] font-bold uppercase tracking-wider text-gray-400 pt-1">
                <button type="button" onClick={() => setCurrentView(AppView.DISCLAIMER)} className="hover:text-white underline underline-offset-2">Disclaimers</button>
                <button type="button" onClick={() => setCurrentView(AppView.TERMS)} className="hover:text-white underline underline-offset-2">Terms &amp; Conditions</button>
                <button type="button" onClick={() => setCurrentView(AppView.PRIVACY)} className="hover:text-white underline underline-offset-2">Privacy Policy</button>
              </div>
            </div>
          )}
        </main>
      </div>

      {sharedGlobalModals}

      <AnimatePresence>
        {showMarketSelector && (
          <>
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowMarketSelector(false)}
              className="fixed inset-0 bg-black/60 backdrop-blur-sm z-[150]"
            />
            <MarketSelector 
              key="market-selector"
              markets={markets} 
              selectedSymbol={selectedSymbol} 
              favoriteSymbols={favoriteSymbols}
              onToggleFavorite={toggleFavorite}
              contractsForBySymbol={contractsForBySymbol}
              onTradeTypeSelect={handleTradeTypeChange}
              onSelect={setSelectedSymbol} 
              onClose={() => setShowMarketSelector(false)} 
            />
          </>
        )}
      </AnimatePresence>

      {showAccountMenu && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[100] flex items-end sm:items-center sm:justify-center" onClick={() => setShowAccountMenu(false)}>
          <div className="w-full sm:w-96 bg-[#141922] rounded-t-[2.5rem] sm:rounded-3xl p-6 flex flex-col animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 border border-white/10 max-h-[90vh]" onClick={e => e.stopPropagation()}>
            <div className="w-12 h-1.5 bg-white/10 rounded-full mx-auto sm:hidden mb-6 flex-shrink-0" />
            
            <div className="flex items-center justify-between mb-6 flex-shrink-0">
              <div>
                <h3 className="text-xl font-black italic uppercase">Account Settings</h3>
                {account?.email && (
                  <p className="text-xs text-gray-400 mt-1 lowercase">{account.email}</p>
                )}
              </div>
              <button onClick={() => setShowAccountMenu(false)} className="p-2 bg-white/5 rounded-full hover:bg-white/10 transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4 overflow-y-auto flex-1 pr-2 pb-4">
              {account && (
                <div className="p-4 bg-white/5 rounded-2xl border border-white/5 flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-red-600/10 flex items-center justify-center text-red-500 font-black">
                    {account.email ? account.email.charAt(0).toUpperCase() : <User className="w-5 h-5" />}
                  </div>
                  <div className="text-left">
                    <p className="text-[10px] font-black text-gray-500 uppercase">Logged in as</p>
                    <p className="text-sm font-black text-white">{account.loginid || 'Trader'}</p>
                    <p className="text-[10px] font-mono text-emerald-400 mt-0.5">Client ID: {clientId || account.loginid}</p>
                    {account.email && (
                      <p className="text-xs text-gray-400 lowercase mt-0.5">{account.email}</p>
                    )}
                  </div>
                </div>
              )}

              {account && (
                <div className="p-4 bg-white/5 rounded-2xl border border-white/5 space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-[10px] font-black text-gray-500 uppercase">Accounts</p>
                    <button
                      onClick={handleSyncAccounts}
                      disabled={isSyncingAccounts}
                      className="text-[10px] font-black uppercase text-gray-300 hover:text-white flex items-center gap-1 bg-white/5 px-2 py-1 rounded-lg border border-white/10"
                    >
                      <RefreshCw className={`w-3 h-3 ${isSyncingAccounts ? 'animate-spin' : ''}`} />
                      <span>Sync</span>
                    </button>
                  </div>
                  {(() => {
                    let accounts = JSON.parse(localStorage.getItem('deriv_accounts') || '[]');
                    if (!accounts || accounts.length === 0) {
                      accounts = availableAccounts.map(a => ({
                        id: a.loginid,
                        currency: a.currency,
                        is_virtual: a.is_virtual
                      }));
                    }
                    // Deduplicate/merge to ensure all available accounts are shown
                    const accountIds = new Set(accounts.map((a: any) => a.id));
                    availableAccounts.forEach(a => {
                      if (!accountIds.has(a.loginid)) {
                        accounts.push({
                          id: a.loginid,
                          currency: a.currency,
                          is_virtual: a.is_virtual
                        });
                        accountIds.add(a.loginid);
                      }
                    });

                    const sortedAccounts = [...accounts].sort((a, b) => {
                      const aIsDemo = isDemoAccount(a.id, undefined, a.is_virtual);
                      const bIsDemo = isDemoAccount(b.id, undefined, b.is_virtual);
                      const aIsReal = !aIsDemo;
                      const bIsReal = !bIsDemo;
                      const aIsUSD = a.currency === 'USD';
                      const bIsUSD = b.currency === 'USD';
                      
                      // Real USD first
                      if (aIsReal && aIsUSD && !(bIsReal && bIsUSD)) return -1;
                      if (!(aIsReal && aIsUSD) && bIsReal && bIsUSD) return 1;
                      
                      // Demo next
                      if (aIsDemo && !bIsDemo) return -1;
                      if (!aIsDemo && bIsDemo) return 1;
                      
                      return 0;
                    });
                    const displayedAccounts = showAllAccounts ? sortedAccounts : sortedAccounts.slice(0, 4);

                    return (
                      <>
                        {displayedAccounts.map((acc: any) => {
                          const liveAcc = availableAccounts.find((a: any) => a.loginid === acc.id);
                          const isDemo = isDemoAccount(acc.id, undefined, acc.is_virtual);
                          const realKycLabel =
                            kycState === 'verified'
                              ? 'Verified'
                              : kycState === 'pending'
                              ? 'Pending Review'
                              : kycState === 'rejected'
                              ? 'Rejected'
                              : kycState === 'loading'
                              ? 'Checking KYC...'
                              : 'Complete KYC';
                          return (
                            <div key={acc.id} className="space-y-2">
                              <button 
                                onClick={() => {
                                  switchAccount(acc.id);
                                  setShowAccountMenu(false);
                                }}
                                className={`w-full p-3 rounded-xl border flex items-center justify-between transition-all ${account?.loginid === acc.id ? 'bg-red-600/20 border-red-600' : 'bg-white/5 border-white/10 hover:bg-white/10'}`}
                              >
                                <div className="flex items-center gap-3">
                                  <div className={`w-8 h-8 rounded-full flex items-center justify-center ${isDemo ? 'bg-yellow-500/10 text-yellow-500' : 'bg-green-500/10 text-green-500'}`}>
                                    {isDemo ? <Clock className="w-4 h-4" /> : <ShieldCheck className="w-4 h-4" />}
                                  </div>
                                  <div className="text-left">
                                    <p className="text-sm font-black text-white">{acc.id}</p>
                                    <p className="text-[10px] font-bold text-gray-400 uppercase">
                                      {isDemo ? `Demo Account • Real KYC: ${realKycLabel}` : `Real Account • ${realKycLabel}`}
                                    </p>
                                  </div>
                                </div>
                                <div className="text-right flex flex-col items-end gap-1">
                                  <div className="flex items-center gap-1.5">
                                    <p className="text-sm font-black text-white">{liveAcc?.balance !== undefined ? liveAcc.balance : 'Loading...'} {acc.currency}</p>
                                    {isDemo && (
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          resetBalance();
                                        }}
                                        title="Reset Demo Balance"
                                        className="p-1 rounded-lg bg-yellow-500/10 border border-yellow-500/20 hover:bg-yellow-500/20 text-yellow-400 transition-all active:scale-90"
                                      >
                                        <RefreshCw className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                  {account?.loginid === acc.id && <p className="text-[8px] font-black text-red-500 uppercase">Active</p>}
                                </div>
                              </button>
                              {isDemo && (
                                  <button 
                                      onClick={() => resetBalance()}
                                      className="w-full p-2 rounded-xl border border-yellow-500/50 bg-yellow-500/10 flex items-center justify-center hover:bg-yellow-500/20 transition-colors"
                                  >
                                      <p className="text-xs font-bold text-yellow-500 uppercase">Reset Balance</p>
                                  </button>
                              )}
                            </div>
                          );
                        })}
                        {sortedAccounts.length > 4 && (
                          <button 
                            onClick={() => setShowAllAccounts(!showAllAccounts)}
                            className="w-full p-3 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-gray-400 uppercase hover:bg-white/10 hover:text-white transition-colors mt-2"
                          >
                            {showAllAccounts ? 'Show Less' : 'Show More Assets'}
                          </button>
                        )}
                        {!realAccount ? (
                          <button
                            onClick={handleCreateOrOpenRealAccount}
                            disabled={isCreatingRealAccount}
                            className="w-full p-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-black text-xs font-black uppercase transition-colors mt-2 flex items-center justify-center gap-2"
                          >
                            {isCreatingRealAccount ? <Loader2 className="w-4 h-4 animate-spin" /> : <Zap className="w-4 h-4" />}
                            <span>{isCreatingRealAccount ? 'Creating Real Account...' : 'Create Real Account ($ USD)'}</span>
                          </button>
                        ) : (
                          <div className="space-y-2 mt-2">
                            <button
                              type="button"
                              onClick={() => {
                                setShowAccountMenu(false);
                                setCurrentView(AppView.PROFILE);
                              }}
                              className="w-full p-2.5 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-300 text-xs font-black uppercase text-center hover:bg-amber-500/30 transition-colors"
                            >
                              Complete KYC
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setShowAccountMenu(false);
                                setCurrentView(AppView.CASHIER);
                              }}
                              className="w-full p-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black uppercase text-center transition-colors"
                            >
                              Add Funds
                            </button>
                          </div>
                        )}
                        <a 
                            href="https://home.deriv.com/dashboard"
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => handleExternalLinkClick(e, 'https://home.deriv.com/dashboard')}
                            className="block w-full p-3 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-gray-400 uppercase hover:bg-white/10 hover:text-white transition-colors mt-2 text-center"
                        >
                            Manage Deriv Accounts
                        </a>
                      </>
                    );
                  })()}
                </div>
              )}

              <div className="p-4 bg-white/5 rounded-2xl border border-white/5 flex items-center justify-between">
                <p className="text-sm font-black text-white">Theme</p>
                <button onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} className="p-2 bg-white/5 rounded-full hover:bg-white/10 transition-colors">
                    {theme === 'dark' ? <Sun className="w-5 h-5 text-yellow-500" /> : <Moon className="w-5 h-5 text-gray-500" />}
                </button>
              </div>

              {canShowAddToDesktop && (
                <button
                  type="button"
                  disabled={isAddingDesktop}
                  onClick={() => {
                    setShowAccountMenu(false);
                    addToDesktop();
                  }}
                  className="w-full p-4 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 rounded-2xl font-black text-xs uppercase flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                >
                  {isAddingDesktop ? <Loader2 className="w-4 h-4 animate-spin" /> : <MonitorDown className="w-4 h-4" />}
                  <span>{isAddingDesktop ? 'Adding to Desktop...' : 'Add to Desktop'}</span>
                </button>
              )}

              <div className="p-4 bg-white/5 rounded-2xl border border-white/5 space-y-3">
                <p className="text-[10px] font-black text-gray-500 uppercase">Legal &amp; Disclaimers</p>
                <button onClick={() => { setCurrentView(AppView.DISCLAIMER); setShowAccountMenu(false); }} className="w-full text-left text-sm font-bold text-gray-300 hover:text-white transition-colors">Risk &amp; Platform Disclaimer</button>
                <button onClick={() => { setCurrentView(AppView.PRIVACY); setShowAccountMenu(false); }} className="w-full text-left text-sm font-bold text-gray-300 hover:text-white transition-colors">Privacy Policy</button>
                <button onClick={() => { setCurrentView(AppView.TERMS); setShowAccountMenu(false); }} className="w-full text-left text-sm font-bold text-gray-300 hover:text-white transition-colors">Terms &amp; Conditions</button>
                <div className="pt-3 text-center border-t border-white/5 space-y-1">
                  <p className="text-[9px] font-black uppercase tracking-[0.18em] text-gray-300">Powered by Deriv API</p>
                  <p className="text-[10px] text-gray-400 leading-relaxed">
                    Independent charting &amp; analytics interface — not a broker or financial advisor. All accounts and funds are managed directly by Deriv. Comply with local laws &amp; jurisdiction rules (18+).
                  </p>
                </div>
              </div>

              {!account && (
                <div className="space-y-3">
                  <button onClick={guardedSignup} className="w-full py-4 bg-red-600 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors">Register</button>
                  <button onClick={login} className="w-full py-4 bg-white/5 border border-white/10 rounded-2xl font-black text-sm uppercase hover:bg-white/10 transition-colors">Login</button>
                </div>
              )}

              {account && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3">
                    <button onClick={() => { setCurrentView(AppView.CASHIER); setShowAccountMenu(false); }} className="py-4 bg-green-600 rounded-2xl font-black text-xs uppercase hover:bg-green-500 transition-colors">Cashier</button>
                    <button onClick={logout} className="py-4 bg-white/5 border border-white/10 rounded-2xl font-black text-xs uppercase text-red-500 flex items-center justify-center gap-2 hover:bg-white/10 transition-colors">
                      <LogOut className="w-4 h-4" />
                      Sign Out
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showLoginModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-[100] flex items-center justify-center p-6" onClick={() => setShowLoginModal(false)}>
          <div className="bg-[#141922] rounded-3xl p-8 space-y-4 animate-in zoom-in-95 w-full max-w-sm border border-white/10" onClick={e => e.stopPropagation()}>
            <div className="text-center">
              <div className="w-16 h-16 bg-red-600/10 rounded-full flex items-center justify-center mx-auto mb-4">
                <User className="w-8 h-8 text-red-500" />
              </div>
              <h3 className="text-xl font-black italic uppercase">Welcome</h3>
              <p className="text-xs font-bold text-gray-500 uppercase mt-2">Login or create an account to start trading.</p>
            </div>
            
            <div className="space-y-3 pt-4">
              <button onClick={guardedSignup} className="w-full py-4 bg-red-600 rounded-2xl font-black text-sm uppercase shadow-lg shadow-red-600/20 hover:bg-red-500 transition-colors">
                Register
              </button>
              <button onClick={login} className="w-full py-4 bg-white/5 border border-white/10 rounded-2xl font-black text-sm uppercase hover:bg-white/10 transition-colors">
                Login
              </button>
            </div>

            <p className="text-[10px] text-gray-400 text-center leading-relaxed pt-1">
              Independent charting &amp; analytics interface — not a broker or financial advisor. All accounts and funds are managed directly by Deriv. Comply with local laws &amp; restricted-jurisdiction rules.{' '}
              <button
                type="button"
                onClick={() => {
                  setShowLoginModal(false);
                  setCurrentView(AppView.TERMS);
                }}
                className="text-gray-200 underline underline-offset-2 hover:text-white"
              >
                Terms &amp; Disclaimers
              </button>
            </p>
            
            <button onClick={() => setShowLoginModal(false)} className="w-full text-[10px] font-black text-gray-500 uppercase hover:text-white transition-colors py-2">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
    </NotificationProvider>
  );
};

// X removed
/*
const X: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} fill="none" stroke="currentColor" viewBox="0 0 24 24">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" />
  </svg>
);
*/

export default App;
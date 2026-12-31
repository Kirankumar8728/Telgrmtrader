import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Bell,
  Bot,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  Gift,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  MousePointerClick,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
  UserPlus,
  Users,
  Wallet,
} from 'lucide-react';
import { format } from 'date-fns';
import { PartnerVerificationPanel } from './PartnerVerificationPanel';
import { getWithdrawMethodLabel, isRecommendedWithdrawMethod } from '../src/data/withdrawMethods';
import {
  DEFAULT_CASHIER_LINKS,
  DEFAULT_POA_KYC_URL,
  DEFAULT_POI_KYC_URL,
} from '../src/services/derivApiService';
import { apiUrl } from '../src/services/apiClient';

interface AdminAuthStatus {
  envConfigured: boolean;
  hasClaimedSetup: boolean;
  authenticated: boolean;
  username: string | null;
}

interface AdminReferralSummary {
  totalUsers: number;
  totalReferrals: number;
  totalClicks: number;
  totalVisits: number;
  totalSignups: number;
  conversionRate: number;
  totalTradesTracked: number;
  totalCommissionAccrued: number;
  pendingWithdrawals: number;
  trafficBySource: Array<{ source: string; clicks: number; signups: number }>;
  referrals: Array<{ referrerId: string; referredUserId: string; firstTradedAt: string }>;
  events: Array<{
    id: string;
    eventType: 'click' | 'visit' | 'signup';
    referrerId: string;
    referredUserId: string | null;
    source: string;
    landingPath: string;
    timestamp: string;
  }>;
  trades: Array<{
    userId: string;
    contractId: string;
    buyPrice: number;
    profit: number;
    commission: number;
    referrerId: string | null;
    awardedTo: string;
    timestamp: string;
  }>;
  balances: Array<{
    userId: string;
    balance: number;
    referralsCount: number;
    updatedAt: string;
  }>;
  withdrawals?: AdminWithdrawal[];
  usersDirectory?: Array<{
    userId: string;
    balance: number;
    totalCommissionEarned: number;
    clicks: number;
    visits: number;
    signups: number;
    activeReferrals: number;
    conversionRate: number;
    payoutsCount: number;
    payoutsRequestedTotal: number;
    payoutsSuccessfulTotal: number;
    lastActivityAt: string;
  }>;
  storage: {
    engine: 'mysql' | 'local';
    mysqlConfigured: boolean;
    fallbackActive: boolean;
    lastError: string | null;
  };
}

export type AdminWithdrawalStatus =
  | 'pending'
  | 'payment_on_hold'
  | 'payment_sent'
  | 'payment_successful'
  | 'payment_canceled'
  | 'paid'
  | 'rejected';

const normalizeWdStatus = (raw: unknown): Exclude<AdminWithdrawalStatus, 'paid' | 'rejected'> => {
  const s = String(raw || '').toLowerCase();
  if (s === 'paid' || s === 'payment_successful') return 'payment_successful';
  if (s === 'rejected' || s === 'payment_canceled') return 'payment_canceled';
  if (s === 'payment_on_hold') return 'payment_on_hold';
  if (s === 'payment_sent') return 'payment_sent';
  return 'pending';
};

const getWdStatusBadge = (status: AdminWithdrawalStatus) => {
  const norm = normalizeWdStatus(status);
  switch (norm) {
    case 'payment_successful':
      return { label: 'Payment Successful', cls: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30' };
    case 'payment_sent':
      return { label: 'Payment Sent', cls: 'bg-blue-500/20 text-blue-300 border border-blue-500/30' };
    case 'payment_on_hold':
      return { label: 'Payment On Hold', cls: 'bg-orange-500/20 text-orange-300 border border-orange-500/30' };
    case 'payment_canceled':
      return { label: 'Payment Canceled', cls: 'bg-red-500/20 text-red-300 border border-red-500/30' };
    default:
      return { label: 'Pending', cls: 'bg-amber-500/20 text-amber-300 border border-amber-500/30' };
  }
};

interface AdminWithdrawal {
  id: string;
  userId: string;
  amount: number;
  currency?: string;
  method: string;
  details: string;
  walletNickname?: string | null;
  status: AdminWithdrawalStatus;
  timestamp: number;
  rejectionReason?: string | null;
  statusNote?: string | null;
  transactionId?: string | null;
  updatedAt?: string;
}

interface EmailSubscriber {
  id: string;
  email: string;
  name: string | null;
  userId: string | null;
  consentMarketing: boolean;
  consentAt: string;
  source: string;
  createdAt: string;
}

interface EmailBroadcast {
  id: string;
  subject: string;
  body: string;
  recipientCount: number;
  sentCount: number;
  status: string;
  errorSummary: string | null;
  sentBy: string;
  createdAt: string;
}

interface PushNotif {
  id: string;
  title: string;
  body: string;
  url: string | null;
  targetSegment: string;
  sentBy: string;
  createdAt: string;
}

interface PushSubscriberItem {
  id: string;
  clientToken: string;
  userId: string | null;
  isRealTrader: boolean;
  browserPermission: string;
  subscribedAt: string;
  lastSeenAt: string;
}

interface TelegramBotUserItem {
  tgUserId: string;
  chatId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  referrerId: string | null;
  hasStartedBot: boolean;
  isBlocked: boolean;
  startedAt: string;
  lastSeenAt: string;
}

interface TelegramBroadcastItem {
  id: string;
  title: string;
  message: string;
  offerText: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  targetSegment: string;
  targetUser: string | null;
  totalTargeted: number;
  sentCount: number;
  failedCount: number;
  errorSummary: string | null;
  sentBy: string;
  createdAt: string;
}

interface TelegramAutoFollowupConfigItem {
  enabled: boolean;
  triggerMode: 'new_users_only' | 'every_start';
  scheduleMode: 'delay' | 'time_of_day';
  delayValue: number;
  delayUnit: 'seconds' | 'minutes' | 'hours' | 'days';
  sendAtTime: string;
  timezoneOffsetMinutes: number;
  title: string;
  message: string;
  offerText: string | null;
  ctaText: string;
  ctaUrl: string | null;
  updatedAt: string;
  updatedBy?: string | null;
}

interface TelegramScheduledMessageItem {
  id: string;
  tgUserId: string;
  chatId: string;
  tgUsername: string | null;
  tgFirstName: string | null;
  referrerId: string | null;
  title: string;
  message: string;
  offerText: string | null;
  ctaText: string | null;
  ctaUrl: string | null;
  scheduledFor: string;
  status: 'pending' | 'sent' | 'failed' | 'cancelled';
  attempts: number;
  lastError: string | null;
  sentAt: string | null;
  createdAt: string;
}

interface TelegramAdminConfig {
  botInfo: {
    botUsername: string;
    publicAppUrl: string;
    miniAppUrl: string;
    telegramDotMeMiniAppUrl: string;
    botTokenConfigured: boolean;
    mode: string;
    webhookUrlConfigured: boolean;
    webhookSecretConfigured: boolean;
  };
  webhookDiagnostics?: {
    totalHits: number;
    lastReceivedAt: string | null;
    lastEventSummary: string | null;
    lastStatus: 'ok' | 'rejected_secret' | 'missing_token' | 'ignored_payload' | 'error' | null;
    lastError: string | null;
  };
  welcomeConfig: {
    welcomeMessage: string;
    buttonText: string;
    updatedAt: string;
    updatedBy?: string | null;
  };
  defaultWelcome: {
    welcomeMessage: string;
    buttonText: string;
  };
  autoFollowupConfig?: TelegramAutoFollowupConfigItem;
  defaultAutoFollowup?: TelegramAutoFollowupConfigItem;
  stats: {
    totalTrackedUsers: number;
    startedBotUsers: number;
    activeReceivers: number;
    referredBotUsers: number;
    blockedUsers: number;
    broadcastsSent: number;
    scheduledPending?: number;
    scheduledSent?: number;
  };
  users: TelegramBotUserItem[];
  broadcasts: TelegramBroadcastItem[];
  scheduledMessages?: TelegramScheduledMessageItem[];
}

type AdminTab = 'referrals' | 'withdrawals' | 'emails' | 'push' | 'telegram' | 'partners' | 'kyc' | 'cashier';

export const AdminTraderPanel: React.FC<{ onExitToApp: () => void }> = ({ onExitToApp }) => {
  // Token kept strictly in React memory (never persisted to localStorage)
  const [adminToken, setAdminToken] = useState<string>('');
  const [adminUser, setAdminUser] = useState<string>('');
  const [authStatus, setAuthStatus] = useState<AdminAuthStatus | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [usernameInput, setUsernameInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [authError, setAuthError] = useState('');
  const [submittingAuth, setSubmittingAuth] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('referrals');
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Data state
  const [summary, setSummary] = useState<AdminReferralSummary | null>(null);
  const [withdrawals, setWithdrawals] = useState<AdminWithdrawal[]>([]);
  const [subscribers, setSubscribers] = useState<EmailSubscriber[]>([]);
  const [broadcasts, setBroadcasts] = useState<EmailBroadcast[]>([]);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [notifications, setNotifications] = useState<PushNotif[]>([]);
  const [isLoadingData, setIsLoadingData] = useState(false);

  // Filters
  const [refSearch, setRefSearch] = useState('');
  const [subSearch, setSubSearch] = useState('');

  // Withdrawal status action & Deriv Wallet transfer state (token kept strictly in React memory)
  const [paymentAgentConfigured, setPaymentAgentConfigured] = useState(false);
  const [agentTokenInput, setAgentTokenInput] = useState('');
  const [editingAction, setEditingAction] = useState<{
    id: string;
    targetStatus: 'payment_on_hold' | 'payment_sent' | 'payment_successful' | 'payment_canceled';
    note: string;
    txId: string;
  } | null>(null);
  const [walletDrawer, setWalletDrawer] = useState<{
    id: string;
    toNickname: string;
    currency: string;
    note: string;
  } | null>(null);
  const [walletTransferBusy, setWalletTransferBusy] = useState<string | null>(null);

  // Import state
  const [importing, setImporting] = useState(false);

  // Email composer
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [testEmail, setTestEmail] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Push notification composer
  const [pushTitle, setPushTitle] = useState('');
  const [pushBody, setPushBody] = useState('');
  const [pushUrl, setPushUrl] = useState('');
  const [pushSegment, setPushSegment] = useState('all');
  const [alsoEmailSubscribers, setAlsoEmailSubscribers] = useState(false);
  const [sendingPush, setSendingPush] = useState(false);
  const [pushSubscribers, setPushSubscribers] = useState<PushSubscriberItem[]>([]);
  const [pushCounts, setPushCounts] = useState<{
    pushSubscribers: number;
    emailSubscribers: number;
    realTraderPush: number;
  }>({ pushSubscribers: 0, emailSubscribers: 0, realTraderPush: 0 });

  // Configurable KYC links (POI & POA)
  const [kycPoiUrlInput, setKycPoiUrlInput] = useState(DEFAULT_POI_KYC_URL);
  const [kycPoaUrlInput, setKycPoaUrlInput] = useState(DEFAULT_POA_KYC_URL);
  const [kycLinksUpdatedInfo, setKycLinksUpdatedInfo] = useState<{ updatedAt?: string | null; updatedBy?: string | null }>({});
  const [savingKycLinks, setSavingKycLinks] = useState(false);

  // Configurable Cashier & Withdrawal Redirect URLs
  const [cashierDepositUsdInput, setCashierDepositUsdInput] = useState(DEFAULT_CASHIER_LINKS.depositUsdUrl);
  const [cashierDepositP2pInput, setCashierDepositP2pInput] = useState(DEFAULT_CASHIER_LINKS.depositP2pUrl);
  const [cashierDepositCryptoInput, setCashierDepositCryptoInput] = useState(DEFAULT_CASHIER_LINKS.depositCryptoUrl);
  const [cashierWithdrawUsdInput, setCashierWithdrawUsdInput] = useState(DEFAULT_CASHIER_LINKS.withdrawUsdUrl);
  const [cashierWithdrawP2pInput, setCashierWithdrawP2pInput] = useState(DEFAULT_CASHIER_LINKS.withdrawP2pUrl);
  const [cashierWithdrawCryptoInput, setCashierWithdrawCryptoInput] = useState(DEFAULT_CASHIER_LINKS.withdrawCryptoUrl);
  const [cashierLinksUpdatedInfo, setCashierLinksUpdatedInfo] = useState<{ updatedAt?: string | null; updatedBy?: string | null }>({});
  const [savingCashierLinks, setSavingCashierLinks] = useState(false);

  // Telegram Bot & Mini App Configuration, Welcome Editor & Offers Broadcast
  const [tgConfig, setTgConfig] = useState<TelegramAdminConfig | null>(null);
  const [tgWelcomeMessage, setTgWelcomeMessage] = useState('');
  const [tgWelcomeButtonText, setTgWelcomeButtonText] = useState('🚀 Open Bynex Trader');
  const [tgWelcomeUpdatedInfo, setTgWelcomeUpdatedInfo] = useState<{ updatedAt?: string | null; updatedBy?: string | null }>({});
  const [savingTgWelcome, setSavingTgWelcome] = useState(false);
  const [syncingTgMenu, setSyncingTgMenu] = useState(false);
  const [settingUpTgWebhook, setSettingUpTgWebhook] = useState(false);
  const [tgMsgTitle, setTgMsgTitle] = useState('');
  const [tgMsgBody, setTgMsgBody] = useState('');
  const [tgMsgOffer, setTgMsgOffer] = useState('');
  const [tgMsgCtaText, setTgMsgCtaText] = useState('🚀 Open Bynex Trader');
  const [tgMsgCtaUrl, setTgMsgCtaUrl] = useState('https://app9065036747.tgcloud.ai/');
  const [tgMsgSegment, setTgMsgSegment] = useState<'all' | 'all_tracked' | 'referred' | 'direct' | 'specific'>('all');
  const [tgMsgTargetUser, setTgMsgTargetUser] = useState('');
  const [sendingTgBroadcast, setSendingTgBroadcast] = useState(false);
  const [tgUserSearch, setTgUserSearch] = useState('');

  // Auto Follow-Up Message for New /start Users
  const [autoFollowEnabled, setAutoFollowEnabled] = useState(false);
  const [autoFollowTriggerMode, setAutoFollowTriggerMode] = useState<'new_users_only' | 'every_start'>('new_users_only');
  const [autoFollowScheduleMode, setAutoFollowScheduleMode] = useState<'delay' | 'time_of_day'>('delay');
  const [autoFollowDelayValue, setAutoFollowDelayValue] = useState('5');
  const [autoFollowDelayUnit, setAutoFollowDelayUnit] = useState<'seconds' | 'minutes' | 'hours' | 'days'>('minutes');
  const [autoFollowSendAtTime, setAutoFollowSendAtTime] = useState('18:00');
  const [autoFollowTimezoneOffset, setAutoFollowTimezoneOffset] = useState<number>(() =>
    typeof window !== 'undefined' ? -new Date().getTimezoneOffset() : 330
  );
  const [autoFollowTitle, setAutoFollowTitle] = useState('🚀 Start Trading & Earning 2% Commission');
  const [autoFollowMessage, setAutoFollowMessage] = useState(
    'Hi {first_name}! Create your trading account now, copy your referral link, and share with your friends to earn 2% commission on every trade.'
  );
  const [autoFollowOffer, setAutoFollowOffer] = useState('Copy your referral link inside the app & invite friends today!');
  const [autoFollowCtaText, setAutoFollowCtaText] = useState('🚀 Create Account Now');
  const [autoFollowCtaUrl, setAutoFollowCtaUrl] = useState('https://app9065036747.tgcloud.ai/');
  const [autoFollowUpdatedInfo, setAutoFollowUpdatedInfo] = useState<{ updatedAt?: string | null; updatedBy?: string | null }>({});
  const [savingAutoFollow, setSavingAutoFollow] = useState(false);
  const [cancellingScheduledId, setCancellingScheduledId] = useState<string | null>(null);

  const loadAuthStatus = useCallback(async () => {
    setAuthLoading(true);
    try {
      const res = await fetch(apiUrl('/api/admin/auth/status'));
      const data = await res.json();
      setAuthStatus(data);
    } catch {
      setAuthError('Unable to reach server authentication endpoint.');
    } finally {
      setAuthLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  const authHeaders = useCallback(
    (extra?: Record<string, string>) => ({
      Authorization: `Bearer ${adminToken}`,
      ...(extra || {}),
    }),
    [adminToken]
  );

  const fetchAllAdminData = useCallback(async () => {
    if (!adminToken) return;
    setIsLoadingData(true);
    try {
      const [refRes, wdRes, subRes, notifRes, kycRes, pushSubRes, cashierRes, tgRes] = await Promise.all([
        fetch(apiUrl(`/api/admin/referrals?t=${Date.now()}`), { headers: authHeaders() }),
        fetch(apiUrl(`/api/admin/withdrawals?t=${Date.now()}`), { headers: authHeaders() }),
        fetch(apiUrl(`/api/admin/subscribers?t=${Date.now()}`), { headers: authHeaders() }),
        fetch(apiUrl(`/api/notifications?includeAll=1&t=${Date.now()}`)),
        fetch(apiUrl(`/api/kyc-links?t=${Date.now()}`)),
        fetch(apiUrl(`/api/admin/push-subscribers?t=${Date.now()}`), { headers: authHeaders() }),
        fetch(apiUrl(`/api/cashier-links?t=${Date.now()}`)),
        fetch(apiUrl(`/api/admin/telegram/config?t=${Date.now()}`), { headers: authHeaders() }),
      ]);

      if (refRes.status === 401) {
        setAdminToken('');
        setAdminUser('');
        setAuthError('Session expired. Please sign in again.');
        return;
      }

      const [refData, wdData, subData, notifData, kycData, pushSubData, cashierData, tgData] = await Promise.all([
        refRes.json(),
        wdRes.json(),
        subRes.json(),
        notifRes.json(),
        kycRes.json().catch(() => null),
        pushSubRes.json().catch(() => null),
        cashierRes.json().catch(() => null),
        tgRes.json().catch(() => null),
      ]);

      if (refData?.success) setSummary(refData);
      if (wdData?.success && Array.isArray(wdData.withdrawals)) {
        setWithdrawals(wdData.withdrawals);
        setPaymentAgentConfigured(Boolean(wdData.paymentAgentConfigured));
      }
      if (subData?.success) {
        setSubscribers(Array.isArray(subData.subscribers) ? subData.subscribers : []);
        setBroadcasts(Array.isArray(subData.broadcasts) ? subData.broadcasts : []);
        setSmtpConfigured(Boolean(subData.smtpConfigured));
      }
      if (notifData?.success && Array.isArray(notifData.notifications)) {
        setNotifications(notifData.notifications);
      }
      if (kycData?.success) {
        if (kycData.poiUrl) setKycPoiUrlInput(kycData.poiUrl);
        if (kycData.poaUrl) setKycPoaUrlInput(kycData.poaUrl);
        setKycLinksUpdatedInfo({ updatedAt: kycData.updatedAt || null, updatedBy: kycData.updatedBy || null });
      }
      if (cashierData?.success) {
        if (cashierData.depositUsdUrl) setCashierDepositUsdInput(cashierData.depositUsdUrl);
        if (cashierData.depositP2pUrl) setCashierDepositP2pInput(cashierData.depositP2pUrl);
        if (cashierData.depositCryptoUrl) setCashierDepositCryptoInput(cashierData.depositCryptoUrl);
        if (cashierData.withdrawUsdUrl) setCashierWithdrawUsdInput(cashierData.withdrawUsdUrl);
        if (cashierData.withdrawP2pUrl) setCashierWithdrawP2pInput(cashierData.withdrawP2pUrl);
        if (cashierData.withdrawCryptoUrl) setCashierWithdrawCryptoInput(cashierData.withdrawCryptoUrl);
        setCashierLinksUpdatedInfo({ updatedAt: cashierData.updatedAt || null, updatedBy: cashierData.updatedBy || null });
      }
      if (pushSubData?.success) {
        setPushSubscribers(Array.isArray(pushSubData.pushSubscribers) ? pushSubData.pushSubscribers : []);
        if (pushSubData.counts) {
          setPushCounts({
            pushSubscribers: Number(pushSubData.counts.pushSubscribers || 0),
            emailSubscribers: Number(pushSubData.counts.emailSubscribers || 0),
            realTraderPush: Number(pushSubData.counts.realTraderPush || 0),
          });
        }
      }
      if (tgData?.success) {
        setTgConfig(tgData);
        if (tgData.welcomeConfig) {
          setTgWelcomeMessage(tgData.welcomeConfig.welcomeMessage || '');
          setTgWelcomeButtonText(tgData.welcomeConfig.buttonText || '🚀 Open Bynex Trader');
          setTgWelcomeUpdatedInfo({
            updatedAt: tgData.welcomeConfig.updatedAt || null,
            updatedBy: tgData.welcomeConfig.updatedBy || null,
          });
        }
        if (tgData.autoFollowupConfig) {
          const af = tgData.autoFollowupConfig as TelegramAutoFollowupConfigItem;
          setAutoFollowEnabled(Boolean(af.enabled));
          setAutoFollowTriggerMode(af.triggerMode === 'every_start' ? 'every_start' : 'new_users_only');
          setAutoFollowScheduleMode(af.scheduleMode === 'time_of_day' ? 'time_of_day' : 'delay');
          setAutoFollowDelayValue(String(af.delayValue ?? 5));
          setAutoFollowDelayUnit(af.delayUnit || 'minutes');
          setAutoFollowSendAtTime(af.sendAtTime || '18:00');
          if (typeof af.timezoneOffsetMinutes === 'number') {
            setAutoFollowTimezoneOffset(af.timezoneOffsetMinutes);
          }
          setAutoFollowTitle(af.title || '');
          setAutoFollowMessage(af.message || '');
          setAutoFollowOffer(af.offerText || '');
          setAutoFollowCtaText(af.ctaText || '🚀 Create Account Now');
          setAutoFollowCtaUrl(af.ctaUrl || `${tgData.botInfo?.publicAppUrl || 'https://app9065036747.tgcloud.ai'}/`);
          setAutoFollowUpdatedInfo({
            updatedAt: af.updatedAt || null,
            updatedBy: af.updatedBy || null,
          });
        }
        if (tgData.botInfo?.publicAppUrl && !tgMsgCtaUrl) {
          setTgMsgCtaUrl(`${tgData.botInfo.publicAppUrl}/`);
        }
      }
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to refresh admin data' });
    } finally {
      setIsLoadingData(false);
    }
  }, [adminToken, authHeaders]);

  useEffect(() => {
    if (!adminToken) return;
    void fetchAllAdminData();

    const refreshOnSignal = () => {
      void fetchAllAdminData();
    };
    window.addEventListener('BYNEX_REFERRALS_RESTORED', refreshOnSignal);
    let ch: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      ch = new BroadcastChannel('bynex_referrals_updated');
      ch.onmessage = refreshOnSignal;
    }
    const interval = setInterval(() => {
      void fetchAllAdminData();
    }, 25000);

    return () => {
      window.removeEventListener('BYNEX_REFERRALS_RESTORED', refreshOnSignal);
      if (ch) ch.close();
      clearInterval(interval);
    };
  }, [adminToken, fetchAllAdminData]);

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSubmittingAuth(true);
    const endpoint = apiUrl(
      authStatus && !authStatus.envConfigured && !authStatus.hasClaimedSetup
        ? '/api/admin/auth/setup'
        : '/api/admin/auth/login'
    );
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: usernameInput.trim(), password: passwordInput }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.token) {
        throw new Error(data.error || 'Authentication failed');
      }
      setAdminToken(data.token);
      setAdminUser(data.username || usernameInput.trim());
      setPasswordInput('');
      await loadAuthStatus();
    } catch (err: unknown) {
      setAuthError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setSubmittingAuth(false);
    }
  };

  const handleLogout = async () => {
    if (adminToken) {
      await fetch(apiUrl('/api/admin/auth/logout'), { method: 'POST', headers: authHeaders() }).catch(() => undefined);
    }
    setAdminToken('');
    setAdminUser('');
    setSummary(null);
  };

  const handleDownloadReferrals = async (formatType: 'csv' | 'json') => {
    try {
      const res = await fetch(apiUrl(`/api/admin/referrals/export?format=${formatType}`), {
        headers: authHeaders(),
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `bynex-refer-earn-full.${formatType}`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setNotice({ type: 'ok', text: `Downloaded full Refer & Earn dataset as ${formatType.toUpperCase()}.` });
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to export records' });
    }
  };

  const handleUploadReferrals = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    setNotice(null);
    try {
      const text = await file.text();
      const isCsv = file.name.toLowerCase().endsWith('.csv') || !text.trim().startsWith('{');
      const bodyPayload = isCsv
        ? { format: 'csv', csv: text }
        : { format: 'json', data: JSON.parse(text) };

      const res = await fetch(apiUrl('/api/admin/referrals/import'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(bodyPayload),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Import failed');
      }
      const imp = json.imported;
      setNotice({
        type: 'ok',
        text: `Restored ${imp.balancesImported ?? 0} user balances, ${imp.referralsImported ?? 0} referrals, ${imp.tradesImported ?? 0} trades, ${imp.eventsImported ?? 0} traffic events, and ${imp.withdrawalsImported ?? 0} payout records. All user Refer & Earn dashboards now reflect the restored dataset.`,
      });
      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('bynex_referrals_updated');
          ch.postMessage({ type: 'restored', at: Date.now() });
          ch.close();
        }
        window.dispatchEvent(new Event('BYNEX_REFERRALS_RESTORED'));
      } catch {
        // ignore cross-tab notification error
      }
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Invalid import file' });
    } finally {
      setImporting(false);
    }
  };

  const handleWithdrawalDecision = async (
    id: string,
    status: 'payment_on_hold' | 'payment_sent' | 'payment_successful' | 'payment_canceled',
    statusNote?: string,
    transactionId?: string
  ) => {
    try {
      const res = await fetch(apiUrl(`/api/admin/withdrawals/${encodeURIComponent(id)}`), {
        method: 'PATCH',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          status,
          statusNote: statusNote?.trim() || undefined,
          transactionId: transactionId?.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to update withdrawal');
      }
      const badge = getWdStatusBadge(status);
      setNotice({ type: 'ok', text: `Withdrawal status updated to "${badge.label}".` });
      setEditingAction(null);
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update withdrawal' });
    }
  };

  const handleSendToDerivWallet = async (id: string, dryRun: boolean) => {
    if (!walletDrawer || walletDrawer.id !== id) return;
    setWalletTransferBusy(`${id}:${dryRun ? 'dry' : 'live'}`);
    setNotice(null);
    try {
      const res = await fetch(apiUrl(`/api/admin/withdrawals/${encodeURIComponent(id)}/send-wallet`), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          toNickname: walletDrawer.toNickname.trim(),
          currency: walletDrawer.currency.trim().toUpperCase(),
          statusNote: walletDrawer.note.trim() || undefined,
          dryRun,
          agentToken: agentTokenInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Deriv wallet payout failed');
      }
      setNotice({ type: 'ok', text: json.message || (dryRun ? 'Dry run check passed.' : 'Payment sent to Deriv Wallet.') });
      if (!dryRun) {
        setWalletDrawer(null);
        await fetchAllAdminData();
      }
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Deriv wallet payout failed' });
    } finally {
      setWalletTransferBusy(null);
    }
  };

  const handleCheckWalletTransfer = async (id: string, requestId?: string | null) => {
    setWalletTransferBusy(`${id}:poll`);
    setNotice(null);
    try {
      const res = await fetch(apiUrl(`/api/admin/withdrawals/${encodeURIComponent(id)}/check-wallet-transfer`), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          requestId: requestId || undefined,
          agentToken: agentTokenInput.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to check Deriv transfer status');
      }
      setNotice({ type: 'ok', text: `Deriv Wallet transfer status: ${json.transferStatus}` });
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Status check failed' });
    } finally {
      setWalletTransferBusy(null);
    }
  };

  const handleSendEmailBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingEmail(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/emails/send'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          subject: emailSubject,
          body: emailBody,
          testEmail: testEmail.trim() || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to send campaign');
      }
      setNotice({ type: 'ok', text: json.message || 'Email campaign processed.' });
      setEmailSubject('');
      setEmailBody('');
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Email send failed' });
    } finally {
      setSendingEmail(false);
    }
  };

  const handleExportSubscribersCsv = () => {
    const header = 'email,name,user_id,source,consent_at';
    const escapeCell = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`;
    const rows = subscribers.map((s) =>
      [s.email, s.name || '', s.userId || '', s.source, s.consentAt].map(escapeCell).join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bynex-subscribers.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDeleteSubscriber = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/admin/subscribers/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (json.success) {
        setSubscribers((prev) => prev.filter((s) => s.id !== id));
      }
    } catch {
      // ignore
    }
  };

  const handleSendPush = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingPush(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/notifications'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: pushTitle,
          body: pushBody,
          url: pushUrl.trim() || undefined,
          targetSegment: pushSegment,
          alsoSendEmail: alsoEmailSubscribers,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to publish notification');
      }

      try {
        if (typeof BroadcastChannel !== 'undefined') {
          const ch = new BroadcastChannel('bynex_notifications');
          ch.postMessage({ type: 'published', id: json.notification?.id });
          ch.close();
        }
        window.dispatchEvent(new Event('BYNEX_NOTIFICATION_PUBLISHED'));
      } catch {
        // ignore cross-tab broadcast limitations
      }

      const d = json.deliverySummary;
      const reachMsg = d
        ? ` (${d.pushSubscribersReached} push subscriber(s)${d.emailsSent > 0 ? `, ${d.emailsSent} email(s) sent` : ''})`
        : '';
      setNotice({ type: 'ok', text: `In-app & push notification published live${reachMsg}!` });
      setPushTitle('');
      setPushBody('');
      setPushUrl('');
      setAlsoEmailSubscribers(false);
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Push publish failed' });
    } finally {
      setSendingPush(false);
    }
  };

  const handleDeleteNotification = async (id: string) => {
    try {
      const res = await fetch(apiUrl(`/api/admin/notifications/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (json.success) {
        setNotifications((prev) => prev.filter((n) => n.id !== id));
      }
    } catch {
      // ignore
    }
  };

  const handleSaveKycLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingKycLinks(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/kyc-links'), {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          poiUrl: kycPoiUrlInput.trim(),
          poaUrl: kycPoaUrlInput.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save KYC links');
      }
      setKycPoiUrlInput(json.poiUrl);
      setKycPoaUrlInput(json.poaUrl);
      setKycLinksUpdatedInfo({ updatedAt: json.updatedAt, updatedBy: json.updatedBy });
      window.dispatchEvent(new Event('KYC_LINKS_UPDATED'));
      setNotice({ type: 'ok', text: 'KYC verification links (POI & POA) updated for all users!' });
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update KYC links' });
    } finally {
      setSavingKycLinks(false);
    }
  };

  const handleResetDefaultKycLinks = () => {
    setKycPoiUrlInput(DEFAULT_POI_KYC_URL);
    setKycPoaUrlInput(DEFAULT_POA_KYC_URL);
  };

  const handleSaveCashierLinks = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingCashierLinks(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/cashier-links'), {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          depositUsdUrl: cashierDepositUsdInput.trim(),
          depositP2pUrl: cashierDepositP2pInput.trim(),
          depositCryptoUrl: cashierDepositCryptoInput.trim(),
          withdrawUsdUrl: cashierWithdrawUsdInput.trim(),
          withdrawP2pUrl: cashierWithdrawP2pInput.trim(),
          withdrawCryptoUrl: cashierWithdrawCryptoInput.trim(),
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save Cashier & Withdrawal URLs');
      }
      setCashierDepositUsdInput(json.depositUsdUrl);
      setCashierDepositP2pInput(json.depositP2pUrl);
      setCashierDepositCryptoInput(json.depositCryptoUrl);
      setCashierWithdrawUsdInput(json.withdrawUsdUrl);
      setCashierWithdrawP2pInput(json.withdrawP2pUrl);
      setCashierWithdrawCryptoInput(json.withdrawCryptoUrl);
      setCashierLinksUpdatedInfo({ updatedAt: json.updatedAt, updatedBy: json.updatedBy });
      window.dispatchEvent(new Event('CASHIER_LINKS_UPDATED'));
      setNotice({ type: 'ok', text: 'Cashier Deposit & Withdrawal redirect URLs updated for all users!' });
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to update Cashier URLs' });
    } finally {
      setSavingCashierLinks(false);
    }
  };

  const handleResetDefaultCashierLinks = () => {
    setCashierDepositUsdInput(DEFAULT_CASHIER_LINKS.depositUsdUrl);
    setCashierDepositP2pInput(DEFAULT_CASHIER_LINKS.depositP2pUrl);
    setCashierDepositCryptoInput(DEFAULT_CASHIER_LINKS.depositCryptoUrl);
    setCashierWithdrawUsdInput(DEFAULT_CASHIER_LINKS.withdrawUsdUrl);
    setCashierWithdrawP2pInput(DEFAULT_CASHIER_LINKS.withdrawP2pUrl);
    setCashierWithdrawCryptoInput(DEFAULT_CASHIER_LINKS.withdrawCryptoUrl);
  };

  const handleSaveTelegramWelcome = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTgWelcome(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/telegram/welcome'), {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          welcomeMessage: tgWelcomeMessage,
          buttonText: tgWelcomeButtonText,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save Telegram welcome message');
      }
      setTgWelcomeMessage(json.welcomeConfig.welcomeMessage);
      setTgWelcomeButtonText(json.welcomeConfig.buttonText);
      setTgWelcomeUpdatedInfo({
        updatedAt: json.welcomeConfig.updatedAt,
        updatedBy: json.welcomeConfig.updatedBy,
      });
      setNotice({ type: 'ok', text: 'Telegram Bot /start welcome message updated! New users will see this immediately.' });
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save Telegram welcome message' });
    } finally {
      setSavingTgWelcome(false);
    }
  };

  const handleResetDefaultTelegramWelcome = () => {
    if (!tgConfig?.defaultWelcome) return;
    setTgWelcomeMessage(tgConfig.defaultWelcome.welcomeMessage);
    setTgWelcomeButtonText(tgConfig.defaultWelcome.buttonText);
  };

  const handleSyncTelegramMenu = async () => {
    setSyncingTgMenu(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/telegram/sync-menu'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to verify bot or sync Mini App menu button');
      }
      setNotice({
        type: 'ok',
        text: `Bot @${json.bot?.username || tgConfig?.botInfo?.botUsername || 'bynextraderbot'} verified & Menu Button linked to ${json.miniAppTargetUrl}`,
      });
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Telegram menu sync failed' });
    } finally {
      setSyncingTgMenu(false);
    }
  };

  const handleSetupTelegramWebhook = async () => {
    setSettingUpTgWebhook(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/telegram/setup-webhook'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({}),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || json.result?.description || 'Failed to register Hostinger webhook on Telegram');
      }
      setNotice({
        type: 'ok',
        text: 'Telegram Webhook registered to your Hostinger backend! Tap /start on your bot to verify live user tracking.',
      });
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to configure Telegram webhook' });
    } finally {
      setSettingUpTgWebhook(false);
    }
  };

  const handleSaveAutoFollowup = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAutoFollow(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/telegram/auto-followup'), {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          enabled: autoFollowEnabled,
          triggerMode: autoFollowTriggerMode,
          scheduleMode: autoFollowScheduleMode,
          delayValue: Number(autoFollowDelayValue) || 0,
          delayUnit: autoFollowDelayUnit,
          sendAtTime: autoFollowSendAtTime,
          timezoneOffsetMinutes: autoFollowTimezoneOffset,
          title: autoFollowTitle,
          message: autoFollowMessage,
          offerText: autoFollowOffer,
          ctaText: autoFollowCtaText,
          ctaUrl: autoFollowCtaUrl,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to save auto follow-up message');
      }
      setAutoFollowUpdatedInfo({
        updatedAt: json.autoFollowupConfig?.updatedAt || new Date().toISOString(),
        updatedBy: json.autoFollowupConfig?.updatedBy || null,
      });
      setNotice({
        type: 'ok',
        text: autoFollowEnabled
          ? 'Automatic /start follow-up rule saved and ACTIVE!'
          : 'Automatic /start follow-up rule saved (currently paused).',
      });
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to save auto follow-up rule' });
    } finally {
      setSavingAutoFollow(false);
    }
  };

  const handleCancelScheduledMessage = async (id: string) => {
    setCancellingScheduledId(id);
    setNotice(null);
    try {
      const res = await fetch(apiUrl(`/api/admin/telegram/scheduled/${encodeURIComponent(id)}`), {
        method: 'DELETE',
        headers: authHeaders(),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not cancel scheduled message');
      }
      setNotice({ type: 'ok', text: 'Scheduled follow-up cancelled.' });
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to cancel scheduled message' });
    } finally {
      setCancellingScheduledId(null);
    }
  };

  const handleSendTelegramBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    setSendingTgBroadcast(true);
    setNotice(null);
    try {
      const res = await fetch(apiUrl('/api/admin/telegram/broadcast'), {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          title: tgMsgTitle.trim() || undefined,
          message: tgMsgBody,
          offerText: tgMsgOffer.trim() || undefined,
          ctaText: tgMsgCtaText.trim() || undefined,
          ctaUrl: tgMsgCtaUrl.trim() || undefined,
          targetSegment: tgMsgSegment,
          targetUser: tgMsgSegment === 'specific' ? tgMsgTargetUser.trim() : undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Failed to send Telegram bot notification');
      }
      setNotice({ type: 'ok', text: json.message || 'Telegram bot notification sent!' });
      setTgMsgTitle('');
      setTgMsgBody('');
      setTgMsgOffer('');
      await fetchAllAdminData();
    } catch (err: unknown) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Failed to send Telegram broadcast' });
    } finally {
      setSendingTgBroadcast(false);
    }
  };

  // ============================================================================
  // Login Gate (/admintrader)
  // ============================================================================
  if (!adminToken) {
    const isFirstTimeSetup = Boolean(authStatus && !authStatus.envConfigured && !authStatus.hasClaimedSetup);

    return (
      <div className="h-screen h-[100dvh] w-full overflow-y-auto overscroll-contain bg-[#06090f] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md my-auto bg-[#111722] border border-white/10 rounded-3xl p-7 space-y-6 shadow-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-2xl bg-red-600/15 border border-red-500/30 flex items-center justify-center text-red-500">
                <Lock className="w-5 h-5" />
              </div>
              <div>
                <p className="text-[10px] font-black uppercase tracking-widest text-red-400">
                  Hidden Console
                </p>
                <h1 className="text-lg font-black text-white">/admintrader</h1>
              </div>
            </div>
            <button
              type="button"
              onClick={onExitToApp}
              className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-gray-300 flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Terminal</span>
            </button>
          </div>

          {authLoading ? (
            <div className="py-10 flex flex-col items-center gap-3 text-gray-400 text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-red-500" />
              <span>Checking admin configuration...</span>
            </div>
          ) : (
            <form onSubmit={handleLoginSubmit} className="space-y-4">
              {isFirstTimeSetup ? (
                <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 leading-relaxed">
                  <strong>First-Time Admin Setup:</strong> Set <code>ADMIN_USERNAME</code> and{' '}
                  <code>ADMIN_PASSWORD</code> in your server <code>.env</code> file, or create your initial admin account below.
                </div>
              ) : (
                <div className="p-3 rounded-2xl bg-white/5 border border-white/10 text-[11px] text-gray-300 flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {authStatus?.envConfigured
                      ? 'Authenticating against server .env ADMIN_USERNAME / ADMIN_PASSWORD.'
                      : 'Sign in with your administrator credentials.'}
                  </span>
                </div>
              )}

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                  Admin Username
                </label>
                <input
                  type="text"
                  required
                  autoComplete="username"
                  value={usernameInput}
                  onChange={(e) => setUsernameInput(e.target.value)}
                  placeholder="Enter admin username"
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-red-500/60"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                  Admin Password
                </label>
                <input
                  type="password"
                  required
                  autoComplete={isFirstTimeSetup ? 'new-password' : 'current-password'}
                  value={passwordInput}
                  onChange={(e) => setPasswordInput(e.target.value)}
                  placeholder={isFirstTimeSetup ? 'Min 8 characters' : '••••••••••••'}
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-4 py-3 text-sm text-white outline-none focus:border-red-500/60"
                />
              </div>

              {authError && (
                <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/30 text-xs font-bold text-red-300">
                  {authError}
                </div>
              )}

              <button
                type="submit"
                disabled={submittingAuth}
                className="w-full py-3.5 bg-red-600 hover:bg-red-500 disabled:opacity-60 text-white rounded-2xl font-black text-xs uppercase tracking-wider shadow-lg shadow-red-600/20 flex items-center justify-center gap-2 transition-colors"
              >
                {submittingAuth && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>{isFirstTimeSetup ? 'Create Admin & Sign In' : 'Sign In to /admintrader'}</span>
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  // ============================================================================
  // Authenticated /admintrader Dashboard
  // ============================================================================
  const refQuery = refSearch.trim().toLowerCase();

  const filteredUsersDirectory = (summary?.usersDirectory || []).filter((u) => {
    if (!refQuery) return true;
    return u.userId.toLowerCase().includes(refQuery);
  });

  const filteredEvents = (summary?.events || []).filter((ev) => {
    if (!refQuery) return true;
    return (
      ev.referrerId.toLowerCase().includes(refQuery) ||
      (ev.referredUserId || '').toLowerCase().includes(refQuery) ||
      ev.source.toLowerCase().includes(refQuery) ||
      ev.eventType.toLowerCase().includes(refQuery)
    );
  });

  const filteredTrades = (summary?.trades || []).filter((t) => {
    if (!refQuery) return true;
    return (
      t.userId.toLowerCase().includes(refQuery) ||
      t.awardedTo.toLowerCase().includes(refQuery) ||
      (t.referrerId || '').toLowerCase().includes(refQuery) ||
      t.contractId.toLowerCase().includes(refQuery)
    );
  });

  const filteredPayoutHistory = (summary?.withdrawals || withdrawals || []).filter((w) => {
    if (!refQuery) return true;
    return (
      w.userId.toLowerCase().includes(refQuery) ||
      w.method.toLowerCase().includes(refQuery) ||
      w.details.toLowerCase().includes(refQuery) ||
      (w.transactionId || '').toLowerCase().includes(refQuery) ||
      String(w.status).toLowerCase().includes(refQuery)
    );
  });

  const filteredSubs = subscribers.filter((s) => {
    const q = subSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      s.email.toLowerCase().includes(q) ||
      (s.name || '').toLowerCase().includes(q) ||
      (s.userId || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="h-screen h-[100dvh] w-full overflow-y-auto overscroll-contain bg-[#06090f] text-white flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 shrink-0 bg-[#0d121b] border-b border-white/10 px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onExitToApp}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-300"
            title="Return to Trading Terminal"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-black uppercase tracking-widest text-red-400">Admin Console</span>
              <span className="text-xs font-mono text-gray-500">/admintrader</span>
            </div>
            <h1 className="text-base font-black text-white">Bynex Operations &amp; Growth</h1>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {summary?.storage && (
            <span
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border flex items-center gap-1.5 ${
                summary.storage.engine === 'mysql'
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
              }`}
              title={summary.storage.lastError || undefined}
            >
              <Database className="w-3.5 h-3.5" />
              <span>
                {summary.storage.engine === 'mysql' ? 'Hostinger MySQL Active' : 'Local Server DB Fallback'}
              </span>
            </span>
          )}

          <button
            type="button"
            onClick={() => void fetchAllAdminData()}
            disabled={isLoadingData}
            className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingData ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={() => void handleLogout()}
            className="px-3 py-1.5 rounded-xl bg-red-600/15 hover:bg-red-600/25 border border-red-500/30 text-xs font-bold text-red-300 flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{adminUser || 'Sign Out'}</span>
          </button>
        </div>
      </header>

      <div className="max-w-6xl w-full mx-auto p-4 sm:p-6 pb-16 space-y-6 shrink-0">
        {notice && (
          <div
            className={`px-4 py-3 rounded-2xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              notice.type === 'ok'
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-red-500/10 border-red-500/30 text-red-300'
            }`}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="text-current opacity-70 hover:opacity-100">
              ✕
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 shrink-0">
          {[
            { id: 'referrals' as const, label: 'Referrals & Traffic', icon: MousePointerClick },
            { id: 'telegram' as const, label: `Telegram Bot (${tgConfig?.stats?.activeReceivers ?? 0})`, icon: Bot },
            { id: 'withdrawals' as const, label: `Withdrawals (${summary?.pendingWithdrawals ?? 0})`, icon: Wallet },
            { id: 'emails' as const, label: `Emails & Subscribers (${subscribers.length})`, icon: Mail },
            { id: 'push' as const, label: 'Push Notifications', icon: Bell },
            { id: 'kyc' as const, label: 'KYC Links (POI / POA)', icon: ShieldCheck },
            { id: 'cashier' as const, label: 'Cashier & Withdraw URLs', icon: ExternalLink },
            { id: 'partners' as const, label: 'Deriv Partner API', icon: TrendingUp },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider whitespace-nowrap flex items-center gap-2 border transition-all ${
                  active
                    ? 'bg-red-600 border-red-500 text-white shadow-lg shadow-red-600/20'
                    : 'bg-[#111722] border-white/10 text-gray-400 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* TAB 1: REFERRALS, TRAFFIC, CLICKS, SIGNUPS & EXPORT/IMPORT */}
        {activeTab === 'referrals' && (
          <div className="space-y-5">
            {/* KPI Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1.5">
                  <MousePointerClick className="w-3.5 h-3.5 text-blue-400" /> Clicks / Traffic
                </p>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">{summary?.totalClicks ?? 0}</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1.5">
                  <UserPlus className="w-3.5 h-3.5 text-emerald-400" /> Signups
                </p>
                <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{summary?.totalSignups ?? 0}</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Conv. Rate</p>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">{summary?.conversionRate ?? 0}%</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-purple-400" /> Active Links
                </p>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">{summary?.totalReferrals ?? 0}</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Trades Tracked</p>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">{summary?.totalTradesTracked ?? 0}</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Total 2% Earned</p>
                <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">
                  ${(summary?.totalCommissionAccrued ?? 0).toFixed(2)}
                </p>
              </div>
            </div>

            {/* Download & Upload Backup Controls */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400" />
                  Refer &amp; Earn Backup &amp; Restore
                </h2>
                <p className="text-xs text-gray-400 mt-1">
                  Download all users&apos; earnings, link clicks, signups, active referrals, traffic logs, and payout history, or upload a CSV/JSON backup to restore into {summary?.storage?.engine === 'mysql' ? 'Hostinger MySQL' : 'Local Storage'} for all users.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleDownloadReferrals('csv')}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Download CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDownloadReferrals('json')}
                  className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5 text-blue-400" />
                  <span>Download JSON</span>
                </button>
                <label className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-black uppercase cursor-pointer flex items-center gap-1.5">
                  {importing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  <span>{importing ? 'Restoring...' : 'Restore CSV/JSON'}</span>
                  <input
                    type="file"
                    accept=".json,.csv,application/json,text/csv"
                    onChange={handleUploadReferrals}
                    disabled={importing}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            {/* All Users Refer & Earn Directory */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-xs font-black uppercase text-white">All Users Refer &amp; Earn Directory ({filteredUsersDirectory.length})</h3>
                  <p className="text-[11px] text-gray-400 mt-0.5">Click any User ID to filter traffic, commissions, and payout logs below.</p>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:w-72">
                    <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      value={refSearch}
                      onChange={(e) => setRefSearch(e.target.value)}
                      placeholder="Filter user ID, source, TX ID..."
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white outline-none focus:border-red-500/60"
                    />
                  </div>
                  {refSearch && (
                    <button
                      type="button"
                      onClick={() => setRefSearch('')}
                      className="px-2.5 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 text-[11px] font-bold text-gray-300 shrink-0"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              {filteredUsersDirectory.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-400">
                  No user referral records found yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#090d14] text-gray-400 uppercase font-mono text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">User ID</th>
                        <th className="px-4 py-2.5 text-right">Available Earnings</th>
                        <th className="px-4 py-2.5 text-right">Total 2% Earned</th>
                        <th className="px-4 py-2.5 text-right">Link Clicks</th>
                        <th className="px-4 py-2.5 text-right">Signups</th>
                        <th className="px-4 py-2.5 text-right">Active Referrals</th>
                        <th className="px-4 py-2.5 text-right">Conv. Rate</th>
                        <th className="px-4 py-2.5 text-right">Payouts (Req / Paid)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredUsersDirectory.map((u) => (
                        <tr key={u.userId} className="hover:bg-white/[0.03]">
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => setRefSearch(refSearch === u.userId ? '' : u.userId)}
                              className="font-mono font-bold text-white hover:text-emerald-400 transition-colors text-left"
                              title="Filter logs by this user"
                            >
                              {u.userId}
                            </button>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-amber-400 tabular-nums">
                            ${u.balance.toFixed(2)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-400 tabular-nums">
                            ${u.totalCommissionEarned.toFixed(4)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-blue-300 tabular-nums">{u.clicks}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-emerald-300 tabular-nums">{u.signups}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-white tabular-nums">{u.activeReferrals}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-gray-300 tabular-nums">{u.conversionRate}%</td>
                          <td className="px-4 py-2.5 text-right font-mono text-gray-300 tabular-nums">
                            {u.payoutsCount} (${u.payoutsRequestedTotal.toFixed(2)} / ${u.payoutsSuccessfulTotal.toFixed(2)})
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Traffic Sources */}
            {summary?.trafficBySource && summary.trafficBySource.length > 0 && (
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4 space-y-3">
                <h3 className="text-xs font-black uppercase text-gray-300">Traffic by Source</h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {summary.trafficBySource.map((s) => (
                    <div key={s.source} className="bg-[#090d14] border border-white/5 rounded-xl p-3 flex items-center justify-between">
                      <div>
                        <p className="text-xs font-mono font-bold text-white">{s.source}</p>
                        <p className="text-[10px] text-gray-400">{s.signups} signups</p>
                      </div>
                      <span className="text-sm font-black text-emerald-400 tabular-nums">{s.clicks}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Referral Clicks & Signup History Table */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h3 className="text-xs font-black uppercase text-white">Referral Traffic, Clicks &amp; Signups Log ({filteredEvents.length})</h3>
              </div>

              {filteredEvents.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-400">
                  No referral traffic or signup events recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#090d14] text-gray-400 uppercase font-mono text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">Event</th>
                        <th className="px-4 py-2.5">Referrer ID</th>
                        <th className="px-4 py-2.5">Referred User</th>
                        <th className="px-4 py-2.5">Source</th>
                        <th className="px-4 py-2.5">Landing</th>
                        <th className="px-4 py-2.5 text-right">Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredEvents.slice(0, 100).map((ev) => (
                        <tr key={ev.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-2.5">
                            <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                              ev.eventType === 'signup'
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-blue-500/20 text-blue-300'
                            }`}>
                              {ev.eventType}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-white">{ev.referrerId}</td>
                          <td className="px-4 py-2.5 font-mono text-gray-300">{ev.referredUserId || '—'}</td>
                          <td className="px-4 py-2.5 text-gray-300">{ev.source}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-gray-400 max-w-[160px] truncate">{ev.landingPath}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-[11px] text-gray-400">
                            {format(new Date(ev.timestamp), 'MMM dd, HH:mm')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Commission & Balance Ledger */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-white/10">
                <h3 className="text-xs font-black uppercase text-white">Refer &amp; Earn Commission History ({filteredTrades.length})</h3>
              </div>
              {filteredTrades.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-400">
                  No commission payouts recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#090d14] text-gray-400 uppercase font-mono text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">Awarded To</th>
                        <th className="px-4 py-2.5">Trader</th>
                        <th className="px-4 py-2.5">Contract ID</th>
                        <th className="px-4 py-2.5 text-right">Stake</th>
                        <th className="px-4 py-2.5 text-right">2% Commission</th>
                        <th className="px-4 py-2.5 text-right">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredTrades.slice(0, 100).map((t) => (
                        <tr key={`${t.userId}:${t.contractId}`} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-2.5 font-mono text-emerald-400">{t.awardedTo}</td>
                          <td className="px-4 py-2.5 font-mono text-white">{t.userId}</td>
                          <td className="px-4 py-2.5 font-mono text-gray-400">{t.contractId}</td>
                          <td className="px-4 py-2.5 text-right font-mono tabular-nums">${Number(t.buyPrice || 0).toFixed(2)}</td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-400 tabular-nums">
                            +${Number(t.commission || 0).toFixed(4)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-[11px] text-gray-400">
                            {format(new Date(t.timestamp), 'MMM dd, HH:mm')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Payout History Overview */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
              <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2">
                <h3 className="text-xs font-black uppercase text-white">All Users Payout History ({filteredPayoutHistory.length})</h3>
                <button
                  type="button"
                  onClick={() => setActiveTab('withdrawals')}
                  className="text-[11px] font-bold text-emerald-400 hover:text-emerald-300"
                >
                  Manage Payouts →
                </button>
              </div>
              {filteredPayoutHistory.length === 0 ? (
                <div className="p-8 text-center text-xs text-gray-400">
                  No payout requests recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-[#090d14] text-gray-400 uppercase font-mono text-[10px]">
                      <tr>
                        <th className="px-4 py-2.5">User ID</th>
                        <th className="px-4 py-2.5">Method</th>
                        <th className="px-4 py-2.5">Destination</th>
                        <th className="px-4 py-2.5">Status</th>
                        <th className="px-4 py-2.5 text-right">Amount</th>
                        <th className="px-4 py-2.5 text-right">Date</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/5">
                      {filteredPayoutHistory.slice(0, 100).map((w) => {
                        const badge = getWdStatusBadge(w.status);
                        return (
                          <tr key={w.id} className="hover:bg-white/[0.02]">
                            <td className="px-4 py-2.5 font-mono text-white">{w.userId}</td>
                            <td className="px-4 py-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase whitespace-nowrap ${
                                isRecommendedWithdrawMethod(w.method)
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-white/10 text-gray-200'
                              }`}>
                                {getWithdrawMethodLabel(w.method)}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 font-mono text-[11px] text-gray-400 max-w-[220px] truncate">{w.details}</td>
                            <td className="px-4 py-2.5">
                              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold text-white tabular-nums">
                              ${Number(w.amount || 0).toFixed(2)} {w.currency || 'USD'}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono text-[11px] text-gray-400">
                              {format(new Date(w.timestamp), 'MMM dd, HH:mm')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: WITHDRAWALS & DIRECT DERIV WALLET PAYOUTS */}
        {activeTab === 'withdrawals' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Pending</p>
                <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">
                  {withdrawals.filter((w) => normalizeWdStatus(w.status) === 'pending').length}
                </p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">On Hold</p>
                <p className="text-2xl font-black text-orange-400 mt-1 tabular-nums">
                  {withdrawals.filter((w) => normalizeWdStatus(w.status) === 'payment_on_hold').length}
                </p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Payment Sent</p>
                <p className="text-2xl font-black text-blue-400 mt-1 tabular-nums">
                  {withdrawals.filter((w) => normalizeWdStatus(w.status) === 'payment_sent').length}
                </p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Successful Total</p>
                <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">
                  ${withdrawals.filter((w) => normalizeWdStatus(w.status) === 'payment_successful').reduce((s, w) => s + w.amount, 0).toFixed(2)}
                </p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-bold text-gray-400 uppercase">Canceled</p>
                <p className="text-2xl font-black text-red-400 mt-1 tabular-nums">
                  {withdrawals.filter((w) => normalizeWdStatus(w.status) === 'payment_canceled').length}
                </p>
              </div>
            </div>

            {/* Deriv Payment Agent Token (In-Memory Override / Server .env Info) */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Wallet className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-xs font-black uppercase text-white">Deriv Wallet Payout Configuration</h3>
                  <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                    paymentAgentConfigured || agentTokenInput.trim()
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                  }`}>
                    {paymentAgentConfigured ? '.env Token Configured' : agentTokenInput.trim() ? 'Session Token Loaded' : 'Enter Agent Token or Set .env'}
                  </span>
                </div>
                <p className="text-[11px] text-gray-400">
                  Send funds directly to a user&apos;s Deriv Wallet via Deriv Payment Agent Transfer API. Optionally override server <code>DERIV_PAYMENT_AGENT_TOKEN</code> in memory for this session.
                </p>
              </div>
              <input
                type="password"
                value={agentTokenInput}
                onChange={(e) => setAgentTokenInput(e.target.value)}
                placeholder={paymentAgentConfigured ? 'Using server .env token (optional override)' : 'Paste Deriv Payment Agent Token (payment scope)'}
                className="w-full lg:w-80 bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500/60"
              />
            </div>

            {withdrawals.length === 0 ? (
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-10 text-center text-xs text-gray-400">
                No referral withdrawal requests yet.
              </div>
            ) : (
              <div className="space-y-3">
                {withdrawals.map((w) => {
                  const normStatus = normalizeWdStatus(w.status);
                  const badge = getWdStatusBadge(w.status);
                  const isFinalized = normStatus === 'payment_successful' || normStatus === 'payment_canceled';
                  const isEditingThis = editingAction?.id === w.id;
                  const isWalletOpen = walletDrawer?.id === w.id;

                  return (
                    <div key={w.id} className="bg-[#111722] border border-white/10 rounded-2xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-black font-mono text-white">{w.userId}</p>
                            <span className="text-[10px] font-mono text-gray-500">#{w.id.slice(0, 10)}</span>
                          </div>
                          <p className="text-[11px] text-gray-400">
                            Requested {format(new Date(w.timestamp), 'MMM dd, yyyy HH:mm')}
                            {w.updatedAt ? ` • Updated ${format(new Date(w.updatedAt), 'MMM dd, HH:mm')}` : ''}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="text-lg font-black font-mono text-white tabular-nums">
                            ${w.amount.toFixed(2)} <span className="text-xs text-gray-400">{w.currency || 'USD'}</span>
                          </p>
                          <span className={`inline-block text-[10px] font-black uppercase px-2.5 py-0.5 rounded ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </div>
                      </div>

                      <div className="bg-[#090d14] border border-white/5 rounded-xl p-3 text-xs space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase ${
                            isRecommendedWithdrawMethod(w.method)
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-white/10 text-gray-200'
                          }`}>
                            {getWithdrawMethodLabel(w.method)}
                          </span>
                          <span className="font-mono text-white break-all">{w.details}</span>
                        </div>
                        {w.walletNickname && (
                          <p className="text-[11px] font-mono text-emerald-300">
                            Deriv Wallet Nickname: {w.walletNickname}
                          </p>
                        )}
                        {w.transactionId && (
                          <p className="text-[11px] font-mono text-blue-300 break-all">
                            TX / Reference ID: {w.transactionId}
                          </p>
                        )}
                        {(w.statusNote || w.rejectionReason) && (
                          <p className="text-[11px] text-amber-200/90">
                            Admin Note: {w.statusNote || w.rejectionReason}
                          </p>
                        )}
                      </div>

                      {!isFinalized && (
                        <>
                          {/* Status Buttons + Send to User's Deriv Wallet Button */}
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAction(null);
                                setWalletDrawer(
                                  isWalletOpen
                                    ? null
                                    : {
                                        id: w.id,
                                        toNickname: w.walletNickname || (w.method === 'deriv_wallet' ? w.details.split(' ')[0] : ''),
                                        currency: w.currency || 'USD',
                                        note: '',
                                      }
                                );
                              }}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-[11px] font-black uppercase flex items-center gap-1.5"
                            >
                              <Wallet className="w-3.5 h-3.5" />
                              <span>{isWalletOpen ? 'Close Wallet Send' : "Send to User's Deriv Wallet"}</span>
                            </button>

                            {normStatus === 'payment_sent' && w.transactionId && (
                              <button
                                type="button"
                                disabled={walletTransferBusy === `${w.id}:poll`}
                                onClick={() => void handleCheckWalletTransfer(w.id, w.transactionId)}
                                className="px-3.5 py-2 rounded-xl bg-blue-600/20 hover:bg-blue-600/30 border border-blue-500/40 text-blue-300 text-[11px] font-black uppercase flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {walletTransferBusy === `${w.id}:poll` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                                <span>Verify Deriv Transfer</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setWalletDrawer(null);
                                setEditingAction({
                                  id: w.id,
                                  targetStatus: 'payment_on_hold',
                                  note: w.statusNote || '',
                                  txId: w.transactionId || '',
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 border border-orange-500/30 text-orange-300 text-[11px] font-black uppercase"
                            >
                              Payment On Hold
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setWalletDrawer(null);
                                setEditingAction({
                                  id: w.id,
                                  targetStatus: 'payment_sent',
                                  note: w.statusNote || '',
                                  txId: w.transactionId || '',
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-blue-500/15 hover:bg-blue-500/25 border border-blue-500/30 text-blue-300 text-[11px] font-black uppercase"
                            >
                              Payment Sent
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setWalletDrawer(null);
                                setEditingAction({
                                  id: w.id,
                                  targetStatus: 'payment_successful',
                                  note: w.statusNote || '',
                                  txId: w.transactionId || '',
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-black uppercase"
                            >
                              Payment Successful
                            </button>

                            <button
                              type="button"
                              onClick={() => {
                                setWalletDrawer(null);
                                setEditingAction({
                                  id: w.id,
                                  targetStatus: 'payment_canceled',
                                  note: '',
                                  txId: '',
                                });
                              }}
                              className="px-3 py-2 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[11px] font-black uppercase"
                            >
                              Cancel &amp; Refund
                            </button>
                          </div>

                          {/* Direct Deriv Wallet Payout Drawer */}
                          {isWalletOpen && walletDrawer && (
                            <div className="bg-[#090d14] border border-emerald-500/30 rounded-xl p-3.5 space-y-3">
                              <p className="text-[11px] font-black uppercase text-emerald-300">
                                Direct Deriv Payment Agent Wallet Transfer (${w.amount.toFixed(2)})
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <input
                                  type="text"
                                  value={walletDrawer.toNickname}
                                  onChange={(e) => setWalletDrawer({ ...walletDrawer, toNickname: e.target.value })}
                                  placeholder="Recipient Deriv Wallet Nickname"
                                  className="sm:col-span-2 bg-[#111722] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none focus:border-emerald-500/60"
                                />
                                <select
                                  value={walletDrawer.currency}
                                  onChange={(e) => setWalletDrawer({ ...walletDrawer, currency: e.target.value })}
                                  className="bg-[#111722] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                                >
                                  {['USD', 'USDC', 'USDT', 'BTC', 'ETH', 'EUR', 'GBP'].map((cur) => (
                                    <option key={cur} value={cur}>{cur}</option>
                                  ))}
                                </select>
                              </div>
                              <input
                                type="text"
                                value={walletDrawer.note}
                                onChange={(e) => setWalletDrawer({ ...walletDrawer, note: e.target.value })}
                                placeholder="Optional payout note visible to user..."
                                className="w-full bg-[#111722] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                              />
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={!walletDrawer.toNickname.trim() || Boolean(walletTransferBusy)}
                                  onClick={() => void handleSendToDerivWallet(w.id, true)}
                                  className="px-4 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-bold text-white disabled:opacity-40 flex items-center gap-1.5"
                                >
                                  {walletTransferBusy === `${w.id}:dry` && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                  <span>Dry Run Check</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={!walletDrawer.toNickname.trim() || Boolean(walletTransferBusy)}
                                  onClick={() => void handleSendToDerivWallet(w.id, false)}
                                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-black uppercase text-white disabled:opacity-40 flex items-center gap-1.5"
                                >
                                  {walletTransferBusy === `${w.id}:live` && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                                  <span>Send {w.amount.toFixed(2)} {walletDrawer.currency} to Wallet</span>
                                </button>
                              </div>
                            </div>
                          )}

                          {/* Inline Status Note / Transaction Reference Confirmation */}
                          {isEditingThis && editingAction && (
                            <div className="bg-[#090d14] border border-white/10 rounded-xl p-3.5 space-y-2.5">
                              <p className="text-[11px] font-black uppercase text-white">
                                Update Status → {getWdStatusBadge(editingAction.targetStatus).label}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <input
                                  type="text"
                                  value={editingAction.note}
                                  onChange={(e) => setEditingAction({ ...editingAction, note: e.target.value })}
                                  placeholder={
                                    editingAction.targetStatus === 'payment_canceled'
                                      ? 'Reason for canceling & refunding balance...'
                                      : editingAction.targetStatus === 'payment_on_hold'
                                      ? 'Hold reason (e.g., pending KYC check)...'
                                      : 'Optional status note for user...'
                                  }
                                  className="bg-[#111722] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
                                />
                                {editingAction.targetStatus !== 'payment_canceled' && editingAction.targetStatus !== 'payment_on_hold' && (
                                  <input
                                    type="text"
                                    value={editingAction.txId}
                                    onChange={(e) => setEditingAction({ ...editingAction, txId: e.target.value })}
                                    placeholder="Transaction ID / UTR / Hash (optional)"
                                    className="bg-[#111722] border border-white/10 rounded-xl px-3 py-2 text-xs text-white font-mono outline-none"
                                  />
                                )}
                              </div>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingAction(null)}
                                  className="px-4 py-2 rounded-xl bg-white/5 text-xs font-bold text-gray-300"
                                >
                                  Dismiss
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleWithdrawalDecision(
                                      w.id,
                                      editingAction.targetStatus,
                                      editingAction.note,
                                      editingAction.txId
                                    )
                                  }
                                  className={`px-4 py-2 rounded-xl text-xs font-black uppercase text-white ${
                                    editingAction.targetStatus === 'payment_canceled'
                                      ? 'bg-red-600 hover:bg-red-500'
                                      : editingAction.targetStatus === 'payment_on_hold'
                                      ? 'bg-orange-600 hover:bg-orange-500'
                                      : editingAction.targetStatus === 'payment_sent'
                                      ? 'bg-blue-600 hover:bg-blue-500'
                                      : 'bg-emerald-600 hover:bg-emerald-500'
                                  }`}
                                >
                                  {editingAction.targetStatus === 'payment_canceled'
                                    ? 'Confirm Cancel & Refund'
                                    : `Confirm ${getWdStatusBadge(editingAction.targetStatus).label}`}
                                </button>
                              </div>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* TAB 3: EMAIL SUBSCRIBERS & BROADCASTS */}
        {activeTab === 'emails' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Compose Broadcast */}
            <form onSubmit={handleSendEmailBroadcast} className="bg-[#111722] border border-white/10 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                  <Mail className="w-4 h-4 text-red-500" />
                  Send Email Broadcast
                </h2>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                  smtpConfigured
                    ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                    : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                }`}>
                  {smtpConfigured ? 'SMTP Ready' : 'SMTP Env Optional'}
                </span>
              </div>

              {!smtpConfigured && (
                <p className="text-[11px] text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-xl p-3">
                  Add <code>SMTP_HOST</code>, <code>SMTP_PORT</code>, <code>SMTP_USER</code>, and <code>SMTP_PASS</code> in Hostinger <code>.env</code> to send live emails directly, or export subscribers to CSV for your mailer.
                </p>
              )}

              <div>
                <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  placeholder="Weekly market briefing & platform update"
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-red-500/60"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Message Body</label>
                <textarea
                  rows={5}
                  required
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Write your compliant opt-in email update..."
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-red-500/60"
                />
              </div>

              <div>
                <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">
                  Optional Single Test Recipient (leave empty to send to all {subscribers.filter(s => s.consentMarketing).length} opted-in subscribers)
                </label>
                <input
                  type="email"
                  value={testEmail}
                  onChange={(e) => setTestEmail(e.target.value)}
                  placeholder="test@yourdomain.com"
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white outline-none focus:border-red-500/60"
                />
              </div>

              <button
                type="submit"
                disabled={sendingEmail}
                className="w-full py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
              >
                {sendingEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>{sendingEmail ? 'Sending...' : 'Send Email Campaign'}</span>
              </button>

              {broadcasts.length > 0 && (
                <div className="pt-3 border-t border-white/10 space-y-2">
                  <p className="text-[10px] font-black uppercase text-gray-400">Recent Campaigns</p>
                  {broadcasts.slice(0, 5).map((b) => (
                    <div key={b.id} className="bg-[#090d14] border border-white/5 rounded-xl p-2.5 text-[11px] flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-bold text-white truncate">{b.subject}</p>
                        <p className="text-[10px] text-gray-400">
                          {b.sentCount}/{b.recipientCount} sent • {b.status}
                        </p>
                      </div>
                      <span className="text-[10px] text-gray-500 shrink-0">
                        {format(new Date(b.createdAt), 'MMM dd')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </form>

            {/* Collected Subscribers Table */}
            <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
              <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase text-white">Collected Email Subscribers</h2>
                <button
                  type="button"
                  onClick={handleExportSubscribersCsv}
                  disabled={subscribers.length === 0}
                  className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold flex items-center gap-1.5 disabled:opacity-40"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Export CSV</span>
                </button>
              </div>

              <div className="p-3 border-b border-white/5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-2.5" />
                  <input
                    type="text"
                    value={subSearch}
                    onChange={(e) => setSubSearch(e.target.value)}
                    placeholder="Search email, name, or Deriv ID..."
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white outline-none"
                  />
                </div>
              </div>

              <div className="flex-1 max-h-[460px] overflow-y-auto divide-y divide-white/5">
                {filteredSubs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-gray-400">
                    No subscribers collected yet. The opt-in popup prompts users after browsing the terminal.
                  </div>
                ) : (
                  filteredSubs.map((s) => (
                    <div key={s.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-white/[0.02]">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-white truncate">{s.email}</p>
                        <p className="text-[10px] text-gray-400 flex items-center gap-2 mt-0.5">
                          {s.name && <span>{s.name}</span>}
                          {s.userId && <span className="font-mono text-emerald-400">{s.userId}</span>}
                          <span>Opted in {format(new Date(s.consentAt), 'MMM dd')}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span title="Consent verified">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSubscriber(s.id)}
                          className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg hover:bg-white/5"
                          title="Remove subscriber"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: IN-TRADING-APP & SUBSCRIBER PUSH NOTIFICATIONS */}
        {activeTab === 'push' && (
          <div className="space-y-5">
            {/* Live Subscriber Reach KPIs */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-black uppercase text-gray-400">Push Subscribers</p>
                <p className="text-2xl font-black text-emerald-400 mt-1 tabular-nums">{pushCounts.pushSubscribers}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Opted in via Bell / Toast</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-black uppercase text-gray-400">Real Trader Push</p>
                <p className="text-2xl font-black text-amber-400 mt-1 tabular-nums">{pushCounts.realTraderPush}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Active Real Account subscribers</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-black uppercase text-gray-400">Email Subscribers</p>
                <p className="text-2xl font-black text-cyan-400 mt-1 tabular-nums">{pushCounts.emailSubscribers || subscribers.length}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Opted-in email alerts</p>
              </div>
              <div className="bg-[#111722] border border-white/10 rounded-2xl p-4">
                <p className="text-[10px] font-black uppercase text-gray-400">Published Alerts</p>
                <p className="text-2xl font-black text-white mt-1 tabular-nums">{notifications.length}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Live in trading chart bell</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <form onSubmit={handleSendPush} className="bg-[#111722] border border-white/10 rounded-2xl p-5 space-y-4">
                <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                  <Bell className="w-4 h-4 text-red-500" />
                  In-Trading-App &amp; Subscriber Push Notification
                </h2>
                <p className="text-xs text-gray-400 leading-relaxed">
                  Publishes directly to the <strong>Chart Toolbar Bell</strong>, header Notifications drawer, pops up a live <strong>In-App Push Toast</strong> over the trading chart, and fires browser push alerts for subscribed traders.
                </p>

                <div>
                  <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Notification Title</label>
                  <input
                    type="text"
                    required
                    maxLength={140}
                    value={pushTitle}
                    onChange={(e) => setPushTitle(e.target.value)}
                    placeholder="Volatility Market Alert / Deposit Bonus Live"
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-red-500/60"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Message</label>
                  <textarea
                    rows={4}
                    required
                    maxLength={800}
                    value={pushBody}
                    onChange={(e) => setPushBody(e.target.value)}
                    placeholder="New multi-currency wallets and instant Refer & Earn tracking are now live..."
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-red-500/60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Optional Action URL</label>
                    <input
                      type="text"
                      value={pushUrl}
                      onChange={(e) => setPushUrl(e.target.value)}
                      placeholder="https://... or /"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase text-gray-400 mb-1">Target Audience</label>
                    <select
                      value={pushSegment}
                      onChange={(e) => setPushSegment(e.target.value)}
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2 text-xs text-white outline-none"
                    >
                      <option value="all">All Active Trading App Users</option>
                      <option value="subscribers">Push &amp; Email Alert Subscribers Only</option>
                      <option value="real_traders">Real Account Traders Only</option>
                    </select>
                  </div>
                </div>

                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={alsoEmailSubscribers}
                    onChange={(e) => setAlsoEmailSubscribers(e.target.checked)}
                    className="mt-0.5 accent-red-600 rounded"
                  />
                  <span className="text-[11px] text-gray-300 leading-snug">
                    Also send this alert via <strong>Email (SMTP)</strong> to opted-in Email Subscribers ({subscribers.length})
                    {!smtpConfigured && <span className="text-amber-400"> — configure SMTP in .env for email delivery</span>}
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={sendingPush}
                  className="w-full py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-xl text-xs font-black uppercase tracking-wider flex items-center justify-center gap-2"
                >
                  {sendingPush ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{sendingPush ? 'Publishing Live...' : 'Send In-App & Push Notification'}</span>
                </button>
              </form>

              <div className="space-y-5">
                <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <h2 className="text-sm font-black uppercase text-white">Published In-App Notifications ({notifications.length})</h2>
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="flex-1 max-h-[290px] overflow-y-auto divide-y divide-white/5">
                    {notifications.length === 0 ? (
                      <div className="p-8 text-center text-xs text-gray-400">
                        No push notifications published yet.
                      </div>
                    ) : (
                      notifications.map((n) => (
                        <div key={n.id} className="p-4 flex items-start justify-between gap-3 hover:bg-white/[0.02]">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-bold text-white">{n.title}</span>
                              <span className="px-1.5 py-0.5 rounded bg-white/5 text-[9px] font-mono text-emerald-300 uppercase">
                                {n.targetSegment}
                              </span>
                            </div>
                            <p className="text-xs text-gray-300 leading-relaxed">{n.body}</p>
                            <p className="text-[10px] text-gray-500 font-mono">
                              {format(new Date(n.createdAt), 'MMM dd, yyyy HH:mm')} • by {n.sentBy}
                              {n.url && (
                                <span className="inline-flex items-center gap-1 ml-2 text-emerald-400">
                                  <ExternalLink className="w-3 h-3" /> {n.url}
                                </span>
                              )}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleDeleteNotification(n.id)}
                            className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg hover:bg-white/5 shrink-0"
                            title="Delete notification"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Registered Push Subscribers List */}
                <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <h2 className="text-sm font-black uppercase text-white">Push Alert Subscribers ({pushSubscribers.length})</h2>
                    <span className="text-[10px] font-mono text-emerald-400 uppercase">Live Opt-Ins</span>
                  </div>
                  <div className="max-h-[210px] overflow-y-auto divide-y divide-white/5">
                    {pushSubscribers.length === 0 ? (
                      <div className="p-6 text-center text-xs text-gray-400">
                        No push alert subscribers yet. Traders can tap <strong>Subscribe</strong> inside the Chart Bell or Header Bell.
                      </div>
                    ) : (
                      pushSubscribers.map((sub) => (
                        <div key={sub.id} className="p-3 flex items-center justify-between gap-2 text-xs hover:bg-white/[0.02]">
                          <div className="min-w-0">
                            <p className="font-mono font-bold text-white truncate">
                              {sub.userId || sub.clientToken}
                            </p>
                            <p className="text-[10px] text-gray-400 flex items-center gap-2 mt-0.5">
                              <span>{sub.isRealTrader ? 'Real Trader' : 'Demo / Guest'}</span>
                              <span>•</span>
                              <span>Browser: {sub.browserPermission}</span>
                            </p>
                          </div>
                          <span className="text-[10px] font-mono text-gray-500 shrink-0">
                            {format(new Date(sub.lastSeenAt), 'MMM dd, HH:mm')}
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: DERIV PARTNER API */}
        {activeTab === 'partners' && <PartnerVerificationPanel adminToken={adminToken} />}

        {/* TAB 6: CUSTOM KYC LINKS (POI & POA) */}
        {activeTab === 'kyc' && (
          <form onSubmit={handleSaveKycLinks} className="bg-[#111722] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-5 max-w-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  Custom Deriv KYC Verification Links
                </h2>
                <p className="text-xs text-gray-400 mt-1">
                  Configure the destination URLs opened when users tap <strong>Verify Identity (POI)</strong> or <strong>Verify Address (POA)</strong> in their Profile or KYC verification modal.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDefaultKycLinks}
                className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold uppercase text-gray-300 shrink-0"
              >
                Reset Defaults
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                    Verify Identity (POI) Link
                  </label>
                  {kycPoiUrlInput.startsWith('https://') && (
                    <a
                      href={kycPoiUrlInput}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] font-bold text-emerald-400 hover:underline flex items-center gap-1"
                    >
                      <span>Test Link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <input
                  type="url"
                  required
                  value={kycPoiUrlInput}
                  onChange={(e) => setKycPoiUrlInput(e.target.value)}
                  placeholder="https://home.deriv.com/dashboard/profile/kyc/poi"
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-red-500/60"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                    Verify Address (POA) Link
                  </label>
                  {kycPoaUrlInput.startsWith('https://') && (
                    <a
                      href={kycPoaUrlInput}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] font-bold text-emerald-400 hover:underline flex items-center gap-1"
                    >
                      <span>Test Link</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
                <input
                  type="url"
                  required
                  value={kycPoaUrlInput}
                  onChange={(e) => setKycPoaUrlInput(e.target.value)}
                  placeholder="https://home.deriv.com/dashboard/profile/kyc/poa"
                  className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-red-500/60"
                />
              </div>
            </div>

            {kycLinksUpdatedInfo.updatedAt && (
              <p className="text-[11px] text-gray-500 font-mono">
                Last saved {format(new Date(kycLinksUpdatedInfo.updatedAt), 'MMM dd, yyyy HH:mm')}
                {kycLinksUpdatedInfo.updatedBy ? ` by ${kycLinksUpdatedInfo.updatedBy}` : ''}
              </p>
            )}

            <button
              type="submit"
              disabled={savingKycLinks}
              className="px-6 py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-xl text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2"
            >
              {savingKycLinks ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>{savingKycLinks ? 'Saving KYC Links...' : 'Save KYC Verification Links'}</span>
            </button>
          </form>
        )}

        {/* TAB 7: CASHIER & WITHDRAWAL REDIRECT URLS */}
        {activeTab === 'cashier' && (
          <form onSubmit={handleSaveCashierLinks} className="bg-[#111722] border border-white/10 rounded-2xl p-5 sm:p-6 space-y-6 max-w-3xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                  <ExternalLink className="w-4 h-4 text-emerald-400" />
                  Cashier Deposit &amp; Withdrawal Redirect URLs
                </h2>
                <p className="text-xs text-gray-400 mt-1">
                  Customize the exact destination URLs opened when users click Deposit USD, P2P, Deposit Crypto, Withdraw USD, P2P Cash Out, or Withdraw Crypto in the Cashier.
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDefaultCashierLinks}
                className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold uppercase text-gray-300 shrink-0"
              >
                Reset Defaults
              </button>
            </div>

            {/* Deposit Redirect URLs */}
            <div className="bg-[#090d14] border border-emerald-500/20 rounded-2xl p-4 space-y-4">
              <p className="text-[11px] font-black uppercase tracking-wider text-emerald-400">
                Deposit Redirect URLs
              </p>

              {[
                {
                  label: 'Deposit USD URL',
                  value: cashierDepositUsdInput,
                  onChange: setCashierDepositUsdInput,
                  placeholder: DEFAULT_CASHIER_LINKS.depositUsdUrl,
                },
                {
                  label: 'P2P Exchange (Deposit / Buy) URL',
                  value: cashierDepositP2pInput,
                  onChange: setCashierDepositP2pInput,
                  placeholder: DEFAULT_CASHIER_LINKS.depositP2pUrl,
                },
                {
                  label: 'Deposit Crypto URL',
                  value: cashierDepositCryptoInput,
                  onChange: setCashierDepositCryptoInput,
                  placeholder: DEFAULT_CASHIER_LINKS.depositCryptoUrl,
                },
              ].map((field) => (
                <div key={field.label}>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                      {field.label}
                    </label>
                    {field.value.startsWith('https://') && (
                      <a
                        href={field.value}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] font-bold text-emerald-400 hover:underline flex items-center gap-1"
                      >
                        <span>Test Link</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <input
                    type="url"
                    required
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                    placeholder={field.placeholder}
                    className="w-full bg-[#111722] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-emerald-500/60"
                  />
                </div>
              ))}
            </div>

            {/* Withdrawal Redirect URLs */}
            <div className="bg-[#090d14] border border-rose-500/20 rounded-2xl p-4 space-y-4">
              <p className="text-[11px] font-black uppercase tracking-wider text-rose-400">
                Withdrawal Redirect URLs
              </p>

              {[
                {
                  label: 'Withdraw USD URL',
                  value: cashierWithdrawUsdInput,
                  onChange: setCashierWithdrawUsdInput,
                  placeholder: DEFAULT_CASHIER_LINKS.withdrawUsdUrl,
                },
                {
                  label: 'P2P Cash Out (Withdraw / Sell) URL',
                  value: cashierWithdrawP2pInput,
                  onChange: setCashierWithdrawP2pInput,
                  placeholder: DEFAULT_CASHIER_LINKS.withdrawP2pUrl,
                },
                {
                  label: 'Withdraw Crypto URL',
                  value: cashierWithdrawCryptoInput,
                  onChange: setCashierWithdrawCryptoInput,
                  placeholder: DEFAULT_CASHIER_LINKS.withdrawCryptoUrl,
                },
              ].map((field) => (
                <div key={field.label}>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                      {field.label}
                    </label>
                    {field.value.startsWith('https://') && (
                      <a
                        href={field.value}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[10px] font-bold text-rose-400 hover:underline flex items-center gap-1"
                      >
                        <span>Test Link</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <input
                    type="url"
                    required
                    value={field.value}
                    onChange={(e) => field.onChange(e.target.value)}
                    placeholder={field.placeholder}
                    className="w-full bg-[#111722] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white font-mono outline-none focus:border-rose-500/60"
                  />
                </div>
              ))}
            </div>

            {cashierLinksUpdatedInfo.updatedAt && (
              <p className="text-[11px] text-gray-500 font-mono">
                Last saved {format(new Date(cashierLinksUpdatedInfo.updatedAt), 'MMM dd, yyyy HH:mm')}
                {cashierLinksUpdatedInfo.updatedBy ? ` by ${cashierLinksUpdatedInfo.updatedBy}` : ''}
              </p>
            )}

            <button
              type="submit"
              disabled={savingCashierLinks}
              className="px-6 py-3 bg-red-600 hover:bg-red-500 disabled:opacity-60 rounded-xl text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2"
            >
              {savingCashierLinks ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              <span>{savingCashierLinks ? 'Saving Cashier URLs...' : 'Save Cashier & Withdrawal URLs'}</span>
            </button>
          </form>
        )}

        {/* TAB: TELEGRAM BOT & MINI APP CONFIGURATION, WELCOME EDITOR & OFFERS */}
        {activeTab === 'telegram' && (
          <div className="space-y-6">
            {/* Bot & Mini App Configuration Overview */}
            <div className="bg-[#111722] border border-sky-500/25 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-black uppercase text-white flex items-center gap-2">
                    <Bot className="w-4 h-4 text-sky-400" />
                    Telegram Mini App &amp; Bot Configuration
                  </h2>
                  <p className="text-xs text-gray-400 mt-1">
                    Manage <span className="font-mono text-sky-300">@{tgConfig?.botInfo?.botUsername || 'bynextraderbot'}</span>, Mini App menu button, /start welcome flow, and live offer broadcasts.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleSyncTelegramMenu()}
                    disabled={syncingTgMenu}
                    className="px-3.5 py-2 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs font-bold text-sky-300 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {syncingTgMenu ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    <span>{syncingTgMenu ? 'Syncing Bot...' : 'Verify Bot & Sync Menu Button'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSetupTelegramWebhook()}
                    disabled={settingUpTgWebhook}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-xs font-bold text-emerald-300 flex items-center gap-1.5 disabled:opacity-60"
                  >
                    {settingUpTgWebhook ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Link2 className="w-3.5 h-3.5" />}
                    <span>{settingUpTgWebhook ? 'Registering Webhook...' : 'Set Hostinger Webhook'}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-[#090d14] border border-white/10 rounded-xl p-3">
                  <p className="text-[10px] font-bold uppercase text-gray-400">Bot Status</p>
                  <p className={`text-sm font-black mt-1 ${tgConfig?.botInfo?.botTokenConfigured ? 'text-emerald-400' : 'text-red-400'}`}>
                    {tgConfig?.botInfo?.botTokenConfigured ? `Online (${tgConfig.botInfo.mode})` : 'Token Missing'}
                  </p>
                </div>
                <div className="bg-[#090d14] border border-white/10 rounded-xl p-3">
                  <p className="text-[10px] font-bold uppercase text-gray-400">Active Bot Users (/start)</p>
                  <p className="text-lg font-black text-white mt-1 tabular-nums">
                    {tgConfig?.stats?.activeReceivers ?? 0}
                    {(tgConfig?.stats?.totalTrackedUsers ?? 0) > (tgConfig?.stats?.startedBotUsers ?? 0) && (
                      <span className="ml-1.5 text-[11px] font-mono font-normal text-amber-300">
                        ({tgConfig?.stats?.totalTrackedUsers} total)
                      </span>
                    )}
                  </p>
                </div>
                <div className="bg-[#090d14] border border-white/10 rounded-xl p-3">
                  <p className="text-[10px] font-bold uppercase text-gray-400">Referred via Bot</p>
                  <p className="text-lg font-black text-sky-400 mt-1 tabular-nums">{tgConfig?.stats?.referredBotUsers ?? 0}</p>
                </div>
                <div className="bg-[#090d14] border border-white/10 rounded-xl p-3">
                  <p className="text-[10px] font-bold uppercase text-gray-400">Auto Queue (Pending / Sent)</p>
                  <p className="text-lg font-black text-amber-400 mt-1 tabular-nums">
                    {tgConfig?.stats?.scheduledPending ?? 0} / {tgConfig?.stats?.scheduledSent ?? 0}
                  </p>
                </div>
              </div>

              {tgConfig?.webhookDiagnostics && (
                <div
                  className={`rounded-xl border p-3 text-[11px] flex flex-wrap items-center justify-between gap-2 ${
                    tgConfig.webhookDiagnostics.lastError
                      ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                      : 'bg-[#090d14] border-white/10 text-gray-300'
                  }`}
                >
                  <div className="space-y-0.5">
                    <p className="font-bold">
                      Webhook Diagnostics: <span className="font-mono text-white">{tgConfig.webhookDiagnostics.totalHits}</span> hit(s)
                      {tgConfig.webhookDiagnostics.lastReceivedAt
                        ? ` · Last hit ${format(new Date(tgConfig.webhookDiagnostics.lastReceivedAt), 'MMM dd, HH:mm:ss')}`
                        : ' · No /start webhook received yet since server restart'}
                    </p>
                    {tgConfig.webhookDiagnostics.lastEventSummary && (
                      <p className="text-[10px] font-mono text-gray-400">
                        Last event: {tgConfig.webhookDiagnostics.lastEventSummary} ({tgConfig.webhookDiagnostics.lastStatus || 'ok'})
                      </p>
                    )}
                    {tgConfig.webhookDiagnostics.lastError && (
                      <p className="text-[10px] font-bold text-amber-300">
                        Issue: {tgConfig.webhookDiagnostics.lastError}
                      </p>
                    )}
                    {tgConfig.webhookDiagnostics.totalHits === 0 && (tgConfig?.stats?.activeReceivers ?? 0) === 0 && (
                      <p className="text-[10px] text-gray-400">
                        Ensure <span className="font-mono text-gray-200">tgcloud/handlers/message.js</span> forwards to{' '}
                        <span className="font-mono text-gray-200">/api/telegram/webhook</span> (with matching{' '}
                        <span className="font-mono text-gray-200">TELEGRAM_WEBHOOK_SECRET</span>), or click{' '}
                        <span className="font-semibold text-emerald-300">Set Hostinger Webhook</span> above, then tap{' '}
                        <span className="font-mono text-white">/start</span> on your bot.
                      </p>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                {[
                  {
                    label: 'Mini App Hosting URL',
                    value: `${tgConfig?.botInfo?.publicAppUrl || 'https://app9065036747.tgcloud.ai'}/`,
                  },
                  {
                    label: 'Telegram Bot Link (t.me)',
                    value: `https://t.me/${tgConfig?.botInfo?.botUsername || 'bynextraderbot'}`,
                  },
                  {
                    label: 'Telegram Bot Link (telegram.me)',
                    value: `https://telegram.me/${tgConfig?.botInfo?.botUsername || 'bynextraderbot'}`,
                  },
                ].map((item) => (
                  <div key={item.label} className="bg-[#090d14] border border-white/10 rounded-xl p-3 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase text-gray-500">{item.label}</p>
                      <p className="font-mono text-gray-200 truncate mt-0.5">{item.value}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard.writeText(item.value);
                        setNotice({ type: 'ok', text: `Copied ${item.value}` });
                      }}
                      className="p-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 shrink-0"
                      title={`Copy ${item.label}`}
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="bg-[#090d14] border border-white/10 rounded-xl p-3.5 text-[11px] text-gray-300 space-y-1">
                <p className="font-black uppercase text-[10px] text-sky-400">BotFather Mini App Checklist</p>
                <p>1. Open <span className="font-mono text-white">@BotFather</span> &rarr; <span className="font-mono text-sky-300">/setdomain</span> &rarr; select <span className="font-mono text-white">@{tgConfig?.botInfo?.botUsername || 'bynextraderbot'}</span> &rarr; set <span className="font-mono text-emerald-300">app9065036747.tgcloud.ai</span></p>
                <p>2. Run <span className="font-mono text-sky-300">/newapp</span> (or <span className="font-mono text-sky-300">/editapp</span>) with Web App URL <span className="font-mono text-emerald-300">https://app9065036747.tgcloud.ai/</span> and short name <span className="font-mono text-white">app</span> (enables <span className="font-mono text-gray-200">t.me/.../app</span> &amp; <span className="font-mono text-gray-200">telegram.me/.../app</span> referral links).</p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Editable /start Welcome Message */}
              <form onSubmit={handleSaveTelegramWelcome} className="bg-[#111722] border border-white/10 rounded-2xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-black uppercase text-white flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-emerald-400" />
                      Editable /start Welcome Message
                    </h3>
                    <p className="text-xs text-gray-400 mt-1">
                      Shown automatically whenever a user opens your bot and clicks Start.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleResetDefaultTelegramWelcome}
                    className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-gray-300"
                  >
                    Reset Default
                  </button>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                      Welcome Message Text
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {['{first_name}', '{username}', '{referrer}', '{bot}'].map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => setTgWelcomeMessage((prev) => `${prev}${prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : ''}${token}`)}
                          className="px-2 py-0.5 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[10px] font-mono text-sky-300"
                        >
                          +{token}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    required
                    rows={6}
                    value={tgWelcomeMessage}
                    onChange={(e) => setTgWelcomeMessage(e.target.value)}
                    placeholder="Welcome {first_name} to Bynex Trader!..."
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white leading-relaxed outline-none focus:border-emerald-500/60"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    If the user arrived via a referral link and <span className="font-mono text-gray-300">{'{referrer}'}</span> is not in your text, the bot automatically appends their referrer note.
                  </p>
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                    Mini App Launch Button Text
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={64}
                    value={tgWelcomeButtonText}
                    onChange={(e) => setTgWelcomeButtonText(e.target.value)}
                    placeholder="🚀 Open Bynex Trader"
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                  />
                </div>

                <div className="bg-[#090d14] border border-white/10 rounded-xl p-3 space-y-1.5">
                  <p className="text-[10px] font-black uppercase text-gray-500">Live Telegram Reply Preview</p>
                  <p className="text-xs text-gray-200 whitespace-pre-wrap leading-relaxed">
                    {(tgWelcomeMessage || '')
                      .replace(/\{first_name\}|\{name\}/gi, 'Alex')
                      .replace(/\{username\}/gi, '@alextrader')
                      .replace(/\{bot\}/gi, `@${tgConfig?.botInfo?.botUsername || 'bynextraderbot'}`)
                      .replace(/\{referrer\}/gi, 'CR123456')}
                  </p>
                  <div className="pt-1 flex flex-col gap-1">
                    <span className="inline-flex items-center justify-center px-3 py-1.5 rounded-lg bg-sky-500/20 border border-sky-500/30 text-[11px] font-bold text-sky-300">
                      {tgWelcomeButtonText || '🚀 Open Bynex Trader'}
                    </span>
                  </div>
                </div>

                {tgWelcomeUpdatedInfo.updatedAt && (
                  <p className="text-[10px] font-mono text-gray-500">
                    Saved {format(new Date(tgWelcomeUpdatedInfo.updatedAt), 'MMM dd, yyyy HH:mm')}
                    {tgWelcomeUpdatedInfo.updatedBy ? ` by ${tgWelcomeUpdatedInfo.updatedBy}` : ''}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingTgWelcome}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2"
                >
                  {savingTgWelcome ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>{savingTgWelcome ? 'Saving Welcome Message...' : 'Save Bot Welcome Message'}</span>
                </button>
              </form>

              {/* Send Telegram Notification / Custom Offer */}
              <form onSubmit={handleSendTelegramBroadcast} className="bg-[#111722] border border-white/10 rounded-2xl p-5 space-y-4">
                <div>
                  <h3 className="text-sm font-black uppercase text-white flex items-center gap-2">
                    <Gift className="w-4 h-4 text-amber-400" />
                    Send Bot Notification &amp; Custom Offer
                  </h3>
                  <p className="text-xs text-gray-400 mt-1">
                    Send direct messages, market alerts, or promotional offers straight to users&apos; Telegram chats via <span className="font-mono text-sky-300">@{tgConfig?.botInfo?.botUsername || 'bynextraderbot'}</span>.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Audience Segment
                    </label>
                    <select
                      value={tgMsgSegment}
                      onChange={(e) => setTgMsgSegment(e.target.value as 'all' | 'all_tracked' | 'referred' | 'direct' | 'specific')}
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500/60"
                    >
                      <option value="all">Started Bot Users (/start) ({tgConfig?.stats?.activeReceivers ?? 0})</option>
                      <option value="all_tracked">All Tracked (Bot + Mini App) ({tgConfig?.stats?.totalTrackedUsers ?? 0})</option>
                      <option value="referred">Referred Users Only ({tgConfig?.stats?.referredBotUsers ?? 0})</option>
                      <option value="direct">Direct (Non-Referred) Users</option>
                      <option value="specific">Specific Chat ID or @username</option>
                    </select>
                  </div>

                  {tgMsgSegment === 'specific' ? (
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Telegram Chat ID or @username
                      </label>
                      <input
                        type="text"
                        required
                        value={tgMsgTargetUser}
                        onChange={(e) => setTgMsgTargetUser(e.target.value)}
                        placeholder="@username or 123456789"
                        className="w-full bg-[#090d14] border border-amber-500/40 rounded-xl px-3 py-2.5 text-xs font-mono text-white outline-none focus:border-amber-400"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Header / Alert Title (Optional)
                      </label>
                      <input
                        type="text"
                        value={tgMsgTitle}
                        onChange={(e) => setTgMsgTitle(e.target.value)}
                        placeholder="🔥 Weekend Trading Offer"
                        className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500/60"
                      />
                    </div>
                  )}
                </div>

                {tgMsgSegment === 'specific' && (
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Header / Alert Title (Optional)
                    </label>
                    <input
                      type="text"
                      value={tgMsgTitle}
                      onChange={(e) => setTgMsgTitle(e.target.value)}
                      placeholder="🔥 Exclusive Partner Offer"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500/60"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                    Custom Message *
                  </label>
                  <textarea
                    required
                    rows={4}
                    value={tgMsgBody}
                    onChange={(e) => setTgMsgBody(e.target.value)}
                    placeholder="Hi {first_name}! Trade Volatility 100 Index today with zero platform markup and instant BEP20 partner payouts."
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white leading-relaxed outline-none focus:border-amber-500/60"
                  />
                  <p className="text-[10px] text-gray-500 mt-1">
                    Supports <span className="font-mono text-gray-300">{'{first_name}'}</span>, <span className="font-mono text-gray-300">{'{username}'}</span>, and <span className="font-mono text-gray-300">{'{referrer}'}</span> placeholders.
                  </p>
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                    Special Offer / Promo Line (Optional)
                  </label>
                  <input
                    type="text"
                    value={tgMsgOffer}
                    onChange={(e) => setTgMsgOffer(e.target.value)}
                    placeholder="Invite friends via your t.me link & earn 2% on every trade!"
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-amber-500/60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Button Label
                    </label>
                    <input
                      type="text"
                      value={tgMsgCtaText}
                      onChange={(e) => setTgMsgCtaText(e.target.value)}
                      placeholder="🚀 Open Bynex Trader"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-amber-500/60"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Button Destination URL (https://)
                    </label>
                    <input
                      type="url"
                      value={tgMsgCtaUrl}
                      onChange={(e) => setTgMsgCtaUrl(e.target.value)}
                      placeholder="https://app9065036747.tgcloud.ai/"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs font-mono text-white outline-none focus:border-amber-500/60"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={sendingTgBroadcast}
                  className="w-full py-3 px-4 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-60 text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2"
                >
                  {sendingTgBroadcast ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{sendingTgBroadcast ? 'Sending via Telegram Bot...' : 'Send Telegram Notification / Offer'}</span>
                </button>
              </form>
            </div>

            {/* Automatic Scheduled Follow-Up Message for New /start Users */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <form onSubmit={handleSaveAutoFollowup} className="bg-[#111722] border border-emerald-500/25 rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-black uppercase text-white flex items-center gap-2">
                      <Clock className="w-4 h-4 text-emerald-400" />
                      Auto Message for New /start Users
                    </h3>
                    <p className="text-xs text-gray-400 mt-1">
                      Automatically schedule &amp; send a message to new users after they tap /start (either after a delay or at a specific daily time).
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none px-3 py-1.5 rounded-xl bg-[#090d14] border border-white/10">
                    <input
                      type="checkbox"
                      checked={autoFollowEnabled}
                      onChange={(e) => setAutoFollowEnabled(e.target.checked)}
                      className="w-4 h-4 accent-emerald-500 rounded"
                    />
                    <span className={`text-xs font-black uppercase ${autoFollowEnabled ? 'text-emerald-400' : 'text-gray-400'}`}>
                      {autoFollowEnabled ? 'Active' : 'Paused'}
                    </span>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Who Receives It
                    </label>
                    <select
                      value={autoFollowTriggerMode}
                      onChange={(e) => setAutoFollowTriggerMode(e.target.value as 'new_users_only' | 'every_start')}
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                    >
                      <option value="new_users_only">New Users Only (First /start)</option>
                      <option value="every_start">Every /start Click</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Delivery Timing Mode
                    </label>
                    <select
                      value={autoFollowScheduleMode}
                      onChange={(e) => setAutoFollowScheduleMode(e.target.value as 'delay' | 'time_of_day')}
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                    >
                      <option value="delay">After Delay from /start</option>
                      <option value="time_of_day">At Specific Time of Day</option>
                    </select>
                  </div>
                </div>

                {autoFollowScheduleMode === 'delay' ? (
                  <div className="grid grid-cols-2 gap-3 bg-[#090d14] border border-white/10 rounded-xl p-3">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Wait Duration
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={365}
                        required
                        value={autoFollowDelayValue}
                        onChange={(e) => setAutoFollowDelayValue(e.target.value)}
                        className="w-full bg-[#111722] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Unit
                      </label>
                      <select
                        value={autoFollowDelayUnit}
                        onChange={(e) => setAutoFollowDelayUnit(e.target.value as 'seconds' | 'minutes' | 'hours' | 'days')}
                        className="w-full bg-[#111722] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500/60"
                      >
                        <option value="seconds">Seconds</option>
                        <option value="minutes">Minutes</option>
                        <option value="hours">Hours</option>
                        <option value="days">Days</option>
                      </select>
                    </div>
                    <p className="col-span-2 text-[10px] text-gray-400">
                      Set to <span className="font-mono text-white">0 Seconds</span> to send immediately after the welcome message, or e.g. <span className="font-mono text-white">15 Minutes</span> / <span className="font-mono text-white">2 Hours</span> later.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#090d14] border border-white/10 rounded-xl p-3">
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Send At Specific Time (24h)
                      </label>
                      <input
                        type="time"
                        required
                        value={autoFollowSendAtTime}
                        onChange={(e) => setAutoFollowSendAtTime(e.target.value)}
                        className="w-full bg-[#111722] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white outline-none focus:border-emerald-500/60"
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                        Timezone
                      </label>
                      <select
                        value={String(autoFollowTimezoneOffset)}
                        onChange={(e) => setAutoFollowTimezoneOffset(Number(e.target.value))}
                        className="w-full bg-[#111722] border border-white/10 rounded-lg px-3 py-2 text-xs text-white outline-none focus:border-emerald-500/60"
                      >
                        <option value="330">IST (UTC+05:30 - India)</option>
                        <option value="0">UTC (UTC+00:00)</option>
                        <option value="60">WAT / CET (UTC+01:00)</option>
                        <option value="120">SAST / CAT (UTC+02:00)</option>
                        <option value="180">EAT (UTC+03:00)</option>
                        <option value="240">GST (UTC+04:00 - Dubai)</option>
                        <option value="480">SGT / MYT (UTC+08:00)</option>
                        <option value="-300">EST (UTC-05:00)</option>
                        <option value="-480">PST (UTC-08:00)</option>
                      </select>
                    </div>
                    <p className="sm:col-span-2 text-[10px] text-gray-400">
                      Users who tap /start before <span className="font-mono text-white">{autoFollowSendAtTime}</span> receive it today at that exact time; users who join after receive it tomorrow at <span className="font-mono text-white">{autoFollowSendAtTime}</span>.
                    </p>
                  </div>
                )}

                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                    Message Title (Optional)
                  </label>
                  <input
                    type="text"
                    value={autoFollowTitle}
                    onChange={(e) => setAutoFollowTitle(e.target.value)}
                    placeholder="🚀 Start Trading & Earning 2% Commission"
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                  />
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400">
                      Automatic Message Body *
                    </label>
                    <div className="flex flex-wrap gap-1">
                      {['{first_name}', '{username}', '{referrer}', '{bot}'].map((token) => (
                        <button
                          key={token}
                          type="button"
                          onClick={() => setAutoFollowMessage((prev) => `${prev}${prev && !prev.endsWith(' ') && !prev.endsWith('\n') ? ' ' : ''}${token}`)}
                          className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-[10px] font-mono text-emerald-300"
                        >
                          +{token}
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    required
                    rows={4}
                    value={autoFollowMessage}
                    onChange={(e) => setAutoFollowMessage(e.target.value)}
                    placeholder="Create account now and copy your referral link and share with your friend and earn 2% commission now."
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white leading-relaxed outline-none focus:border-emerald-500/60"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                    Special Offer / Promo Line (Optional)
                  </label>
                  <input
                    type="text"
                    value={autoFollowOffer}
                    onChange={(e) => setAutoFollowOffer(e.target.value)}
                    placeholder="Copy your referral link inside the app & invite friends today!"
                    className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3.5 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Button Label
                    </label>
                    <input
                      type="text"
                      value={autoFollowCtaText}
                      onChange={(e) => setAutoFollowCtaText(e.target.value)}
                      placeholder="🚀 Create Account Now"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white outline-none focus:border-emerald-500/60"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-black uppercase tracking-wider text-gray-400 mb-1.5">
                      Button URL (https://)
                    </label>
                    <input
                      type="url"
                      value={autoFollowCtaUrl}
                      onChange={(e) => setAutoFollowCtaUrl(e.target.value)}
                      placeholder="https://app9065036747.tgcloud.ai/"
                      className="w-full bg-[#090d14] border border-white/10 rounded-xl px-3 py-2.5 text-xs font-mono text-white outline-none focus:border-emerald-500/60"
                    />
                  </div>
                </div>

                {autoFollowUpdatedInfo.updatedAt && (
                  <p className="text-[10px] font-mono text-gray-500">
                    Saved {format(new Date(autoFollowUpdatedInfo.updatedAt), 'MMM dd, yyyy HH:mm')}
                    {autoFollowUpdatedInfo.updatedBy ? ` by ${autoFollowUpdatedInfo.updatedBy}` : ''}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingAutoFollow}
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2"
                >
                  {savingAutoFollow ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  <span>{savingAutoFollow ? 'Saving Auto Follow-Up...' : 'Save Auto Follow-Up Rule'}</span>
                </button>
              </form>

              {/* Scheduled Auto Follow-Up Queue */}
              <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden flex flex-col">
                <div className="p-4 border-b border-white/10 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-black uppercase text-white">
                      Scheduled Auto Follow-Up Queue ({tgConfig?.scheduledMessages?.length ?? 0})
                    </h3>
                    <p className="text-[11px] text-gray-400">
                      New /start users queued for automatic delivery (checked every 10 seconds).
                    </p>
                  </div>
                </div>
                <div className="flex-1 max-h-[520px] overflow-y-auto divide-y divide-white/5">
                  {(tgConfig?.scheduledMessages || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-500">
                      No scheduled auto messages queued yet. Enable the Auto Message rule on the left and tap /start on your bot to test!
                    </div>
                  ) : (
                    (tgConfig?.scheduledMessages || []).map((item) => (
                      <div key={item.id} className="p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0 flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-white truncate">
                              {item.tgFirstName || 'Telegram User'}
                            </span>
                            {item.tgUsername && (
                              <span className="font-mono text-[11px] text-sky-400">@{item.tgUsername}</span>
                            )}
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase ${
                                item.status === 'sent'
                                  ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                                  : item.status === 'pending'
                                  ? 'bg-amber-500/15 border border-amber-500/30 text-amber-300'
                                  : item.status === 'cancelled'
                                  ? 'bg-white/10 text-gray-400'
                                  : 'bg-red-500/15 border border-red-500/30 text-red-300'
                              }`}
                            >
                              {item.status}
                            </span>
                            {item.status === 'pending' && (
                              <button
                                type="button"
                                disabled={cancellingScheduledId === item.id}
                                onClick={() => void handleCancelScheduledMessage(item.id)}
                                className="px-2 py-0.5 rounded bg-red-600/20 hover:bg-red-600/30 border border-red-500/30 text-[10px] font-bold text-red-300"
                              >
                                {cancellingScheduledId === item.id ? '...' : 'Cancel'}
                              </button>
                            )}
                          </div>
                        </div>
                        <p className="text-[11px] text-gray-300 line-clamp-2">{item.message}</p>
                        {item.lastError && (
                          <p className="text-[10px] text-red-300 font-mono">Error: {item.lastError}</p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-gray-500">
                          <span>Scheduled: {format(new Date(item.scheduledFor), 'MMM dd, HH:mm:ss')}</span>
                          {item.sentAt && (
                            <span className="text-emerald-400">Sent: {format(new Date(item.sentAt), 'MMM dd, HH:mm:ss')}</span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Tracked Telegram Bot Users & Sent Broadcast History */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-black uppercase text-white">
                      Telegram Bot Users ({tgConfig?.users?.length ?? 0})
                    </h3>
                    <p className="text-[11px] text-gray-400">
                      Users who pressed /start on your bot or opened the Mini App.
                    </p>
                  </div>
                  <div className="relative w-full sm:w-48">
                    <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={tgUserSearch}
                      onChange={(e) => setTgUserSearch(e.target.value)}
                      placeholder="Filter name / @user / ref..."
                      className="w-full bg-[#090d14] border border-white/10 rounded-lg pl-8 pr-3 py-1.5 text-[11px] text-white outline-none focus:border-sky-500"
                    />
                  </div>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
                  {(() => {
                    const q = tgUserSearch.trim().toLowerCase();
                    const list = (tgConfig?.users || []).filter((u) => {
                      if (!q) return true;
                      return (
                        u.tgUserId.toLowerCase().includes(q) ||
                        (u.tgUsername || '').toLowerCase().includes(q) ||
                        (u.tgFirstName || '').toLowerCase().includes(q) ||
                        (u.referrerId || '').toLowerCase().includes(q)
                      );
                    });
                    if (list.length === 0) {
                      return (
                        <div className="p-6 text-center text-xs text-gray-500">
                          No Telegram bot users tracked yet. Once a user taps /start on @{tgConfig?.botInfo?.botUsername || 'bynextraderbot'}, they appear here immediately.
                        </div>
                      );
                    }
                    return list.map((u) => (
                      <div key={u.tgUserId} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-white truncate">
                              {u.tgFirstName || 'Telegram User'}
                            </span>
                            {u.tgUsername && (
                              <span className="font-mono text-[11px] text-sky-400">@{u.tgUsername}</span>
                            )}
                            {u.referrerId && (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300">
                                Ref: {u.referrerId}
                              </span>
                            )}
                            {u.hasStartedBot ? (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px] text-sky-300">
                                Started Bot
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-[10px] text-amber-300">
                                Mini App Only
                              </span>
                            )}
                            {u.isBlocked && (
                              <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-[10px] text-red-300">
                                Blocked
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] font-mono text-gray-500 mt-0.5">
                            Chat ID: {u.chatId} &middot; Seen {format(new Date(u.lastSeenAt), 'MMM dd, HH:mm')}
                          </p>
                        </div>
                        {!u.isBlocked && (
                          <button
                            type="button"
                            onClick={() => {
                              setTgMsgSegment('specific');
                              setTgMsgTargetUser(u.tgUsername ? `@${u.tgUsername}` : u.chatId);
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-bold text-gray-200 shrink-0"
                          >
                            Message
                          </button>
                        )}
                      </div>
                    ));
                  })()}
                </div>
              </div>

              <div className="bg-[#111722] border border-white/10 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-white/10">
                  <h3 className="text-xs font-black uppercase text-white">
                    Recent Telegram Notifications &amp; Offers ({tgConfig?.broadcasts?.length ?? 0})
                  </h3>
                  <p className="text-[11px] text-gray-400">
                    Delivery log for bot broadcasts and individual user offers.
                  </p>
                </div>
                <div className="max-h-80 overflow-y-auto divide-y divide-white/5">
                  {(tgConfig?.broadcasts || []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-gray-500">
                      No Telegram notifications sent yet.
                    </div>
                  ) : (
                    (tgConfig?.broadcasts || []).map((b) => (
                      <div key={b.id} className="p-3.5 space-y-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white truncate">{b.title}</span>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 font-mono text-[10px] text-emerald-300 shrink-0">
                            {b.sentCount}/{b.totalTargeted} sent
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-300 line-clamp-2">{b.message}</p>
                        {b.offerText && (
                          <p className="text-[10px] text-amber-300">🎁 {b.offerText}</p>
                        )}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-gray-500">
                          <span>
                            Audience: {b.targetSegment}
                            {b.targetUser ? ` (${b.targetUser})` : ''}
                            {b.failedCount > 0 ? ` · ${b.failedCount} failed` : ''}
                          </span>
                          <span>{format(new Date(b.createdAt), 'MMM dd, HH:mm')}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminTraderPanel;

import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from 'react';
import { DERIV_WS_URL, getCurrencyConfig } from '../constants';
import { DerivAccount, Market, Proposal, TradeHistory, TradeType, Timeframe, StatementTransaction, SymbolContractCapabilities, canSellContract } from '../types';
import { parseContractsForResponse } from '../services/contractCapabilities';
import { apiUrl } from '../src/services/apiClient';
import {
  generateCodeVerifier,
  generateCodeChallenge,
  generateState,
} from '../src/lib/pkce';
import {
  OAUTH_CLIENT_ID,
  getRedirectUri,
  getOtpUrl,
  getAccountsInfo,
  generateAuthUrl,
  resetDemoBalanceRest,
  createRealAccountRest,
  getWalletList,
  getWalletTransactions,
  transferPlatformFundsRest,
  getPaymentAgentsRest,
  requestPaymentAgentWithdrawVerificationRest,
  paymentAgentWithdrawRest,
  validateSafeHttpsUrl,
  Wallet,
  WalletTransaction,
  WalletTransactionsResponse,
  PaymentAgent,
  DEFAULT_POI_KYC_URL,
  DEFAULT_POA_KYC_URL,
  ProfileLinksConfig,
  DEFAULT_PROFILE_LINKS,
  CashierRedirectLinks,
  DEFAULT_CASHIER_LINKS,
  isDemoAccount,
} from '../src/services/derivApiService';
import {
  getInMemoryToken,
  clearInMemoryToken,
  initiatePaymentScopeAuth,
  recoverSession,
  refreshAccessToken,
  bindTelegramSession,
  performLogout,
} from '../src/services/authService';
import { isTelegramMiniApp } from '../src/services/telegramService';
import {
  MAX_KYC_FILE_BYTES,
  DerivDocumentUploadParams,
  computeMd5Hex,
  detectDerivDocumentFormat,
  buildDerivBinaryUploadFrames,
} from '../src/services/derivDocumentUploader';
import { ProposalEngine } from '../services/ProposalEngine';
import { MessageRouter } from '../services/MessageRouter';

// ============================================================================
// Utility / Helpers
// ============================================================================
const getReconnectDelay = (attempt: number) => {
  const base = Math.min(30000, 1000 * Math.pow(2, Math.max(0, attempt)));
  const jitter = Math.floor(Math.random() * 500);
  return base + jitter;
};

const safeCloseSocket = (socket: WebSocket | null) => {
  if (!socket) return;
  socket.onopen = null;
  socket.onmessage = null;
  socket.onerror = null;
  socket.onclose = null;
  try {
    if (socket.readyState === WebSocket.OPEN) {
      socket.close(1000, 'Client disconnect');
    } else if (socket.readyState === WebSocket.CONNECTING) {
      // Wait for handshake completion so React StrictMode remounts do not trigger aborted-socket errors
      socket.onopen = () => {
        try {
          socket.close(1000, 'Client disconnect');
        } catch {
          // ignore
        }
      };
    }
  } catch {
    // ignore
  }
};

// ============================================================================
// Main Hook Implementation (Hosted in DerivProvider)
// ============================================================================
const useProvideDeriv = () => {
  const [isConnected, setIsConnected] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(() => {
    try {
      const hasToken = Boolean(localStorage.getItem('deriv_access_token'));
      const hasOAuthCode = new URLSearchParams(window.location.search).has('code');
      return hasToken || hasOAuthCode || isTelegramMiniApp();
    } catch {
      return false;
    }
  });
  const [isTrading, setIsTrading] = useState(false);
  const [account, setAccount] = useState<DerivAccount | null>(() => {
    try {
      const hasToken = Boolean(localStorage.getItem('deriv_access_token'));
      const raw = localStorage.getItem('deriv_cached_account');
      if (hasToken && raw) {
        const parsed = JSON.parse(raw) as DerivAccount;
        if (parsed && parsed.loginid) return parsed;
      }
    } catch {
      // ignore
    }
    return null;
  });
  const [availableAccounts, setAvailableAccounts] = useState<DerivAccount[]>([]);
  const [lastTick, setLastTick] = useState<any>(null);
  const [markets, setMarkets] = useState<Market[]>([]);
  const [contractsForBySymbol, setContractsForBySymbol] = useState<Record<string, SymbolContractCapabilities>>({});
  const [proposals, setProposals] = useState<Record<string, Proposal>>({});
  const [history, setHistory] = useState<TradeHistory[]>([]);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [openPositions, setOpenPositions] = useState<Record<number, any>>({});
  const [proposalTrigger, setProposalTrigger] = useState(0);
  const [accountStatus, setAccountStatus] = useState<any>(null);
  const [isAccountStatusLoading, setIsAccountStatusLoading] = useState(false);
  const [realAccountStatus, setRealAccountStatus] = useState<any>(null);
  const [realKycAuthStatus, setRealKycAuthStatus] = useState<any>(null);
  const [isRealAccountStatusLoading, setIsRealAccountStatusLoading] = useState(false);
  const [kycAuthStatus, setKycAuthStatus] = useState<any>(null);
  const [accountSettings, setAccountSettings] = useState<any>(null);
  const [realAccountSettings, setRealAccountSettings] = useState<any>(null);
  const [financialAssessment, setFinancialAssessment] = useState<any>(null);
  const [realFinancialAssessment, setRealFinancialAssessment] = useState<any>(null);
  const [residenceList, setResidenceList] = useState<any[]>([]);
  const [isKycLoading, setIsKycLoading] = useState(false);
  const [kycError, setKycError] = useState<string | null>(null);
  const [kycErrorCode, setKycErrorCode] = useState<string | null>(null);
  const [kycLinks, setKycLinks] = useState<ProfileLinksConfig>(DEFAULT_PROFILE_LINKS);
  const [cashierLinks, setCashierLinks] = useState<CashierRedirectLinks>(DEFAULT_CASHIER_LINKS);
  const [availableCurrencies, setAvailableCurrencies] = useState<string[]>([
    'USD', 'EUR', 'GBP', 'AUD', 'BTC', 'ETH', 'LTC', 'eUSDT', 'tUSDT', 'USDC', 'XRP'
  ]);
  const [sellErrors, setSellErrors] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [wallets, setWallets] = useState<Wallet[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [statementTransactions, setStatementTransactions] = useState<StatementTransaction[]>([]);
  const [isWalletsLoading, setIsWalletsLoading] = useState(false);
  const [walletsError, setWalletsError] = useState<string | null>(null);
  const [cashierState, setCashierState] = useState<{
    url: string | null;
    action: 'deposit' | 'withdraw' | null;
    loading: boolean;
    error: string | null;
  }>({ url: null, action: null, loading: false, error: null });
  const [verifyEmailState, setVerifyEmailState] = useState<{
    sent: boolean;
    type?: string;
    loading: boolean;
    message: string | null;
    error: string | null;
  }>({ sent: false, loading: false, message: null, error: null });
  const [paymentAgents, setPaymentAgents] = useState<PaymentAgent[]>([]);
  const [isPaymentAgentsLoading, setIsPaymentAgentsLoading] = useState(false);
  const [paymentAgentsError, setPaymentAgentsError] = useState<string | null>(null);
  const [transferAccounts, setTransferAccounts] = useState<Array<{
    loginid: string;
    currency: string;
    balance?: number;
    account_type?: string;
  }>>([]);
  const [isTransferLoading, setIsTransferLoading] = useState(false);
  const [transferStatus, setTransferStatus] = useState<{
    success: boolean;
    message: string;
  } | null>(null);
  const onTradeExecutedRef = useRef<((trade: any) => void) | null>(null);
  const onTradeClosedRef = useRef<((trade: any) => void) | null>(null);

  const setOnTradeExecuted = useCallback((cb: ((trade: any) => void) | null) => {
    onTradeExecutedRef.current = cb;
  }, []);

  const setOnTradeClosed = useCallback((cb: ((trade: any) => void) | null) => {
    onTradeClosedRef.current = cb;
  }, []);
  
  const clearError = useCallback(() => {
    setError(null);
    setSuccess(null);
  }, []);

  const publicWs = useRef<WebSocket | null>(null);
  const authWs = useRef<WebSocket | null>(null);
  const proposalIds = useRef<Record<string, string>>({});
  const proposalSubIds = useRef<Record<string, string>>({});
  const latestProposalsRef = useRef<Record<string, Proposal>>({});
  const boughtProposalSnapshotsRef = useRef<Record<string, { proposal: Proposal; params?: any }>>({});
  const lastProposalParams = useRef<Record<string, any>>({});
  const lastResolvedStakeRef = useRef<Record<string, number>>({});
  const lastProposalRatioRef = useRef<Record<string, number>>({});
  const activeProposalReqIdsRef = useRef<Record<string, number>>({});
  const payoutCalibrationPendingRef = useRef<Map<number, {
    type: TradeType;
    params: any;
    ratioKey: string;
    targetPayout: number;
    targetWs: WebSocket;
  }>>(new Map());
  const contractsForRef = useRef<Record<string, SymbolContractCapabilities>>({});
  const contractsForInFlightRef = useRef<Set<string>>(new Set());
  const contractsForPrefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const contractsForPrefetchQueueRef = useRef<string[]>([]);
  const activeTickSymbolRef = useRef<string | null>(null);
  const pendingProposals = useRef<Set<string>>(new Set());
  const pendingForget = useRef<Set<string>>(new Set());
  const publicReconnectTimeout = useRef<any>(null);
  const authReconnectTimeout = useRef<any>(null);
  const pingIntervalPublic = useRef<any>(null);
  const pingIntervalAuth = useRef<any>(null);
  const connectAuthRef = useRef<any>(null);
  const proposalWs = useRef<Record<string, WebSocket | null>>({});
  const prevBalanceRef = useRef<number | null>(null);
  const reqIdCounterRef = useRef<number>(10);
  const lastProfitTableAtRef = useRef<number>(0);
  const profitTableCooldownUntilRef = useRef<number>(0);
  const profitTableInFlightRef = useRef<boolean>(false);
  const profitTableDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const historyLoadingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastStatementAtRef = useRef<number>(0);
  const statementInFlightRef = useRef<boolean>(false);
  const connectedAccountIdRef = useRef<string | null>(null);
  const realKycFetchInFlightRef = useRef<string | null>(null);
  const lastRealKycFetchedAtRef = useRef<number>(0);
  const pendingRpcRequestsRef = useRef<Map<number, {
    resolve: (data: any) => void;
    reject: (err: Error & { code?: string }) => void;
    timeoutId: ReturnType<typeof setTimeout>;
  }>>(new Map());
  const pendingDocUploadRef = useRef<Map<number, {
    bytes: Uint8Array;
    expectedChecksum: string;
    resolve: (data: any) => void;
    reject: (err: Error & { code?: string }) => void;
    timeoutId: ReturnType<typeof setTimeout>;
  }>>(new Map());

  const nextReqId = useCallback(() => {
    reqIdCounterRef.current += 1;
    return reqIdCounterRef.current;
  }, []);

  const syncStoredAccounts = useCallback((accountsList: DerivAccount[]) => {
    setAvailableAccounts(accountsList);
    try {
      const compact = accountsList.map(a => ({
        id: a.loginid,
        currency: a.currency,
        is_virtual: a.is_virtual,
      }));
      localStorage.setItem('deriv_accounts', JSON.stringify(compact));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  useEffect(() => {
    try {
      if (account && account.loginid) {
        localStorage.setItem('deriv_cached_account', JSON.stringify(account));
      }
    } catch {
      // ignore
    }
  }, [account]);

  const requestProfitTable = useCallback((options?: { force?: boolean; showLoading?: boolean }) => {
    const socket = authWs.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      setIsHistoryLoading(false);
      return;
    }

    const now = Date.now();
    if (now < profitTableCooldownUntilRef.current) {
      setIsHistoryLoading(false);
      return;
    }

    if (profitTableInFlightRef.current) {
      return;
    }

    const minSpacing = options?.force ? 2000 : 6000;
    if (now - lastProfitTableAtRef.current < minSpacing) {
      setIsHistoryLoading(false);
      return;
    }

    lastProfitTableAtRef.current = now;
    profitTableInFlightRef.current = true;
    if (options?.showLoading) {
      setIsHistoryLoading(true);
    }

    if (historyLoadingTimeoutRef.current) {
      clearTimeout(historyLoadingTimeoutRef.current);
    }
    historyLoadingTimeoutRef.current = setTimeout(() => {
      profitTableInFlightRef.current = false;
      setIsHistoryLoading(false);
    }, 10000);

    socket.send(JSON.stringify({
      profit_table: 1,
      limit: 50,
      description: 1,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const scheduleProfitTableRefresh = useCallback((delayMs: number = 1500) => {
    if (profitTableDebounceRef.current) {
      clearTimeout(profitTableDebounceRef.current);
    }
    profitTableDebounceRef.current = setTimeout(() => {
      profitTableDebounceRef.current = null;
      requestProfitTable({ force: false, showLoading: false });
    }, delayMs);
  }, [requestProfitTable]);

  const requestStatement = useCallback((limit: number = 50, force: boolean = false) => {
    const socket = authWs.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;

    const now = Date.now();
    if (now < profitTableCooldownUntilRef.current) return;
    if (statementInFlightRef.current) return;
    const minSpacing = force ? 2000 : 5000;
    if (now - lastStatementAtRef.current < minSpacing) return;

    lastStatementAtRef.current = now;
    statementInFlightRef.current = true;
    socket.send(JSON.stringify({
      statement: 1,
      limit,
      description: 1,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const clearProposals = useCallback(() => {
    // Phase 11: Cleanup
    // Use forget_all to safely close all proposal streams on both connections
    if (authWs.current?.readyState === WebSocket.OPEN) {
      authWs.current.send(JSON.stringify({ forget_all: 'proposal' }));
    }
    if (publicWs.current?.readyState === WebSocket.OPEN) {
      publicWs.current.send(JSON.stringify({ forget_all: 'proposal' }));
    }

    setProposals({});
    proposalIds.current = {};
    latestProposalsRef.current = {};
    proposalSubIds.current = {};
    proposalWs.current = {};
    lastProposalParams.current = {};
    lastResolvedStakeRef.current = {};
    activeProposalReqIdsRef.current = {};
    payoutCalibrationPendingRef.current.clear();
    pendingProposals.current.clear();
    pendingForget.current.clear();
    setProposalTrigger(prev => prev + 1);
  }, []);

  const fetchContractsFor = useCallback((symbol: string, force: boolean = false) => {
    const cleanSym = String(symbol || '').trim();
    if (!cleanSym) return;
    const cached = contractsForRef.current[cleanSym];
    if (!force && cached && Date.now() - cached.fetchedAt < 5 * 60 * 1000) {
      return;
    }
    if (contractsForInFlightRef.current.has(cleanSym)) return;

    const socket = authWs.current?.readyState === WebSocket.OPEN ? authWs.current : publicWs.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return;

    contractsForInFlightRef.current.add(cleanSym);
    setTimeout(() => {
      contractsForInFlightRef.current.delete(cleanSym);
    }, 6000);

    socket.send(JSON.stringify({
      contracts_for: cleanSym,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const prefetchContractsFor = useCallback((symbols: string[]) => {
    const clean = Array.from(new Set(
      (symbols || [])
        .map((s) => String(s || '').trim())
        .filter((s) => s.length > 0 && !contractsForRef.current[s] && !contractsForInFlightRef.current.has(s))
    ));
    if (clean.length === 0) return;

    const existingSet = new Set(contractsForPrefetchQueueRef.current);
    clean.forEach((s) => {
      if (!existingSet.has(s)) contractsForPrefetchQueueRef.current.push(s);
    });

    if (contractsForPrefetchTimerRef.current) return;

    const pump = () => {
      contractsForPrefetchTimerRef.current = null;
      const nextSym = contractsForPrefetchQueueRef.current.shift();
      if (!nextSym) return;
      if (!contractsForRef.current[nextSym] && !contractsForInFlightRef.current.has(nextSym)) {
        const socket = publicWs.current?.readyState === WebSocket.OPEN ? publicWs.current : authWs.current;
        if (socket && socket.readyState === WebSocket.OPEN) {
          contractsForInFlightRef.current.add(nextSym);
          setTimeout(() => {
            contractsForInFlightRef.current.delete(nextSym);
          }, 6000);
          socket.send(JSON.stringify({ contracts_for: nextSym, req_id: nextReqId() }));
        }
      }
      if (contractsForPrefetchQueueRef.current.length > 0) {
        contractsForPrefetchTimerRef.current = setTimeout(pump, 110);
      }
    };

    contractsForPrefetchTimerRef.current = setTimeout(pump, 60);
  }, [nextReqId]);

// ============================================================================
// PUBLIC WEBSOCKET CONNECTION
// Handles real-time market data (ticks, symbols, proposals)
// ============================================================================
  const connectPublic = useCallback((attempt = 0) => {
    if (publicWs.current?.readyState === WebSocket.OPEN || publicWs.current?.readyState === WebSocket.CONNECTING) return;

    // Commission Tracking: The app_id is not required in the URL for the new public endpoint
    const socket = new WebSocket(DERIV_WS_URL);
    publicWs.current = socket;

    socket.onopen = () => {
      if (publicWs.current !== socket) return;
      if (import.meta.env.DEV) {
        console.log('Deriv Public WebSocket Connected');
      }
      setError(null);
      setIsConnected(true);
      setIsReconnecting(false);
      
      // Keep connection alive: 30s as per docs
      if (pingIntervalPublic.current) clearInterval(pingIntervalPublic.current);
      pingIntervalPublic.current = setInterval(() => {
        if (socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ ping: 1, req_id: nextReqId() }));
        }
      }, 30000);

      // Fetch markets & supported currencies immediately with req_id
      socket.send(JSON.stringify({ active_symbols: 'brief', req_id: 1 }));
      socket.send(JSON.stringify({ payout_currencies: 1, req_id: nextReqId() }));

      // Ensure live tick stream is active/restored when public WS opens or reconnects
      if (activeTickSymbolRef.current) {
        tickSubscriptionId.current = null;
        socket.send(JSON.stringify({
          ticks: activeTickSymbolRef.current,
          subscribe: 1,
          req_id: nextReqId(),
        }));
      }

      // Restore active proposals hosted on this specific WebSocket
      Object.entries(lastProposalParams.current).forEach(([type, params]) => {
        if (!authWs.current || authWs.current.readyState !== WebSocket.OPEN) {
          const reqId = nextReqId();
          activeProposalReqIdsRef.current[type] = reqId;
          pendingProposals.current.add(type);
          const isMult = type === 'MULTUP' || type === 'MULTDOWN';
          const resolvedAmount = lastResolvedStakeRef.current[type] ?? params.amount;
          const payload: any = {
            proposal: 1,
            subscribe: 1,
            currency: params.currency || 'USD',
            contract_type: params.contract_type || type,
            basis: 'stake',
            amount: resolvedAmount,
            req_id: reqId,
          };
          if (isMult) {
            if (params.multiplier) payload.multiplier = params.multiplier;
            if (params.cancellation) payload.cancellation = params.cancellation;
            else if (params.limit_order) payload.limit_order = params.limit_order;
          } else {
            payload.duration = params.duration;
            payload.duration_unit = params.duration_unit;
            if (params.barrier) payload.barrier = params.barrier;
          }
          const sym = params.symbol || params.underlying_symbol;
          if (sym) {
            if (socket.url.includes('api.derivws.com')) {
              payload.underlying_symbol = sym;
            } else {
              payload.symbol = sym;
            }
          }
          socket.send(JSON.stringify(payload));
        }
      });
    };

    socket.onmessage = (msg) => {
      if (publicWs.current !== socket) return;
      let data: any;
      try {
        data = JSON.parse(msg.data);
      } catch {
        return;
      }
      MessageRouter.getInstance().routeMessage(data);
      if (data.error) {
        console.warn('[Deriv WS] Notice:', data.error?.message || data.error);
        const errReqId = Number(data.req_id ?? data.echo_req?.req_id);
        if (errReqId && payoutCalibrationPendingRef.current.has(errReqId)) {
          const calib = payoutCalibrationPendingRef.current.get(errReqId)!;
          payoutCalibrationPendingRef.current.delete(errReqId);
          pendingProposals.current.delete(calib.type);
        }
        if (data.msg_type === 'contracts_for' || data.echo_req?.contracts_for) {
          const sym = String(data.echo_req?.contracts_for || '');
          if (sym) contractsForInFlightRef.current.delete(sym);
          return;
        }
        if (data.msg_type === 'proposal' || data.echo_req?.proposal === 1) {
          const pType = data.echo_req?.contract_type;
          if (pType) pendingProposals.current.delete(pType);
          setError(data.error.message || 'Error fetching proposal');
        }
        return;
      }
      
      if (data.msg_type === 'active_symbols') {
        setMarkets(data.active_symbols.map((m: any) => ({
          underlying_symbol: m.symbol || m.underlying_symbol,
          underlying_symbol_name: m.display_name || m.underlying_symbol_name,
          market: m.market,
          market_display_name: m.market === 'synthetic_index' ? 'Synthetic Indices' : m.market_display_name,
          submarket: m.submarket,
          submarket_display_name: m.submarket_display_name
        })));
      } else if (data.msg_type === 'contracts_for') {
        const sym = String(data.echo_req?.contracts_for || '');
        if (sym) {
          contractsForInFlightRef.current.delete(sym);
          const parsed = parseContractsForResponse(sym, data.contracts_for?.available || []);
          contractsForRef.current[sym] = parsed;
          setContractsForBySymbol(prev => ({ ...prev, [sym]: parsed }));
        }
      } else if (data.msg_type === 'payout_currencies' && Array.isArray(data.payout_currencies)) {
        const normalized = Array.from(new Set<string>(
          data.payout_currencies.map((c: unknown) => String(c).trim()).filter(Boolean)
        ));
        if (normalized.length > 0) setAvailableCurrencies(normalized);
      } else if (data.msg_type === 'tick') {
        const tickSym = data.tick?.underlying_symbol || data.tick?.symbol;
        if (activeTickSymbolRef.current && tickSym && tickSym !== activeTickSymbolRef.current) {
          return;
        }
        if (data.subscription?.id) {
          tickSubscriptionId.current = data.subscription.id;
        }
        setLastTick((prev: any) => {
          const newTick = {
            underlying_symbol: tickSym,
            quote: data.tick.quote,
            epoch: data.tick.epoch,
            change: 0
          };
          if (prev && prev.underlying_symbol === newTick.underlying_symbol) {
            newTick.change = newTick.quote - prev.quote;
          }
          return newTick;
        });
      } else if (data.msg_type === 'proposal') {
        if (import.meta.env.DEV) {
          console.log('[DEBUG PUBLIC] Proposal Received:', data);
        }
        const reqId = Number(data.req_id ?? data.echo_req?.req_id);
        const p = data.proposal;
        if (!p) return;

        // Handle 1-shot Payout calibration quote before opening live stake subscription
        if (reqId && payoutCalibrationPendingRef.current.has(reqId)) {
          const calib = payoutCalibrationPendingRef.current.get(reqId)!;
          payoutCalibrationPendingRef.current.delete(reqId);
          pendingProposals.current.delete(calib.type);
          if (activeProposalReqIdsRef.current[calib.type] !== reqId) {
            return;
          }
          const askPrice = parseFloat(String(p.ask_price));
          const payoutVal = parseFloat(String(p.payout));
          if (Number.isFinite(askPrice) && Number.isFinite(payoutVal) && askPrice > 0 && payoutVal > 0) {
            const ratio = askPrice / payoutVal;
            lastProposalRatioRef.current[calib.ratioKey] = ratio;
            const curr = calib.params.currency || 'USD';
            const cfg = getCurrencyConfig(curr);
            const minStake = Number(cfg.min) || 0.35;
            const solvedStake = Math.max(minStake, Number((calib.targetPayout * ratio).toFixed(cfg.decimals)));
            lastResolvedStakeRef.current[calib.type] = solvedStake;
            lastProposalParams.current[calib.type] = calib.params;
            const liveReqId = nextReqId();
            activeProposalReqIdsRef.current[calib.type] = liveReqId;
            pendingProposals.current.add(calib.type);
            setTimeout(() => pendingProposals.current.delete(calib.type), 4000);
            proposalWs.current[calib.type] = socket;
            const sym = calib.params.symbol || calib.params.underlying_symbol;
            const payload: any = {
              proposal: 1,
              subscribe: 1,
              basis: 'stake',
              currency: curr,
              contract_type: calib.type,
              amount: solvedStake,
              duration: calib.params.duration,
              duration_unit: calib.params.duration_unit,
              ...(calib.params.barrier ? { barrier: calib.params.barrier } : {}),
              req_id: liveReqId,
            };
            if (socket.url.includes('api.derivws.com')) {
              payload.underlying_symbol = sym;
            } else {
              payload.symbol = sym;
            }
            if (socket.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify(payload));
            }
          }
          return;
        }

        const pType = data.echo_req?.contract_type;
        if (!pType) return;
        const expectedReqId = activeProposalReqIdsRef.current[pType];
        if (expectedReqId && reqId && reqId !== expectedReqId) {
          if (data.subscription?.id && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ forget: data.subscription.id, req_id: nextReqId() }));
          }
          return;
        }

        pendingProposals.current.delete(pType);
        const askNum = parseFloat(String(p.ask_price));
        const payNum = parseFloat(String(p.payout));
        if (Number.isFinite(askNum) && Number.isFinite(payNum) && askNum > 0 && payNum > 0) {
          const sym = data.echo_req?.underlying_symbol || data.echo_req?.symbol || '';
          const rKey = [sym, pType, data.echo_req?.duration, data.echo_req?.duration_unit, data.echo_req?.barrier || '', data.echo_req?.currency || 'USD'].join('|');
          lastProposalRatioRef.current[rKey] = askNum / payNum;
        }

        proposalIds.current[pType] = p.id;
        if (data.subscription?.id) {
          proposalSubIds.current[pType] = data.subscription.id;
        }
        const nextProposal: Proposal = {
          ask_price: p.ask_price,
          payout: p.payout,
          display_value: p.display_value,
          id: p.id,
          spot: p.spot,
          barrier: p.barrier,
          commission: p.commission,
          multiplier: p.multiplier,
          longcode: p.longcode,
          cancellation: p.cancellation,
          limit_order: p.limit_order,
          contract_details: p.contract_details,
          validation_params: p.validation_params,
        };
        latestProposalsRef.current[pType] = nextProposal;
        setProposals(prev => ({
          ...prev,
          [pType]: nextProposal
        }));
      } else if (data.msg_type === 'forget') {
        if (data.forget && typeof data.forget === 'string') {
          pendingForget.current.delete(data.forget);
        }
      }
    };

    socket.onerror = () => {
      if (publicWs.current !== socket) return;
      // Browser WS error events only expose { isTrusted: true }; onclose carries the actual code/reason and triggers reconnect.
      if (import.meta.env.DEV) {
        console.warn(`[Deriv Public WS] Transient error (state: ${socket.readyState}); awaiting close/reconnect.`);
      }
    };

    socket.onclose = (event) => {
      if (publicWs.current !== socket) return;
      publicWs.current = null;
      if (import.meta.env.DEV) {
        console.log(`Deriv Public WebSocket Closed (Code: ${event.code}, Reason: ${event.reason || 'None'}). Reconnecting...`);
      }
      if (pingIntervalPublic.current) clearInterval(pingIntervalPublic.current);
      setIsReconnecting(true);
      if (event.code !== 1000) {
        setError('Connection dropped. Reconnecting to Deriv...');
      }
      
      const nextAttempt = event.wasClean && event.code === 1000 ? 0 : attempt + 1;
      const delay = getReconnectDelay(attempt);
      publicReconnectTimeout.current = setTimeout(() => connectPublic(nextAttempt), delay);
    };
  }, []);

// ============================================================================
// AUTHENTICATED WEBSOCKET CONNECTION (PKCE + OTP)
// Connects using a one-time password obtained from REST API
// ============================================================================
  const connectAuth = useCallback(async (token: string, accountId: string, attempt: number = 0) => {
    connectAuthRef.current = connectAuth;
    if (authWs.current?.readyState === WebSocket.OPEN || authWs.current?.readyState === WebSocket.CONNECTING) return;

    try {
      if (import.meta.env.DEV) {
        console.log(`[DERIV] Obtaining OTP for account: ${accountId}`);
      }
      const authUrl = await getOtpUrl(accountId, token);
      if (import.meta.env.DEV) {
        console.log(`[DERIV] Connecting to authenticated WebSocket: ${authUrl.split('?')[0]}...`);
      }
      
      connectedAccountIdRef.current = accountId;
      const socket = new WebSocket(authUrl);
      authWs.current = socket;

      socket.onopen = () => {
        if (import.meta.env.DEV) {
          console.log('Deriv Authenticated WebSocket Connected via OTP');
        }
        setError(null);
        setIsConnected(true);
        setIsReconnecting(false);

        // Purge any stale unauthenticated proposals from state and refs
        setProposals({});
        proposalIds.current = {};
        latestProposalsRef.current = {};
        proposalSubIds.current = {};
        proposalWs.current = {};
        lastProposalParams.current = {};
        lastResolvedStakeRef.current = {};
        activeProposalReqIdsRef.current = {};
        payoutCalibrationPendingRef.current.clear();
        pendingProposals.current.clear();

        // Safely forget all proposal streams on public WS
        if (publicWs.current?.readyState === WebSocket.OPEN) {
          publicWs.current.send(JSON.stringify({ forget_all: 'proposal', req_id: nextReqId() }));
        }
        
        // Keep connection alive: 30s as per docs
        if (pingIntervalAuth.current) clearInterval(pingIntervalAuth.current);
        pingIntervalAuth.current = setInterval(() => {
          if (socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ ping: 1, req_id: nextReqId() }));
          }
        }, 30000);

        // Initial setup for authenticated connection as per new docs flow
        socket.send(JSON.stringify({ balance: 1, subscribe: 1, req_id: nextReqId() }));
        socket.send(JSON.stringify({ transaction: 1, subscribe: 1, req_id: nextReqId() }));
        setIsAccountStatusLoading(true);
        socket.send(JSON.stringify({ get_account_status: 1, req_id: nextReqId() }));
        socket.send(JSON.stringify({ get_settings: 1, req_id: nextReqId() }));
        socket.send(JSON.stringify({ get_financial_assessment: 1, req_id: nextReqId() }));
        requestProfitTable({ force: true, showLoading: false });
        requestStatement(50, true);
        socket.send(JSON.stringify({ proposal_open_contract: 1, subscribe: 1, req_id: nextReqId() }));

        // Trigger clean proposal re-subscription on authenticated WS
        setProposalTrigger(prev => prev + 1);
      };

      socket.onerror = () => {
        if (authWs.current !== socket) return;
        if (import.meta.env.DEV) {
          console.warn(`[Deriv Auth WS] Transient error (state: ${socket.readyState}); awaiting close/reconnect.`);
        }
      };

      socket.onmessage = (msg) => {
        if (authWs.current !== socket) return;
        let data: any;
        try {
          data = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (import.meta.env.DEV) {
          console.log('[DEBUG AUTH] Received:', data.msg_type, data);
        }
        MessageRouter.getInstance().routeMessage(data);

        const responseReqId = typeof data.req_id === 'number' ? data.req_id : Number(data.req_id);
        if (responseReqId && pendingDocUploadRef.current.has(responseReqId)) {
          const pendingUpload = pendingDocUploadRef.current.get(responseReqId)!;
          if (data.error) {
            clearTimeout(pendingUpload.timeoutId);
            pendingDocUploadRef.current.delete(responseReqId);
            const errObj = Object.assign(
              new Error(data.error?.message || 'Document upload failed'),
              { code: data.error?.code ? String(data.error.code) : undefined }
            );
            pendingUpload.reject(errObj);
            return;
          }
          if (data.msg_type === 'document_upload' && data.document_upload) {
            const docRes = data.document_upload;
            if (!docRes.checksum) {
              // Handshake stage complete: stream framed 16KB binary chunks + terminating EOF chunk
              try {
                const uploadId = Number(docRes.upload_id);
                const callType = Number(docRes.call_type);
                const frames = buildDerivBinaryUploadFrames(pendingUpload.bytes, uploadId, callType);
                for (const frame of frames) {
                  if (socket.readyState !== WebSocket.OPEN) {
                    throw new Error('WebSocket connection closed during document upload.');
                  }
                  socket.send(frame);
                }
              } catch (streamErr) {
                clearTimeout(pendingUpload.timeoutId);
                pendingDocUploadRef.current.delete(responseReqId);
                pendingUpload.reject(
                  streamErr instanceof Error ? streamErr : new Error('Failed to stream document chunks')
                );
              }
              return;
            }
            // Final confirmation stage received with server checksum & size
            clearTimeout(pendingUpload.timeoutId);
            pendingDocUploadRef.current.delete(responseReqId);
            const serverChecksum = String(docRes.checksum || '').toLowerCase();
            const serverSize = Number(docRes.size || 0);
            if (serverChecksum && serverChecksum !== pendingUpload.expectedChecksum.toLowerCase()) {
              pendingUpload.reject(new Error('Document checksum mismatch after upload. Please try again.'));
              return;
            }
            if (serverSize && serverSize !== pendingUpload.bytes.length) {
              pendingUpload.reject(new Error('Uploaded file size mismatch. Please try again.'));
              return;
            }
            pendingUpload.resolve(docRes);
            return;
          }
        }

        if (responseReqId && pendingRpcRequestsRef.current.has(responseReqId)) {
          const pendingRpc = pendingRpcRequestsRef.current.get(responseReqId)!;
          clearTimeout(pendingRpc.timeoutId);
          pendingRpcRequestsRef.current.delete(responseReqId);
          if (data.error) {
            const errObj = Object.assign(
              new Error(data.error?.message || 'Deriv API request failed'),
              { code: data.error?.code ? String(data.error.code) : undefined }
            );
            pendingRpc.reject(errObj);
            return;
          }
          pendingRpc.resolve(data);
        }
        
        if (data.error) {
          console.warn('[Deriv Auth Error Notice]:', data.error?.message || data.error);
          const errMsg = String(data.error?.message || '').toLowerCase();
          const errCode = String(data.error?.code || '').toLowerCase();
          const isRateLimit = errCode === 'ratelimit' || errMsg.includes('rate limit') || errMsg.includes('too many requests');

          if (data.msg_type === 'profit_table' || data.echo_req?.profit_table) {
            profitTableInFlightRef.current = false;
            setIsHistoryLoading(false);
            if (historyLoadingTimeoutRef.current) {
              clearTimeout(historyLoadingTimeoutRef.current);
              historyLoadingTimeoutRef.current = null;
            }
            if (isRateLimit) {
              profitTableCooldownUntilRef.current = Date.now() + 15000;
              setError('Deriv history rate limit reached. Cooling down for 15s...');
              return;
            }
          }

          if (data.msg_type === 'statement' || data.echo_req?.statement) {
            statementInFlightRef.current = false;
            if (isRateLimit) {
              profitTableCooldownUntilRef.current = Date.now() + 15000;
              return;
            }
          }

          if (isRateLimit) {
            profitTableCooldownUntilRef.current = Date.now() + 15000;
          }
          
          const errReqId = Number(data.req_id ?? data.echo_req?.req_id);
          if (errReqId && payoutCalibrationPendingRef.current.has(errReqId)) {
            const calib = payoutCalibrationPendingRef.current.get(errReqId)!;
            payoutCalibrationPendingRef.current.delete(errReqId);
            pendingProposals.current.delete(calib.type);
          }

          if (data.msg_type === 'contracts_for' || data.echo_req?.contracts_for) {
            const sym = String(data.echo_req?.contracts_for || '');
            if (sym) contractsForInFlightRef.current.delete(sym);
            return;
          }

          if (data.msg_type === 'proposal' || data.msg_type === 'buy' || errMsg.includes('proposal') || errMsg.includes('contract')) {
            const pType = data.echo_req?.contract_type || data.echo_req?.passthrough?.type;
            if (pType) {
              pendingProposals.current.delete(pType);
              delete proposalIds.current[pType];
              delete proposalSubIds.current[pType];
              delete proposalWs.current[pType];
              setProposals(prev => {
                const next = { ...prev };
                delete next[pType];
                return next;
              });
            }
            if (errMsg.includes('unknown proposal contract') || errMsg.includes('expired') || errMsg.includes('invalid')) {
              setProposalTrigger(prev => prev + 1);
            }
          }

          if (data.msg_type === 'cashier' || data.echo_req?.cashier) {
            setCashierState(prev => ({
              ...prev,
              loading: false,
              error: data.error?.message || 'Cashier request failed'
            }));
          }

          if (data.msg_type === 'verify_email' || data.echo_req?.verify_email) {
            setVerifyEmailState(prev => ({
              ...prev,
              loading: false,
              error: data.error?.message || 'Email verification failed'
            }));
          }

          if (data.msg_type === 'transfer_between_accounts' || data.echo_req?.transfer_between_accounts) {
            setIsTransferLoading(false);
            if (data.echo_req?.amount) {
              setTransferStatus({
                success: false,
                message: data.error?.message || 'Account transfer failed'
              });
            }
          }

          if (data.msg_type === 'paymentagent_list' || data.echo_req?.paymentagent_list) {
            setIsPaymentAgentsLoading(false);
            setPaymentAgentsError(data.error?.message || 'Unable to load payment agents');
          }

          if (data.msg_type === 'paymentagent_withdraw' || data.echo_req?.paymentagent_withdraw) {
            setIsTransferLoading(false);
            setTransferStatus({
              success: false,
              message: data.error?.message || 'Payment agent withdrawal failed'
            });
          }

          if (
            data.msg_type === 'get_account_status' ||
            data.echo_req?.get_account_status ||
            data.msg_type === 'kyc_auth_status' ||
            data.echo_req?.kyc_auth_status ||
            data.msg_type === 'get_settings' ||
            data.echo_req?.get_settings ||
            data.msg_type === 'get_financial_assessment' ||
            data.echo_req?.get_financial_assessment ||
            data.msg_type === 'residence_list' ||
            data.echo_req?.residence_list
          ) {
            if (data.msg_type === 'get_account_status' || data.echo_req?.get_account_status) {
              setIsAccountStatusLoading(false);
            }
            return;
          }

          if (data.echo_req?.p2p_advert_list || data.echo_req?.p2p_order_list || data.echo_req?.p2p_order_create || data.echo_req?.p2p_advert_info) {
            return;
          }

          setError(data.error.message || 'Error executing request');
          if (data.msg_type === 'buy') setIsTrading(false);
          if (data.msg_type === 'sell' || data.echo_req?.sell) {
            const sellContractId = Number(data.echo_req?.sell);
            if (sellContractId) {
              setOpenPositions(prev => {
                if (!prev[sellContractId]) return prev;
                return {
                  ...prev,
                  [sellContractId]: {
                    ...prev[sellContractId],
                    is_valid_to_sell: 0,
                    isValidToSell: false,
                  }
                };
              });
              setHistory(prev => prev.map(h => Number(h.contract_id) === sellContractId ? { ...h, is_valid_to_sell: 0, isValidToSell: false } : h));
              setSellErrors(prev => ({ ...prev, [sellContractId]: 'This contract can no longer be sold before expiry.' }));
              if (authWs.current?.readyState === WebSocket.OPEN) {
                authWs.current.send(JSON.stringify({ proposal_open_contract: 1, contract_id: sellContractId, req_id: nextReqId() }));
              }
            }
          }
          return;
        }

        switch (data.msg_type) {
          case 'balance': {
            let newBal: number | undefined;
            if (data.balance.accounts) {
              const accountsMap = data.balance.accounts;
              setAccount(prev => {
                if (prev && accountsMap[prev.loginid]) {
                  newBal = accountsMap[prev.loginid].balance;
                  return { ...prev, balance: newBal ?? prev.balance };
                }
                return prev;
              });
              setAvailableAccounts(prev => prev.map(acc => 
                accountsMap[acc.loginid] ? { ...acc, balance: accountsMap[acc.loginid].balance ?? acc.balance } : acc
              ));
            } else if (data.balance) {
              newBal = data.balance.balance;
              const val = newBal;
              setAccount(prev => prev ? ({ ...prev, balance: val ?? prev.balance, currency: data.balance.currency || prev.currency }) : null);
              setAvailableAccounts(prev => prev.map(acc => acc.loginid === data.balance.loginid ? { ...acc, balance: val ?? acc.balance } : acc));
            }

            if (newBal !== undefined) {
              prevBalanceRef.current = newBal;
            }
            break;
          }
          case 'transaction':
            // Coalesce live updates for trade history (balance is already subscribed via balance: 1, subscribe: 1)
            scheduleProfitTableRefresh(1500);
            break;
          case 'get_account_status':
            setIsAccountStatusLoading(false);
            setAccountStatus(data.get_account_status);
            if (!isDemoAccount(connectedAccountIdRef.current || undefined)) {
              setRealAccountStatus(data.get_account_status);
              setIsRealAccountStatusLoading(false);
              lastRealKycFetchedAtRef.current = Date.now();
            }
            break;
          case 'kyc_auth_status':
            setKycAuthStatus(data.kyc_auth_status);
            if (!isDemoAccount(connectedAccountIdRef.current || undefined)) {
              setRealKycAuthStatus(data.kyc_auth_status);
            }
            break;
          case 'get_settings':
            setAccountSettings(data.get_settings);
            if (!isDemoAccount(connectedAccountIdRef.current || undefined)) {
              setRealAccountSettings(data.get_settings);
            }
            break;
          case 'get_financial_assessment':
            setFinancialAssessment(data.get_financial_assessment);
            if (!isDemoAccount(connectedAccountIdRef.current || undefined)) {
              setRealFinancialAssessment(data.get_financial_assessment);
            }
            break;
          case 'residence_list':
            if (Array.isArray(data.residence_list)) {
              setResidenceList(data.residence_list);
            }
            break;
          case 'buy': {
            setIsTrading(false);
            const buyData = data.buy;
            const buyProposalId = String(data.echo_req?.buy || '');
            const snapshot = buyProposalId ? boughtProposalSnapshotsRef.current[buyProposalId] : undefined;
            if (buyProposalId) {
              delete boughtProposalSnapshotsRef.current[buyProposalId];
            }
            if (buyData && buyData.contract_id) {
              const contractId = Number(buyData.contract_id);
              const buyType = String(
                (data.echo_req?.passthrough as Record<string, unknown>)?.type ||
                snapshot?.params?.contract_type ||
                ''
              );
              if (contractId && (buyType === 'MULTUP' || buyType === 'MULTDOWN')) {
                const prop = snapshot?.proposal;
                const paramsSnap = snapshot?.params;
                const sym = String(paramsSnap?.symbol || paramsSnap?.underlying_symbol || activeTickSymbolRef.current || '');
                if (sym) {
                  const buyPrice = buyData.buy_price !== undefined ? parseFloat(String(buyData.buy_price)) : Number(paramsSnap?.amount || 0);
                  const purchaseEpoch = Number(buyData.purchase_time || buyData.start_time || Math.floor(Date.now() / 1000));
                  const entrySpot = prop?.spot !== undefined ? Number(prop.spot) : undefined;
                  setOpenPositions(prev => {
                    if (prev[contractId]) return prev;
                    return {
                      ...prev,
                      [contractId]: {
                        contract_id: contractId,
                        contract_type: buyType,
                        underlying_symbol: sym,
                        currency: paramsSnap?.currency,
                        entry_spot: entrySpot,
                        buy_price: buyPrice,
                        purchase_time: purchaseEpoch,
                        start_time: purchaseEpoch,
                        date_start: purchaseEpoch,
                        multiplier: prop?.multiplier ?? paramsSnap?.multiplier,
                        limit_order: prop?.limit_order,
                        cancellation: prop?.cancellation,
                        shortcode: buyData.shortcode,
                        longcode: buyData.longcode || prop?.longcode,
                        status: 'open',
                        is_sold: 0,
                        isSold: false,
                        is_valid_to_sell: 1,
                        isValidToSell: true,
                        is_expired: 0,
                        isExpired: false,
                        profit: 0,
                      },
                    };
                  });
                }
              }
              if (authWs.current?.readyState === WebSocket.OPEN) {
                authWs.current.send(JSON.stringify({ proposal_open_contract: 1, contract_id: buyData.contract_id, subscribe: 1, req_id: nextReqId() }));
              }
            }
            if (onTradeExecutedRef.current) {
              const isManual = data.echo_req?.passthrough?.manual === true;
              const buyType = String(
                (data.echo_req?.passthrough as Record<string, unknown>)?.type || ''
              );
              onTradeExecutedRef.current({
                ...data.buy,
                isManual,
                accountId: connectedAccountIdRef.current || undefined,
                contractType: buyType || undefined,
                shortcode: data.buy?.shortcode,
              });
            }
            break;
          }
          case 'proposal_open_contract': {
            const contract = data.proposal_open_contract;
            if (!contract || !contract.contract_id) break;

            const contractId = Number(contract.contract_id);
            const status = String(contract.status || '').toLowerCase();
            const isSold = Boolean(contract.is_sold === 1 || contract.is_sold === true);
            const isValidToSell = Boolean(contract.is_valid_to_sell === 1 || contract.is_valid_to_sell === true);
            const isExpired = Boolean(contract.is_expired === 1 || contract.is_expired === true);
            const bidPrice = contract.bid_price !== undefined ? parseFloat(String(contract.bid_price)) : undefined;
            const sellPrice = contract.sell_price !== undefined ? parseFloat(String(contract.sell_price)) : undefined;
            const buyPrice = contract.buy_price !== undefined ? parseFloat(String(contract.buy_price)) : 0;
            const profitLoss = parseFloat(String(contract.profit || contract.profit_loss || '0'));

            // Store normalized contract state with fields required for sell logic
            const normalizedContract = {
              ...contract,
              contract_id: contractId,
              status: status,
              is_sold: isSold ? 1 : 0,
              isSold: isSold,
              is_valid_to_sell: isValidToSell ? 1 : 0,
              isValidToSell: isValidToSell,
              is_expired: isExpired ? 1 : 0,
              isExpired: isExpired,
              bid_price: bidPrice,
              sell_price: sellPrice,
              buy_price: buyPrice,
              profit: profitLoss,
            };

            const isClosed = isSold || isExpired || status === 'sold' || status === 'won' || status === 'lost' || status === 'expired' || status === 'closed' || status === 'cancelled';

            if (isClosed) {
              if (onTradeClosedRef.current) onTradeClosedRef.current(contract);
              
              const displayProfit = profitLoss > 0 ? (sellPrice || profitLoss) : (profitLoss < 0 ? profitLoss : ((sellPrice && sellPrice > 0) ? sellPrice : -buyPrice));

              setHistory(prev => {
                const existingIndex = prev.findIndex(h => Number(h.contract_id) === contractId);
                const updatedItem: TradeHistory = {
                  contract_id: contractId,
                  underlying_symbol: contract.underlying_symbol || contract.underlying,
                  buy_price: buyPrice,
                  sell_price: sellPrice || 0,
                  bid_price: bidPrice,
                  status: (status === 'sold' ? 'sold' : (profitLoss > 0 ? 'won' : (profitLoss < 0 ? 'lost' : 'draw'))),
                  type: contract.contract_type,
                  entry_time: contract.date_start,
                  exit_time: contract.date_expiry || contract.sell_time,
                  profit: displayProfit,
                  shortcode: contract.shortcode,
                  is_valid_to_sell: 0,
                  isValidToSell: false,
                  is_sold: 1,
                  isSold: true,
                  is_expired: isExpired ? 1 : 0,
                  isExpired: isExpired,
                };

                if (existingIndex >= 0) {
                  const next = [...prev];
                  next[existingIndex] = updatedItem;
                  return next;
                }
                return [updatedItem, ...prev].slice(0, 50);
              });

              setOpenPositions(prev => {
                const next = { ...prev };
                delete next[contractId];
                return next;
              });

              setSellErrors(prev => {
                const next = { ...prev };
                delete next[contractId];
                return next;
              });

              if (authWs.current?.readyState === WebSocket.OPEN) {
                // Release per-contract stream after settlement per Deriv best practices
                if (data.subscription?.id && data.echo_req?.contract_id) {
                  authWs.current.send(JSON.stringify({ forget: data.subscription.id, req_id: nextReqId() }));
                }
                scheduleProfitTableRefresh(1500);
              }
            } else {
              // Active trade: update open positions
              setOpenPositions(prev => ({
                ...prev,
                [contractId]: normalizedContract
              }));

              // Do not show active trades in history - remove if present
              setHistory(prev => prev.filter(h => Number(h.contract_id) !== contractId));
            }
            break;
          }
          case 'profit_table':
            profitTableInFlightRef.current = false;
            if (historyLoadingTimeoutRef.current) {
              clearTimeout(historyLoadingTimeoutRef.current);
              historyLoadingTimeoutRef.current = null;
            }
            setIsHistoryLoading(false);
            if (data.profit_table?.transactions) {
              const profitData: TradeHistory[] = data.profit_table.transactions.map((t: Record<string, unknown>) => {
                const profitLoss = parseFloat(String(t.profit_loss || '0'));
                const sellPrice = parseFloat(String(t.sell_price || '0'));
                const buyPrice = parseFloat(String(t.buy_price || '0'));
                
                // User wants Gross Payout (+Total) for wins, Net Loss (-Stake) for losses
                const displayProfit = profitLoss > 0 ? sellPrice : (profitLoss < 0 ? profitLoss : (sellPrice > 0 ? sellPrice : -buyPrice));

                return {
                  contract_id: Number(t.contract_id),
                  underlying_symbol: String(t.display_name || t.underlying_symbol || ''),
                  buy_price: buyPrice,
                  sell_price: sellPrice,
                  status: profitLoss > 0 ? 'won' : (profitLoss < 0 ? 'lost' : 'draw'),
                  type: String(t.contract_type || ''),
                  entry_time: Number(t.purchase_time || 0),
                  exit_time: Number(t.sell_time || 0),
                  profit: displayProfit,
                  shortcode: String(t.shortcode || ''),
                  is_valid_to_sell: 0,
                  isValidToSell: false,
                  is_sold: 1,
                  isSold: true,
                };
              });

              setHistory(profitData.filter(h => String(h.status).toLowerCase() !== 'open').slice(0, 50));
            }
            break;
          case 'statement': {
            statementInFlightRef.current = false;
            if (!data.statement?.transactions) break;
            
            const rawTx: StatementTransaction[] = data.statement.transactions.map((t: Record<string, unknown>) => ({
              action_type: String(t.action_type || 'transaction'),
              amount: parseFloat(String(t.amount || '0')),
              balance_after: parseFloat(String(t.balance_after || '0')),
              contract_id: t.contract_id ? Number(t.contract_id) : undefined,
              display_name: String(t.display_name || t.longcode || ''),
              longcode: String(t.longcode || ''),
              shortcode: String(t.shortcode || ''),
              transaction_id: Number(t.transaction_id || Date.now()),
              transaction_time: Number(t.transaction_time || Math.floor(Date.now() / 1000))
            }));
            setStatementTransactions(rawTx);

            // Only update history from statement if we don't have better data
            // Filter to only include completed trade transactions (sell/payout) or adjustments
            const statementData = data.statement.transactions
              .filter((t: Record<string, unknown>) => t.contract_id && t.action_type === 'sell') // Only include sell (payout) entries
              .map((t: Record<string, unknown>) => {
                const amount = parseFloat(String(t.amount || '0'));
                return {
                  contract_id: Number(t.contract_id),
                  underlying_symbol: t.display_name,
                  buy_price: 0, // Statement doesn't easily link buy/sell in one row
                  sell_price: amount,
                  status: amount > 0 ? 'won' : 'sold',
                  type: t.action_type,
                  entry_time: t.transaction_time,
                  profit: amount,
                  shortcode: t.shortcode
                };
              });
            
            setHistory(prev => {
              // Prefer profit_table data if it's already populated with real trades
              if (prev.length > 0 && prev.some(item => item.sell_price !== undefined && item.sell_price > 0)) {
                return prev;
              }
              // Only overwrite if current history is empty or looks like placeholder
              if (prev.length === 0) return statementData;
              return prev;
            });
            break;
          }
          case 'topup_virtual':
            setError(null);
            setSuccess("Demo balance successfully reset!");
            setTimeout(() => setSuccess(null), 3000);
            authWs.current?.send(JSON.stringify({ balance: 1, req_id: nextReqId() }));
            break;
          case 'cashier': {
            const rawUrl = typeof data.cashier === 'string' ? data.cashier : data.cashier?.url;
            const safeUrl = validateSafeHttpsUrl(rawUrl);
            const action = (data.echo_req?.cashier === 'withdraw' ? 'withdraw' : 'deposit') as 'deposit' | 'withdraw';
            if (safeUrl) {
              setCashierState({ url: safeUrl, action, loading: false, error: null });
            } else {
              setCashierState({
                url: null,
                action,
                loading: false,
                error: 'Cashier session URL unavailable. Please authorize payment scope or open the Deriv portal.'
              });
            }
            break;
          }
          case 'verify_email':
            setVerifyEmailState(prev => ({
              sent: true,
              type: prev.type || data.echo_req?.type || 'payment_withdraw',
              loading: false,
              message: 'Verification link / code sent to your registered Deriv email.',
              error: null,
            }));
            break;
          case 'transfer_between_accounts': {
            setIsTransferLoading(false);
            if (Array.isArray(data.accounts)) {
              const normalized = data.accounts.map((acc: Record<string, unknown>) => ({
                loginid: String(acc.loginid || acc.account || ''),
                currency: String(acc.currency || 'USD'),
                balance: acc.balance !== undefined ? Number(acc.balance) : undefined,
                account_type: acc.account_type ? String(acc.account_type) : undefined,
              })).filter((a: { loginid: string }) => Boolean(a.loginid));
              setTransferAccounts(normalized);
            }
            if (data.transfer_between_accounts === 1 && data.echo_req?.amount) {
              setTransferStatus({
                success: true,
                message: `Transferred ${data.echo_req.amount} ${data.echo_req.currency || ''} from ${data.echo_req.account_from} to ${data.echo_req.account_to}.`
              });
              authWs.current?.send(JSON.stringify({ balance: 1, req_id: nextReqId() }));
              requestStatement(50, true);
            }
            break;
          }
          case 'paymentagent_list': {
            setIsPaymentAgentsLoading(false);
            setPaymentAgentsError(null);
            const list = Array.isArray(data.paymentagent_list?.list) ? data.paymentagent_list.list : [];
            setPaymentAgents(list);
            break;
          }
          case 'paymentagent_withdraw':
            setIsTransferLoading(false);
            setTransferStatus({
              success: true,
              message: `Payment Agent withdrawal of ${data.echo_req?.amount || ''} ${data.echo_req?.currency || ''} submitted.`
            });
            authWs.current?.send(JSON.stringify({ balance: 1, req_id: nextReqId() }));
            requestStatement(50, true);
            break;
          case 'contracts_for': {
            const sym = String(data.echo_req?.contracts_for || '');
            if (sym) {
              contractsForInFlightRef.current.delete(sym);
              const parsed = parseContractsForResponse(sym, data.contracts_for?.available || []);
              contractsForRef.current[sym] = parsed;
              setContractsForBySymbol(prev => ({ ...prev, [sym]: parsed }));
            }
            break;
          }
          case 'proposal': {
            if (import.meta.env.DEV) {
              console.log('[DEBUG AUTH] Proposal Received:', data);
            }
            const reqId = Number(data.req_id ?? data.echo_req?.req_id);
            const p = data.proposal;
            if (!p) break;

            if (reqId && payoutCalibrationPendingRef.current.has(reqId)) {
              const calib = payoutCalibrationPendingRef.current.get(reqId)!;
              payoutCalibrationPendingRef.current.delete(reqId);
              pendingProposals.current.delete(calib.type);
              if (activeProposalReqIdsRef.current[calib.type] !== reqId) {
                break;
              }
              const askPrice = parseFloat(String(p.ask_price));
              const payoutVal = parseFloat(String(p.payout));
              if (Number.isFinite(askPrice) && Number.isFinite(payoutVal) && askPrice > 0 && payoutVal > 0) {
                const ratio = askPrice / payoutVal;
                lastProposalRatioRef.current[calib.ratioKey] = ratio;
                const curr = calib.params.currency || account?.currency || 'USD';
                const cfg = getCurrencyConfig(curr);
                const minStake = Number(cfg.min) || 0.35;
                const solvedStake = Math.max(minStake, Number((calib.targetPayout * ratio).toFixed(cfg.decimals)));
                lastResolvedStakeRef.current[calib.type] = solvedStake;
                lastProposalParams.current[calib.type] = calib.params;
                const liveReqId = nextReqId();
                activeProposalReqIdsRef.current[calib.type] = liveReqId;
                pendingProposals.current.add(calib.type);
                setTimeout(() => pendingProposals.current.delete(calib.type), 4000);
                proposalWs.current[calib.type] = socket;
                const sym = calib.params.symbol || calib.params.underlying_symbol;
                const payload: any = {
                  proposal: 1,
                  subscribe: 1,
                  basis: 'stake',
                  currency: curr,
                  contract_type: calib.type,
                  amount: solvedStake,
                  duration: calib.params.duration,
                  duration_unit: calib.params.duration_unit,
                  ...(calib.params.barrier ? { barrier: calib.params.barrier } : {}),
                  req_id: liveReqId,
                };
                if (socket.url.includes('api.derivws.com')) {
                  payload.underlying_symbol = sym;
                } else {
                  payload.symbol = sym;
                }
                if (socket.readyState === WebSocket.OPEN) {
                  socket.send(JSON.stringify(payload));
                }
              }
              break;
            }

            const pType = data.echo_req?.contract_type;
            if (!pType) break;
            const expectedReqId = activeProposalReqIdsRef.current[pType];
            if (expectedReqId && reqId && reqId !== expectedReqId) {
              if (data.subscription?.id && socket.readyState === WebSocket.OPEN) {
                socket.send(JSON.stringify({ forget: data.subscription.id, req_id: nextReqId() }));
              }
              break;
            }

            pendingProposals.current.delete(pType);
            const askNum = parseFloat(String(p.ask_price));
            const payNum = parseFloat(String(p.payout));
            if (Number.isFinite(askNum) && Number.isFinite(payNum) && askNum > 0 && payNum > 0) {
              const sym = data.echo_req?.underlying_symbol || data.echo_req?.symbol || '';
              const rKey = [sym, pType, data.echo_req?.duration, data.echo_req?.duration_unit, data.echo_req?.barrier || '', data.echo_req?.currency || account?.currency || 'USD'].join('|');
              lastProposalRatioRef.current[rKey] = askNum / payNum;
            }

            proposalIds.current[pType] = p.id;
            if (data.subscription?.id) {
              proposalSubIds.current[pType] = data.subscription.id;
            }
            const nextProposal: Proposal = {
              ask_price: p.ask_price,
              payout: p.payout,
              display_value: p.display_value,
              id: p.id,
              spot: p.spot,
              barrier: p.barrier,
              commission: p.commission,
              multiplier: p.multiplier,
              longcode: p.longcode,
              cancellation: p.cancellation,
              limit_order: p.limit_order,
              contract_details: p.contract_details,
              validation_params: p.validation_params,
            };
            latestProposalsRef.current[pType] = nextProposal;
            setProposals(prev => ({
              ...prev,
              [pType]: nextProposal
            }));
            break;
          }
          case 'contract_update': {
            setSuccess('Multiplier TP/SL levels updated.');
            setTimeout(() => setSuccess(null), 3000);
            const cid = Number(data.echo_req?.contract_id);
            const updatedLimits = data.contract_update?.limit_order || data.contract_update;
            const reqLimits = data.echo_req?.limit_order as { take_profit?: number | null; stop_loss?: number | null } | undefined;
            if (cid) {
              setOpenPositions(prev => {
                const existing = prev[cid];
                if (!existing) return prev;
                const nextLimitOrder: Record<string, any> = { ...(existing.limit_order || {}) };
                if (reqLimits && 'take_profit' in reqLimits) {
                  if (reqLimits.take_profit === null) {
                    delete nextLimitOrder.take_profit;
                  } else if (updatedLimits?.take_profit) {
                    nextLimitOrder.take_profit = updatedLimits.take_profit;
                  }
                } else if (updatedLimits?.take_profit) {
                  nextLimitOrder.take_profit = updatedLimits.take_profit;
                }
                if (reqLimits && 'stop_loss' in reqLimits) {
                  if (reqLimits.stop_loss === null) {
                    delete nextLimitOrder.stop_loss;
                  } else if (updatedLimits?.stop_loss) {
                    nextLimitOrder.stop_loss = updatedLimits.stop_loss;
                  }
                } else if (updatedLimits?.stop_loss) {
                  nextLimitOrder.stop_loss = updatedLimits.stop_loss;
                }
                return {
                  ...prev,
                  [cid]: {
                    ...existing,
                    limit_order: nextLimitOrder,
                  },
                };
              });
              if (authWs.current?.readyState === WebSocket.OPEN) {
                authWs.current.send(JSON.stringify({ proposal_open_contract: 1, contract_id: cid, req_id: nextReqId() }));
              }
            }
            break;
          }
          case 'sell': {
            const cid = Number(data.sell?.contract_id || data.echo_req?.sell);
            setSuccess('Trade closed successfully.');
            setTimeout(() => setSuccess(null), 3000);
            if (cid) {
              setOpenPositions(prev => {
                if (!prev[cid]) return prev;
                const next = { ...prev };
                delete next[cid];
                return next;
              });
              setSellErrors(prev => {
                if (!prev[cid]) return prev;
                const next = { ...prev };
                delete next[cid];
                return next;
              });
            }
            scheduleProfitTableRefresh(1200);
            break;
          }
          case 'cancel': {
            const cid = Number(data.cancel?.contract_id || data.echo_req?.cancel);
            setSuccess('Contract cancelled successfully.');
            setTimeout(() => setSuccess(null), 3000);
            if (cid) {
              setOpenPositions(prev => {
                const next = { ...prev };
                delete next[cid];
                return next;
              });
            }
            scheduleProfitTableRefresh(1200);
            break;
          }
        }
      };

      socket.onclose = (event) => {
        if (authWs.current !== socket) return;
        authWs.current = null;
        if (import.meta.env.DEV) {
          console.log(`Deriv Auth WebSocket Closed (Code: ${event.code}, Reason: ${event.reason || 'None'}).`);
        }
        if (pingIntervalAuth.current) clearInterval(pingIntervalAuth.current);
        pendingRpcRequestsRef.current.forEach((entry) => {
          clearTimeout(entry.timeoutId);
          entry.reject(new Error('WebSocket connection closed'));
        });
        pendingRpcRequestsRef.current.clear();
        pendingDocUploadRef.current.forEach((entry) => {
          clearTimeout(entry.timeoutId);
          entry.reject(new Error('WebSocket connection closed during upload'));
        });
        pendingDocUploadRef.current.clear();
        setIsReconnecting(true);
        if (event.code !== 1000) {
          setError('Secure connection lost. Reconnecting...');
        }
        
        const memToken = getInMemoryToken();
        const token = memToken.accessToken;
        const expiresAt = memToken.expiresAt;
        const activeAcc = localStorage.getItem('deriv_active_account');
        
        if (token && activeAcc) {
          if (expiresAt && Date.now() > expiresAt) {
            void refreshAccessToken().then((ok) => {
              const updated = getInMemoryToken();
              const nextToken = ok && updated.accessToken ? updated.accessToken : token;
              const delay = getReconnectDelay(attempt);
              authReconnectTimeout.current = setTimeout(() => connectAuthRef.current(nextToken, activeAcc, attempt + 1), delay);
            });
            return;
          }
          const delay = getReconnectDelay(attempt);
          authReconnectTimeout.current = setTimeout(() => connectAuthRef.current(token, activeAcc, attempt + 1), delay);
        }
      };
    } catch (err: unknown) {
      if (import.meta.env.DEV) {
        console.warn('[Deriv Auth] Connection attempt error:', err);
      }
      setIsReconnecting(true);
      const delay = getReconnectDelay(attempt);
      authReconnectTimeout.current = setTimeout(() => connectAuthRef.current(token, accountId, attempt + 1), delay);
    }
  }, [getReconnectDelay]);

  const initAuth = useCallback(async () => {
    const hasPendingCallbackCode = (() => {
      try {
        return new URLSearchParams(window.location.search).has('code');
      } catch {
        return false;
      }
    })();

    setIsAuthLoading(true);
    let memToken = getInMemoryToken();
    const isClientExpired = Boolean(memToken.expiresAt && Date.now() > memToken.expiresAt - 60_000);

    // Recover session if no token in memory or if client-predicted expiry is near/past
    if (!memToken.accessToken || isClientExpired) {
      if (memToken.accessToken && isClientExpired) {
        await refreshAccessToken();
      }
      memToken = getInMemoryToken();
      if (!memToken.accessToken) {
        const recovered = await recoverSession();
        if (recovered) {
          memToken = getInMemoryToken();
        }
      }
    }

    let accessToken = memToken.accessToken;
    if (!accessToken) {
      if (!hasPendingCallbackCode) {
        setIsAuthLoading(false);
      }
      return;
    }

    try {
      let accountsList: DerivAccount[] = [];
      let attempts = 0;
      let lastError: unknown = null;

      while (attempts < 3) {
        try {
          accountsList = await getAccountsInfo(accessToken);
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          const msg = err instanceof Error ? err.message : String(err);
          const isUnauthorized =
            msg.includes('401') ||
            msg.includes('Unauthorized') ||
            msg.toLowerCase().includes('invalid_token') ||
            msg.toLowerCase().includes('invalidtoken');

          if (isUnauthorized && attempts === 0) {
            const refreshed = await refreshAccessToken();
            if (refreshed) {
              const fresh = getInMemoryToken();
              if (fresh.accessToken) {
                accessToken = fresh.accessToken;
                memToken = fresh;
                attempts++;
                continue;
              }
            }
          }

          attempts++;
          if (attempts < 3) {
            await new Promise((r) => setTimeout(r, 900));
          }
        }
      }

      if (lastError && accountsList.length === 0) {
        const errorMessage = lastError instanceof Error ? lastError.message : String(lastError);
        const isUnauthorized =
          errorMessage.includes('401') ||
          errorMessage.includes('Unauthorized') ||
          errorMessage.toLowerCase().includes('invalid_token') ||
          errorMessage.toLowerCase().includes('invalidtoken');

        if (isUnauthorized) {
          await performLogout();
          setAccount(null);
          setAvailableAccounts([]);
          setIsAuthLoading(false);
          setError('Session expired. Please login again.');
          return;
        } else {
          // Transient network failure during auth initialization - retry quietly without losing session
          setIsAuthLoading(false);
          setIsReconnecting(true);
          setTimeout(() => {
            void initAuth();
          }, 2500);
          return;
        }
      }

      syncStoredAccounts(accountsList);

      const safeLocGet = (key: string): string | null => {
        try {
          return localStorage.getItem(key);
        } catch {
          return null;
        }
      };
      const safeLocSet = (key: string, val: string) => {
        try {
          localStorage.setItem(key, val);
        } catch {
          // ignore
        }
      };

      let activeAccountId = safeLocGet('deriv_active_account');
      let activeAccount = accountsList.find((a) => a.loginid === activeAccountId);

      if (!activeAccount && accountsList.length > 0) {
        activeAccount = accountsList[0];
        activeAccountId = String(activeAccount.loginid);
        safeLocSet('deriv_active_account', activeAccountId!);
      }

      if (activeAccount) {
        const storedEmail = safeLocGet('deriv_user_email') || '';
        setAccount({
          loginid: String(activeAccount.loginid),
          balance: Number(activeAccount.balance),
          currency: String(activeAccount.currency),
          email: storedEmail || String(activeAccount.email),
          is_virtual: Boolean(activeAccount.is_virtual),
          ...(activeAccount.client_id ? { client_id: activeAccount.client_id } : {}),
          ...(activeAccount.name ? { name: activeAccount.name } : {}),
        });
        setAccountStatus(null);
        connectAuth(accessToken, activeAccountId!);
        void bindTelegramSession(accessToken, memToken.expiresAt, memToken.refreshToken);
      }
      setIsAuthLoading(false);
    } catch {
      setIsAuthLoading(false);
      setIsReconnecting(true);
      setTimeout(() => {
        void initAuth();
      }, 2500);
    }
  }, [connectAuth, syncStoredAccounts]);

  // Keep ProposalEngine's WebSockets synchronized with the active connections in this hook
  useEffect(() => {
    ProposalEngine.getInstance().syncWebSockets(publicWs.current, authWs.current);
  }, [isConnected, publicWs.current, authWs.current]);

  useEffect(() => {
    connectPublic();
    void initAuth();

    // Ensure OAuth callback safety fallback if callback exchange clears URL
    const authSafetyTimer = setTimeout(() => {
      setIsAuthLoading(false);
    }, 10000);

    const handleAuthStateChanged = () => {
      if (import.meta.env.DEV) {
        console.log('[DERIV] Auth state changed event received, re-initializing auth...');
      }
      void initAuth();
    };

    const handleCallbackFailed = () => {
      setIsAuthLoading(false);
    };

    window.addEventListener('AUTH_STATE_CHANGED', handleAuthStateChanged);
    window.addEventListener('OAUTH_CALLBACK_FAILED', handleCallbackFailed);
    
    return () => {
      clearTimeout(authSafetyTimer);
      window.removeEventListener('AUTH_STATE_CHANGED', handleAuthStateChanged);
      window.removeEventListener('OAUTH_CALLBACK_FAILED', handleCallbackFailed);
      
      if (pingIntervalPublic.current) clearInterval(pingIntervalPublic.current);
      if (pingIntervalAuth.current) clearInterval(pingIntervalAuth.current);
      if (publicReconnectTimeout.current) clearTimeout(publicReconnectTimeout.current);
      if (authReconnectTimeout.current) clearTimeout(authReconnectTimeout.current);
      if (profitTableDebounceRef.current) clearTimeout(profitTableDebounceRef.current);
      if (historyLoadingTimeoutRef.current) clearTimeout(historyLoadingTimeoutRef.current);
      if (contractsForPrefetchTimerRef.current) clearTimeout(contractsForPrefetchTimerRef.current);
      
      safeCloseSocket(publicWs.current);
      publicWs.current = null;
      
      safeCloseSocket(authWs.current);
      authWs.current = null;
    };
  }, [connectPublic, initAuth]);

  const send = useCallback((payload: Record<string, unknown>) => {
    if (import.meta.env.DEV) {
      console.log('[DEBUG] Sending payload:', payload);
    }
    
    // Route to appropriate WebSocket
    // General market data (ticks, active_symbols) always goes to publicWs
    // Authenticated data (buy, sell, balance, history) AND personalized proposals go to authWs if available
    const requestType = String(payload.msg_type || Object.keys(payload)[0]);
    const isAlwaysPublic = ['ticks', 'active_symbols'].includes(requestType);
    const isForget = ['forget', 'forget_all'].includes(requestType);

    const authRequiredTypes = ['buy', 'portfolio', 'balance', 'sell', 'proposal'];
    if (authRequiredTypes.includes(requestType)) {
      const isAuthorized = authWs.current?.readyState === WebSocket.OPEN;
      if (!isAuthorized && getInMemoryToken().accessToken) {
        // Only throw if the user is supposed to be logged in but WS isn't ready
        throw new Error('WebSocket not authorized');
      }
    }

    let targetWs: WebSocket | null;
    if (isAlwaysPublic) {
      targetWs = publicWs.current;
    } else if (isForget) {
      // Send forget to whichever WS is open — auth first (proposals go there when logged in), fallback to public
      targetWs = authWs.current?.readyState === WebSocket.OPEN
        ? authWs.current
        : publicWs.current;
    } else {
      // Authenticated requests (buy, sell, proposal, balance etc.)
      targetWs = authWs.current?.readyState === WebSocket.OPEN
        ? authWs.current
        : publicWs.current;
    }

    if (targetWs?.readyState === WebSocket.OPEN) {
      if (payload.buy) {
        setIsTrading(true);
        // Clear this specific proposal from state immediately to prevent re-use
        // until a new one arrives from the WebSocket.
        const type = (payload.passthrough as Record<string, unknown>)?.type as string;
        if (type) {
          const snapshotProp = latestProposalsRef.current[type];
          if (snapshotProp) {
            boughtProposalSnapshotsRef.current[String(payload.buy)] = {
              proposal: snapshotProp,
              params: lastProposalParams.current[type],
            };
          }
          delete latestProposalsRef.current[type];
          setProposals(prev => {
            const next = { ...prev };
            delete next[type];
            return next;
          });
          delete proposalIds.current[type];
          delete proposalSubIds.current[type];
          // Increment trigger to force TradeForm to re-subscribe immediately
          setProposalTrigger(prev => prev + 1);
        }
      }
      const outbound = payload.req_id ? payload : { ...payload, req_id: nextReqId() };
      targetWs.send(JSON.stringify(outbound));
    }
  }, [nextReqId]);

  const tickSubscriptionId = useRef<string | null>(null);

  const subscribeTicks = useCallback((symbol: string) => {
    if (!symbol) return;
    activeTickSymbolRef.current = symbol;
    if (publicWs.current?.readyState !== WebSocket.OPEN) return;
    if (tickSubscriptionId.current) {
      publicWs.current.send(JSON.stringify({ forget: tickSubscriptionId.current, req_id: nextReqId() }));
      tickSubscriptionId.current = null;
    }
    publicWs.current.send(JSON.stringify({ ticks: symbol, subscribe: 1, req_id: nextReqId() }));
  }, [nextReqId]);

  const unsubscribeTicks = useCallback(() => {
    activeTickSymbolRef.current = null;
    if (publicWs.current?.readyState === WebSocket.OPEN) {
      publicWs.current.send(JSON.stringify({ forget_all: 'ticks', req_id: nextReqId() }));
    }
    tickSubscriptionId.current = null;
  }, [nextReqId]);

  const login = useCallback(async () => {
    try {
      const { initiateOAuthFlow } = await import('../src/services/authService');
      await initiateOAuthFlow('login');
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not initialize login. Please check your browser security settings.'
      );
    }
  }, []);

  const signup = useCallback(async () => {
    try {
      const [{ initiateOAuthFlow }, { buildFullPermissionScope }] = await Promise.all([
        import('../src/services/authService'),
        import('../src/services/derivApiService'),
      ]);
      await initiateOAuthFlow('signup', buildFullPermissionScope());
    } catch (err: unknown) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'Could not initialize signup. Please check your browser security settings.'
      );
    }
  }, []);

  const logout = useCallback(async () => {
    // 1. Cancel pending auth reconnect timeouts
    if (authReconnectTimeout.current) {
      clearTimeout(authReconnectTimeout.current);
      authReconnectTimeout.current = null;
    }
    if (pingIntervalAuth.current) {
      clearInterval(pingIntervalAuth.current);
      pingIntervalAuth.current = null;
    }

    // 2. Detach event listeners and close WebSocket immediately
    if (authWs.current) {
      authWs.current.onopen = null;
      authWs.current.onmessage = null;
      authWs.current.onerror = null;
      authWs.current.onclose = null;
      if (authWs.current.readyState === WebSocket.OPEN || authWs.current.readyState === WebSocket.CONNECTING) {
        authWs.current.close();
      }
      authWs.current = null;
    }

    // 3. Clear auth state and tokens across memory and storage
    const { performLogout } = await import('../src/services/authService');
    await performLogout();

    // 4. Reset React state
    connectedAccountIdRef.current = null;
    setAccount(null);
    setAvailableAccounts([]);
    setHistory([]);
    setStatementTransactions([]);
    setOpenPositions({});
    setAccountStatus(null);
    setRealAccountStatus(null);
    setKycAuthStatus(null);
    setRealKycAuthStatus(null);
    setIsReconnecting(false);
    setIsAuthLoading(false);
    setError(null);
    clearProposals();

    // 5. Preserve Telegram Mini App hash (#tgWebAppData) when inside Telegram; otherwise navigate to root
    if (isTelegramMiniApp()) {
      try {
        window.history.replaceState({}, '', '/' + (window.location.hash || ''));
      } catch {
        // ignore
      }
    } else {
      window.location.href = '/';
    }
  }, [clearProposals]);

  const switchAccount = useCallback(async (loginid: string) => {
    const token = getInMemoryToken().accessToken;
    if (token) {
      localStorage.setItem('deriv_active_account', loginid);
      const targetAcc = availableAccounts.find(a => a.loginid === loginid);
      if (targetAcc) {
        const storedEmail = localStorage.getItem('deriv_user_email') || '';
        setAccount({
          ...targetAcc,
          email: storedEmail || targetAcc.email,
        });
      }
      setAccountStatus(null);
      setIsAccountStatusLoading(true);
      setHistory([]);
      setStatementTransactions([]);
      setOpenPositions({});
      profitTableInFlightRef.current = false;
      statementInFlightRef.current = false;
      lastProfitTableAtRef.current = 0;
      lastStatementAtRef.current = 0;
      safeCloseSocket(authWs.current);
      authWs.current = null;
      connectAuth(token, loginid);
    } else {
      login();
    }
  }, [availableAccounts, connectAuth, login]);

  const subscribeProposal = useCallback((params: {
    underlying_symbol?: string;
    symbol?: string;
    contract_type: TradeType;
    amount: number;
    basis?: 'stake' | 'payout';
    duration?: number;
    duration_unit?: string;
    barrier?: string;
    currency?: string;
    multiplier?: number;
    cancellation?: string;
    limit_order?: {
      take_profit?: number;
      stop_loss?: number;
    };
    req_id?: number;
  }, force: boolean = false) => {
    const symbol = params.symbol || params.underlying_symbol;
    if (!symbol) return;

    const type = params.contract_type;
    const isMultiplier = type === 'MULTUP' || type === 'MULTDOWN';
    const requestedBasis: 'stake' | 'payout' = isMultiplier ? 'stake' : (params.basis === 'payout' ? 'payout' : 'stake');
    const currency = params.currency || account?.currency || 'USD';
    const currencyCfg = getCurrencyConfig(currency);
    const minStake = isMultiplier ? Math.max(1, Number(currencyCfg.min) || 1) : (Number(currencyCfg.min) || 0.35);

    // Determine target WS before doing any checks
    const targetWs = authWs.current?.readyState === WebSocket.OPEN ? authWs.current : publicWs.current;
    if (!targetWs || targetWs.readyState !== WebSocket.OPEN) return;

    // Deriv rejects Deal Cancellation combined with TP/SL on MULTUP/MULTDOWN
    const cleanCancellation = isMultiplier && params.cancellation ? String(params.cancellation).trim() : '';
    const cleanLimitOrder = isMultiplier && !cleanCancellation && params.limit_order
      ? {
          ...(params.limit_order.take_profit !== undefined && params.limit_order.take_profit > 0
            ? { take_profit: Number(params.limit_order.take_profit.toFixed(currencyCfg.decimals)) }
            : {}),
          ...(params.limit_order.stop_loss !== undefined && params.limit_order.stop_loss > 0
            ? { stop_loss: Number(params.limit_order.stop_loss.toFixed(currencyCfg.decimals)) }
            : {}),
        }
      : undefined;
    const hasValidLimitOrder = Boolean(
      cleanLimitOrder && (cleanLimitOrder.take_profit !== undefined || cleanLimitOrder.stop_loss !== undefined)
    );

    const normalizedForCompare = {
      symbol,
      contract_type: type,
      amount: Number(params.amount),
      basis: requestedBasis,
      duration: isMultiplier ? 0 : Number(params.duration),
      duration_unit: isMultiplier ? '' : (params.duration_unit || ''),
      barrier: isMultiplier ? '' : (params.barrier || ''),
      multiplier: isMultiplier ? Number(params.multiplier || 100) : undefined,
      cancellation: cleanCancellation || undefined,
      limit_order: hasValidLimitOrder ? cleanLimitOrder : undefined,
      currency,
    };

    // Check if params AND WebSocket are the same to prevent duplicate subscriptions
    const currentParamsStr = JSON.stringify(normalizedForCompare);
    const existingParams = lastProposalParams.current[type];
    const isSameParams = existingParams && currentParamsStr === JSON.stringify(existingParams);
    const isSameWs = proposalWs.current[type] === targetWs;

    if (!force && isSameParams && isSameWs && (proposalIds.current[type] || pendingProposals.current.has(type))) {
      return;
    }

    // Forget old subscription stream if open
    if (proposalSubIds.current[type] || proposalIds.current[type]) {
      const oldSubId = proposalSubIds.current[type];
      const oldWs = proposalWs.current[type];

      if (oldSubId) {
        if (oldWs && oldWs.readyState === WebSocket.OPEN) {
          oldWs.send(JSON.stringify({ forget: oldSubId, req_id: nextReqId() }));
        } else {
          send({ forget: oldSubId });
        }
      }

      delete proposalIds.current[type];
      delete proposalSubIds.current[type];
      delete proposalWs.current[type];
    }

    lastProposalParams.current[type] = normalizedForCompare;
    proposalWs.current[type] = targetWs;
    pendingProposals.current.add(type);
    setTimeout(() => {
      pendingProposals.current.delete(type);
    }, 4000);

    setError(null);

    if (isMultiplier) {
      const normalizedStake = Math.max(minStake, Number(Number(params.amount).toFixed(currencyCfg.decimals)));
      lastResolvedStakeRef.current[type] = normalizedStake;
      const req_id = params.req_id || nextReqId();
      activeProposalReqIdsRef.current[type] = req_id;

      const payload: any = {
        proposal: 1,
        subscribe: 1,
        basis: 'stake',
        currency,
        contract_type: type,
        amount: normalizedStake,
        multiplier: Number(params.multiplier || 100),
        req_id,
      };
      if (cleanCancellation) {
        payload.cancellation = cleanCancellation;
      } else if (hasValidLimitOrder) {
        payload.limit_order = cleanLimitOrder;
      }
      if (targetWs.url.includes('api.derivws.com')) {
        payload.underlying_symbol = symbol;
      } else {
        payload.symbol = symbol;
      }
      targetWs.send(JSON.stringify(payload));
      return;
    }

    const ratioKey = [symbol, type, params.duration, params.duration_unit, params.barrier || '', currency].join('|');

    if (requestedBasis === 'payout') {
      const cachedRatio = lastProposalRatioRef.current[ratioKey];
      if (!cachedRatio || !Number.isFinite(cachedRatio) || cachedRatio <= 0) {
        // api.derivws.com enforces basis='stake'. Probe once to calibrate exact stake for target payout.
        const probeReqId = nextReqId();
        activeProposalReqIdsRef.current[type] = probeReqId;
        payoutCalibrationPendingRef.current.set(probeReqId, {
          type,
          params: normalizedForCompare,
          ratioKey,
          targetPayout: Number(params.amount),
          targetWs,
        });
        setTimeout(() => {
          payoutCalibrationPendingRef.current.delete(probeReqId);
        }, 6000);

        const probeAmount = Math.max(minStake, Math.min(10, Number(params.amount) || 10));
        const probePayload: any = {
          proposal: 1,
          basis: 'stake',
          currency,
          contract_type: type,
          amount: Number(probeAmount.toFixed(currencyCfg.decimals)),
          duration: params.duration,
          duration_unit: params.duration_unit,
          ...(params.barrier ? { barrier: params.barrier } : {}),
          req_id: probeReqId,
        };
        if (targetWs.url.includes('api.derivws.com')) {
          probePayload.underlying_symbol = symbol;
        } else {
          probePayload.symbol = symbol;
        }
        targetWs.send(JSON.stringify(probePayload));
        return;
      }

      const solvedStake = Math.max(
        minStake,
        Number((Number(params.amount) * cachedRatio).toFixed(currencyCfg.decimals))
      );
      lastResolvedStakeRef.current[type] = solvedStake;

      const req_id = params.req_id || nextReqId();
      activeProposalReqIdsRef.current[type] = req_id;
      const payload: any = {
        proposal: 1,
        subscribe: 1,
        basis: 'stake',
        currency,
        contract_type: type,
        amount: solvedStake,
        duration: params.duration,
        duration_unit: params.duration_unit,
        ...(params.barrier ? { barrier: params.barrier } : {}),
        req_id,
      };
      if (targetWs.url.includes('api.derivws.com')) {
        payload.underlying_symbol = symbol;
      } else {
        payload.symbol = symbol;
      }
      targetWs.send(JSON.stringify(payload));
      return;
    }

    // Standard basis === 'stake'
    const normalizedStake = Math.max(minStake, Number(Number(params.amount).toFixed(currencyCfg.decimals)));
    lastResolvedStakeRef.current[type] = normalizedStake;
    const req_id = params.req_id || nextReqId();
    activeProposalReqIdsRef.current[type] = req_id;

    const payload: any = {
      proposal: 1,
      subscribe: 1,
      basis: 'stake',
      currency,
      contract_type: type,
      amount: normalizedStake,
      duration: params.duration,
      duration_unit: params.duration_unit,
      ...(params.barrier ? { barrier: params.barrier } : {}),
      req_id,
    };

    if (targetWs.url.includes('api.derivws.com')) {
      payload.underlying_symbol = symbol;
    } else {
      payload.symbol = symbol;
    }

    if (import.meta.env.DEV) {
      console.log(`[DERIV] Subscribing to live payout for ${payload.contract_type} on ${payload.underlying_symbol || payload.symbol} via ${targetWs?.url || 'unknown'}`);
    }

    targetWs.send(JSON.stringify(payload));
  }, [account?.currency, nextReqId, send]);

  const getHistory = useCallback(() => {
    requestProfitTable({ force: true, showLoading: true });
    requestStatement(50, true);
  }, [requestProfitTable, requestStatement]);

  const getDepositHistory = useCallback(() => {
    if (authWs.current?.readyState === WebSocket.OPEN) {
      authWs.current.send(JSON.stringify({ statement: 1, action_type: 'deposit', description: 1, req_id: nextReqId() }));
    }
  }, [nextReqId]);

  const fetchStatement = useCallback((limit: number = 100) => {
    requestStatement(limit, true);
  }, [requestStatement]);

  const sellContract = useCallback((contractId: number, price: number = 0) => {
    const pos = openPositions[contractId];
    if (pos && !canSellContract(pos)) {
      console.warn(`[SELL PREVENTED] Contract ${contractId} is not valid to sell.`);
      setOpenPositions(prev => {
        if (!prev[contractId]) return prev;
        return {
          ...prev,
          [contractId]: {
            ...prev[contractId],
            is_valid_to_sell: 0,
            isValidToSell: false,
          }
        };
      });
      setHistory(prev => prev.map(h => Number(h.contract_id) === contractId ? { ...h, is_valid_to_sell: 0, isValidToSell: false } : h));
      setSellErrors(prev => ({ ...prev, [contractId]: 'This contract can no longer be sold before expiry.' }));
      if (authWs.current?.readyState === WebSocket.OPEN) {
        authWs.current.send(JSON.stringify({ proposal_open_contract: 1, contract_id: contractId, req_id: nextReqId() }));
      }
      return;
    }
    send({ sell: contractId, price });
  }, [nextReqId, openPositions, send]);

  const updateContractLimitOrder = useCallback((contractId: number, limitOrder: { take_profit?: number | null; stop_loss?: number | null }) => {
    if (!authWs.current || authWs.current.readyState !== WebSocket.OPEN) {
      setError('Authenticated connection required to update contract limits.');
      return;
    }
    authWs.current.send(JSON.stringify({
      contract_update: 1,
      contract_id: contractId,
      limit_order: limitOrder,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const cancelContract = useCallback((contractId: number) => {
    if (!authWs.current || authWs.current.readyState !== WebSocket.OPEN) {
      setError('Authenticated connection required to cancel contract.');
      return;
    }
    authWs.current.send(JSON.stringify({
      cancel: contractId,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const resetBalance = useCallback(async () => {
    if (!account || !account.is_virtual) {
      setError('Cannot topup real account via this method');
      return;
    }
    const token = getInMemoryToken().accessToken;
    if (!token) return;

    try {
      if (import.meta.env.DEV) {
        console.log('[DEBUG] Requesting virtual topup via REST');
      }
      await resetDemoBalanceRest(account.loginid, token);
      setSuccess('Demo balance reset successfully');
      
      // Update balance by re-fetching
      if (authWs.current?.readyState === WebSocket.OPEN) {
        authWs.current.send(JSON.stringify({ balance: 1, req_id: nextReqId() }));
      }
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to reset demo balance');
    }
  }, [account, nextReqId]);

  const fetchWallets = useCallback(async (conversionCurrency?: string) => {
    const token = getInMemoryToken().accessToken;
    if (!token) return [];
    setIsWalletsLoading(true);
    setWalletsError(null);
    try {
      const list = await getWalletList(token, conversionCurrency);
      setWallets(list);
      return list;
    } catch (e: unknown) {
      const status = (e as { status?: number })?.status;
      if (status === 403) {
        setWalletsError('Multi-currency Wallets require the "payment" OAuth scope. You can still use Deriv Official Cashier for all deposits & withdrawals.');
      } else if (status === 401) {
        setWalletsError('Your Deriv session has expired. Please sign in again.');
      } else {
        setWalletsError(e instanceof Error ? e.message : 'Unable to load Deriv Wallets right now.');
        console.warn('[Deriv Wallets] Error fetching wallet list:', e);
      }
      return [];
    } finally {
      setIsWalletsLoading(false);
    }
  }, []);

  const fetchWalletTransactions = useCallback(async (walletType: string = 'main', params?: any) => {
    const token = getInMemoryToken().accessToken;
    if (!token) return null;
    try {
      const res = await getWalletTransactions(token, walletType, params);
      const txList = Array.isArray(res?.data) ? res.data : (res?.data?.transactions || []);
      setWalletTransactions(txList);
      return res;
    } catch (e: unknown) {
      const status = (e as { status?: number })?.status;
      if (status === 403) {
        throw new Error('Wallet transactions require the "payment" OAuth scope. Enable it in your Deriv app settings and VITE_DERIV_SCOPE.');
      }
      if (status === 401) {
        throw new Error('Your Deriv session has expired. Please sign in again.');
      }
      console.warn('[Deriv Wallets] Error fetching wallet transactions:', e);
      throw e instanceof Error ? e : new Error('Failed to load wallet transactions');
    }
  }, []);

  const refreshAccounts = useCallback(async () => {
    const token = getInMemoryToken().accessToken;
    if (!token) return [];
    const updatedAccounts = await getAccountsInfo(token);
    syncStoredAccounts(updatedAccounts);
    const activeId = localStorage.getItem('deriv_active_account');
    const matched = updatedAccounts.find(a => a.loginid === activeId);
    if (matched) {
      const storedEmail = localStorage.getItem('deriv_user_email') || '';
      setAccount({
        ...matched,
        email: storedEmail || matched.email,
      });
    }
    return updatedAccounts;
  }, [syncStoredAccounts]);

  const realAccountObj = React.useMemo(
    () =>
      availableAccounts.find(acc => !acc.is_virtual && acc.currency === 'USD') ||
      availableAccounts.find(acc => !acc.is_virtual) ||
      null,
    [availableAccounts]
  );

  const clientId = React.useMemo<string | null>(() => {
    const fromAccounts =
      account?.client_id ||
      realAccountObj?.client_id ||
      availableAccounts.find(a => Boolean(a.client_id))?.client_id;
    if (fromAccounts) return String(fromAccounts);

    const fromSettingsOrStatus =
      accountSettings?.client_id ||
      realAccountStatus?.client_id ||
      accountStatus?.client_id;
    if (fromSettingsOrStatus) return String(fromSettingsOrStatus);

    const fromWalletTx = walletTransactions.find(
      tx => tx.metadata?.source_client_id || tx.metadata?.destination_client_id
    );
    const walletClient = fromWalletTx?.metadata?.source_client_id || fromWalletTx?.metadata?.destination_client_id;
    if (walletClient) return String(walletClient);

    if (realAccountObj?.loginid) return realAccountObj.loginid;
    return account?.loginid || null;
  }, [account, realAccountObj, availableAccounts, accountSettings, realAccountStatus, accountStatus, walletTransactions]);

  const refreshKycLinks = useCallback(async () => {
    try {
      const res = await fetch(apiUrl(`/api/kyc-links?t=${Date.now()}`), {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) return;
      const json = await res.json();
      setKycLinks({
        poiUrl: validateSafeHttpsUrl(json?.poiUrl) || DEFAULT_PROFILE_LINKS.poiUrl,
        poaUrl: validateSafeHttpsUrl(json?.poaUrl) || DEFAULT_PROFILE_LINKS.poaUrl,
        personalDetailsUrl: validateSafeHttpsUrl(json?.personalDetailsUrl) || DEFAULT_PROFILE_LINKS.personalDetailsUrl,
        homeAddressUrl: validateSafeHttpsUrl(json?.homeAddressUrl) || DEFAULT_PROFILE_LINKS.homeAddressUrl,
        additionalInformationUrl: validateSafeHttpsUrl(json?.additionalInformationUrl) || DEFAULT_PROFILE_LINKS.additionalInformationUrl,
        taxInformationUrl: validateSafeHttpsUrl(json?.taxInformationUrl) || DEFAULT_PROFILE_LINKS.taxInformationUrl,
        financialAssessmentUrl: validateSafeHttpsUrl(json?.financialAssessmentUrl) || DEFAULT_PROFILE_LINKS.financialAssessmentUrl,
        helpCentreUrl: validateSafeHttpsUrl(json?.helpCentreUrl) || DEFAULT_PROFILE_LINKS.helpCentreUrl,
      });
    } catch {
      // keep existing fallback URLs
    }
  }, []);

  useEffect(() => {
    void refreshKycLinks();
    const onUpdated = () => {
      void refreshKycLinks();
    };
    window.addEventListener('KYC_LINKS_UPDATED', onUpdated);
    return () => window.removeEventListener('KYC_LINKS_UPDATED', onUpdated);
  }, [refreshKycLinks]);

  const refreshCashierLinks = useCallback(async () => {
    try {
      const res = await fetch(apiUrl(`/api/cashier-links?t=${Date.now()}`), {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) return;
      const json = await res.json();
      setCashierLinks({
        depositUsdUrl: validateSafeHttpsUrl(json?.depositUsdUrl) || DEFAULT_CASHIER_LINKS.depositUsdUrl,
        depositP2pUrl: validateSafeHttpsUrl(json?.depositP2pUrl) || DEFAULT_CASHIER_LINKS.depositP2pUrl,
        depositCryptoUrl: validateSafeHttpsUrl(json?.depositCryptoUrl) || DEFAULT_CASHIER_LINKS.depositCryptoUrl,
        withdrawUsdUrl: validateSafeHttpsUrl(json?.withdrawUsdUrl) || DEFAULT_CASHIER_LINKS.withdrawUsdUrl,
        withdrawP2pUrl: validateSafeHttpsUrl(json?.withdrawP2pUrl) || DEFAULT_CASHIER_LINKS.withdrawP2pUrl,
        withdrawCryptoUrl: validateSafeHttpsUrl(json?.withdrawCryptoUrl) || DEFAULT_CASHIER_LINKS.withdrawCryptoUrl,
      });
    } catch {
      // keep existing fallback URLs
    }
  }, []);

  useEffect(() => {
    void refreshCashierLinks();
    const onUpdated = () => {
      void refreshCashierLinks();
    };
    window.addEventListener('CASHIER_LINKS_UPDATED', onUpdated);
    return () => window.removeEventListener('CASHIER_LINKS_UPDATED', onUpdated);
  }, [refreshCashierLinks]);

  const fetchRealAccountStatus = useCallback(async (force: boolean = false) => {
    const token = getInMemoryToken().accessToken;
    const realLoginId = realAccountObj?.loginid;
    if (!token || !realLoginId) {
      setIsRealAccountStatusLoading(false);
      if (!realLoginId) {
        setRealAccountStatus(null);
        setRealKycAuthStatus(null);
      }
      return null;
    }

    if (account && !account.is_virtual && account.loginid === realLoginId && authWs.current?.readyState === WebSocket.OPEN) {
      setIsAccountStatusLoading(true);
      setIsRealAccountStatusLoading(true);
      authWs.current.send(JSON.stringify({ get_account_status: 1, req_id: nextReqId() }));
      authWs.current.send(JSON.stringify({ get_settings: 1, req_id: nextReqId() }));
      authWs.current.send(JSON.stringify({ get_financial_assessment: 1, req_id: nextReqId() }));
      return realAccountStatus;
    }

    const now = Date.now();
    if (!force && realKycFetchInFlightRef.current === realLoginId) {
      return realAccountStatus;
    }
    if (!force && now - lastRealKycFetchedAtRef.current < 15000 && realAccountStatus && realAccountSettings) {
      return realAccountStatus;
    }

    realKycFetchInFlightRef.current = realLoginId;
    setIsRealAccountStatusLoading(true);

    try {
      const wsUrl = await getOtpUrl(realLoginId, token);
      const fetched = await new Promise<{ status: any; settings: any; assessment: any } | null>((resolve) => {
        let settled = false;
        let tempWs: WebSocket | null = null;
        let statusVal: any = null;
        let settingsVal: any = null;
        let assessmentVal: any = null;
        let pendingCount = 3;

        const finish = (val: { status: any; settings: any; assessment: any } | null) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (tempWs) {
            tempWs.onopen = null;
            tempWs.onmessage = null;
            tempWs.onerror = null;
            tempWs.onclose = null;
            try {
              if (tempWs.readyState === WebSocket.OPEN || tempWs.readyState === WebSocket.CONNECTING) {
                tempWs.close(1000, 'Real KYC check complete');
              }
            } catch {
              // ignore
            }
          }
          resolve(val);
        };

        const checkDone = () => {
          pendingCount -= 1;
          if (pendingCount <= 0) {
            finish({ status: statusVal, settings: settingsVal, assessment: assessmentVal });
          }
        };

        const timer = setTimeout(
          () => finish(statusVal || settingsVal || assessmentVal ? { status: statusVal, settings: settingsVal, assessment: assessmentVal } : null),
          9000
        );
        tempWs = new WebSocket(wsUrl);
        tempWs.onopen = () => {
          try {
            tempWs?.send(JSON.stringify({ get_account_status: 1, req_id: 9001 }));
            tempWs?.send(JSON.stringify({ get_settings: 1, req_id: 9002 }));
            tempWs?.send(JSON.stringify({ get_financial_assessment: 1, req_id: 9003 }));
          } catch {
            finish(null);
          }
        };
        tempWs.onmessage = (evt) => {
          try {
            const payload = JSON.parse(evt.data);
            if (payload?.msg_type === 'get_account_status' && payload?.get_account_status) {
              statusVal = payload.get_account_status;
              checkDone();
            } else if (payload?.msg_type === 'get_settings' && payload?.get_settings) {
              settingsVal = payload.get_settings;
              checkDone();
            } else if (payload?.msg_type === 'get_financial_assessment' && payload?.get_financial_assessment) {
              assessmentVal = payload.get_financial_assessment;
              checkDone();
            } else if (payload?.error) {
              checkDone();
            }
          } catch {
            checkDone();
          }
        };
        tempWs.onerror = () => finish(statusVal || settingsVal ? { status: statusVal, settings: settingsVal, assessment: assessmentVal } : null);
        tempWs.onclose = () => finish(statusVal || settingsVal ? { status: statusVal, settings: settingsVal, assessment: assessmentVal } : null);
      });

      if (fetched?.status) {
        setRealAccountStatus(fetched.status);
        lastRealKycFetchedAtRef.current = Date.now();
      }
      if (fetched?.settings) {
        setRealAccountSettings(fetched.settings);
      }
      if (fetched?.assessment) {
        setRealFinancialAssessment(fetched.assessment);
      }
      return fetched?.status || null;
    } catch {
      return null;
    } finally {
      if (realKycFetchInFlightRef.current === realLoginId) {
        realKycFetchInFlightRef.current = null;
      }
      setIsRealAccountStatusLoading(false);
    }
  }, [account, nextReqId, realAccountObj?.loginid, realAccountSettings, realAccountStatus]);

  useEffect(() => {
    if (account?.is_virtual && realAccountObj?.loginid) {
      void fetchRealAccountStatus(false);
    } else if (account?.is_virtual && !realAccountObj) {
      setRealAccountStatus(null);
      setRealKycAuthStatus(null);
      setRealAccountSettings(null);
      setRealFinancialAssessment(null);
      setIsRealAccountStatusLoading(false);
    }
  }, [account?.loginid, account?.is_virtual, realAccountObj?.loginid, fetchRealAccountStatus]);

  const refreshAccountStatus = useCallback(() => {
    if (account?.is_virtual) {
      if (realAccountObj?.loginid) {
        void fetchRealAccountStatus(true);
        return true;
      }
      return false;
    }
    if (authWs.current?.readyState !== WebSocket.OPEN) {
      return false;
    }
    setIsAccountStatusLoading(true);
    setIsRealAccountStatusLoading(true);
    authWs.current.send(JSON.stringify({ get_account_status: 1, req_id: nextReqId() }));
    authWs.current.send(JSON.stringify({ get_settings: 1, req_id: nextReqId() }));
    authWs.current.send(JSON.stringify({ get_financial_assessment: 1, req_id: nextReqId() }));
    return true;
  }, [account?.is_virtual, fetchRealAccountStatus, nextReqId, realAccountObj?.loginid]);

  const sendAuthRpc = useCallback(<T = any>(payload: Record<string, unknown>, timeoutMs: number = 25000): Promise<T> => {
    return new Promise<T>((resolve, reject) => {
      const socket = authWs.current;
      if (!socket || socket.readyState !== WebSocket.OPEN) {
        reject(new Error('Deriv authenticated WebSocket is not connected yet.'));
        return;
      }
      const reqId = nextReqId();
      const timeoutId = setTimeout(() => {
        pendingRpcRequestsRef.current.delete(reqId);
        reject(new Error('Deriv API request timed out. Please try again.'));
      }, timeoutMs);

      pendingRpcRequestsRef.current.set(reqId, { resolve, reject, timeoutId });
      try {
        socket.send(JSON.stringify({ ...payload, req_id: reqId }));
      } catch (err) {
        clearTimeout(timeoutId);
        pendingRpcRequestsRef.current.delete(reqId);
        reject(err instanceof Error ? err : new Error('Failed to send WebSocket request'));
      }
    });
  }, [nextReqId]);

  const refreshKycDetails = useCallback(async () => {
    if (account?.is_virtual) {
      if (!realAccountObj?.loginid) {
        setKycError('Create your Real Deriv account first to verify POI/POA and check live KYC status.');
        return null;
      }
      setIsKycLoading(true);
      setKycError(null);
      setKycErrorCode(null);
      try {
        const fetchedStatus = await fetchRealAccountStatus(true);
        return {
          accountStatus: fetchedStatus || realAccountStatus,
          kycAuthStatus: realKycAuthStatus,
          accountSettings,
        };
      } finally {
        setIsKycLoading(false);
      }
    }

    if (authWs.current?.readyState !== WebSocket.OPEN) {
      setKycError('Connect your Real Deriv account to check live KYC verification status.');
      return null;
    }
    setIsKycLoading(true);
    setKycError(null);
    setKycErrorCode(null);

    try {
      const tasks: Array<Promise<any>> = [
        sendAuthRpc({ get_account_status: 1 }, 10000),
        sendAuthRpc({ kyc_auth_status: 1 }, 10000),
        sendAuthRpc({ get_settings: 1 }, 10000),
        sendAuthRpc({ get_financial_assessment: 1 }, 10000),
      ];
      if (residenceList.length === 0) {
        tasks.push(sendAuthRpc({ residence_list: 1 }, 10000));
      }

      const results = await Promise.allSettled(tasks);
      const statusRes = results[0];
      const kycRes = results[1];
      const settingsRes = results[2];
      const assessmentRes = results[3];
      const resListRes = results[4];

      if (statusRes.status === 'fulfilled' && statusRes.value?.get_account_status) {
        setAccountStatus(statusRes.value.get_account_status);
        setRealAccountStatus(statusRes.value.get_account_status);
        lastRealKycFetchedAtRef.current = Date.now();
      }
      if (kycRes.status === 'fulfilled' && kycRes.value?.kyc_auth_status) {
        setKycAuthStatus(kycRes.value.kyc_auth_status);
        setRealKycAuthStatus(kycRes.value.kyc_auth_status);
      }
      if (settingsRes.status === 'fulfilled' && settingsRes.value?.get_settings) {
        setAccountSettings(settingsRes.value.get_settings);
        setRealAccountSettings(settingsRes.value.get_settings);
      }
      if (assessmentRes.status === 'fulfilled' && assessmentRes.value?.get_financial_assessment) {
        setFinancialAssessment(assessmentRes.value.get_financial_assessment);
        setRealFinancialAssessment(assessmentRes.value.get_financial_assessment);
      }
      if (resListRes && resListRes.status === 'fulfilled' && Array.isArray(resListRes.value?.residence_list)) {
        setResidenceList(resListRes.value.residence_list);
      }

      // Only report error codes for informational scope detection without breaking the flow if get_account_status succeeded
      const permissionReject = [kycRes, settingsRes].find(
        (r): r is PromiseRejectedResult => r.status === 'rejected'
      );
      if (permissionReject) {
        const err = permissionReject.reason as Error & { code?: string };
        setKycErrorCode(err?.code || 'PermissionDenied');
        if (statusRes.status === 'rejected') {
          setKycError(err?.message || 'Unable to fetch KYC status from Deriv.');
        }
      }

      return {
        accountStatus: statusRes.status === 'fulfilled' ? statusRes.value?.get_account_status : accountStatus,
        kycAuthStatus: kycRes.status === 'fulfilled' ? kycRes.value?.kyc_auth_status : kycAuthStatus,
        accountSettings: settingsRes.status === 'fulfilled' ? settingsRes.value?.get_settings : accountSettings,
      };
    } finally {
      setIsKycLoading(false);
    }
  }, [account?.is_virtual, accountSettings, accountStatus, fetchRealAccountStatus, kycAuthStatus, realAccountObj?.loginid, realAccountStatus, realKycAuthStatus, residenceList.length, sendAuthRpc]);

  const updateKycSettings = useCallback(async (fields: Record<string, unknown>) => {
    setIsKycLoading(true);
    setKycError(null);
    setKycErrorCode(null);
    try {
      const cleaned: Record<string, unknown> = {};
      Object.entries(fields).forEach(([key, val]) => {
        if (val !== undefined && val !== null && String(val).trim() !== '') {
          cleaned[key] = typeof val === 'string' ? val.trim() : val;
        }
      });
      const res = await sendAuthRpc({ set_settings: 1, ...cleaned });
      await refreshKycDetails();
      return res;
    } catch (err: unknown) {
      const e = err as Error & { code?: string };
      setKycError(e?.message || 'Failed to update profile settings on Deriv.');
      setKycErrorCode(e?.code || null);
      throw err;
    } finally {
      setIsKycLoading(false);
    }
  }, [refreshKycDetails, sendAuthRpc]);

  const submitIdentityVerificationDocument = useCallback(async (params: {
    issuingCountry: string;
    documentType: string;
    documentNumber: string;
    additionalNumber?: string;
  }) => {
    setIsKycLoading(true);
    setKycError(null);
    setKycErrorCode(null);
    try {
      const payload: Record<string, unknown> = {
        identity_verification_document_add: 1,
        issuing_country: params.issuingCountry.trim().toLowerCase(),
        document_type: params.documentType.trim(),
        document_number: params.documentNumber.trim(),
      };
      if (params.additionalNumber && params.additionalNumber.trim()) {
        payload.additional_document_number = params.additionalNumber.trim();
      }
      const res = await sendAuthRpc(payload);
      await refreshKycDetails();
      return res;
    } catch (err: unknown) {
      const e = err as Error & { code?: string };
      setKycError(e?.message || 'Identity verification submission failed.');
      setKycErrorCode(e?.code || null);
      throw err;
    } finally {
      setIsKycLoading(false);
    }
  }, [refreshKycDetails, sendAuthRpc]);

  const uploadKycDocument = useCallback(async (
    file: File,
    params: DerivDocumentUploadParams
  ) => {
    const socket = authWs.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Deriv authenticated WebSocket is not connected.');
    }
    if (file.size <= 0) {
      throw new Error('Selected file is empty.');
    }
    if (file.size > MAX_KYC_FILE_BYTES) {
      throw new Error('File exceeds Deriv 8 MB maximum limit.');
    }
    const format = params.documentFormat || detectDerivDocumentFormat(file);
    if (!format) {
      throw new Error('Unsupported file format. Please upload PNG, JPG, JPEG, or PDF.');
    }

    setIsKycLoading(true);
    setKycError(null);
    setKycErrorCode(null);

    try {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const expectedChecksum = computeMd5Hex(bytes);
      const reqId = nextReqId();

      const uploadResult = await new Promise<any>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          pendingDocUploadRef.current.delete(reqId);
          reject(new Error('Document upload timed out. Please try a smaller file or stable connection.'));
        }, 60000);

        pendingDocUploadRef.current.set(reqId, {
          bytes,
          expectedChecksum,
          resolve,
          reject,
          timeoutId,
        });

        const payload: Record<string, unknown> = {
          document_upload: 1,
          document_type: params.documentType,
          document_format: format,
          file_size: bytes.length,
          expected_checksum: expectedChecksum,
          passthrough: { document_upload: true },
          req_id: reqId,
        };
        if (params.documentId && params.documentId.trim()) {
          payload.document_id = params.documentId.trim();
        }
        if (params.lifetimeValid) {
          payload.lifetime_valid = 1;
        } else if (params.expirationDate && params.expirationDate.trim()) {
          payload.expiration_date = params.expirationDate.trim();
        }
        if (params.pageType) {
          payload.page_type = params.pageType;
        }
        if (params.documentIssuingCountry && params.documentIssuingCountry.trim()) {
          payload.document_issuing_country = params.documentIssuingCountry.trim().toLowerCase();
        }

        if (socket.readyState !== WebSocket.OPEN) {
          clearTimeout(timeoutId);
          pendingDocUploadRef.current.delete(reqId);
          reject(new Error('Deriv authenticated WebSocket closed before upload started.'));
          return;
        }

        socket.send(JSON.stringify(payload));
      });

      await refreshKycDetails();
      return { uploadResult, checksum: expectedChecksum };
    } catch (err: unknown) {
      const e = err as Error & { code?: string };
      setKycError(e?.message || 'Document upload failed.');
      setKycErrorCode(e?.code || null);
      throw err;
    } finally {
      setIsKycLoading(false);
    }
  }, [nextReqId, refreshKycDetails]);

  const poiStatus = React.useMemo<string>(() => {
    const effectiveStatus = account?.is_virtual ? realAccountStatus : (realAccountStatus || accountStatus);
    const effectiveKycAuth = account?.is_virtual ? realKycAuthStatus : (realKycAuthStatus || kycAuthStatus);
    return String(
      effectiveKycAuth?.poi?.status ||
      effectiveKycAuth?.identity?.status ||
      effectiveStatus?.authentication?.identity?.status ||
      'none'
    ).toLowerCase();
  }, [account?.is_virtual, accountStatus, kycAuthStatus, realAccountStatus, realKycAuthStatus]);

  const poaStatus = React.useMemo<string>(() => {
    const effectiveStatus = account?.is_virtual ? realAccountStatus : (realAccountStatus || accountStatus);
    const effectiveKycAuth = account?.is_virtual ? realKycAuthStatus : (realKycAuthStatus || kycAuthStatus);
    return String(
      effectiveKycAuth?.poa?.status ||
      effectiveKycAuth?.document?.status ||
      effectiveStatus?.authentication?.document?.status ||
      'none'
    ).toLowerCase();
  }, [account?.is_virtual, accountStatus, kycAuthStatus, realAccountStatus, realKycAuthStatus]);

  const isPoiVerified = poiStatus === 'verified';
  const isPoaVerified = poaStatus === 'verified';

  const profileCompletion = React.useMemo(() => {
    const hasReal = Boolean(realAccountObj || (account && !account.is_virtual));
    const effectiveStatus = account?.is_virtual ? realAccountStatus : (realAccountStatus || accountStatus);
    const effectiveSettings = account?.is_virtual ? realAccountSettings : (realAccountSettings || accountSettings);
    const effectiveAssessment = account?.is_virtual
      ? realFinancialAssessment
      : (realFinancialAssessment || financialAssessment);

    const statusFlags: string[] = Array.isArray(effectiveStatus?.status)
      ? effectiveStatus.status.map((s: unknown) => String(s).toLowerCase())
      : [];

    const hasNonEmpty = (val: unknown) =>
      val !== undefined && val !== null && String(val).trim().length > 0;

    const personalDetails = Boolean(
      hasReal &&
        hasNonEmpty(effectiveSettings?.first_name) &&
        hasNonEmpty(effectiveSettings?.last_name) &&
        hasNonEmpty(effectiveSettings?.date_of_birth) &&
        (hasNonEmpty(effectiveSettings?.phone) || hasNonEmpty(effectiveSettings?.citizen)) &&
        !statusFlags.includes('personal_details_not_complete') &&
        !statusFlags.includes('personal_details_required')
    );

    const homeAddress = Boolean(
      hasReal &&
        hasNonEmpty(effectiveSettings?.address_line_1) &&
        hasNonEmpty(effectiveSettings?.address_city) &&
        (hasNonEmpty(effectiveSettings?.address_postcode) ||
          hasNonEmpty(effectiveSettings?.country) ||
          hasNonEmpty(effectiveSettings?.country_code)) &&
        !statusFlags.includes('address_not_complete')
    );

    const additionalInformation = Boolean(
      hasReal &&
        (hasNonEmpty(effectiveSettings?.account_opening_reason) ||
          (hasNonEmpty(effectiveSettings?.citizen) && hasNonEmpty(effectiveSettings?.place_of_birth))) &&
        !statusFlags.includes('trading_experience_not_complete') &&
        !statusFlags.includes('additional_information_not_complete')
    );

    const taxInformation = Boolean(
      hasReal &&
        hasNonEmpty(effectiveSettings?.tax_residence) &&
        hasNonEmpty(effectiveSettings?.tax_identification_number) &&
        !statusFlags.includes('tax_information_not_complete') &&
        !statusFlags.includes('tin_not_complete')
    );

    const hasAssessmentFields = Boolean(
      effectiveAssessment &&
        typeof effectiveAssessment === 'object' &&
        Object.keys(effectiveAssessment).some(
          (k) =>
            !['echo_req', 'msg_type', 'req_id'].includes(k) &&
            hasNonEmpty(effectiveAssessment[k])
        )
    );

    const financialAssessmentDone = Boolean(
      hasReal &&
        hasAssessmentFields &&
        !statusFlags.includes('financial_assessment_not_complete') &&
        !statusFlags.includes('financial_information_not_complete')
    );

    return {
      poi: isPoiVerified,
      poa: isPoaVerified,
      personalDetails,
      homeAddress,
      additionalInformation,
      taxInformation,
      financialAssessment: financialAssessmentDone,
    };
  }, [
    account,
    realAccountObj,
    realAccountStatus,
    accountStatus,
    realAccountSettings,
    accountSettings,
    realFinancialAssessment,
    financialAssessment,
    isPoiVerified,
    isPoaVerified,
  ]);

  const kycState = React.useMemo<'verified' | 'pending' | 'rejected' | 'unverified' | 'loading'>(() => {
    if (!account) return 'unverified';
    if (account.is_virtual && !realAccountObj) return 'unverified';

    const effectiveStatus = account.is_virtual ? realAccountStatus : (realAccountStatus || accountStatus);
    const effectiveKycAuth = account.is_virtual ? realKycAuthStatus : (realKycAuthStatus || kycAuthStatus);
    const loadingNow = account.is_virtual ? isRealAccountStatusLoading : isAccountStatusLoading;

    if (loadingNow && !effectiveStatus && !effectiveKycAuth) return 'loading';
    if (!effectiveStatus && !effectiveKycAuth) return 'unverified';

    const identityStatus = poiStatus;
    const docStatus = poaStatus;
    const needsVerification =
      effectiveStatus?.authentication?.needs_verification === 1 ||
      effectiveStatus?.prompt_client_to_authenticate === 1;
    const statusFlags: string[] = Array.isArray(effectiveStatus?.status)
      ? effectiveStatus.status.map((s: unknown) => String(s).toLowerCase())
      : [];

    if (identityStatus === 'rejected' || docStatus === 'rejected') return 'rejected';
    if (identityStatus === 'verified' && (!needsVerification || docStatus === 'verified' || docStatus === 'none')) {
      return 'verified';
    }
    if (statusFlags.includes('authenticated') && !needsVerification && identityStatus !== 'pending' && identityStatus !== 'none') {
      return 'verified';
    }
    if (identityStatus === 'pending' || docStatus === 'pending') return 'pending';
    return 'unverified';
  }, [account, realAccountObj, realAccountStatus, realKycAuthStatus, accountStatus, kycAuthStatus, isAccountStatusLoading, isRealAccountStatusLoading, poiStatus, poaStatus]);

  const createNewRealAccount = useCallback(async (currency: string = 'USD') => {
    const token = getInMemoryToken().accessToken;
    if (!token) {
      throw new Error('Not authenticated with Deriv');
    }
    const res = await createRealAccountRest(token, { currency, account_type: 'real', group: 'row' });
    // Refresh account list, persist to localStorage, and switch WS cleanly
    try {
      const updatedAccounts = await getAccountsInfo(token);
      syncStoredAccounts(updatedAccounts);
      const realAcc =
        updatedAccounts.find(a => !a.is_virtual && a.currency.toUpperCase() === currency.toUpperCase()) ||
        updatedAccounts.find(a => !a.is_virtual);
      if (realAcc) {
        localStorage.setItem('deriv_active_account', realAcc.loginid);
        const storedEmail = localStorage.getItem('deriv_user_email') || '';
        setAccount({
          ...realAcc,
          email: storedEmail || realAcc.email,
        });
        setHistory([]);
        setStatementTransactions([]);
        setOpenPositions({});
        profitTableInFlightRef.current = false;
        statementInFlightRef.current = false;
        lastProfitTableAtRef.current = 0;
        lastStatementAtRef.current = 0;
        safeCloseSocket(authWs.current);
        authWs.current = null;
        connectAuth(token, realAcc.loginid);
      }
    } catch (e) {
      console.warn('Failed to refresh accounts after creation:', e);
    }
    return res;
  }, [connectAuth, syncStoredAccounts]);

  const addDerivWallet = useCallback(async (currency: string) => {
    const token = getInMemoryToken().accessToken;
    if (!token) {
      throw new Error('Sign in with your Deriv account first.');
    }
    const cleanCurrency = currency.trim();
    if (!cleanCurrency) {
      throw new Error('Select a wallet currency.');
    }
    const res = await createRealAccountRest(token, {
      currency: cleanCurrency,
      account_type: 'real',
      group: 'row',
    });
    await refreshAccounts();
    await fetchWallets(cleanCurrency).catch(() => []);
    return res;
  }, [fetchWallets, refreshAccounts]);

  const authorizePaymentScope = useCallback(async () => {
    try {
      await initiatePaymentScopeAuth();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to start payment scope authorization');
    }
  }, []);

  const clearCashierState = useCallback(() => {
    setCashierState({ url: null, action: null, loading: false, error: null });
  }, []);

  const requestCashierLink = useCallback((action: 'deposit' | 'withdraw', verificationCode?: string) => {
    if (authWs.current?.readyState !== WebSocket.OPEN) {
      setCashierState({
        url: null,
        action,
        loading: false,
        error: 'Secure WebSocket session is not connected yet. Sign in with your Real Deriv account.'
      });
      return;
    }

    setCashierState({ url: null, action, loading: true, error: null });
    const payload: Record<string, unknown> = {
      cashier: action,
      provider: 'doughflow',
      req_id: nextReqId(),
    };
    if (verificationCode && verificationCode.trim()) {
      payload.verification_code = verificationCode.trim();
    }
    authWs.current.send(JSON.stringify(payload));
  }, [nextReqId]);

  const sendVerifyEmail = useCallback(async (
    type: 'payment_withdraw' | 'paymentagent_withdraw' = 'payment_withdraw',
    emailOverride?: string,
    paymentAgentContext?: { agentId?: number; amount?: number; currency?: string }
  ) => {
    const token = getInMemoryToken().accessToken;
    const numericAgentId = paymentAgentContext?.agentId;
    const numericAmount = paymentAgentContext?.amount;
    if (
      type === 'paymentagent_withdraw' &&
      token &&
      typeof numericAgentId === 'number' &&
      Number.isInteger(numericAgentId) &&
      numericAgentId >= 1 &&
      typeof numericAmount === 'number' &&
      Number.isFinite(numericAmount) &&
      numericAmount > 0
    ) {
      setVerifyEmailState({ sent: false, type, loading: true, message: null, error: null });
      try {
        await requestPaymentAgentWithdrawVerificationRest(token, {
          agent_id: numericAgentId,
          amount: numericAmount,
          currency: (paymentAgentContext?.currency || account?.currency || 'USD').toUpperCase(),
        });
        setVerifyEmailState({
          sent: true,
          type,
          loading: false,
          message: '6-digit verification code sent to your registered Deriv contact.',
          error: null,
        });
        return;
      } catch (err: unknown) {
        if (authWs.current?.readyState !== WebSocket.OPEN) {
          setVerifyEmailState({
            sent: false,
            type,
            loading: false,
            message: null,
            error: err instanceof Error ? err.message : 'Failed to send verification code',
          });
          return;
        }
      }
    }

    const email = (emailOverride || account?.email || '').trim();
    if (!email) {
      setVerifyEmailState({
        sent: false,
        type,
        loading: false,
        message: null,
        error: 'No email address associated with this session. Enter your Deriv account email below.'
      });
      return;
    }
    if (authWs.current?.readyState !== WebSocket.OPEN) {
      setVerifyEmailState({
        sent: false,
        type,
        loading: false,
        message: null,
        error: 'WebSocket connection is offline. Please reconnect and try again.'
      });
      return;
    }
    setVerifyEmailState({ sent: false, type, loading: true, message: null, error: null });
    authWs.current.send(JSON.stringify({
      verify_email: email,
      type,
      req_id: nextReqId(),
    }));
  }, [account?.currency, account?.email, nextReqId]);

  const fetchPaymentAgents = useCallback(async (params: { currency?: string; country?: string } = {}) => {
    const token = getInMemoryToken().accessToken;
    const targetCurrency = (params.currency || account?.currency || 'USD').toUpperCase();
    const targetCountry = (params.country || 'id').toLowerCase();

    setIsPaymentAgentsLoading(true);
    setPaymentAgentsError(null);

    if (token) {
      try {
        const list = await getPaymentAgentsRest(token, {
          currency: targetCurrency,
          country: targetCountry,
          per_page: 20,
        });
        setPaymentAgents(list);
        setIsPaymentAgentsLoading(false);
        return list;
      } catch (e: unknown) {
        // Fallback to WebSocket paymentagent_list if REST endpoint isn't authorized or supported on current scope
        if (authWs.current?.readyState === WebSocket.OPEN) {
          authWs.current.send(JSON.stringify({
            paymentagent_list: targetCountry,
            currency: targetCurrency,
            req_id: nextReqId(),
          }));
          return [];
        }
        setIsPaymentAgentsLoading(false);
        setPaymentAgentsError(e instanceof Error ? e.message : 'Unable to fetch payment agents');
        return [];
      }
    }

    if (authWs.current?.readyState === WebSocket.OPEN) {
      authWs.current.send(JSON.stringify({
        paymentagent_list: targetCountry,
        currency: targetCurrency,
        req_id: nextReqId(),
      }));
      return [];
    }

    setIsPaymentAgentsLoading(false);
    setPaymentAgentsError('Sign in with your Deriv account to browse local Payment Agents.');
    return [];
  }, [account?.currency, nextReqId]);

  const fetchTransferAccounts = useCallback(() => {
    if (authWs.current?.readyState !== WebSocket.OPEN) return;
    setIsTransferLoading(true);
    authWs.current.send(JSON.stringify({
      transfer_between_accounts: 1,
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const clearTransferStatus = useCallback(() => {
    setTransferStatus(null);
  }, []);

  const executeInternalTransfer = useCallback((params: {
    accountFrom: string;
    accountTo: string;
    currency: string;
    amount: number;
  }) => {
    if (authWs.current?.readyState !== WebSocket.OPEN) {
      setTransferStatus({ success: false, message: 'WebSocket session is offline.' });
      return;
    }
    setIsTransferLoading(true);
    setTransferStatus(null);
    authWs.current.send(JSON.stringify({
      transfer_between_accounts: 1,
      account_from: params.accountFrom,
      account_to: params.accountTo,
      currency: params.currency.toUpperCase(),
      amount: Number(params.amount),
      req_id: nextReqId(),
    }));
  }, [nextReqId]);

  const executePlatformTransfer = useCallback(async (params: {
    accountId: string;
    currency: string;
    amount: number;
    direction: 'from_wallet' | 'to_wallet';
  }) => {
    const token = getInMemoryToken().accessToken;
    if (!token) {
      setTransferStatus({ success: false, message: 'Not authenticated with Deriv.' });
      return false;
    }
    setIsTransferLoading(true);
    setTransferStatus(null);
    try {
      await transferPlatformFundsRest(token, {
        account_id: params.accountId,
        currency: params.currency,
        amount: params.amount,
        direction: params.direction,
      });
      setTransferStatus({
        success: true,
        message: `Wallet transfer of ${params.amount} ${params.currency.toUpperCase()} completed.`
      });
      await fetchWallets(params.currency);
      await refreshAccounts();
      return true;
    } catch (e: unknown) {
      setTransferStatus({
        success: false,
        message: e instanceof Error ? e.message : 'Wallet transfer failed'
      });
      return false;
    } finally {
      setIsTransferLoading(false);
    }
  }, [fetchWallets, refreshAccounts]);

  const executePaymentAgentWithdraw = useCallback(async (params: {
    agentId?: number;
    paymentagentLoginid: string;
    currency: string;
    amount: number;
    verificationCode: string;
    description?: string;
  }) => {
    const token = getInMemoryToken().accessToken;
    const matchedAgent = paymentAgents.find(
      (a) => a.paymentagent_loginid === params.paymentagentLoginid || (params.agentId && a.id === params.agentId)
    );
    const resolvedAgentId = params.agentId ?? matchedAgent?.id;

    if (token && typeof resolvedAgentId === 'number' && Number.isInteger(resolvedAgentId) && resolvedAgentId >= 1) {
      setIsTransferLoading(true);
      setTransferStatus(null);
      try {
        const res = await paymentAgentWithdrawRest(token, {
          agent_id: resolvedAgentId,
          amount: params.amount,
          currency: params.currency.toUpperCase(),
          verification_code: params.verificationCode.trim(),
          ...(params.description ? { notes: params.description } : {}),
        });
        setTransferStatus({
          success: true,
          message: `Payment Agent withdrawal of ${params.amount} ${params.currency.toUpperCase()} submitted (${res.status || 'pending'}).`,
        });
        await refreshAccounts();
        if (authWs.current?.readyState === WebSocket.OPEN) {
          authWs.current.send(JSON.stringify({ balance: 1, req_id: nextReqId() }));
        }
        return;
      } catch (err: unknown) {
        const status = (err as { status?: number })?.status;
        if (authWs.current?.readyState !== WebSocket.OPEN || (typeof status === 'number' && status >= 400 && status < 500)) {
          setTransferStatus({
            success: false,
            message: err instanceof Error ? err.message : 'Payment agent withdrawal failed.',
          });
          setIsTransferLoading(false);
          return;
        }
      } finally {
        setIsTransferLoading(false);
      }
    }

    if (authWs.current?.readyState !== WebSocket.OPEN) {
      setTransferStatus({ success: false, message: 'WebSocket session is offline.' });
      return;
    }
    setIsTransferLoading(true);
    setTransferStatus(null);
    authWs.current.send(JSON.stringify({
      paymentagent_withdraw: 1,
      paymentagent_loginid: params.paymentagentLoginid.trim(),
      currency: params.currency.toUpperCase(),
      amount: Number(params.amount),
      verification_code: params.verificationCode.trim(),
      ...(params.description ? { description: params.description } : {}),
      req_id: nextReqId(),
    }));
  }, [nextReqId, paymentAgents, refreshAccounts]);

  return { 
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
    openPositions,
    accountStatus,
    realAccountStatus,
    isAccountStatusLoading: account?.is_virtual ? isRealAccountStatusLoading : isAccountStatusLoading,
    kycState,
    poiStatus,
    poaStatus,
    isPoiVerified,
    isPoaVerified,
    profileCompletion,
    kycAuthStatus,
    realKycAuthStatus,
    kycLinks,
    refreshKycLinks,
    cashierLinks,
    refreshCashierLinks,
    accountSettings,
    realAccountSettings,
    financialAssessment,
    realFinancialAssessment,
    residenceList,
    isKycLoading,
    kycError,
    kycErrorCode,
    availableCurrencies,
    sellErrors,
    error,
    success,
    wallets,
    walletsError,
    walletTransactions,
    statementTransactions,
    isWalletsLoading,
    cashierState,
    verifyEmailState,
    paymentAgents,
    isPaymentAgentsLoading,
    paymentAgentsError,
    transferAccounts,
    isTransferLoading,
    transferStatus,
    fetchWallets,
    fetchWalletTransactions,
    fetchStatement,
    authorizePaymentScope,
    requestCashierLink,
    clearCashierState,
    sendVerifyEmail,
    fetchPaymentAgents,
    fetchTransferAccounts,
    executeInternalTransfer,
    executePlatformTransfer,
    executePaymentAgentWithdraw,
    clearTransferStatus,
    refreshAccounts,
    refreshAccountStatus,
    refreshKycDetails,
    updateKycSettings,
    submitIdentityVerificationDocument,
    uploadKycDocument,
    addDerivWallet,
    send, 
    login, 
    signup,
    logout, 
    switchAccount,
    subscribeProposal,
    subscribeTicks,
    unsubscribeTicks,
    getHistory,
    getDepositHistory,
    isHistoryLoading,
    clearProposals,
    proposalTrigger,
    clearError,
    sellContract,
    updateContractLimitOrder,
    cancelContract,
    resetBalance,
    createNewRealAccount,
    setOnTradeExecuted,
    setOnTradeClosed
  };
};

type DerivContextValue = ReturnType<typeof useProvideDeriv>;
const DerivContext = createContext<DerivContextValue | null>(null);

export const DerivProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const value = useProvideDeriv();
  return React.createElement(DerivContext.Provider, { value }, children);
};

export const useDeriv = (): DerivContextValue => {
  const context = useContext(DerivContext);
  if (!context) {
    throw new Error('useDeriv must be used within a DerivProvider');
  }
  return context;
};
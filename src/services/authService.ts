// ============================================================================
// Auth Service
// Centralized authentication logic for Deriv OAuth and Firebase
// ============================================================================

import {
  getRedirectUri,
  generateAuthUrl,
  exchangeCodeForToken,
  buildScopeWithPayment,
  getSignupOAuthAttributionParams,
  OAUTH_SCOPE,
  buildFullPermissionScope,
} from './derivApiService';
import { isTelegramMiniApp, openExternalUrlSafely, getTelegramInitData } from './telegramService';
import { apiUrl } from './apiClient';

// -- Type Definitions --
export interface DerivAuthState {
  accessToken: string | null;
  expiresAt: number | null;
}

export interface OAuthHandoffDetail {
  action: 'login' | 'signup';
  authUrl: string;
  state: string;
  pollToken: string;
  createdAt?: number;
}

const PENDING_HANDOFF_STORAGE_KEY = 'bynex_pending_oauth_handoff';

export const savePendingOAuthHandoff = (detail: OAuthHandoffDetail): void => {
  try {
    localStorage.setItem(
      PENDING_HANDOFF_STORAGE_KEY,
      JSON.stringify({ ...detail, createdAt: detail.createdAt || Date.now() })
    );
  } catch {
    // ignore storage errors
  }
};

export const loadPendingOAuthHandoff = (): OAuthHandoffDetail | null => {
  try {
    const raw = localStorage.getItem(PENDING_HANDOFF_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OAuthHandoffDetail>;
    if (!parsed?.state || !parsed?.pollToken || !parsed?.authUrl) {
      localStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
      return null;
    }
    const createdAt = Number(parsed.createdAt || 0);
    if (createdAt > 0 && Date.now() - createdAt > 15 * 60 * 1000) {
      localStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
      return null;
    }
    return {
      action: parsed.action === 'signup' ? 'signup' : 'login',
      authUrl: String(parsed.authUrl),
      state: String(parsed.state),
      pollToken: String(parsed.pollToken),
      createdAt: createdAt || Date.now(),
    };
  } catch {
    return null;
  }
};

export const clearPendingOAuthHandoff = (): void => {
  try {
    localStorage.removeItem(PENDING_HANDOFF_STORAGE_KEY);
  } catch {
    // ignore
  }
};

import { sha256 } from 'js-sha256';

// Generate PKCE code verifier and challenge
const getRandomValues = (array: Uint8Array): Uint8Array => {
  if (typeof window !== 'undefined' && window.crypto && window.crypto.getRandomValues) {
    return window.crypto.getRandomValues(array);
  }
  for (let i = 0; i < array.length; i++) {
    array[i] = Math.floor(Math.random() * 256);
  }
  return array;
};

const generateRandomString = (length: number) => {
  const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  let randomString = '';
  const randomValues = getRandomValues(new Uint8Array(length));
  for (let i = 0; i < length; i++) {
    randomString += charset[randomValues[i] % charset.length];
  }
  return randomString;
};

const generateCodeChallenge = async (verifier: string) => {
  const hash = (sha256 as any).array(verifier);
  return btoa(String.fromCharCode(...hash))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
};
// -- Resilient Storage Configuration & Helpers --
interface StoredItem {
  value: string;
  createdAt: number;
}

const EXPIRATION_MS = 15 * 60 * 1000; // 15 minutes
const isDev = process.env.NODE_ENV !== 'production';

const logDev = (message: string, ...args: any[]) => {
  if (isDev) {
    console.log(`[OAuth Dev] ${message}`, ...args);
  }
};

const getValidStoredItem = (key: string, storage: Storage, storageName: 'sessionStorage' | 'localStorage'): StoredItem | null => {
  const itemStr = storage.getItem(key);
  if (!itemStr) return null;

  try {
    const item = JSON.parse(itemStr);
    
    // 5. Defensive Validation
    if (
      item &&
      typeof item === 'object' &&
      typeof item.value === 'string' &&
      item.value.trim() !== '' &&
      typeof item.createdAt === 'number' &&
      !isNaN(item.createdAt) &&
      item.createdAt > 0
    ) {
      return item;
    } else {
      logDev(`corrupted storage removed: ${key} in ${storageName}`);
      storage.removeItem(key);
    }
  } catch (e) {
    logDev(`corrupted storage removed: ${key} in ${storageName}`);
    storage.removeItem(key);
  }
  return null;
};

export const saveOAuthState = (verifier: string, state: string) => {
  const now = Date.now();
  const stateItem: StoredItem = { value: state, createdAt: now };
  const verifierItem: StoredItem = { value: verifier, createdAt: now };

  const stateStr = JSON.stringify(stateItem);
  const verifierStr = JSON.stringify(verifierItem);

  sessionStorage.setItem('oauth_state', stateStr);
  sessionStorage.setItem('pkce_code_verifier', verifierStr);

  localStorage.setItem('oauth_state', stateStr);
  localStorage.setItem('pkce_code_verifier', verifierStr);

  logDev('OAuth state generated: ' + (state ? `${state.substring(0, 6)}...` : 'none'));
};

export const loadOAuthState = (): { verifier: string | null; state: string | null; expired: boolean } => {
  let stateItem: StoredItem | null = null;
  let verifierItem: StoredItem | null = null;
  let source: 'sessionStorage' | 'localStorage' | null = null;

  // 1. Attempt retrieval from sessionStorage
  stateItem = getValidStoredItem('oauth_state', sessionStorage, 'sessionStorage');
  verifierItem = getValidStoredItem('pkce_code_verifier', sessionStorage, 'sessionStorage');

  if (stateItem && verifierItem) {
    source = 'sessionStorage';
  } else {
    // Clear potentially incomplete/malformed storage in sessionStorage
    sessionStorage.removeItem('oauth_state');
    sessionStorage.removeItem('pkce_code_verifier');
    stateItem = null;
    verifierItem = null;
  }

  // 2. Attempt retrieval from localStorage if sessionStorage is empty/invalid
  if (!stateItem || !verifierItem) {
    stateItem = getValidStoredItem('oauth_state', localStorage, 'localStorage');
    verifierItem = getValidStoredItem('pkce_code_verifier', localStorage, 'localStorage');

    if (stateItem && verifierItem) {
      source = 'localStorage';
    } else {
      // Clear potentially incomplete/malformed storage in localStorage
      localStorage.removeItem('oauth_state');
      localStorage.removeItem('pkce_code_verifier');
      stateItem = null;
      verifierItem = null;
    }
  }

  if (!stateItem || !verifierItem) {
    return { verifier: null, state: null, expired: false };
  }

  // 3. Expiration check (15 minutes limit)
  const now = Date.now();
  const isStateExpired = (now - stateItem.createdAt) > EXPIRATION_MS;
  const isVerifierExpired = (now - verifierItem.createdAt) > EXPIRATION_MS;

  if (isStateExpired || isVerifierExpired) {
    logDev('expired storage removed');
    clearOAuthState();
    return { verifier: null, state: null, expired: true };
  }

  // 4. Storage Synchronization
  if (source === 'localStorage') {
    logDev('OAuth state restored: localStorage');
    sessionStorage.setItem('oauth_state', JSON.stringify(stateItem));
    sessionStorage.setItem('pkce_code_verifier', JSON.stringify(verifierItem));
    logDev('storage synchronization completed');
  } else if (source === 'sessionStorage') {
    logDev('OAuth state restored: sessionStorage');
  }

  return {
    verifier: verifierItem.value,
    state: stateItem.value,
    expired: false
  };
};

export const clearOAuthState = () => {
  sessionStorage.removeItem('oauth_state');
  sessionStorage.removeItem('pkce_code_verifier');
  localStorage.removeItem('oauth_state');
  localStorage.removeItem('pkce_code_verifier');
  sessionStorage.removeItem('auth_return_to');
  logDev('OAuth cleanup completed');
};

const isEmbeddedContext = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (isTelegramMiniApp()) return true;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
};

export const initiateOAuthFlow = async (action: 'login' | 'signup', scopeOverride?: string) => {
  try {
    const redirectUri = getRedirectUri();

    // Sanitize returnTo
    const currentUrl = new URL(window.location.href);
    const returnParams = new URLSearchParams(currentUrl.search);
    returnParams.delete('code');
    returnParams.delete('state');
    returnParams.delete('error');
    returnParams.delete('error_description');

    const sanitizedSearch = returnParams.toString() ? `?${returnParams.toString()}` : '';
    let returnTo = currentUrl.pathname + sanitizedSearch;
    if (returnTo.startsWith('/callback')) {
      returnTo = '/';
    }
    sessionStorage.setItem('auth_return_to', returnTo);

    // Telegram Mini App / embedded iframe: Deriv blocks X-Frame-Options and external browsers isolate localStorage.
    // Register PKCE on the server and hand off cleanly via tg.openLink / external browser + polling.
    if (isEmbeddedContext()) {
      const requestedScope =
        action === 'signup'
          ? buildFullPermissionScope(scopeOverride || OAUTH_SCOPE)
          : (scopeOverride || OAUTH_SCOPE).trim();

      const attr = action === 'signup' ? getSignupOAuthAttributionParams() : null;
      const tgInitData = getTelegramInitData();
      const startRes = await fetch(apiUrl('/api/deriv/oauth/start'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BynexClient',
        },
        body: JSON.stringify({
          action,
          redirectUri,
          scope: requestedScope,
          ...(attr || {}),
          ...(tgInitData ? { tgInitData } : {}),
        }),
      });

      const startData = await startRes.json().catch(() => ({}));
      if (!startRes.ok || !startData?.authUrl || !startData?.state || !startData?.pollToken) {
        throw new Error(startData?.error || 'Could not initialize cross-browser authentication.');
      }

      if (startData.codeVerifier) {
        saveOAuthState(String(startData.codeVerifier), String(startData.state));
      }

      const detail: OAuthHandoffDetail = {
        action,
        authUrl: String(startData.authUrl),
        state: String(startData.state),
        pollToken: String(startData.pollToken),
        createdAt: Date.now(),
      };
      savePendingOAuthHandoff(detail);

      // Attempt immediate external launch (works inside Telegram via tg.openLink), and always dispatch handoff modal
      openExternalUrlSafely(String(startData.authUrl));

      window.dispatchEvent(new CustomEvent('BYNEX_OAUTH_HANDOFF', { detail }));
      return true;
    }

    const verifier = generateRandomString(128);
    const challenge = await generateCodeChallenge(verifier);
    const state = generateRandomString(32);

    // Save state using resilient helper (sessionStorage + localStorage)
    saveOAuthState(verifier, state);

    const authUrl = generateAuthUrl({
      codeChallenge: challenge,
      state: state,
      redirectUri: redirectUri,
      action: action,
      scopeOverride: scopeOverride,
    });

    // Full-page redirect in standard top-level browser
    window.location.href = authUrl;

    return true;
  } catch (error) {
    console.error(`[Auth Service] Could not initiate ${action}`, error);
    throw error;
  }
};

export const pollOAuthHandoff = async (
  state: string,
  pollToken: string
): Promise<
  | { status: 'pending' }
  | { status: 'completed'; token: string; refreshToken?: string | null; expiresAt: number }
  | { status: 'expired' | 'error'; error?: string }
> => {
  try {
    const url = apiUrl(`/api/deriv/oauth/poll?state=${encodeURIComponent(state)}&pollToken=${encodeURIComponent(pollToken)}`);
    const response = await fetch(url, {
      credentials: 'include',
      headers: { 'Cache-Control': 'no-cache' },
    });
    const data = await response.json().catch(() => ({}));

    if (response.status === 410 || data.status === 'expired') {
      return { status: 'expired', error: data.error || 'Login session expired.' };
    }
    if (data.status === 'error') {
      return { status: 'error', error: data.error || 'Authorization failed.' };
    }
    if (data.status === 'completed' && data.access_token) {
      const expiresInSec = Number(data.expires_in);
      const validExpiresIn = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600;
      const expiresAt = Date.now() + Math.max(0, validExpiresIn - 60) * 1000;
      return {
        status: 'completed',
        token: String(data.access_token),
        refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
        expiresAt,
      };
    }
    return { status: 'pending' };
  } catch {
    return { status: 'pending' };
  }
};

export const initiatePaymentScopeAuth = async () => {
  return initiateOAuthFlow('login', buildScopeWithPayment());
};

export const handleOAuthCallback = async (
  code: string | null,
  state: string | null,
  errorParam?: string | null
): Promise<{ token: string; refreshToken?: string | null; expiresAt: number; returnTo: string; handoffCompleted?: boolean }> => {
  logDev('Callback URL: ' + window.location.origin + window.location.pathname);
  logDev('Received code: ' + (code ? `${code.substring(0, 6)}...` : 'none'));
  logDev('Received state: ' + (state ? `${state.substring(0, 6)}...` : 'none'));

  if (errorParam) {
    clearOAuthState();
    throw new Error('Authentication cancelled.');
  }

  // 1. Validate authorization code exists
  if (!code) {
    clearOAuthState();
    throw new Error('Missing authorization code.');
  }

  // 2. Validate returned state exists
  if (!state) {
    clearOAuthState();
    throw new Error('Missing OAuth state.');
  }

  const exchangeViaServerHandoff = async (authCode: string, authState: string) => {
    const tgInitData = getTelegramInitData();
    const fallbackRes = await fetch(apiUrl('/api/deriv/token-by-state'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        code: authCode,
        state: authState,
        ...(tgInitData ? { tgInitData } : {}),
      }),
    });
    const fallbackData = await fallbackRes.json().catch(() => ({}));
    if (!fallbackRes.ok || !fallbackData.access_token) {
      return { ok: false as const, error: fallbackData.error as string | undefined };
    }
    const expiresInSec = Number(fallbackData.expires_in);
    const validExpiresIn = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600;
    const expiresAt = Date.now() + Math.max(0, validExpiresIn - 60) * 1000;
    clearOAuthState();
    return {
      ok: true as const,
      result: {
        token: String(fallbackData.access_token),
        refreshToken: typeof fallbackData.refresh_token === 'string' ? fallbackData.refresh_token : null,
        expiresAt,
        returnTo: '/',
        handoffCompleted: Boolean(fallbackData.handoffCompleted),
      },
    };
  };

  // 3. Load stored state and verifier
  const { verifier: codeVerifier, state: storedState, expired } = loadOAuthState();

  // 4. If local PKCE state is missing or expired (external browser opened from Telegram Mini App), use server-side state exchange!
  if (expired || !storedState || !codeVerifier) {
    const serverExchange = await exchangeViaServerHandoff(code, state);
    if (serverExchange.ok) {
      return serverExchange.result;
    }
    clearOAuthState();
    throw new Error(
      expired
        ? 'Your login session has expired. Please try again.'
        : serverExchange.error || 'Authentication session expired.'
    );
  }

  // 5. Validate returned state == stored state (fallback to server handoff if external browser had stale localStorage state)
  if (state !== storedState) {
    logDev('State mismatch locally; checking server handoff store...');
    const serverExchange = await exchangeViaServerHandoff(code, state);
    if (serverExchange.ok) {
      return serverExchange.result;
    }
    logDev('State mismatch', `Received: ${state ? `${state.substring(0, 6)}...` : 'none'}, Stored: ${storedState ? `${storedState.substring(0, 6)}...` : 'none'}`);
    clearOAuthState();
    throw new Error('Invalid authentication state.');
  }

  logDev('OAuth validation passed');

  try {
    logDev('Token exchange started');
    // 6. Exchange code for token via backend (also marks handoff completed if applicable)
    const tokenData = (await exchangeCodeForToken(code, codeVerifier, state)) as {
      access_token: string;
      refresh_token?: string | null;
      expires_in: number;
      token_type: string;
      handoffCompleted?: boolean;
    };
    logDev('Token exchange completed');
    
    let returnTo = sessionStorage.getItem('auth_return_to') || '/';
    
    // 7. Clean up PKCE session data ONLY AFTER successful token exchange
    clearOAuthState();
    
    // Strict sanitization for final redirect destination
    try {
      const parsedReturnTo = new URL(returnTo, window.location.origin);
      if (parsedReturnTo.pathname.startsWith('/callback')) {
          returnTo = '/';
      } else {
          returnTo = parsedReturnTo.pathname + parsedReturnTo.search;
      }
    } catch {
      returnTo = '/';
    }
    
    const expiresInSec = Number(tokenData.expires_in);
    const validExpiresIn = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600;
    const expiresAt = Date.now() + Math.max(0, validExpiresIn - 60) * 1000;

    return {
      token: tokenData.access_token,
      refreshToken: tokenData.refresh_token || null,
      expiresAt,
      returnTo,
      handoffCompleted: Boolean(tokenData.handoffCompleted),
    };
  } catch (err) {
    // Preserve PKCE verifier and state while the current attempt may be recoverable
    throw err;
  }
};

// We will keep tokens in memory via React context/hook, with resilient localStorage persistence for tab close/reopen:
let inMemoryToken: string | null = null;
let inMemoryExpiresAt: number | null = null;
let inMemoryRefreshToken: string | null = null;

export const setInMemoryToken = (token: string, expiresAt: number, refreshToken?: string | null) => {
  inMemoryToken = token;
  inMemoryExpiresAt = expiresAt;
  if (typeof refreshToken === 'string' && refreshToken.trim()) {
    inMemoryRefreshToken = refreshToken.trim();
  }
  try {
    localStorage.setItem('deriv_access_token', token);
    localStorage.setItem('deriv_token_expires_at', String(expiresAt));
    if (typeof refreshToken === 'string' && refreshToken.trim()) {
      localStorage.setItem('deriv_refresh_token', refreshToken.trim());
    }
  } catch {
    // ignore
  }
};

export const getInMemoryToken = () => {
  if (!inMemoryToken) {
    try {
      const savedToken = localStorage.getItem('deriv_access_token');
      const savedExpires = localStorage.getItem('deriv_token_expires_at');
      const savedRefresh = localStorage.getItem('deriv_refresh_token');
      if (savedRefresh && savedRefresh.trim()) {
        inMemoryRefreshToken = savedRefresh.trim();
      }
      if (savedToken && savedToken.trim()) {
        inMemoryToken = savedToken.trim();
        const exp = Number(savedExpires);
        inMemoryExpiresAt = Number.isFinite(exp) && exp > 0 ? exp : Date.now() + 3600 * 1000;
      }
    } catch {
      // ignore
    }
  }
  return {
    accessToken: inMemoryToken,
    expiresAt: inMemoryExpiresAt,
    refreshToken: inMemoryRefreshToken,
  };
};

export const clearInMemoryToken = () => {
  inMemoryToken = null;
  inMemoryExpiresAt = null;
  inMemoryRefreshToken = null;
  try {
    localStorage.removeItem('deriv_access_token');
    localStorage.removeItem('deriv_token_expires_at');
    localStorage.removeItem('deriv_refresh_token');
  } catch {
    // ignore
  }
};

export const bindTelegramSession = async (
  token: string,
  expiresAt?: number | null,
  refreshToken?: string | null
): Promise<void> => {
  const tgInitData = getTelegramInitData();
  if (!tgInitData || !token) return;
  try {
    await fetch(apiUrl('/api/telegram/bind-session'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
        'X-Requested-With': 'BynexClient',
      },
      body: JSON.stringify({
        initData: tgInitData,
        expiresAt: expiresAt || Date.now() + 3600 * 1000,
        ...(refreshToken ? { refreshToken } : {}),
      }),
    });
  } catch {
    // ignore network errors during background binding
  }
};

export const refreshAccessToken = async (): Promise<boolean> => {
  try {
    const { refreshToken } = getInMemoryToken();
    const tgInitData = getTelegramInitData();
    const res = await fetch(apiUrl('/api/deriv/refresh'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(refreshToken ? { refresh_token: refreshToken } : {}),
        ...(tgInitData ? { tgInitData } : {}),
      }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    if (data?.access_token) {
      const expiresAt = Number(data.expires_at) || Date.now() + (Number(data.expires_in) || 3600) * 1000;
      setInMemoryToken(String(data.access_token), expiresAt, data.refresh_token || refreshToken || null);
      return true;
    }
  } catch {
    // ignore
  }
  return false;
};

// ============================================================================
// Secure Session Recovery
// ============================================================================
export const recoverSession = async (): Promise<boolean> => {
  try {
    const response = await fetch(apiUrl('/api/deriv/session'), {
      credentials: 'include',
      headers: { 'Cache-Control': 'no-cache' }
    });
    if (response.ok) {
      const data = await response.json();
      if (data.access_token) {
        const exp = Number(data.expires_at) || Date.now() + 3600 * 1000;
        setInMemoryToken(String(data.access_token), exp, data.refresh_token || null);
        return true;
      }
    }
  } catch {
    // ignore server errors and continue recovery chain
  }

  // Telegram Mini App recovery: retrieve encrypted Deriv session tied to verified Telegram user ID
  const tgInitData = getTelegramInitData();
  if (tgInitData) {
    try {
      const tgRes = await fetch(apiUrl('/api/telegram/verify-init'), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'BynexClient',
        },
        body: JSON.stringify({ initData: tgInitData }),
      });
      if (tgRes.ok) {
        const tgData = await tgRes.json();
        const rec = tgData?.recoveredSession;
        if (rec?.access_token) {
          setInMemoryToken(
            String(rec.access_token),
            Number(rec.expires_at) || Date.now() + 3600 * 1000,
            rec.refresh_token || null
          );
          return true;
        }
      }
    } catch {
      // ignore
    }
  }

  // Try refreshing stored refresh token
  if (await refreshAccessToken()) {
    return true;
  }

  // Fallback to existing client localStorage token (let Deriv API validate whether it's still active)
  const { accessToken } = getInMemoryToken();
  if (accessToken) {
    return true;
  }

  return false;
};

export const performLogout = async () => {
  clearInMemoryToken();
  clearPendingOAuthHandoff();
  try {
    localStorage.removeItem('deriv_access_token');
    localStorage.removeItem('deriv_token_expires_at');
    localStorage.removeItem('deriv_refresh_token');
    localStorage.removeItem('deriv_active_account');
    localStorage.removeItem('deriv_cached_account');
    localStorage.removeItem('deriv_accounts');
    localStorage.removeItem('deriv_user_email');
    sessionStorage.removeItem('processed_oauth_code');
    clearOAuthState();
  } catch {
    // ignore
  }
  
  try {
    const tgInitData = getTelegramInitData();
    await fetch(apiUrl('/api/deriv/logout'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tgInitData ? { tgInitData } : {}),
    });
  } catch {
    // Ignore network errors on logout
  }
};

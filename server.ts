import express from "express";
import session from "express-session";
import 'express-session';
import nodemailer from "nodemailer";

declare module 'express-session' {
  interface SessionData {
    tokens: {
      access_token: string;
      refresh_token?: string;
      expires_at: number;
    }
  }
}

import { createServer as createViteServer } from "vite";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import archiver from "archiver";

import { analyzeMarketData } from "./services/technicalAnalysis.js";
import {
  LocalDatabase,
  LocalSessionStore,
  normalizeWithdrawalStatus,
  TelegramAutoFollowupConfig,
  WithdrawalStatus,
} from "./server/localDb.js";
import { UnifiedDatabase } from "./server/database.js";

const rootDir = process.cwd();

// ============================================================================
// Database (Hostinger MySQL with automatic Local Server fallback)
// ============================================================================
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(rootDir, "data");

const localDb = new LocalDatabase(dataDir);
const db = new UnifiedDatabase(localDb);
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
const sessionStore = new LocalSessionStore(dataDir, THIRTY_DAYS_MS);

// ============================================================================
// Security Helpers (Timing-safe compare, Scrypt hashing, CSV formula escaping)
// ============================================================================
const sha256Buffer = (val: string): Buffer => crypto.createHash('sha256').update(val, 'utf8').digest();

const safeStringEqual = (a: string, b: string): boolean => {
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
};

const hashPasswordScrypt = (password: string): string => {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${derived}`;
};

const verifyPasswordScrypt = (password: string, stored: string): boolean => {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexDigest] = parts;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hexDigest, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
};

const sanitizeCsvCell = (value: unknown): string => {
  let str = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

const parseCsvLines = (csvText: string): Array<Record<string, string>> => {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && csvText[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((cols) => {
    const obj: Record<string, string> = {};
    headers.forEach((header, idx) => {
      let val = (cols[idx] || '').trim();
      if (val.startsWith("'") && /^'[=+\-@\t\r]/.test(val)) {
        val = val.slice(1);
      }
      obj[header] = val;
    });
    return obj;
  });
};

const validateSafeNavigationUrl = (rawUrl?: string | null): string | null => {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
};

// Server-side in-memory Admin Bearer Sessions (8h TTL)
const adminSessions = new Map<string, { username: string; expiresAt: number }>();

const getEnvAdminCredentials = () => {
  const username = (process.env.ADMIN_USERNAME || '').trim();
  const password = (process.env.ADMIN_PASSWORD || '').trim();
  return {
    configured: Boolean(username && password),
    username,
    password,
  };
};

const extractBearerToken = (req: express.Request): string | null => {
  const auth = req.headers.authorization;
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
};

const getAdminSession = (req: express.Request) => {
  const token = extractBearerToken(req);
  if (!token) return null;
  const sess = adminSessions.get(token);
  if (!sess) return null;
  if (sess.expiresAt <= Date.now()) {
    adminSessions.delete(token);
    return null;
  }
  return { token, ...sess };
};

const requireAdminAuth = (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const sess = getAdminSession(req);
  if (!sess) {
    return res.status(401).json({ success: false, error: 'Admin authentication required' });
  }
  (req as express.Request & { adminUser?: string }).adminUser = sess.username;
  next();
};

interface VerifiedDerivAccount {
  loginid: string;
  isVirtual: boolean;
  currency: string;
}

const derivTokenCache = new Map<string, { accounts: VerifiedDerivAccount[]; expiresAt: number }>();

const isVirtualDerivAccount = (loginid: string, accountType?: string, isVirtualFlag?: boolean): boolean => {
  const id = String(loginid || '').toUpperCase().trim();
  if (id.startsWith('DOT') || id.startsWith('VR')) return true;
  if (id.startsWith('ROT') || id.startsWith('CR') || id.startsWith('MF')) return false;
  if (accountType === 'demo') return true;
  if (accountType === 'real') return false;
  return Boolean(isVirtualFlag);
};

const extractDerivUserToken = (req: express.Request): string | null => {
  const bearer = extractBearerToken(req);
  if (bearer && !adminSessions.has(bearer)) {
    return bearer;
  }
  const sessionToken = req.session?.tokens?.access_token;
  const sessionExpires = req.session?.tokens?.expires_at || 0;
  if (sessionToken && sessionExpires > Date.now()) {
    return sessionToken;
  }
  return null;
};

const invalidateDerivTokenCache = (token?: string | null) => {
  if (!token) return;
  const key = crypto.createHash('sha256').update(token).digest('hex');
  derivTokenCache.delete(key);
};

const resolveAuthenticatedDerivAccounts = async (
  req: express.Request
): Promise<{ token: string; accounts: VerifiedDerivAccount[] } | null> => {
  const token = extractDerivUserToken(req);
  if (!token) return null;

  const cacheKey = crypto.createHash('sha256').update(token).digest('hex');
  const cached = derivTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { token, accounts: cached.accounts };
  }

  try {
    const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
    const appId = (process.env.VITE_DERIV_APP_ID || process.env.VITE_DERIV_CLIENT_ID || '33xFQTNLPkYu8CHmWGiE2').trim();
    if (appId) {
      headers['Deriv-App-ID'] = appId;
    }
    const resp = await fetch('https://api.derivws.com/trading/v1/options/accounts', {
      method: 'GET',
      headers,
    });
    if (!resp.ok) {
      derivTokenCache.delete(cacheKey);
      return null;
    }
    const json = await resp.json() as { data?: Array<Record<string, unknown>> };
    const rows = Array.isArray(json?.data) ? json.data : [];
    const accounts: VerifiedDerivAccount[] = rows
      .map((row) => {
        const loginid = String(row.account_id || row.loginid || '').trim();
        const accountType = row.account_type ? String(row.account_type) : undefined;
        const isVirtualFlag = typeof row.is_virtual === 'boolean' ? row.is_virtual : undefined;
        return {
          loginid,
          isVirtual: isVirtualDerivAccount(loginid, accountType, isVirtualFlag),
          currency: String(row.currency || 'USD').trim().toUpperCase(),
        };
      })
      .filter((a) => Boolean(a.loginid));

    if (accounts.length === 0) return null;

    if (derivTokenCache.size > 500) {
      const firstKey = derivTokenCache.keys().next().value;
      if (firstKey) derivTokenCache.delete(firstKey);
    }
    derivTokenCache.set(cacheKey, { accounts, expiresAt: Date.now() + 5 * 60 * 1000 });
    return { token, accounts };
  } catch {
    return null;
  }
};

const getSmtpConfig = () => {
  const host = (process.env.SMTP_HOST || '').trim();
  const user = (process.env.SMTP_USER || '').trim();
  const pass = process.env.SMTP_PASS || '';
  const port = Number(process.env.SMTP_PORT || '465') || 465;
  const secure = String(process.env.SMTP_SECURE || 'true').toLowerCase() !== 'false';
  const from = (process.env.SMTP_FROM || user || '').trim();
  return {
    configured: Boolean(host && user && pass),
    host,
    port,
    secure,
    user,
    pass,
    from,
  };
};

// ============================================================================
// Express Application & API Routes
// ============================================================================
async function startServer() {
  await db.init();

  const app = express();
  app.set('trust proxy', 1);
  const isProduction = process.env.NODE_ENV === 'production';

  const DEFAULT_ALLOWED_ORIGINS = [
    'https://app9065036747.tgcloud.ai',
    'https://steadfast-magenta-sheep-61.hostingersite.com',
  ];

  const getAllowedOriginSet = (): Set<string> => {
    const allowed = new Set<string>();
    const addOrigin = (raw?: string) => {
      if (!raw) return;
      const trimmed = raw.trim();
      if (!trimmed) return;
      try {
        allowed.add(new URL(trimmed).origin.toLowerCase());
      } catch {
        // ignore malformed origin entries
      }
    };
    for (const def of DEFAULT_ALLOWED_ORIGINS) addOrigin(def);
    addOrigin(process.env.APP_URL);
    addOrigin(process.env.PUBLIC_APP_URL);
    addOrigin(process.env.VITE_PUBLIC_APP_URL);
    addOrigin(process.env.VITE_REDIRECT_URI);
    addOrigin(process.env.BACKEND_URL);
    for (const item of String(process.env.ALLOWED_ORIGINS || '').split(',')) {
      addOrigin(item);
    }
    return allowed;
  };

  const isTrustedRequestOrigin = (req: express.Request, rawOrigin?: string): boolean => {
    if (!rawOrigin || typeof rawOrigin !== 'string') return false;
    let parsed: URL;
    try {
      parsed = new URL(rawOrigin.trim());
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return false;
    }
    const normalizedOrigin = parsed.origin.toLowerCase();
    const originHost = parsed.host.toLowerCase();
    const forwardedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    if (forwardedHost && originHost === forwardedHost) {
      return true;
    }
    if (getAllowedOriginSet().has(normalizedOrigin)) {
      return true;
    }
    if (!isProduction && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    return false;
  };

  // Explicit CORS allowlist (never wildcard '*') supporting tgcloud.ai Mini App -> Hostinger backend
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    const reqOrigin = req.headers.origin;
    if (typeof reqOrigin === 'string' && reqOrigin.trim()) {
      res.setHeader('Vary', 'Origin');
      const trusted = isTrustedRequestOrigin(req, reqOrigin);
      if (trusted) {
        const canonicalOrigin = new URL(reqOrigin.trim()).origin;
        res.setHeader('Access-Control-Allow-Origin', canonicalOrigin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With, Cache-Control');
        res.setHeader('Access-Control-Max-Age', '86400');
      }
      if (req.method === 'OPTIONS') {
        return res.status(trusted ? 204 : 403).end();
      }
    } else if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
  app.use(session({
    store: sessionStore,
    secret: sessionSecret,
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: {
      secure: isProduction,
      httpOnly: true,
      sameSite: isProduction ? 'none' : 'lax',
      maxAge: THIRTY_DAYS_MS
    }
  }));
  app.use((req: express.Request, _res: express.Response, next: express.NextFunction) => {
    if (req.session?.cookie) {
      const httpsReq = req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');
      if (httpsReq) {
        req.session.cookie.secure = true;
        req.session.cookie.sameSite = 'none';
      }
    }
    next();
  });
  const PORT = Number(process.env.PORT) || 3000;

  app.use(express.json({ limit: '5mb' }));

  // ============================================================================
  // 24-Hour Signed Referral Attribution Cookie Helpers & Middleware
  // ============================================================================
  const REFERRAL_ATTRIBUTION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
  const REFERRAL_COOKIE_NAME = 'bynex_ref_attr';
  const referralCookieSecret = process.env.REFERRAL_COOKIE_SECRET || sessionSecret;
  const recentVisitDedupe = new Map<string, number>();

  interface SignedReferralPayload {
    v: string; // visitorId
    r: string; // referrerId
    s: string; // source
    c: number; // clickedAt ms
    e: number; // expiresAt ms
  }

  const sanitizeReferralCode = (raw: unknown): string => {
    if (typeof raw !== 'string') return '';
    return raw.replace(/[^a-zA-Z0-9_-]/g, '').trim().slice(0, 64);
  };

  const sanitizeVisitorId = (raw: unknown): string => {
    if (typeof raw === 'string' && /^vis_[a-f0-9]{8,32}$/i.test(raw.trim())) {
      return raw.trim();
    }
    return `vis_${crypto.randomBytes(8).toString('hex')}`;
  };

  const parseCookieHeader = (req: express.Request): Record<string, string> => {
    const rawHeader = req.headers.cookie;
    const out: Record<string, string> = {};
    if (!rawHeader || typeof rawHeader !== 'string') return out;
    for (const pair of rawHeader.split(';')) {
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const key = pair.slice(0, idx).trim();
      const val = pair.slice(idx + 1).trim();
      if (!key) continue;
      try {
        out[key] = decodeURIComponent(val);
      } catch {
        out[key] = val;
      }
    }
    return out;
  };

  const signReferralPayload = (payload: SignedReferralPayload): string => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = crypto.createHmac('sha256', referralCookieSecret).update(body).digest('base64url');
    return `${body}.${sig}`;
  };

  const verifyReferralCookie = (req: express.Request): { payload: SignedReferralPayload | null; expired: boolean } => {
    const cookies = parseCookieHeader(req);
    const raw = cookies[REFERRAL_COOKIE_NAME];
    if (!raw || !raw.includes('.')) return { payload: null, expired: false };
    const dotIdx = raw.lastIndexOf('.');
    const body = raw.slice(0, dotIdx);
    const sig = raw.slice(dotIdx + 1);
    if (!body || !sig) return { payload: null, expired: false };
    try {
      const expectedSig = crypto.createHmac('sha256', referralCookieSecret).update(body).digest('base64url');
      const sigBuf = Buffer.from(sig, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return { payload: null, expired: false };
      }
      const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<SignedReferralPayload>;
      const r = sanitizeReferralCode(decoded?.r);
      const v = typeof decoded?.v === 'string' && /^vis_[a-f0-9]{8,32}$/i.test(decoded.v) ? decoded.v : '';
      const s = typeof decoded?.s === 'string' ? decoded.s.slice(0, 64) : 'direct';
      const c = Number(decoded?.c);
      const e = Number(decoded?.e);
      if (!r || !v || !Number.isFinite(c) || !Number.isFinite(e) || c <= 0) {
        return { payload: null, expired: false };
      }
      if (e - c > REFERRAL_ATTRIBUTION_TTL_MS + 5000) {
        return { payload: null, expired: false };
      }
      if (e <= Date.now()) {
        return { payload: null, expired: true };
      }
      return { payload: { v, r, s, c, e }, expired: false };
    } catch {
      return { payload: null, expired: false };
    }
  };

  const isHttpsRequest = (req: express.Request): boolean =>
    req.secure || String(req.headers['x-forwarded-proto'] || '').toLowerCase().includes('https');

  const setReferralAttrCookie = (req: express.Request, res: express.Response, payload: SignedReferralPayload) => {
    const remainingSec = Math.max(1, Math.min(86400, Math.ceil((payload.e - Date.now()) / 1000)));
    const token = signReferralPayload(payload);
    const parts = [
      `${REFERRAL_COOKIE_NAME}=${encodeURIComponent(token)}`,
      'Path=/',
      `Max-Age=${remainingSec}`,
      'HttpOnly',
    ];
    if (isHttpsRequest(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  };

  const clearReferralAttrCookie = (req: express.Request, res: express.Response) => {
    const parts = [
      `${REFERRAL_COOKIE_NAME}=`,
      'Path=/',
      'Max-Age=0',
      'HttpOnly',
    ];
    if (isHttpsRequest(req)) {
      parts.push('Secure', 'SameSite=None', 'Partitioned');
    } else {
      parts.push('SameSite=Lax');
    }
    res.append('Set-Cookie', parts.join('; '));
  };

  const isSameOriginRequest = (req: express.Request): boolean => {
    const origin = req.headers.origin;
    if (typeof origin === 'string' && origin.trim()) {
      return isTrustedRequestOrigin(req, origin);
    }
    const reqWith = req.headers['x-requested-with'];
    if (typeof reqWith === 'string' && reqWith.trim()) return true;
    const secFetchSite = String(req.headers['sec-fetch-site'] || '').toLowerCase();
    return secFetchSite === 'same-origin' || secFetchSite === '' || secFetchSite === 'none';
  };

  // Capture referral query parameters on initial HTML page loads and set 24h HttpOnly cookie immediately
  app.use((req, res, next) => {
    if (req.method === 'GET' && !req.path.startsWith('/api') && !req.path.includes('.')) {
      const rawRef =
        (typeof req.query.startapp === 'string' && req.query.startapp) ||
        (typeof req.query.ref === 'string' && req.query.ref) ||
        (typeof req.query.referrer === 'string' && req.query.referrer) ||
        (typeof req.query.affiliate === 'string' && req.query.affiliate) ||
        '';
      const cleanRef = sanitizeReferralCode(rawRef);
      if (cleanRef) {
        const existing = verifyReferralCookie(req).payload;
        const nowMs = Date.now();
        const rawSource =
          (typeof req.query.utm_source === 'string' && req.query.utm_source) ||
          (typeof req.query.source === 'string' && req.query.source) ||
          'referral_link';
        const cleanSource = rawSource.replace(/[\r\n<>;"']/g, '').trim().slice(0, 64) || 'referral_link';
        const visitorId = existing && existing.r.toUpperCase() === cleanRef.toUpperCase()
          ? existing.v
          : sanitizeVisitorId(null);
        setReferralAttrCookie(req, res, {
          v: visitorId,
          r: cleanRef,
          s: cleanSource,
          c: nowMs,
          e: nowMs + REFERRAL_ATTRIBUTION_TTL_MS,
        });
      }
    }
    next();
  });

  // Request logging middleware
  app.use((req, _res, next) => {
    if (req.path.startsWith('/api')) {
      console.log(`[API] ${req.method} ${req.path}`);
    }
    next();
  });

  app.get("/api/health", (_req: express.Request, res: express.Response) => {
    res.json({
      status: "ok",
      uptimeSec: Math.floor(process.uptime())
    });
  });

  app.get("/api/pwa-manifest", (req: express.Request, res: express.Response) => {
    const rawRef =
      typeof req.query.startapp === 'string'
        ? req.query.startapp
        : typeof req.query.ref === 'string'
        ? req.query.ref
        : '';
    const cleanRef = rawRef.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const startUrl = cleanRef ? `/?startapp=${encodeURIComponent(cleanRef)}` : '/';

    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({
      id: '/',
      name: 'Bynex Trader',
      short_name: 'Bynex',
      description: 'Independent options & chart trading terminal powered by Deriv API.',
      theme_color: '#07090e',
      background_color: '#07090e',
      display: 'standalone',
      start_url: startUrl,
      scope: '/',
      icons: [
        {
          src: '/pwa-192x192.png',
          sizes: '192x192',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'any',
        },
        {
          src: '/pwa-maskable-512x512.png',
          sizes: '512x512',
          type: 'image/png',
          purpose: 'maskable',
        },
      ],
    });
  });

  // ============================================================================
  // Hidden /admintrader Authentication & Overview Routes
  // ============================================================================
  app.get("/api/admin/auth/status", async (req: express.Request, res: express.Response) => {
    try {
      const envCreds = getEnvAdminCredentials();
      const claimed = await db.getAdminCredential();
      const sess = getAdminSession(req);
      res.json({
        success: true,
        envConfigured: envCreds.configured,
        hasClaimedSetup: Boolean(claimed),
        authenticated: Boolean(sess),
        username: sess?.username || null,
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Status check failed' });
    }
  });

  app.post("/api/admin/auth/setup", async (req: express.Request, res: express.Response) => {
    try {
      const envCreds = getEnvAdminCredentials();
      if (envCreds.configured) {
        return res.status(403).json({
          success: false,
          error: 'Admin credentials are managed via environment variables (ADMIN_USERNAME / ADMIN_PASSWORD).',
        });
      }
      const existing = await db.getAdminCredential();
      if (existing) {
        return res.status(409).json({
          success: false,
          error: 'Admin account already claimed. Use standard login.',
        });
      }
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || username.trim().length < 3 || typeof password !== 'string' || password.length < 8) {
        return res.status(400).json({
          success: false,
          error: 'Username (min 3 chars) and password (min 8 chars) are required.',
        });
      }
      const cleanUser = username.trim();
      await db.setAdminCredential(cleanUser, hashPasswordScrypt(password));
      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
      adminSessions.set(token, { username: cleanUser, expiresAt });
      return res.json({ success: true, token, username: cleanUser, expiresAt });
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Setup failed' });
    }
  });

  app.post("/api/admin/auth/login", async (req: express.Request, res: express.Response) => {
    try {
      const { username, password } = req.body || {};
      if (typeof username !== 'string' || !username.trim() || typeof password !== 'string' || !password) {
        return res.status(400).json({ success: false, error: 'Username and password are required' });
      }
      const cleanUser = username.trim();
      const envCreds = getEnvAdminCredentials();

      let valid = false;
      if (envCreds.configured) {
        const userMatch = safeStringEqual(cleanUser, envCreds.username);
        const passMatch = safeStringEqual(password, envCreds.password);
        valid = userMatch && passMatch;
      } else {
        const stored = await db.getAdminCredential();
        if (!stored) {
          return res.status(409).json({
            success: false,
            error: 'No admin credentials configured yet. Complete first-time setup or set ADMIN_USERNAME & ADMIN_PASSWORD in .env.',
          });
        }
        valid = safeStringEqual(cleanUser, stored.username) && verifyPasswordScrypt(password, stored.passwordHash);
      }

      if (!valid) {
        return res.status(401).json({ success: false, error: 'Invalid admin username or password' });
      }

      const token = crypto.randomBytes(32).toString('hex');
      const expiresAt = Date.now() + 8 * 60 * 60 * 1000;
      adminSessions.set(token, { username: cleanUser, expiresAt });

      return res.json({ success: true, token, username: cleanUser, expiresAt });
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Login failed' });
    }
  });

  app.post("/api/admin/auth/logout", (req: express.Request, res: express.Response) => {
    const token = extractBearerToken(req);
    if (token) adminSessions.delete(token);
    res.json({ success: true });
  });

  app.get("/api/admin/system-status", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    const storage = db.getStorageInfo();
    const smtp = getSmtpConfig();
    res.json({
      success: true,
      storage,
      smtpConfigured: smtp.configured,
      smtpFrom: smtp.from || null,
    });
  });

  app.get("/api/download-source", requireAdminAuth, (_req: express.Request, res: express.Response) => {
    res.attachment("bynex-trader-source.zip");
    const archive = archiver("zip", { zlib: { level: 9 } });

    archive.on("error", (err) => {
      res.status(500).send({ error: err.message });
    });

    archive.pipe(res);
    archive.glob("**/*", {
      cwd: rootDir,
      ignore: ["node_modules/**", "dist/**", ".git/**", "firebase-debug.log", "data/**", ".env*"],
      dot: true
    });
    archive.finalize();
  });

  // ============================================================================
  // Deriv OAuth Callback/Token & Cross-Context PKCE Handoff (Telegram Mini App)
  // ============================================================================
  interface OAuthHandoffEntry {
    state: string;
    pollTokenHash: string;
    codeVerifier: string;
    redirectUri: string;
    action: 'login' | 'signup';
    sourceContext: 'telegram' | 'embedded' | 'browser';
    status: 'pending' | 'completed' | 'error';
    accessToken?: string;
    refreshToken?: string;
    expiresIn?: number;
    tgUserId?: string;
    completedAt?: number;
    error?: string;
    createdAt: number;
    expiresAt: number;
  }

  interface EncryptedTelegramSessionPayload {
    access_token: string;
    refresh_token?: string;
    expires_at: number;
  }

  const getTelegramTokenCipherKey = (): Buffer => {
    const seed =
      (process.env.SESSION_SECRET || '').trim() ||
      (process.env.TELEGRAM_BOT_TOKEN || '').trim() ||
      (process.env.ADMIN_PASSWORD || '').trim() ||
      'bynex-telegram-session-v1';
    return crypto.createHash('sha256').update(seed, 'utf8').digest();
  };

  const encryptTelegramSessionPayload = (payload: EncryptedTelegramSessionPayload): string => {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getTelegramTokenCipherKey(), iv);
    const plaintext = JSON.stringify(payload);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  };

  const decryptTelegramSessionPayload = (raw: string): EncryptedTelegramSessionPayload | null => {
    try {
      const parts = String(raw || '').split(':');
      if (parts.length !== 3) return null;
      const [ivHex, tagHex, dataHex] = parts;
      const decipher = crypto.createDecipheriv(
        'aes-256-gcm',
        getTelegramTokenCipherKey(),
        Buffer.from(ivHex, 'hex')
      );
      decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
      const decrypted = Buffer.concat([
        decipher.update(Buffer.from(dataHex, 'hex')),
        decipher.final(),
      ]).toString('utf8');
      const parsed = JSON.parse(decrypted) as Partial<EncryptedTelegramSessionPayload>;
      if (!parsed || typeof parsed.access_token !== 'string' || !parsed.access_token.trim()) {
        return null;
      }
      return {
        access_token: parsed.access_token.trim(),
        refresh_token: typeof parsed.refresh_token === 'string' && parsed.refresh_token.trim()
          ? parsed.refresh_token.trim()
          : undefined,
        expires_at: Number(parsed.expires_at) || Date.now() + 3600 * 1000,
      };
    } catch {
      return null;
    }
  };

  const persistTelegramAuthSessionByUserId = async (
    tgUserId: string | undefined | null,
    payload: EncryptedTelegramSessionPayload
  ) => {
    const cleanId = String(tgUserId || '').trim();
    if (!cleanId || !payload.access_token) return;
    try {
      const encryptedPayload = encryptTelegramSessionPayload(payload);
      await db.upsertTelegramAuthSession({
        tgUserId: cleanId,
        encryptedPayload,
        expiresAt: Date.now() + THIRTY_DAYS_MS,
      });
    } catch (err) {
      console.warn('[TelegramAuth] Failed to persist session:', err);
    }
  };

  const extractVerifiedTgUserId = (rawInitData: unknown): string | null => {
    if (typeof rawInitData !== 'string' || !rawInitData.trim()) return null;
    const cfg = getTelegramBotConfig();
    if (!cfg.token) return null;
    const check = verifyTelegramWebAppInitData(rawInitData.trim(), cfg.token);
    return check.valid && check.user?.id ? check.user.id : null;
  };

  const OAUTH_HANDOFF_TTL_MS = 15 * 60 * 1000;
  const OAUTH_COMPLETED_GRACE_MS = 15 * 60 * 1000;
  const oauthHandoffStore = new Map<string, OAuthHandoffEntry>();

  const pruneOAuthHandoffs = () => {
    const now = Date.now();
    for (const [k, v] of oauthHandoffStore.entries()) {
      if (v.expiresAt <= now || (v.completedAt && now - v.completedAt > OAUTH_COMPLETED_GRACE_MS)) {
        oauthHandoffStore.delete(k);
      }
    }
    if (oauthHandoffStore.size > 2000) {
      const excess = oauthHandoffStore.size - 2000;
      let removed = 0;
      for (const k of oauthHandoffStore.keys()) {
        oauthHandoffStore.delete(k);
        removed++;
        if (removed >= excess) break;
      }
    }
  };

  const generatePkceRandomString = (length: number): string => {
    const charset = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = crypto.randomBytes(length);
    let out = '';
    for (let i = 0; i < length; i++) {
      out += charset[bytes[i] % charset.length];
    }
    return out;
  };

  const getDerivOAuthClientId = (): string =>
    (
      process.env.VITE_DERIV_CLIENT_ID ||
      process.env.VITE_DERIV_APP_ID ||
      '33xFQTNLPkYu8CHmWGiE2'
    ).trim();

  const exchangeDerivAuthCode = async (
    code: string,
    codeVerifier: string,
    redirectUri: string
  ): Promise<{ ok: true; access_token: string; refresh_token?: string; expires_in: number; token_type: string } | { ok: false; status: number; error: string; details?: unknown }> => {
    const tokenRequestParams = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: getDerivOAuthClientId(),
      code: code.trim(),
      redirect_uri: redirectUri.trim(),
      code_verifier: codeVerifier.trim(),
    });

    const response = await fetch('https://auth.deriv.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenRequestParams.toString(),
    });

    const data = await response.json().catch(() => ({})) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      error?: string;
      error_description?: string;
    };

    if (!response.ok || !data.access_token) {
      return {
        ok: false,
        status: response.status >= 400 && response.status < 600 ? response.status : 502,
        error: data.error_description || data.error || 'Token exchange failed',
        details: data,
      };
    }

    const expiresInSec = Number(data.expires_in);
    const validExpiresIn = Number.isFinite(expiresInSec) && expiresInSec > 0 ? expiresInSec : 3600;
    return {
      ok: true,
      access_token: data.access_token,
      refresh_token: typeof data.refresh_token === 'string' && data.refresh_token.trim()
        ? data.refresh_token.trim()
        : undefined,
      expires_in: validExpiresIn,
      token_type: data.token_type || 'Bearer',
    };
  };

  const refreshDerivAccessToken = async (
    refreshToken: string
  ): Promise<{ ok: true; access_token: string; refresh_token?: string; expires_in: number; expires_at: number } | { ok: false; status: number; error: string }> => {
    const cleanRefresh = String(refreshToken || '').trim();
    if (!cleanRefresh) {
      return { ok: false, status: 400, error: 'Missing refresh token' };
    }
    try {
      const params = new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: getDerivOAuthClientId(),
        refresh_token: cleanRefresh,
      });
      const response = await fetch('https://auth.deriv.com/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
      });
      const data = await response.json().catch(() => ({})) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
        error?: string;
        error_description?: string;
      };
      if (!response.ok || !data.access_token) {
        return {
          ok: false,
          status: response.status >= 400 && response.status < 600 ? response.status : 401,
          error: data.error_description || data.error || 'Refresh token failed',
        };
      }
      const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
      return {
        ok: true,
        access_token: data.access_token,
        refresh_token: typeof data.refresh_token === 'string' && data.refresh_token.trim()
          ? data.refresh_token.trim()
          : cleanRefresh,
        expires_in: expiresIn,
        expires_at: Date.now() + expiresIn * 1000,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        status: 502,
        error: err instanceof Error ? err.message : 'Failed to reach Deriv refresh endpoint',
      };
    }
  };

  app.post("/api/deriv/oauth/start", (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    pruneOAuthHandoffs();

    const {
      action,
      redirectUri,
      scope,
      sourceContext,
      partnerParam,
      partnerValue,
      utmSource,
      utmCampaign,
      tgInitData,
    } = req.body || {};

    if (typeof redirectUri !== 'string' || !redirectUri.trim()) {
      return res.status(400).json({ success: false, error: 'redirectUri is required' });
    }
    let cleanRedirectUri = '';
    try {
      const parsed = new URL(redirectUri.trim());
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        return res.status(400).json({ success: false, error: 'Invalid redirectUri protocol' });
      }
      cleanRedirectUri = parsed.toString();
    } catch {
      return res.status(400).json({ success: false, error: 'Invalid redirectUri format' });
    }

    const cleanAction: 'login' | 'signup' = action === 'signup' ? 'signup' : 'login';
    const cleanScope =
      typeof scope === 'string' && scope.trim()
        ? scope.trim().slice(0, 256)
        : (process.env.VITE_DERIV_SCOPE || 'trade account_manage payment').trim();

    const state = generatePkceRandomString(32);
    const codeVerifier = generatePkceRandomString(96);
    const codeChallenge = crypto
      .createHash('sha256')
      .update(codeVerifier)
      .digest('base64url');
    const pollToken = crypto.randomBytes(24).toString('hex');
    const pollTokenHash = crypto.createHash('sha256').update(pollToken).digest('hex');
    const tgUserId = extractVerifiedTgUserId(tgInitData) || undefined;
    const cleanSourceContext: 'telegram' | 'embedded' | 'browser' =
      sourceContext === 'embedded' ? 'embedded' : sourceContext === 'browser' ? 'browser' : 'telegram';

    const now = Date.now();
    oauthHandoffStore.set(state, {
      state,
      pollTokenHash,
      codeVerifier,
      redirectUri: cleanRedirectUri,
      action: cleanAction,
      sourceContext: tgUserId ? 'telegram' : cleanSourceContext,
      status: 'pending',
      tgUserId,
      createdAt: now,
      expiresAt: now + OAUTH_HANDOFF_TTL_MS,
    });

    const authUrl = new URL('https://auth.deriv.com/oauth2/auth');
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: getDerivOAuthClientId(),
      redirect_uri: cleanRedirectUri,
      scope: cleanScope,
      state,
      code_challenge: codeChallenge,
      code_challenge_method: 'S256',
    });

    if (cleanAction === 'signup') {
      params.set('prompt', 'registration');
      const allowedPartnerParams = new Set(['t', 'affiliate_token', 'sidi', 'ca']);
      const safePartnerParam =
        typeof partnerParam === 'string' && allowedPartnerParams.has(partnerParam)
          ? partnerParam
          : 't';
      const defaultAff = (
        process.env.VITE_DERIV_AFFILIATE_ID ||
        process.env.VITE_DERIV_PARTNER_TOKEN ||
        '5ED26KT6JD4S'
      ).trim();
      const safePartnerValue =
        typeof partnerValue === 'string' && partnerValue.trim()
          ? partnerValue.trim().slice(0, 64)
          : defaultAff;
      if (safePartnerValue) {
        params.set(safePartnerParam, safePartnerValue);
      }
      const safeUtmSource =
        typeof utmSource === 'string' && utmSource.trim()
          ? utmSource.trim().slice(0, 64)
          : safePartnerValue;
      if (safeUtmSource) {
        params.set('utm_medium', 'affiliate');
        params.set('utm_source', safeUtmSource);
      }
      if (typeof utmCampaign === 'string' && utmCampaign.trim()) {
        params.set('utm_campaign', utmCampaign.trim().slice(0, 128));
      }
    }
    authUrl.search = params.toString();

    return res.json({
      success: true,
      state,
      pollToken,
      codeVerifier,
      authUrl: authUrl.toString(),
    });
  });

  app.post("/api/deriv/token-by-state", async (req: express.Request, res: express.Response) => {
    const { code, state, tgInitData } = req.body || {};
    if (typeof code !== 'string' || !code.trim() || typeof state !== 'string' || !state.trim()) {
      return res.status(400).json({ error: "Missing code or state" });
    }
    pruneOAuthHandoffs();

    const cleanState = state.trim();
    const entry = oauthHandoffStore.get(cleanState);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) oauthHandoffStore.delete(cleanState);
      return res.status(410).json({ error: "Authentication session expired. Please try again." });
    }

    if (entry.status === 'completed' && entry.accessToken) {
      return res.json({
        access_token: entry.accessToken,
        refresh_token: entry.refreshToken || null,
        expires_in: entry.expiresIn || 3600,
        token_type: 'Bearer',
        handoffCompleted: true,
        handoffSource: entry.sourceContext,
      });
    }

    try {
      const exchanged = await exchangeDerivAuthCode(code, entry.codeVerifier, entry.redirectUri);
      if (!exchanged.ok) {
        entry.status = 'error';
        entry.error = exchanged.error;
        return res.status(exchanged.status).json({ error: exchanged.error, details: exchanged.details });
      }

      const expiresAt = Date.now() + exchanged.expires_in * 1000;
      entry.status = 'completed';
      entry.accessToken = exchanged.access_token;
      entry.refreshToken = exchanged.refresh_token;
      entry.expiresIn = exchanged.expires_in;
      entry.completedAt = Date.now();

      req.session.tokens = {
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token,
        expires_at: expiresAt,
      };

      const targetTgUserId = entry.tgUserId || extractVerifiedTgUserId(tgInitData);
      if (targetTgUserId) {
        await persistTelegramAuthSessionByUserId(targetTgUserId, {
          access_token: exchanged.access_token,
          refresh_token: exchanged.refresh_token,
          expires_at: expiresAt,
        });
      }

      return res.json({
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token || null,
        expires_in: exchanged.expires_in,
        token_type: exchanged.token_type,
        handoffCompleted: true,
        handoffSource: entry.sourceContext,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return res.status(500).json({ error: "Token exchange failed", message });
    }
  });

  app.get("/api/deriv/oauth/poll", (req: express.Request, res: express.Response) => {
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const pollToken = typeof req.query.pollToken === 'string' ? req.query.pollToken.trim() : '';
    if (!state || !pollToken) {
      return res.status(400).json({ success: false, error: 'Missing state or pollToken' });
    }

    pruneOAuthHandoffs();
    const entry = oauthHandoffStore.get(state);
    if (!entry || entry.expiresAt <= Date.now()) {
      if (entry) oauthHandoffStore.delete(state);
      return res.status(410).json({ success: false, status: 'expired', error: 'OAuth handoff session expired' });
    }

    const incomingHash = crypto.createHash('sha256').update(pollToken).digest('hex');
    if (!safeStringEqual(incomingHash, entry.pollTokenHash)) {
      return res.status(403).json({ success: false, error: 'Invalid poll token' });
    }

    if (entry.status === 'error') {
      oauthHandoffStore.delete(state);
      return res.json({ success: false, status: 'error', error: entry.error || 'Authorization failed' });
    }

    if (entry.status === 'completed' && entry.accessToken) {
      const accessToken = entry.accessToken;
      const refreshToken = entry.refreshToken;
      const expiresIn = entry.expiresIn || 3600;
      const expiresAt = Date.now() + expiresIn * 1000;
      req.session.tokens = {
        access_token: accessToken,
        refresh_token: refreshToken,
        expires_at: expiresAt,
      };
      if (!entry.completedAt) {
        entry.completedAt = Date.now();
      }
      return res.json({
        success: true,
        status: 'completed',
        access_token: accessToken,
        refresh_token: refreshToken || null,
        expires_in: expiresIn,
      });
    }

    return res.json({ success: true, status: 'pending' });
  });

  app.post("/api/deriv/token", async (req: express.Request, res: express.Response) => {
    const { code, code_verifier, redirect_uri, state, tgInitData } = req.body || {};

    if (
      typeof code !== 'string' || !code.trim() ||
      typeof code_verifier !== 'string' || !code_verifier.trim() ||
      typeof redirect_uri !== 'string' || !redirect_uri.trim()
    ) {
      return res.status(400).json({ error: "Missing required parameters (code, code_verifier, or redirect_uri) in request body" });
    }

    try {
      const parsedRedirect = new URL(redirect_uri.trim());
      if (parsedRedirect.protocol !== 'https:' && parsedRedirect.protocol !== 'http:') {
        return res.status(400).json({ error: "Invalid redirect_uri protocol" });
      }
    } catch {
      return res.status(400).json({ error: "Invalid redirect_uri format" });
    }

    try {
      const existingHandoff = typeof state === 'string' && state.trim()
        ? oauthHandoffStore.get(state.trim())
        : undefined;
      if (existingHandoff && existingHandoff.status === 'completed' && existingHandoff.accessToken) {
        return res.json({
          access_token: existingHandoff.accessToken,
          refresh_token: existingHandoff.refreshToken || null,
          expires_in: existingHandoff.expiresIn || 3600,
          token_type: 'Bearer',
          handoffCompleted: true,
          handoffSource: existingHandoff.sourceContext,
        });
      }

      const exchanged = await exchangeDerivAuthCode(code, code_verifier, redirect_uri);
      if (!exchanged.ok) {
        return res.status(exchanged.status).json({
          error: exchanged.error,
          details: exchanged.details,
        });
      }

      const expiresAt = Date.now() + exchanged.expires_in * 1000;
      let handoffCompleted = false;
      let handoffSource: 'telegram' | 'embedded' | 'browser' | undefined;
      let boundTgUserId = extractVerifiedTgUserId(tgInitData);
      if (existingHandoff && existingHandoff.status === 'pending') {
        existingHandoff.status = 'completed';
        existingHandoff.accessToken = exchanged.access_token;
        existingHandoff.refreshToken = exchanged.refresh_token;
        existingHandoff.expiresIn = exchanged.expires_in;
        existingHandoff.completedAt = Date.now();
        if (!boundTgUserId && existingHandoff.tgUserId) {
          boundTgUserId = existingHandoff.tgUserId;
        }
        handoffCompleted = true;
        handoffSource = existingHandoff.sourceContext;
      }

      req.session.tokens = {
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token,
        expires_at: expiresAt,
      };

      if (boundTgUserId) {
        await persistTelegramAuthSessionByUserId(boundTgUserId, {
          access_token: exchanged.access_token,
          refresh_token: exchanged.refresh_token,
          expires_at: expiresAt,
        });
      }

      res.json({
        access_token: exchanged.access_token,
        refresh_token: exchanged.refresh_token || null,
        expires_in: exchanged.expires_in,
        token_type: exchanged.token_type,
        handoffCompleted,
        ...(handoffSource ? { handoffSource } : {}),
      });
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      res.status(500).json({
        error: "Internal server error during authentication exchange",
        message
      });
    }
  });

  app.post("/api/deriv/refresh", async (req: express.Request, res: express.Response) => {
    const { refresh_token: bodyRefreshToken, tgInitData } = req.body || {};
    let candidateRefresh =
      typeof bodyRefreshToken === 'string' && bodyRefreshToken.trim()
        ? bodyRefreshToken.trim()
        : req.session?.tokens?.refresh_token || '';

    const verifiedTgUserId = extractVerifiedTgUserId(tgInitData);
    if (!candidateRefresh && verifiedTgUserId) {
      const saved = await db.getTelegramAuthSession(verifiedTgUserId);
      const decrypted = saved ? decryptTelegramSessionPayload(saved.encryptedPayload) : null;
      if (decrypted?.refresh_token) {
        candidateRefresh = decrypted.refresh_token;
      }
    }

    if (!candidateRefresh) {
      return res.status(401).json({ success: false, error: 'No refresh token available' });
    }

    const refreshed = await refreshDerivAccessToken(candidateRefresh);
    if (!refreshed.ok) {
      return res.status(refreshed.status).json({ success: false, error: refreshed.error });
    }

    req.session.tokens = {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token,
      expires_at: refreshed.expires_at,
    };

    if (verifiedTgUserId) {
      await persistTelegramAuthSessionByUserId(verifiedTgUserId, {
        access_token: refreshed.access_token,
        refresh_token: refreshed.refresh_token,
        expires_at: refreshed.expires_at,
      });
    }

    return res.json({
      success: true,
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || null,
      expires_in: refreshed.expires_in,
      expires_at: refreshed.expires_at,
    });
  });

  app.get(["/callback", "/callback/"], (req: express.Request, res: express.Response) => {
    const queryString = req.url.includes('?') ? req.url.substring(req.url.indexOf('?')) : '';
    res.redirect("/" + queryString);
  });

  app.get("/api/deriv/session", async (req: express.Request, res: express.Response) => {
    const tokens = req.session?.tokens;
    if (tokens?.access_token && tokens.expires_at > Date.now()) {
      return res.json({
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        expires_at: tokens.expires_at
      });
    }
    if (tokens?.refresh_token) {
      const refreshed = await refreshDerivAccessToken(tokens.refresh_token);
      if (refreshed.ok) {
        req.session.tokens = {
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token,
          expires_at: refreshed.expires_at,
        };
        return res.json({
          access_token: refreshed.access_token,
          refresh_token: refreshed.refresh_token || null,
          expires_at: refreshed.expires_at,
        });
      }
    }
    if (req.session?.tokens) {
      delete req.session.tokens;
      return res.status(401).json({ error: "Session expired" });
    }
    return res.status(401).json({ error: "No active secure session" });
  });

  app.post("/api/deriv/logout", async (req: express.Request, res: express.Response) => {
    invalidateDerivTokenCache(req.session?.tokens?.access_token || extractBearerToken(req));
    const verifiedTgUserId = extractVerifiedTgUserId(req.body?.tgInitData);
    if (verifiedTgUserId) {
      await db.deleteTelegramAuthSession(verifiedTgUserId).catch(() => undefined);
    }
    if (req.session) {
      req.session.destroy(() => {
        res.json({ success: true });
      });
    } else {
      res.json({ success: true });
    }
  });

  // ============================================================================
  // Telegram Mini App & Bot (@bynextraderbot) Referral + Welcome Flow
  // ============================================================================
  const getTelegramBotConfig = () => {
    const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
    const botUsername = (
      process.env.TELEGRAM_BOT_USERNAME ||
      process.env.VITE_TELEGRAM_BOT_USERNAME ||
      'bynextraderbot'
    )
      .trim()
      .replace(/^@+/, '');
    const publicAppUrl = (
      process.env.PUBLIC_APP_URL ||
      process.env.VITE_PUBLIC_APP_URL ||
      'https://app9065036747.tgcloud.ai'
    )
      .trim()
      .replace(/\/+$/, '');
    const miniAppUrl = (
      process.env.TELEGRAM_MINI_APP_URL ||
      process.env.VITE_TELEGRAM_MINI_APP_URL ||
      `https://t.me/${botUsername}/app`
    )
      .trim()
      .replace(/\/+$/, '');
    const webhookSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim();
    const webhookUrl = (process.env.TELEGRAM_WEBHOOK_URL || '').trim();
    const pollingEnabled = String(process.env.TELEGRAM_BOT_POLLING || 'true').toLowerCase() !== 'false';
    return { token, botUsername, publicAppUrl, miniAppUrl, webhookSecret, webhookUrl, pollingEnabled };
  };

  const callTelegramApi = async (
    token: string,
    method: string,
    payload?: Record<string, unknown>
  ): Promise<{ ok: boolean; result?: any; description?: string; error_code?: number }> => {
    const resp = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: payload ? 'POST' : 'GET',
      headers: payload ? { 'Content-Type': 'application/json' } : undefined,
      body: payload ? JSON.stringify(payload) : undefined,
    });
    return (await resp.json().catch(() => ({ ok: false, description: `HTTP ${resp.status}` }))) as {
      ok: boolean;
      result?: any;
      description?: string;
      error_code?: number;
    };
  };

  const verifyTelegramWebAppInitData = (
    initDataRaw: string,
    botToken: string
  ): {
    valid: boolean;
    startParam: string;
    user: { id: string; username: string | null; firstName: string | null } | null;
  } => {
    if (!initDataRaw || !botToken) {
      return { valid: false, startParam: '', user: null };
    }
    try {
      const params = new URLSearchParams(initDataRaw);
      const hash = params.get('hash');
      if (!hash) return { valid: false, startParam: '', user: null };

      const authDate = Number(params.get('auth_date') || '0');
      if (authDate > 0 && Math.abs(Math.floor(Date.now() / 1000) - authDate) > 86400) {
        return { valid: false, startParam: '', user: null };
      }

      const dataCheckPairs: string[] = [];
      params.forEach((value, key) => {
        if (key !== 'hash') {
          dataCheckPairs.push(`${key}=${value}`);
        }
      });
      dataCheckPairs.sort((a, b) => a.localeCompare(b));
      const dataCheckString = dataCheckPairs.join('\n');

      const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
      const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

      if (!safeStringEqual(computedHash.toLowerCase(), hash.toLowerCase())) {
        return { valid: false, startParam: '', user: null };
      }

      let parsedUser: { id: string; username: string | null; firstName: string | null } | null = null;
      const userJson = params.get('user');
      if (userJson) {
        const u = JSON.parse(userJson) as { id?: number | string; username?: string; first_name?: string };
        if (u && u.id !== undefined && u.id !== null) {
          parsedUser = {
            id: String(u.id).trim(),
            username: u.username ? String(u.username).trim() : null,
            firstName: u.first_name ? String(u.first_name).trim() : null,
          };
        }
      }

      const startParam = sanitizeReferralCode(params.get('start_param') || '');
      return { valid: true, startParam, user: parsedUser };
    } catch {
      return { valid: false, startParam: '', user: null };
    }
  };

  const DEFAULT_TELEGRAM_WELCOME_MESSAGE =
    `👋 Welcome {first_name} to Bynex Trader!\n\n` +
    `Trade live markets with real-time charts, instant execution, and Deriv OAuth security directly inside Telegram.\n\n` +
    `Tap the button below to launch the Mini App now:`;
  const DEFAULT_TELEGRAM_WELCOME_BUTTON = '🚀 Open Bynex Trader';

  const renderTelegramWelcomeText = (
    template: string,
    vars: {
      firstName: string | null;
      username: string | null;
      referrer: string;
      isNewAttribution: boolean;
      botUsername: string;
    }
  ): string => {
    const cleanName = vars.firstName || (vars.username ? `@${vars.username}` : 'Trader');
    const cleanUsername = vars.username ? `@${vars.username}` : cleanName;
    const hasRefPlaceholder = /\{referrer\}/i.test(template);

    let rendered = template
      .replace(/\{first_name\}|\{name\}/gi, cleanName)
      .replace(/\{username\}/gi, cleanUsername)
      .replace(/\{bot\}/gi, `@${vars.botUsername}`)
      .replace(/\{referrer\}/gi, vars.referrer || 'Direct');

    if (vars.referrer && !hasRefPlaceholder) {
      rendered += `\n\n🤝 Invited by partner: ${vars.referrer}${vars.isNewAttribution ? ' (Referral recorded)' : ''}`;
    }
    return rendered.trim().slice(0, 4000);
  };

  interface TelegramUpdate {
    update_id?: number;
    message?: {
      message_id?: number;
      chat?: { id: number | string; type?: string };
      from?: { id: number | string; is_bot?: boolean; first_name?: string; username?: string };
      text?: string;
    };
    edited_message?: {
      message_id?: number;
      chat?: { id: number | string; type?: string };
      from?: { id: number | string; is_bot?: boolean; first_name?: string; username?: string };
      text?: string;
    };
    callback_query?: {
      from?: { id: number | string; is_bot?: boolean; first_name?: string; username?: string };
      data?: string;
      message?: {
        message_id?: number;
        chat?: { id: number | string; type?: string };
        from?: { id: number | string; is_bot?: boolean; first_name?: string; username?: string };
        text?: string;
      };
    };
    chat?: { id: number | string; type?: string };
    from?: { id: number | string; is_bot?: boolean; first_name?: string; username?: string };
    text?: string;
  }

  const telegramWebhookDiagnostics: {
    totalHits: number;
    lastReceivedAt: string | null;
    lastEventSummary: string | null;
    lastStatus: 'ok' | 'rejected_secret' | 'missing_token' | 'ignored_payload' | 'error' | null;
    lastError: string | null;
  } = {
    totalHits: 0,
    lastReceivedAt: null,
    lastEventSummary: null,
    lastStatus: null,
    lastError: null,
  };

  const DEFAULT_AUTO_FOLLOWUP_MESSAGE =
    `Hi {first_name}! Create your trading account now, copy your referral link, and share with your friends to earn 2% commission on every trade.`;

  const computeAutoFollowupScheduledAt = (cfg: TelegramAutoFollowupConfig, nowMs: number): string => {
    if (cfg.scheduleMode === 'time_of_day') {
      const match = String(cfg.sendAtTime || '18:00').trim().match(/^(\d{1,2}):(\d{2})$/);
      const hour = match ? Math.max(0, Math.min(23, Number(match[1]))) : 18;
      const minute = match ? Math.max(0, Math.min(59, Number(match[2]))) : 0;
      const offsetMinutes = Number.isFinite(cfg.timezoneOffsetMinutes)
        ? Math.max(-720, Math.min(840, Math.round(cfg.timezoneOffsetMinutes)))
        : 0;
      const offsetMs = offsetMinutes * 60_000;
      const shiftedNow = new Date(nowMs + offsetMs);
      let candidateMs =
        Date.UTC(
          shiftedNow.getUTCFullYear(),
          shiftedNow.getUTCMonth(),
          shiftedNow.getUTCDate(),
          hour,
          minute,
          0,
          0
        ) - offsetMs;
      if (candidateMs <= nowMs + 10_000) {
        candidateMs += 24 * 60 * 60 * 1000;
      }
      return new Date(candidateMs).toISOString();
    }

    const rawVal = Number(cfg.delayValue);
    const safeVal = Number.isFinite(rawVal) && rawVal >= 0 ? rawVal : 5;
    const unitMs =
      cfg.delayUnit === 'seconds'
        ? 1000
        : cfg.delayUnit === 'hours'
        ? 3_600_000
        : cfg.delayUnit === 'days'
        ? 86_400_000
        : 60_000;
    const delayMs = Math.min(30 * 86_400_000, Math.round(safeVal * unitMs));
    return new Date(nowMs + delayMs).toISOString();
  };

  let isProcessingScheduledTg = false;
  const processDueScheduledTelegramMessages = async () => {
    if (isProcessingScheduledTg) return;
    const cfg = getTelegramBotConfig();
    if (!cfg.token) return;

    isProcessingScheduledTg = true;
    try {
      const due = await db.getDueTelegramScheduledMessages(new Date().toISOString(), 30);
      for (const item of due) {
        try {
          const blocks: string[] = [];
          if (item.title?.trim()) blocks.push(item.title.trim());
          blocks.push(item.message.trim());
          if (item.offerText?.trim()) blocks.push(`🎁 ${item.offerText.trim()}`);
          const rawBody = blocks.join('\n\n').slice(0, 4096);

          const personalizedText = rawBody
            .replace(/\{first_name\}|\{name\}/gi, item.tgFirstName || (item.tgUsername ? `@${item.tgUsername}` : 'Trader'))
            .replace(/\{username\}/gi, item.tgUsername ? `@${item.tgUsername}` : (item.tgFirstName || 'Trader'))
            .replace(/\{bot\}/gi, `@${cfg.botUsername}`)
            .replace(/\{referrer\}/gi, item.referrerId || 'Direct');

          const finalUrl = (item.ctaUrl || `${cfg.publicAppUrl}/`).trim();
          const finalLabel = (item.ctaText || '🚀 Open Bynex Trader').trim();
          const isWebAppBtn = finalUrl.startsWith(cfg.publicAppUrl);

          const sendRes = await callTelegramApi(cfg.token, 'sendMessage', {
            chat_id: item.chatId,
            text: personalizedText,
            reply_markup: {
              inline_keyboard: [
                [
                  isWebAppBtn
                    ? { text: finalLabel, web_app: { url: finalUrl } }
                    : { text: finalLabel, url: finalUrl },
                ],
              ],
            },
          });

          if (sendRes.ok) {
            await db.updateTelegramScheduledMessageStatus(item.id, {
              status: 'sent',
              attempts: item.attempts + 1,
              lastError: null,
              sentAt: new Date().toISOString(),
            });
          } else {
            const desc = String(sendRes.description || `Telegram API error (${sendRes.error_code || 'unknown'})`);
            const permanent = sendRes.error_code === 400 || sendRes.error_code === 403;
            if (sendRes.error_code === 403 && /blocked|deactivated/i.test(desc)) {
              await db.markTelegramUserBlocked(item.tgUserId, true).catch(() => undefined);
            }
            const nextAttempts = item.attempts + 1;
            await db.updateTelegramScheduledMessageStatus(item.id, {
              status: permanent || nextAttempts >= 3 ? 'failed' : 'pending',
              attempts: nextAttempts,
              lastError: desc.slice(0, 400),
            });
          }
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          const nextAttempts = item.attempts + 1;
          await db.updateTelegramScheduledMessageStatus(item.id, {
            status: nextAttempts >= 3 ? 'failed' : 'pending',
            attempts: nextAttempts,
            lastError: msg.slice(0, 400),
          });
        }
        await new Promise((r) => setTimeout(r, 40));
      }
    } catch (err) {
      console.error('[TelegramScheduled] Dispatch error:', err);
    } finally {
      isProcessingScheduledTg = false;
    }
  };

  const handleTelegramUpdate = async (update: TelegramUpdate) => {
    const cfg = getTelegramBotConfig();
    const msg =
      update?.message ||
      update?.edited_message ||
      update?.callback_query?.message ||
      (update?.chat?.id ? update : null);

    if (!msg || !msg.chat?.id) {
      telegramWebhookDiagnostics.lastStatus = 'ignored_payload';
      telegramWebhookDiagnostics.lastError = 'Update did not contain message.chat.id';
      return;
    }

    const text = (msg.text || update?.callback_query?.data || '').trim();
    const startMatch = text.match(/^\/start(?:@[a-zA-Z0-9_]+)?(?:\s+(.+))?$/i);
    const helpMatch = /^\/help(?:@[a-zA-Z0-9_]+)?$/i.test(text);

    const tgUser = update?.callback_query?.from || msg.from;
    const tgUserId = tgUser?.id ? String(tgUser.id) : String(msg.chat.id);
    const chatId = String(msg.chat.id);
    const tgUsername = tgUser?.username || null;
    const tgFirstName = tgUser?.first_name || null;
    const rawPayload = (startMatch?.[1] || '').trim();
    const cleanRef = sanitizeReferralCode(rawPayload);

    telegramWebhookDiagnostics.lastEventSummary = `${text || 'message'} from ${tgUsername ? `@${tgUsername}` : tgUserId}`;

    const existingUserBefore = await db.getTelegramUser(tgUserId).catch(() => null);
    const isNewStartUser = !existingUserBefore || !existingUserBefore.hasStartedBot;

    let effectiveRef = '';
    let isNewAttribution = false;

    if (cleanRef) {
      const resUpsert = await db.upsertTelegramReferral({
        tgUserId,
        tgUsername,
        tgFirstName,
        referrerId: cleanRef,
      });
      effectiveRef = resUpsert.record.referrerId;
      isNewAttribution = resUpsert.isNewAttribution;

      const uaHash = crypto.createHash('sha256').update(`tg:${tgUserId}`).digest('hex').slice(0, 16);
      await db.trackReferralEvent({
        eventType: 'click',
        referrerId: effectiveRef,
        referredUserId: `tg_${tgUserId}`,
        source: 'telegram_bot',
        landingPath: `/t.me/${cfg.botUsername}`,
        userAgentHash: uaHash,
      });
    } else {
      const existing = await db.getTelegramReferral(tgUserId);
      if (existing?.referrerId) {
        effectiveRef = existing.referrerId;
      }
    }

    // Always track bot user (even before checking bot token) so active users immediately appear in /admintrader
    await db.upsertTelegramUser({
      tgUserId,
      chatId,
      tgUsername,
      tgFirstName,
      referrerId: effectiveRef || null,
      hasStartedBot: true,
      isBlocked: false,
    }).catch((err) => {
      console.error('[TelegramBot] Failed to upsertTelegramUser:', err);
    });

    // Enqueue scheduled follow-up message on /start if enabled
    if (startMatch) {
      try {
        const autoCfg = await db.getTelegramAutoFollowupConfig();
        if (autoCfg?.enabled && autoCfg.message.trim()) {
          const alreadyHas =
            autoCfg.triggerMode === 'new_users_only'
              ? await db.hasTelegramScheduledHistory(tgUserId)
              : false;
          const shouldSchedule =
            autoCfg.triggerMode === 'every_start' || (isNewStartUser && !alreadyHas);
          if (shouldSchedule) {
            const nowMs = Date.now();
            const scheduledFor = computeAutoFollowupScheduledAt(autoCfg, nowMs);
            await db.enqueueTelegramScheduledMessage({
              tgUserId,
              chatId,
              tgUsername,
              tgFirstName,
              referrerId: effectiveRef || null,
              title: autoCfg.title || '',
              message: autoCfg.message,
              offerText: autoCfg.offerText || null,
              ctaText: autoCfg.ctaText || '🚀 Open Bynex Trader',
              ctaUrl: autoCfg.ctaUrl || `${cfg.publicAppUrl}/`,
              scheduledFor,
            });
            if (Date.parse(scheduledFor) <= nowMs + 2500) {
              setTimeout(() => {
                void processDueScheduledTelegramMessages();
              }, 300);
            }
          }
        }
      } catch (err) {
        console.error('[TelegramAutoFollowup] Failed to schedule follow-up:', err);
      }
    }

    if (!cfg.token) {
      telegramWebhookDiagnostics.lastStatus = 'missing_token';
      telegramWebhookDiagnostics.lastError = 'TELEGRAM_BOT_TOKEN is missing on Hostinger server; user was tracked but bot cannot send replies.';
      return;
    }

    telegramWebhookDiagnostics.lastStatus = 'ok';
    telegramWebhookDiagnostics.lastError = null;

    if (!startMatch && !helpMatch) return;

    const webAppUrl = effectiveRef
      ? `${cfg.publicAppUrl}/?startapp=${encodeURIComponent(effectiveRef)}`
      : `${cfg.publicAppUrl}/`;
    const telegramAppUrl = effectiveRef
      ? `https://t.me/${cfg.botUsername}/app?startapp=${encodeURIComponent(effectiveRef)}`
      : `https://t.me/${cfg.botUsername}/app`;

    const savedWelcome = await db.getTelegramWelcomeConfig().catch(() => null);
    const welcomeTemplate = savedWelcome?.welcomeMessage || DEFAULT_TELEGRAM_WELCOME_MESSAGE;
    const buttonText = savedWelcome?.buttonText || DEFAULT_TELEGRAM_WELCOME_BUTTON;

    const welcomeText = renderTelegramWelcomeText(welcomeTemplate, {
      firstName: tgFirstName,
      username: tgUsername,
      referrer: effectiveRef,
      isNewAttribution,
      botUsername: cfg.botUsername,
    });

    await callTelegramApi(cfg.token, 'sendMessage', {
      chat_id: msg.chat.id,
      text: welcomeText,
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: buttonText,
              web_app: { url: webAppUrl },
            },
          ],
          [
            {
              text: '📲 Launch via Telegram Link',
              url: telegramAppUrl,
            },
          ],
        ],
      },
    }).catch((err) => {
      console.error('[TelegramBot] Failed to send welcome message:', err);
    });
  };

  app.get("/api/telegram/bot-info", (_req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    const safePublicUrl = cfg.publicAppUrl.includes('hostingersite.com')
      ? 'https://app9065036747.tgcloud.ai'
      : cfg.publicAppUrl;
    res.json({
      success: true,
      botUsername: cfg.botUsername,
      publicAppUrl: safePublicUrl,
      miniAppUrl: `https://t.me/${cfg.botUsername}/app`,
      telegramDotMeMiniAppUrl: `https://telegram.me/${cfg.botUsername}/app`,
      botTokenConfigured: Boolean(cfg.token),
    });
  });

  const getConfiguredDerivSiteVerifyCodes = (): string[] => {
    const SAFE_VERIFY_TOKEN_RE = /^[a-zA-Z0-9_-]{8,128}$/;
    const rawInputs = [
      process.env.TGCLOUD_DERIV_SITE_VERIFY,
      process.env.VITE_TGCLOUD_DERIV_SITE_VERIFY,
      process.env.DERIV_SITE_META,
      process.env.VITE_DERIV_SITE_META,
      process.env.DERIV_SITE_VERIFY,
      process.env.VITE_DERIV_SITE_VERIFY,
      process.env.DERIV_SITE_VERIFICATION,
      process.env.VITE_DERIV_SITE_VERIFICATION,
    ];
    const codes = new Set<string>();
    for (const raw of rawInputs) {
      if (!raw || typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const contentMatches = trimmed.matchAll(/content\s*=\s*["']([^"']+)["']/gi);
      let matchedMeta = false;
      for (const m of contentMatches) {
        matchedMeta = true;
        const candidate = (m[1] || '').trim();
        if (SAFE_VERIFY_TOKEN_RE.test(candidate)) codes.add(candidate);
      }
      if (matchedMeta) continue;
      for (const part of trimmed.split(/[\s,;]+/)) {
        const candidate = part.trim();
        if (SAFE_VERIFY_TOKEN_RE.test(candidate)) codes.add(candidate);
      }
    }
    return Array.from(codes);
  };

  app.get("/api/deriv/site-verification", (_req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      codes: getConfiguredDerivSiteVerifyCodes(),
    });
  });

  const getConfiguredGoogleAnalyticsId = (): string => {
    const SAFE_GA_ID_RE = /^(?:G|GT|AW|UA)-[A-Z0-9-]{4,24}$/i;
    const GA_DISABLED_VALUES = new Set(['off', 'false', '0', 'none', 'disabled']);
    const rawInputs = [
      process.env.GA_MEASUREMENT_ID,
      process.env.VITE_GA_MEASUREMENT_ID,
      process.env.GOOGLE_ANALYTICS_ID,
      process.env.VITE_GOOGLE_ANALYTICS_ID,
    ];
    for (const raw of rawInputs) {
      if (!raw || typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (!trimmed) continue;
      if (GA_DISABLED_VALUES.has(trimmed.toLowerCase())) {
        return '';
      }
      if (SAFE_GA_ID_RE.test(trimmed)) {
        return trimmed.toUpperCase();
      }
    }
    return 'G-ETYYDF6YXG';
  };

  const getConfiguredAnalyticsDomains = (): string[] => {
    const domains = new Set<string>([
      'app9065036747.tgcloud.ai',
      'steadfast-magenta-sheep-61.hostingersite.com',
    ]);
    for (const origin of getAllowedOriginSet()) {
      try {
        const parsed = new URL(origin);
        if (parsed.hostname) domains.add(parsed.hostname.toLowerCase());
      } catch {
        // ignore invalid origin
      }
    }
    return Array.from(domains);
  };

  app.get("/api/analytics-config", (_req: express.Request, res: express.Response) => {
    const measurementId = getConfiguredGoogleAnalyticsId();
    res.json({
      success: true,
      measurementId: measurementId || null,
      domains: getConfiguredAnalyticsDomains(),
    });
  });

  app.post("/api/telegram/webhook", async (req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    telegramWebhookDiagnostics.totalHits += 1;
    telegramWebhookDiagnostics.lastReceivedAt = new Date().toISOString();

    if (cfg.webhookSecret) {
      const headerSecret = String(req.headers['x-telegram-bot-api-secret-token'] || '');
      if (!headerSecret || !safeStringEqual(headerSecret, cfg.webhookSecret)) {
        telegramWebhookDiagnostics.lastStatus = 'rejected_secret';
        telegramWebhookDiagnostics.lastError = 'x-telegram-bot-api-secret-token did not match TELEGRAM_WEBHOOK_SECRET';
        return res.status(403).json({ ok: false, error: 'Invalid webhook secret token' });
      }
    }

    res.status(200).json({ ok: true });
    try {
      await handleTelegramUpdate(req.body as TelegramUpdate);
    } catch (err) {
      telegramWebhookDiagnostics.lastStatus = 'error';
      telegramWebhookDiagnostics.lastError = err instanceof Error ? err.message : String(err);
      console.error('[TelegramWebhook] Error handling update:', err);
    }
  });

  app.post("/api/telegram/setup-webhook", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    if (!cfg.token) {
      return res.status(400).json({ success: false, error: 'TELEGRAM_BOT_TOKEN is not configured in .env' });
    }
    const { webhookUrl } = req.body || {};
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const fallbackBackendBase = (
      process.env.BACKEND_URL ||
      cfg.webhookUrl.replace(/\/api\/telegram\/webhook\/?$/, '') ||
      (reqHost ? `https://${reqHost}` : 'https://steadfast-magenta-sheep-61.hostingersite.com')
    ).replace(/\/+$/, '');
    const targetUrl = typeof webhookUrl === 'string' && webhookUrl.trim()
      ? webhookUrl.trim()
      : `${fallbackBackendBase}/api/telegram/webhook`;

    try {
      const parsed = new URL(targetUrl);
      if (parsed.protocol !== 'https:') {
        return res.status(400).json({ success: false, error: 'Webhook URL must use https://' });
      }
      const result = await callTelegramApi(cfg.token, 'setWebhook', {
        url: parsed.toString(),
        ...(cfg.webhookSecret ? { secret_token: cfg.webhookSecret } : {}),
        allowed_updates: ['message'],
      });
      await callTelegramApi(cfg.token, 'setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Open Bynex',
          web_app: { url: `${cfg.publicAppUrl}/` },
        },
      }).catch(() => undefined);
      return res.json({ success: result.ok, result });
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to set webhook' });
    }
  });

  app.get("/api/admin/telegram/config", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    try {
      const cfg = getTelegramBotConfig();
      const [savedWelcome, savedAutoFollowup, users, broadcasts, scheduledMessages] = await Promise.all([
        db.getTelegramWelcomeConfig(),
        db.getTelegramAutoFollowupConfig(),
        db.getTelegramUsers(500),
        db.getTelegramBroadcasts(40),
        db.getTelegramScheduledMessages(50),
      ]);

      const startedUsers = users.filter((u) => u.hasStartedBot);
      const activeReceivers = startedUsers.filter((u) => !u.isBlocked);
      const referredUsers = users.filter((u) => Boolean(u.referrerId));

      const defaultAutoFollowup: TelegramAutoFollowupConfig = {
        enabled: false,
        triggerMode: 'new_users_only',
        scheduleMode: 'delay',
        delayValue: 5,
        delayUnit: 'minutes',
        sendAtTime: '18:00',
        timezoneOffsetMinutes: 330,
        title: '🚀 Start Trading & Earning 2% Commission',
        message: DEFAULT_AUTO_FOLLOWUP_MESSAGE,
        offerText: 'Copy your referral link inside the app & invite friends today!',
        ctaText: '🚀 Create Account Now',
        ctaUrl: `${cfg.publicAppUrl}/`,
        updatedAt: '',
        updatedBy: null,
      };

      return res.json({
        success: true,
        botInfo: {
          botUsername: cfg.botUsername,
          publicAppUrl: cfg.publicAppUrl,
          miniAppUrl: `https://t.me/${cfg.botUsername}/app`,
          telegramDotMeMiniAppUrl: `https://telegram.me/${cfg.botUsername}/app`,
          botTokenConfigured: Boolean(cfg.token),
          mode: cfg.webhookUrl && cfg.webhookUrl.startsWith('https://')
            ? 'webhook'
            : cfg.pollingEnabled
              ? 'polling'
              : 'webhook_idle',
          webhookUrlConfigured: Boolean(cfg.webhookUrl),
          webhookSecretConfigured: Boolean(cfg.webhookSecret),
        },
        webhookDiagnostics: { ...telegramWebhookDiagnostics },
        welcomeConfig: savedWelcome || {
          welcomeMessage: DEFAULT_TELEGRAM_WELCOME_MESSAGE,
          buttonText: DEFAULT_TELEGRAM_WELCOME_BUTTON,
          updatedAt: '',
          updatedBy: null,
        },
        defaultWelcome: {
          welcomeMessage: DEFAULT_TELEGRAM_WELCOME_MESSAGE,
          buttonText: DEFAULT_TELEGRAM_WELCOME_BUTTON,
        },
        autoFollowupConfig: savedAutoFollowup || defaultAutoFollowup,
        defaultAutoFollowup,
        stats: {
          totalTrackedUsers: users.length,
          startedBotUsers: startedUsers.length,
          activeReceivers: activeReceivers.length,
          referredBotUsers: referredUsers.length,
          blockedUsers: users.filter((u) => u.isBlocked).length,
          broadcastsSent: broadcasts.length,
          scheduledPending: scheduledMessages.filter((s) => s.status === 'pending').length,
          scheduledSent: scheduledMessages.filter((s) => s.status === 'sent').length,
        },
        users,
        broadcasts,
        scheduledMessages,
      });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to load Telegram configuration',
      });
    }
  });

  app.put("/api/admin/telegram/auto-followup", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    const {
      enabled,
      triggerMode,
      scheduleMode,
      delayValue,
      delayUnit,
      sendAtTime,
      timezoneOffsetMinutes,
      title,
      message,
      offerText,
      ctaText,
      ctaUrl,
    } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Auto follow-up message text is required.' });
    }
    if (message.trim().length > 3500) {
      return res.status(400).json({ success: false, error: 'Auto follow-up message must be 3500 characters or fewer.' });
    }

    const cleanSendAt = typeof sendAtTime === 'string' && /^\d{1,2}:\d{2}$/.test(sendAtTime.trim())
      ? sendAtTime.trim()
      : '18:00';
    const [hhStr, mmStr] = cleanSendAt.split(':');
    const hh = Math.max(0, Math.min(23, Number(hhStr)));
    const mm = Math.max(0, Math.min(59, Number(mmStr)));
    const normalizedTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;

    let cleanCtaUrl = typeof ctaUrl === 'string' ? ctaUrl.trim().slice(0, 500) : '';
    if (cleanCtaUrl) {
      try {
        const parsed = new URL(cleanCtaUrl);
        if (parsed.protocol !== 'https:') {
          return res.status(400).json({ success: false, error: 'CTA URL must start with https://' });
        }
        cleanCtaUrl = parsed.toString();
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid CTA URL format' });
      }
    }

    const cleanUnit =
      delayUnit === 'seconds' || delayUnit === 'minutes' || delayUnit === 'hours' || delayUnit === 'days'
        ? delayUnit
        : 'minutes';
    const numericDelay = Number.isFinite(Number(delayValue)) ? Math.max(0, Math.min(365, Number(delayValue))) : 5;
    const numericOffset = Number.isFinite(Number(timezoneOffsetMinutes))
      ? Math.max(-720, Math.min(840, Math.round(Number(timezoneOffsetMinutes))))
      : 0;
    const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';

    try {
      const saved = await db.setTelegramAutoFollowupConfig({
        enabled: Boolean(enabled),
        triggerMode: triggerMode === 'every_start' ? 'every_start' : 'new_users_only',
        scheduleMode: scheduleMode === 'time_of_day' ? 'time_of_day' : 'delay',
        delayValue: numericDelay,
        delayUnit: cleanUnit,
        sendAtTime: normalizedTime,
        timezoneOffsetMinutes: numericOffset,
        title: typeof title === 'string' ? title.trim().slice(0, 140) : '',
        message: message.trim(),
        offerText: typeof offerText === 'string' && offerText.trim() ? offerText.trim().slice(0, 200) : null,
        ctaText: typeof ctaText === 'string' && ctaText.trim() ? ctaText.trim().slice(0, 64) : '🚀 Open Bynex Trader',
        ctaUrl: cleanCtaUrl || `${cfg.publicAppUrl}/`,
        updatedBy: adminUser,
      });
      return res.json({ success: true, autoFollowupConfig: saved });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to save auto follow-up configuration',
      });
    }
  });

  app.delete("/api/admin/telegram/scheduled/:id", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, error: 'Scheduled message ID is required' });
    }
    try {
      const cancelled = await db.cancelTelegramScheduledMessage(id);
      return res.json({ success: cancelled });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to cancel scheduled message',
      });
    }
  });

  app.put("/api/admin/telegram/welcome", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const { welcomeMessage, buttonText } = req.body || {};
    if (typeof welcomeMessage !== 'string' || !welcomeMessage.trim()) {
      return res.status(400).json({ success: false, error: 'Welcome message text is required.' });
    }
    if (welcomeMessage.trim().length > 3500) {
      return res.status(400).json({ success: false, error: 'Welcome message must be 3500 characters or fewer.' });
    }
    const cleanButtonText = typeof buttonText === 'string' && buttonText.trim()
      ? buttonText.trim().slice(0, 64)
      : DEFAULT_TELEGRAM_WELCOME_BUTTON;
    const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';

    try {
      const saved = await db.setTelegramWelcomeConfig({
        welcomeMessage: welcomeMessage.trim(),
        buttonText: cleanButtonText,
        updatedBy: adminUser,
      });
      return res.json({ success: true, welcomeConfig: saved });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to save bot welcome message',
      });
    }
  });

  app.post("/api/admin/telegram/sync-menu", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    if (!cfg.token) {
      return res.status(400).json({ success: false, error: 'TELEGRAM_BOT_TOKEN is not configured on the server.' });
    }
    try {
      const [meRes, menuRes, hookRes] = await Promise.all([
        callTelegramApi(cfg.token, 'getMe'),
        callTelegramApi(cfg.token, 'setChatMenuButton', {
          menu_button: {
            type: 'web_app',
            text: 'Open Bynex',
            web_app: { url: `${cfg.publicAppUrl}/` },
          },
        }),
        callTelegramApi(cfg.token, 'getWebhookInfo'),
      ]);
      if (!meRes.ok) {
        return res.status(502).json({
          success: false,
          error: meRes.description || 'Telegram Bot token verification failed',
        });
      }
      return res.json({
        success: Boolean(meRes.ok && menuRes.ok),
        bot: meRes.result,
        menuButtonUpdated: Boolean(menuRes.ok),
        webhookInfo: hookRes.result || null,
        miniAppTargetUrl: `${cfg.publicAppUrl}/`,
      });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to sync Telegram Mini App menu',
      });
    }
  });

  app.post("/api/admin/telegram/broadcast", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const cfg = getTelegramBotConfig();
    if (!cfg.token) {
      return res.status(400).json({ success: false, error: 'TELEGRAM_BOT_TOKEN is not configured on the server.' });
    }

    const {
      title,
      message,
      offerText,
      ctaText,
      ctaUrl,
      targetSegment,
      targetUser,
    } = req.body || {};

    if (typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ success: false, error: 'Notification message is required.' });
    }
    if (message.trim().length > 3500) {
      return res.status(400).json({ success: false, error: 'Notification message must be 3500 characters or fewer.' });
    }

    const cleanTitle = typeof title === 'string' ? title.trim().slice(0, 140) : '';
    const cleanOffer = typeof offerText === 'string' ? offerText.trim().slice(0, 200) : '';
    const cleanCtaText = typeof ctaText === 'string' ? ctaText.trim().slice(0, 64) : '';
    let cleanCtaUrl = typeof ctaUrl === 'string' ? ctaUrl.trim().slice(0, 500) : '';

    if (cleanCtaUrl) {
      try {
        const parsed = new URL(cleanCtaUrl);
        if (parsed.protocol !== 'https:') {
          return res.status(400).json({ success: false, error: 'CTA URL must start with https://' });
        }
        cleanCtaUrl = parsed.toString();
      } catch {
        return res.status(400).json({ success: false, error: 'Invalid CTA URL format' });
      }
    }

    const segment = ['all', 'all_tracked', 'referred', 'direct', 'specific'].includes(String(targetSegment))
      ? String(targetSegment)
      : 'all';
    const cleanTargetUser = typeof targetUser === 'string' ? targetUser.trim().replace(/^@+/, '') : '';

    try {
      const allUsers = await db.getTelegramUsers(2000);
      let recipients =
        segment === 'all_tracked'
          ? allUsers.filter((u) => !u.isBlocked && (u.chatId || u.tgUserId))
          : allUsers.filter((u) => u.hasStartedBot && !u.isBlocked && u.chatId);

      if (segment === 'referred') {
        recipients = recipients.filter((u) => Boolean(u.referrerId));
      } else if (segment === 'direct') {
        recipients = recipients.filter((u) => !u.referrerId);
      } else if (segment === 'specific') {
        if (!cleanTargetUser) {
          return res.status(400).json({
            success: false,
            error: 'Enter a Telegram Chat ID or @username for Specific User delivery.',
          });
        }
        const targetLower = cleanTargetUser.toLowerCase();
        const matched = allUsers.filter(
          (u) =>
            u.tgUserId === cleanTargetUser ||
            u.chatId === cleanTargetUser ||
            (u.tgUsername && u.tgUsername.toLowerCase() === targetLower)
        );
        if (matched.length > 0) {
          recipients = matched;
        } else if (/^-?\d+$/.test(cleanTargetUser)) {
          recipients = [
            {
              tgUserId: cleanTargetUser,
              chatId: cleanTargetUser,
              tgUsername: null,
              tgFirstName: null,
              referrerId: null,
              hasStartedBot: true,
              isBlocked: false,
              startedAt: new Date().toISOString(),
              lastSeenAt: new Date().toISOString(),
            },
          ];
        } else {
          return res.status(404).json({
            success: false,
            error: `No bot user matched "${targetUser}". Ask the user to tap /start on @${cfg.botUsername} first, or enter their numeric Chat ID.`,
          });
        }
      }

      if (recipients.length === 0) {
        return res.status(400).json({
          success: false,
          error: `No active bot subscribers found in this audience yet. Users appear here automatically once they tap /start on @${cfg.botUsername}.`,
        });
      }

      const blocks: string[] = [];
      if (cleanTitle) blocks.push(cleanTitle);
      blocks.push(message.trim());
      if (cleanOffer) blocks.push(`🎁 ${cleanOffer}`);
      const fullText = blocks.join('\n\n').slice(0, 4096);

      const finalCtaUrl = cleanCtaUrl || `${cfg.publicAppUrl}/`;
      const finalCtaText = cleanCtaText || (cleanOffer ? '🎁 Claim Offer in App' : '🚀 Open Bynex Trader');
      const isWebAppButton = finalCtaUrl.startsWith(cfg.publicAppUrl);

      const replyMarkup = {
        inline_keyboard: [
          [
            isWebAppButton
              ? { text: finalCtaText, web_app: { url: finalCtaUrl } }
              : { text: finalCtaText, url: finalCtaUrl },
          ],
        ],
      };

      let sentCount = 0;
      let failedCount = 0;
      const errors: string[] = [];

      for (const recipient of recipients) {
        try {
          const personalizedText = fullText
            .replace(/\{first_name\}|\{name\}/gi, recipient.tgFirstName || (recipient.tgUsername ? `@${recipient.tgUsername}` : 'Trader'))
            .replace(/\{username\}/gi, recipient.tgUsername ? `@${recipient.tgUsername}` : (recipient.tgFirstName || 'Trader'))
            .replace(/\{referrer\}/gi, recipient.referrerId || 'Direct');

          const sendRes = await callTelegramApi(cfg.token, 'sendMessage', {
            chat_id: recipient.chatId || recipient.tgUserId,
            text: personalizedText,
            reply_markup: replyMarkup,
          });
          if (sendRes.ok) {
            sentCount += 1;
          } else {
            failedCount += 1;
            const desc = String(sendRes.description || '');
            if (sendRes.error_code === 403 && /blocked|deactivated/i.test(desc)) {
              await db.markTelegramUserBlocked(recipient.tgUserId, true);
            }
            if (errors.length < 5 && desc) {
              errors.push(`${recipient.tgUserId}: ${desc}`);
            }
          }
        } catch (err: unknown) {
          failedCount += 1;
          if (errors.length < 5) {
            errors.push(`${recipient.tgUserId}: ${err instanceof Error ? err.message : 'Send failed'}`);
          }
        }
        if (recipients.length > 1) {
          await new Promise((r) => setTimeout(r, 35));
        }
      }

      const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
      const broadcastRecord = await db.recordTelegramBroadcast({
        title: cleanTitle || 'Telegram Notification',
        message: message.trim(),
        offerText: cleanOffer || null,
        ctaText: finalCtaText,
        ctaUrl: finalCtaUrl,
        targetSegment: segment,
        targetUser: cleanTargetUser || null,
        totalTargeted: recipients.length,
        sentCount,
        failedCount,
        errorSummary: errors.length > 0 ? errors.join(' | ').slice(0, 500) : null,
        sentBy: adminUser,
      });

      return res.json({
        success: sentCount > 0 || failedCount === 0,
        broadcast: broadcastRecord,
        message: `Delivered to ${sentCount} of ${recipients.length} Telegram bot user(s)${failedCount > 0 ? ` (${failedCount} failed)` : ''}.`,
      });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to send Telegram broadcast',
      });
    }
  });

  app.post("/api/telegram/bind-session", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const verifiedTgUserId = extractVerifiedTgUserId(req.body?.initData);
    if (!verifiedTgUserId) {
      return res.status(401).json({ success: false, error: 'Invalid Telegram session signature' });
    }
    const authUser = await resolveAuthenticatedDerivAccounts(req);
    if (!authUser) {
      return res.status(401).json({ success: false, error: 'Invalid or expired Deriv token' });
    }
    const expiresAt = Number(req.body?.expiresAt) || req.session?.tokens?.expires_at || Date.now() + 3600 * 1000;
    const refreshToken =
      typeof req.body?.refreshToken === 'string' && req.body.refreshToken.trim()
        ? req.body.refreshToken.trim()
        : req.session?.tokens?.refresh_token;

    await persistTelegramAuthSessionByUserId(verifiedTgUserId, {
      access_token: authUser.token,
      refresh_token: refreshToken,
      expires_at: expiresAt,
    });
    req.session.tokens = {
      access_token: authUser.token,
      refresh_token: refreshToken,
      expires_at: expiresAt,
    };
    return res.json({ success: true });
  });

  app.post("/api/telegram/verify-init", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const cfg = getTelegramBotConfig();
    const { initData, startParam } = req.body || {};
    const cleanStartParam = sanitizeReferralCode(startParam);

    let verified = false;
    let tgUser: { id: string; username: string | null; firstName: string | null } | null = null;
    let effectiveRef = cleanStartParam;
    let recoveredSession: { access_token: string; refresh_token?: string | null; expires_at: number } | null = null;

    if (typeof initData === 'string' && initData.trim() && cfg.token) {
      const check = verifyTelegramWebAppInitData(initData.trim(), cfg.token);
      if (check.valid && check.user) {
        verified = true;
        tgUser = check.user;
        const candidateRef = check.startParam || cleanStartParam;
        const existing = await db.getTelegramReferral(tgUser.id);
        if (existing?.referrerId) {
          effectiveRef = existing.referrerId;
        } else if (candidateRef) {
          const upserted = await db.upsertTelegramReferral({
            tgUserId: tgUser.id,
            tgUsername: tgUser.username,
            tgFirstName: tgUser.firstName,
            referrerId: candidateRef,
          });
          effectiveRef = upserted.record.referrerId;
          if (upserted.isNewAttribution) {
            const uaHash = crypto.createHash('sha256').update(`tg:${tgUser.id}`).digest('hex').slice(0, 16);
            await db.trackReferralEvent({
              eventType: 'click',
              referrerId: effectiveRef,
              referredUserId: `tg_${tgUser.id}`,
              source: 'telegram_miniapp',
              landingPath: '/',
              userAgentHash: uaHash,
            });
          }
        }

        await db.upsertTelegramUser({
          tgUserId: tgUser.id,
          tgUsername: tgUser.username,
          tgFirstName: tgUser.firstName,
          referrerId: effectiveRef || null,
          hasStartedBot: false,
        }).catch(() => undefined);

        const savedAuth = await db.getTelegramAuthSession(tgUser.id);
        if (savedAuth && savedAuth.expiresAt > Date.now()) {
          const decrypted = decryptTelegramSessionPayload(savedAuth.encryptedPayload);
          if (decrypted) {
            let finalToken = decrypted.access_token;
            let finalRefresh = decrypted.refresh_token;
            let finalExpiresAt = decrypted.expires_at;

            if (finalExpiresAt <= Date.now() + 60_000 && finalRefresh) {
              const refreshed = await refreshDerivAccessToken(finalRefresh);
              if (refreshed.ok) {
                finalToken = refreshed.access_token;
                finalRefresh = refreshed.refresh_token;
                finalExpiresAt = refreshed.expires_at;
                await persistTelegramAuthSessionByUserId(tgUser.id, {
                  access_token: finalToken,
                  refresh_token: finalRefresh,
                  expires_at: finalExpiresAt,
                });
              }
            }

            req.session.tokens = {
              access_token: finalToken,
              refresh_token: finalRefresh,
              expires_at: finalExpiresAt,
            };
            recoveredSession = {
              access_token: finalToken,
              refresh_token: finalRefresh || null,
              expires_at: finalExpiresAt,
            };
          }
        }
      }
    }

    if (effectiveRef) {
      const existingCookie = verifyReferralCookie(req).payload;
      const nowMs = Date.now();
      const visitorId =
        existingCookie && existingCookie.r.toUpperCase() === effectiveRef.toUpperCase()
          ? existingCookie.v
          : sanitizeVisitorId(null);
      const payload: SignedReferralPayload = {
        v: visitorId,
        r: effectiveRef,
        s: verified ? 'telegram_bot' : 'telegram_miniapp',
        c: nowMs,
        e: nowMs + REFERRAL_ATTRIBUTION_TTL_MS,
      };
      setReferralAttrCookie(req, res, payload);

      return res.json({
        success: true,
        verified,
        referrerId: effectiveRef,
        tgUser,
        recoveredSession,
        attribution: {
          visitorId: payload.v,
          referrerId: payload.r,
          source: payload.s,
          clickedAt: payload.c,
          expiresAt: payload.e,
          remainingMs: REFERRAL_ATTRIBUTION_TTL_MS,
        },
      });
    }

    return res.json({
      success: true,
      verified,
      referrerId: null,
      tgUser,
      recoveredSession,
      attribution: null,
    });
  });

  // Start Telegram Bot Webhook or Long-Polling if TELEGRAM_BOT_TOKEN is configured
  let telegramPollingStopped = false;
  const startTelegramBotRunner = async () => {
    const cfg = getTelegramBotConfig();
    if (!cfg.token) {
      console.log('[TelegramBot] TELEGRAM_BOT_TOKEN not set — bot commands inactive until configured.');
      return;
    }

    if (cfg.publicAppUrl.startsWith('https://')) {
      void callTelegramApi(cfg.token, 'setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: 'Open Bynex',
          web_app: { url: `${cfg.publicAppUrl}/` },
        },
      }).catch(() => undefined);
    }

    if (cfg.webhookUrl && cfg.webhookUrl.startsWith('https://')) {
      const hookRes = await callTelegramApi(cfg.token, 'setWebhook', {
        url: cfg.webhookUrl,
        ...(cfg.webhookSecret ? { secret_token: cfg.webhookSecret } : {}),
        allowed_updates: ['message'],
      }).catch(() => ({ ok: false, description: 'Network error' }));
      console.log(`[TelegramBot] Webhook mode for @${cfg.botUsername}: ${hookRes.ok ? 'active' : hookRes.description}`);
      return;
    }

    if (!cfg.pollingEnabled) {
      console.log(`[TelegramBot] Configured for @${cfg.botUsername} (webhook-only mode).`);
      return;
    }

    // Check existing webhook before clearing; only poll if no custom webhook URL is forced
    await callTelegramApi(cfg.token, 'deleteWebhook', { drop_pending_updates: false }).catch(() => undefined);
    console.log(`[TelegramBot] Long-polling active for @${cfg.botUsername}`);

    let offset = 0;
    let backoffMs = 2000;
    const pollLoop = async () => {
      while (!telegramPollingStopped) {
        try {
          const resp = await fetch(`https://api.telegram.org/bot${cfg.token}/getUpdates`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              offset,
              timeout: 25,
              allowed_updates: ['message'],
            }),
          });
          const data = await resp.json().catch(() => ({ ok: false })) as {
            ok?: boolean;
            result?: TelegramUpdate[];
            description?: string;
          };
          if (data?.ok && Array.isArray(data.result)) {
            backoffMs = 2000;
            for (const upd of data.result) {
              if (typeof upd.update_id === 'number' && upd.update_id >= offset) {
                offset = upd.update_id + 1;
              }
              await handleTelegramUpdate(upd);
            }
          } else {
            await new Promise((r) => setTimeout(r, backoffMs));
            backoffMs = Math.min(30000, backoffMs * 2);
          }
        } catch {
          await new Promise((r) => setTimeout(r, backoffMs));
          backoffMs = Math.min(30000, backoffMs * 2);
        }
      }
    };
    void pollLoop();
  };
  void startTelegramBotRunner();
  const scheduledTelegramTimer = setInterval(() => {
    void processDueScheduledTelegramMessages();
  }, 10_000);
  setTimeout(() => {
    void processDueScheduledTelegramMessages();
  }, 3_000);

  app.get('/api/geo', (req, res) => {
    const rawHeader =
      req.headers['cf-ipcountry'] ||
      req.headers['x-appengine-country'] ||
      req.headers['x-vercel-ip-country'] ||
      req.headers['x-country-code'] ||
      req.headers['x-geo-country'] ||
      '';
    const countryCode = String(Array.isArray(rawHeader) ? rawHeader[0] : rawHeader)
      .trim()
      .toUpperCase();
    res.json({
      countryCode: /^[A-Z]{2}$/.test(countryCode) && countryCode !== 'XX' && countryCode !== 'T1' ? countryCode : null,
    });
  });

  // ============================================================================
  // Withdrawals & Balances Routes (USDT BEP20 Only)
  // ============================================================================
  const ALLOWED_WITHDRAWAL_METHODS = new Set(['crypto_usdt_bep20']);

  const validateAndFormatWithdrawalDetails = (
    method: string,
    rawFields: Record<string, unknown>,
    fallbackDetails: string
  ): { ok: true; details: string } | { ok: false; error: string } => {
    const clean = (v: unknown, maxLen = 120) =>
      typeof v === 'string' ? v.replace(/[\r\n<>]/g, ' ').trim().slice(0, maxLen) : '';

    switch (method) {
      case 'crypto_usdt_bep20': {
        const addr = clean(rawFields.bep20Address || fallbackDetails, 80);
        if (!/^0x[a-fA-F0-9]{40}$/.test(addr)) {
          return { ok: false, error: 'Enter a valid USDT BEP20 (BSC) wallet address starting with 0x (42 characters).' };
        }
        return {
          ok: true,
          details: `USDT (BEP20): ${addr}`,
        };
      }
      default:
        return { ok: false, error: 'Unsupported withdrawal method. Only USDT (BEP20) is available.' };
    }
  };

  const handleCreateWithdrawal = async (req: express.Request, res: express.Response) => {
    const authUser = await resolveAuthenticatedDerivAccounts(req);
    if (!authUser) {
      return res.status(401).json({
        success: false,
        error: 'Authentication required. Please sign in with your Deriv account to withdraw.',
      });
    }

    const { userId, amount, currency, method, details, methodFields } = req.body || {};
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    if (!cleanUserId) {
      return res.status(400).json({ success: false, error: "User ID is required" });
    }

    const verifiedAccount = authUser.accounts.find((a) => a.loginid === cleanUserId);
    if (!verifiedAccount) {
      return res.status(403).json({
        success: false,
        error: "Unauthorized account. Withdrawals are only permitted for your own verified Deriv account.",
      });
    }
    const hasRealAccount = authUser.accounts.some((a) => !a.isVirtual);
    if (!hasRealAccount) {
      return res.status(403).json({
        success: false,
        error: "A verified Real Deriv account is required to withdraw referral earnings.",
      });
    }

    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || parsedAmount < 10) {
      return res.status(400).json({
        success: false,
        error: "Minimum withdrawal amount is $10.00 USD.",
      });
    }

    const cleanMethod = typeof method === 'string' ? method.trim().toLowerCase() : '';
    if (!ALLOWED_WITHDRAWAL_METHODS.has(cleanMethod)) {
      return res.status(400).json({
        success: false,
        error: "Please select an approved withdrawal method (Binance Pay, Crypto USDT BEP20, UPI, Bank Transfer India, PayPal, or Airtm).",
      });
    }

    const rawFields =
      methodFields && typeof methodFields === 'object' && !Array.isArray(methodFields)
        ? (methodFields as Record<string, unknown>)
        : {};
    const formatted = validateAndFormatWithdrawalDetails(
      cleanMethod,
      rawFields,
      typeof details === 'string' ? details : ''
    );
    if (!formatted.ok) {
      return res.status(400).json({ success: false, error: formatted.error });
    }

    try {
      // Commissions accrue under the user's Demo referral ID (or legacy Real ID);
      // select whichever verified owned account holds sufficient referral balance.
      let debitAccountId = verifiedAccount.loginid;
      const primaryBal = await db.getBalance(debitAccountId);
      if (primaryBal.balance + 1e-9 < parsedAmount) {
        for (const acc of authUser.accounts) {
          if (acc.loginid === debitAccountId) continue;
          const siblingBal = await db.getBalance(acc.loginid);
          if (siblingBal.balance + 1e-9 >= parsedAmount) {
            debitAccountId = acc.loginid;
            break;
          }
        }
      }

      const record = await db.createWithdrawal({
        userId: debitAccountId,
        amount: Number(parsedAmount.toFixed(2)),
        currency: typeof currency === 'string' && currency.trim() ? currency.trim().toUpperCase().slice(0, 16) : 'USD',
        method: cleanMethod,
        details: formatted.details,
        walletNickname: null,
      });
      res.json({ success: true, id: record.id, withdrawal: record });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : "Failed to save withdrawal";
      const statusCode =
        msg === 'Insufficient balance' || msg.includes('Minimum referral withdrawal') ? 400 : 500;
      res.status(statusCode).json({ success: false, error: msg });
    }
  };

  app.post("/api/w-requests", handleCreateWithdrawal);
  app.post("/api/withdrawals", handleCreateWithdrawal);

  // Authenticated user-scoped real withdrawal list (admin session returns all)
  const handleGetWithdrawals = async (req: express.Request, res: express.Response) => {
    try {
      const adminSess = getAdminSession(req);
      const data = await db.getWithdrawals(300);
      if (adminSess) {
        return res.json(data);
      }
      const authUser = await resolveAuthenticatedDerivAccounts(req);
      if (!authUser) {
        return res.status(401).json({ success: false, error: "Authentication required to view withdrawals" });
      }
      const hasRealAccount = authUser.accounts.some((a) => !a.isVirtual);
      if (!hasRealAccount) {
        return res.json([]);
      }
      const verifiedOwnIds = new Set(authUser.accounts.map((a) => a.loginid));
      return res.json(data.filter((w) => verifiedOwnIds.has(w.userId)));
    } catch (error: unknown) {
      console.error("[API] Failed to fetch withdrawals:", error);
      res.status(500).json({ error: "Failed to read withdrawal database" });
    }
  };

  app.get("/api/w-requests", handleGetWithdrawals);
  app.get("/api/withdrawals", handleGetWithdrawals);

  app.get("/api/admin/withdrawals", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    try {
      const data = await db.getWithdrawals(300);
      res.json({ success: true, withdrawals: data, paymentAgentConfigured: Boolean((process.env.DERIV_PAYMENT_AGENT_TOKEN || '').trim()) });
    } catch (error: unknown) {
      res.status(500).json({ success: false, error: error instanceof Error ? error.message : 'Failed to load withdrawals' });
    }
  });

  const ALLOWED_WITHDRAWAL_INPUT_STATUSES = new Set([
    'pending',
    'payment_on_hold',
    'payment_sent',
    'payment_successful',
    'payment_canceled',
    'paid',
    'rejected',
  ]);

  const handleUpdateWithdrawal = async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    const { status, rejectionReason, statusNote, transactionId } = req.body || {};
    const rawStatus = typeof status === 'string' ? status.trim().toLowerCase() : '';
    if (!id || !ALLOWED_WITHDRAWAL_INPUT_STATUSES.has(rawStatus)) {
      return res.status(400).json({
        success: false,
        error: "Valid withdrawal ID and status ('pending', 'payment_on_hold', 'payment_sent', 'payment_successful', or 'payment_canceled') required",
      });
    }

    const noteText =
      typeof statusNote === 'string'
        ? statusNote
        : typeof rejectionReason === 'string'
        ? rejectionReason
        : undefined;
    const txRef = typeof transactionId === 'string' ? transactionId : undefined;

    try {
      const updated = await db.updateWithdrawalStatus(
        id,
        rawStatus as WithdrawalStatus | 'paid' | 'rejected',
        noteText,
        txRef
      );
      res.json({ success: true, withdrawal: updated });
    } catch (error: unknown) {
      const statusCode = typeof (error as { statusCode?: number })?.statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
      res.status(statusCode).json({ success: false, error: error instanceof Error ? error.message : "Failed to update withdrawal" });
    }
  };

  app.patch("/api/w-requests/:id", requireAdminAuth, handleUpdateWithdrawal);
  app.patch("/api/withdrawals/:id", requireAdminAuth, handleUpdateWithdrawal);
  app.patch("/api/admin/withdrawals/:id", requireAdminAuth, handleUpdateWithdrawal);

  const buildDerivRestHeaders = (token: string): Record<string, string> => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    const appId = getDerivOAuthClientId();
    if (appId) {
      headers['Deriv-App-ID'] = appId;
    }
    return headers;
  };

  app.post("/api/admin/withdrawals/:id/send-wallet", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, error: 'Withdrawal ID is required' });
    }

    try {
      const record = await db.getWithdrawalById(id);
      if (!record) {
        return res.status(404).json({ success: false, error: 'Withdrawal request not found' });
      }
      const currentStatus = normalizeWithdrawalStatus(record.status);
      if (currentStatus === 'payment_successful' || currentStatus === 'payment_canceled') {
        return res.status(409).json({ success: false, error: `Withdrawal is already finalized (${currentStatus}).` });
      }

      const { toNickname, currency, dryRun, agentToken, statusNote } = req.body || {};
      const resolvedToken =
        (typeof agentToken === 'string' && agentToken.trim()) ||
        (process.env.DERIV_PAYMENT_AGENT_TOKEN || '').trim();

      if (!resolvedToken) {
        return res.status(400).json({
          success: false,
          error: 'Deriv Payment Agent token is required. Configure DERIV_PAYMENT_AGENT_TOKEN in .env or enter an authorized agent token with payment scope.',
        });
      }

      const targetNickname = (
        (typeof toNickname === 'string' && toNickname.trim()) ||
        record.walletNickname ||
        ''
      ).trim();

      if (!targetNickname || targetNickname.length > 128) {
        return res.status(400).json({
          success: false,
          error: 'Valid target Deriv Wallet Nickname / Account ID is required.',
        });
      }

      const resolvedCurrency = (
        (typeof currency === 'string' && currency.trim()) ||
        record.currency ||
        'USD'
      ).trim().toUpperCase().slice(0, 16);

      const numericAmount = Number(record.amount);
      if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
        return res.status(400).json({
          success: false,
          error: 'Withdrawal amount must be a positive number.',
        });
      }
      const amountStr = numericAmount.toFixed(8).replace(/\.?0+$/, '') || '0';

      const isDryRun = Boolean(dryRun);
      const generatedRequestId = isDryRun
        ? undefined
        : `bynex_${id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'wd'}_${Date.now().toString(36)}`;
      const transferData: Record<string, unknown> = {
        to_nickname: targetNickname,
        amount: amountStr,
        currency: resolvedCurrency,
        dry_run: isDryRun,
      };
      if (generatedRequestId) {
        transferData.request_id = generatedRequestId;
      }
      if (typeof statusNote === 'string' && statusNote.trim()) {
        transferData.notes = statusNote.trim().slice(0, 250);
      }

      const derivRes = await fetch('https://api.derivws.com/payment-agents/v1/transfer', {
        method: 'POST',
        headers: buildDerivRestHeaders(resolvedToken),
        body: JSON.stringify({ data: transferData }),
      });

      const derivData = await derivRes.json().catch(() => ({})) as {
        data?: { status?: string; transaction_id?: string | number | null; request_id?: string };
        status?: string;
        transaction_id?: string | number | null;
        request_id?: string;
        errors?: Array<{ message?: string; code?: string }>;
        error?: { message?: string };
        message?: string;
      };

      if (!derivRes.ok) {
        const msg =
          derivData?.errors?.[0]?.message ||
          derivData?.error?.message ||
          derivData?.message ||
          `Deriv Wallet transfer API returned HTTP ${derivRes.status}`;
        return res.status(derivRes.status >= 400 && derivRes.status < 600 ? derivRes.status : 502).json({
          success: false,
          error: msg,
        });
      }

      const transferPayload = derivData?.data || derivData;
      const transferStatus = String(transferPayload?.status || (isDryRun ? 'dry_run_ok' : 'complete')).toLowerCase();
      const effectiveRequestId = transferPayload?.request_id
        ? String(transferPayload.request_id)
        : generatedRequestId;
      const txOrReqId = transferPayload?.transaction_id !== undefined && transferPayload?.transaction_id !== null
        ? String(transferPayload.transaction_id)
        : effectiveRequestId;

      if (isDryRun) {
        return res.json({
          success: true,
          dryRun: true,
          transferStatus,
          toNickname: targetNickname,
          amount: record.amount,
          currency: resolvedCurrency,
          withdrawal: record,
          message: `Dry run verified for ${targetNickname} (${record.amount} ${resolvedCurrency}). Ready to send.`,
        });
      }

      const nextStatus: WithdrawalStatus =
        transferStatus === 'pending' ? 'payment_sent' : 'payment_successful';
      const defaultNote =
        nextStatus === 'payment_successful'
          ? `Sent directly to Deriv Wallet (${targetNickname})`
          : `Queued to Deriv Wallet (${targetNickname})`;

      const updated = await db.updateWithdrawalStatus(
        id,
        nextStatus,
        typeof statusNote === 'string' && statusNote.trim() ? statusNote.trim() : defaultNote,
        txOrReqId
      );

      return res.json({
        success: true,
        dryRun: false,
        transferStatus,
        toNickname: targetNickname,
        requestId: effectiveRequestId || null,
        transactionId: txOrReqId || null,
        withdrawal: updated,
        message:
          nextStatus === 'payment_successful'
            ? `Payment successfully sent to Deriv Wallet ${targetNickname}.`
            : `Payment transfer queued to Deriv Wallet ${targetNickname}.`,
      });
    } catch (error: unknown) {
      const statusCode = typeof (error as { statusCode?: number })?.statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
      return res.status(statusCode).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to execute Deriv wallet payout',
      });
    }
  });

  app.post("/api/admin/withdrawals/:id/check-wallet-transfer", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) {
      return res.status(400).json({ success: false, error: 'Withdrawal ID is required' });
    }

    try {
      const record = await db.getWithdrawalById(id);
      if (!record) {
        return res.status(404).json({ success: false, error: 'Withdrawal request not found' });
      }
      const { agentToken, requestId } = req.body || {};
      const resolvedToken =
        (typeof agentToken === 'string' && agentToken.trim()) ||
        (process.env.DERIV_PAYMENT_AGENT_TOKEN || '').trim();
      const targetRequestId = ((typeof requestId === 'string' && requestId.trim()) || record.transactionId || '').trim();

      if (!resolvedToken || !targetRequestId) {
        return res.status(400).json({
          success: false,
          error: 'Both Payment Agent token and transfer request/transaction ID are required to check status.',
        });
      }

      const derivRes = await fetch(
        `https://api.derivws.com/payment-agents/v1/transfer/${encodeURIComponent(targetRequestId)}`,
        {
          method: 'GET',
          headers: buildDerivRestHeaders(resolvedToken),
        }
      );

      const derivData = await derivRes.json().catch(() => ({})) as {
        data?: { status?: string; transaction_id?: string | number };
        status?: string;
        transaction_id?: string | number;
        errors?: Array<{ message?: string }>;
        error?: { message?: string };
        message?: string;
      };

      if (!derivRes.ok) {
        const msg =
          derivData?.errors?.[0]?.message ||
          derivData?.error?.message ||
          derivData?.message ||
          `Transfer status check returned HTTP ${derivRes.status}`;
        return res.status(derivRes.status >= 400 && derivRes.status < 600 ? derivRes.status : 502).json({
          success: false,
          error: msg,
        });
      }

      const payload = derivData?.data || derivData;
      const remoteStatus = String(payload?.status || '').toLowerCase();
      let updated = record;
      if (remoteStatus === 'complete' && normalizeWithdrawalStatus(record.status) !== 'payment_successful') {
        const finalTx = payload?.transaction_id ? String(payload.transaction_id) : targetRequestId;
        updated = await db.updateWithdrawalStatus(
          id,
          'payment_successful',
          record.statusNote || 'Confirmed complete by Deriv Payment Agent API',
          finalTx
        );
      }

      return res.json({
        success: true,
        transferStatus: remoteStatus || 'unknown',
        withdrawal: updated,
      });
    } catch (error: unknown) {
      return res.status(500).json({
        success: false,
        error: error instanceof Error ? error.message : 'Failed to check Deriv wallet transfer status',
      });
    }
  });

  // ============================================================================
  // Referral Attribution Cookie (24h Window), Traffic, Clicks, Signups & Sync
  // ============================================================================
  app.get("/api/referrals/attribution", (req: express.Request, res: express.Response) => {
    const { payload, expired } = verifyReferralCookie(req);
    if (expired) {
      clearReferralAttrCookie(req, res);
      return res.json({ success: true, active: false, expired: true, attribution: null });
    }
    if (!payload) {
      return res.json({ success: true, active: false, expired: false, attribution: null });
    }
    const remainingMs = Math.max(0, payload.e - Date.now());
    return res.json({
      success: true,
      active: true,
      expired: false,
      attribution: {
        visitorId: payload.v,
        referrerId: payload.r,
        source: payload.s,
        clickedAt: payload.c,
        expiresAt: payload.e,
        remainingMs,
      },
    });
  });

  app.post("/api/referrals/attribution/restore", (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const { referrerId, source, visitorId, clickedAt, expiresAt } = req.body || {};
    const cleanRef = sanitizeReferralCode(referrerId);
    if (!cleanRef) {
      return res.status(400).json({ success: false, error: 'Valid referrerId is required' });
    }
    const nowMs = Date.now();
    const parsedClickedAt = Number(clickedAt);
    const parsedExpiresAt = Number(expiresAt);
    if (
      !Number.isFinite(parsedClickedAt) ||
      !Number.isFinite(parsedExpiresAt) ||
      parsedClickedAt <= 0 ||
      parsedClickedAt > nowMs + 60_000 ||
      parsedExpiresAt <= nowMs ||
      parsedExpiresAt - parsedClickedAt > REFERRAL_ATTRIBUTION_TTL_MS + 5000
    ) {
      clearReferralAttrCookie(req, res);
      return res.json({ success: true, active: false, expired: true, attribution: null });
    }
    const cleanPayload: SignedReferralPayload = {
      v: sanitizeVisitorId(visitorId),
      r: cleanRef,
      s: typeof source === 'string' && source.trim() ? source.replace(/[\r\n<>;"']/g, '').trim().slice(0, 64) : 'direct',
      c: parsedClickedAt,
      e: Math.min(parsedExpiresAt, parsedClickedAt + REFERRAL_ATTRIBUTION_TTL_MS),
    };
    setReferralAttrCookie(req, res, cleanPayload);
    return res.json({
      success: true,
      active: true,
      expired: false,
      attribution: {
        visitorId: cleanPayload.v,
        referrerId: cleanPayload.r,
        source: cleanPayload.s,
        clickedAt: cleanPayload.c,
        expiresAt: cleanPayload.e,
        remainingMs: Math.max(0, cleanPayload.e - nowMs),
      },
    });
  });

  app.post("/api/referrals/attribution/clear", (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    clearReferralAttrCookie(req, res);
    return res.json({ success: true });
  });

  app.post("/api/referrals/track", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const { eventType, referrerId, referredUserId, relatedAccountIds, source, landingPath, visitorId } = req.body || {};
    const cookieCheck = verifyReferralCookie(req);
    const cookieAttr = cookieCheck.payload;
    if (cookieCheck.expired && !referrerId) {
      clearReferralAttrCookie(req, res);
    }

    const cleanReferrerId = sanitizeReferralCode(referrerId) || (cookieAttr ? cookieAttr.r : '');
    if (!cleanReferrerId) {
      return res.status(400).json({ success: false, error: "referrerId is required" });
    }
    const cleanReferredId = typeof referredUserId === 'string' && referredUserId.trim()
      ? referredUserId.trim().slice(0, 128)
      : null;
    const cleanRelatedIds = Array.isArray(relatedAccountIds)
      ? Array.from(
          new Set(
            relatedAccountIds
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim().slice(0, 128))
          )
        ).slice(0, 20)
      : [];

    const cleanType = eventType === 'signup' ? 'signup' : eventType === 'visit' ? 'visit' : 'click';
    if (cleanType === 'signup') {
      const ownUpper = new Set<string>([
        ...(cleanReferredId ? [cleanReferredId.toUpperCase()] : []),
        ...cleanRelatedIds.map((id) => id.toUpperCase()),
      ]);
      if (ownUpper.has(cleanReferrerId.toUpperCase())) {
        clearReferralAttrCookie(req, res);
        return res.status(400).json({ success: false, error: "Self-referrals are not permitted" });
      }
    }

    const nowMs = Date.now();
    const resolvedVisitorId = sanitizeVisitorId(
      visitorId || (cookieAttr && cookieAttr.r.toUpperCase() === cleanReferrerId.toUpperCase() ? cookieAttr.v : null)
    );
    const cleanSource = typeof source === 'string' && source.trim()
      ? source.replace(/[\r\n<>;"']/g, '').trim().slice(0, 64)
      : (cookieAttr?.s || 'direct');

    let updatedCookiePayload: SignedReferralPayload | null = cookieAttr;
    if (cleanType === 'click') {
      updatedCookiePayload = {
        v: resolvedVisitorId,
        r: cleanReferrerId,
        s: cleanSource,
        c: nowMs,
        e: nowMs + REFERRAL_ATTRIBUTION_TTL_MS,
      };
      setReferralAttrCookie(req, res, updatedCookiePayload);
    } else if (cleanType === 'visit') {
      // Preserve the original 24-hour expiration window; only initialize if cookie was missing
      if (!updatedCookiePayload || updatedCookiePayload.r.toUpperCase() !== cleanReferrerId.toUpperCase()) {
        updatedCookiePayload = {
          v: resolvedVisitorId,
          r: cleanReferrerId,
          s: cleanSource,
          c: nowMs,
          e: nowMs + REFERRAL_ATTRIBUTION_TTL_MS,
        };
        setReferralAttrCookie(req, res, updatedCookiePayload);
      }

      // Prevent duplicate return-visit logging within 60 seconds for the same visitor
      const dedupeKey = `${resolvedVisitorId}:${cleanReferrerId.toUpperCase()}`;
      const lastLoggedAt = recentVisitDedupe.get(dedupeKey) || 0;
      if (nowMs - lastLoggedAt < 60_000) {
        return res.json({
          success: true,
          deduped: true,
          attribution: {
            visitorId: updatedCookiePayload.v,
            referrerId: updatedCookiePayload.r,
            source: updatedCookiePayload.s,
            clickedAt: updatedCookiePayload.c,
            expiresAt: updatedCookiePayload.e,
            remainingMs: Math.max(0, updatedCookiePayload.e - nowMs),
          },
        });
      }
      if (recentVisitDedupe.size > 2000) {
        const firstKey = recentVisitDedupe.keys().next().value;
        if (firstKey) recentVisitDedupe.delete(firstKey);
      }
      recentVisitDedupe.set(dedupeKey, nowMs);
    }

    const ua = String(req.headers['user-agent'] || '');
    const uaHash = ua ? crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16) : '';

    try {
      const record = await db.trackReferralEvent({
        eventType: cleanType,
        referrerId: cleanReferrerId,
        referredUserId: cleanReferredId,
        relatedAccountIds: cleanRelatedIds,
        source: cleanSource,
        landingPath: typeof landingPath === 'string' && landingPath.trim() ? landingPath.trim().slice(0, 255) : '/',
        userAgentHash: uaHash,
      });
      res.json({
        success: true,
        event: record,
        attribution: updatedCookiePayload
          ? {
              visitorId: updatedCookiePayload.v,
              referrerId: updatedCookiePayload.r,
              source: updatedCookiePayload.s,
              clickedAt: updatedCookiePayload.c,
              expiresAt: updatedCookiePayload.e,
              remainingMs: Math.max(0, updatedCookiePayload.e - nowMs),
            }
          : null,
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to track referral event' });
    }
  });

  app.post("/api/referrals/sync-accounts", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const authUser = await resolveAuthenticatedDerivAccounts(req);
    if (!authUser || authUser.accounts.length === 0) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }
    try {
      const accountIds = authUser.accounts.map((a) => a.loginid).filter(Boolean);
      const result = await db.syncReferralAccountAliases(accountIds);
      if (result.referrerId) {
        return res.json({ success: true, referrerId: result.referrerId, attributedFromCookie: false });
      }

      // If no permanent DB referrer exists yet, check unexpired 24h HttpOnly referral cookie
      const cookieCheck = verifyReferralCookie(req);
      const cookieAttr = cookieCheck.payload;
      if (cookieCheck.expired) {
        clearReferralAttrCookie(req, res);
      }
      if (cookieAttr) {
        const ownUpper = new Set(accountIds.map((id) => id.toUpperCase()));
        if (ownUpper.has(cookieAttr.r.toUpperCase())) {
          clearReferralAttrCookie(req, res);
          return res.json({ success: true, referrerId: null, attributedFromCookie: false });
        }
        const preferredReal = authUser.accounts.find((a) => !a.isVirtual)?.loginid || accountIds[0];
        if (preferredReal) {
          const ua = String(req.headers['user-agent'] || '');
          const uaHash = ua ? crypto.createHash('sha256').update(ua).digest('hex').slice(0, 16) : '';
          await db.trackReferralEvent({
            eventType: 'signup',
            referrerId: cookieAttr.r,
            referredUserId: preferredReal,
            relatedAccountIds: accountIds,
            source: `${cookieAttr.s || 'direct'} (cookie_24h)`,
            landingPath: '/',
            userAgentHash: uaHash,
          });
          return res.json({ success: true, referrerId: cookieAttr.r, attributedFromCookie: true });
        }
      }

      res.json({ success: true, referrerId: null, attributedFromCookie: false });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to sync referral accounts' });
    }
  });

  app.get("/api/referral-balance/:userId", async (req: express.Request, res: express.Response) => {
    const userId = String(req.params.userId || '').trim();
    if (!userId) {
      return res.json({ balance: 0, totalReferrals: 0 });
    }
    const adminSess = getAdminSession(req);
    if (!adminSess) {
      const authUser = await resolveAuthenticatedDerivAccounts(req);
      if (!authUser) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }
      if (!authUser.accounts.some((a) => a.loginid === userId)) {
        return res.status(403).json({ success: false, error: 'Forbidden account lookup' });
      }
    }
    try {
      const rec = await db.getBalance(userId);
      res.json({
        balance: rec.balance,
        totalReferrals: rec.referralsCount,
        updatedAt: rec.updatedAt || null,
      });
    } catch {
      res.json({ balance: 0, totalReferrals: 0 });
    }
  });

  app.get("/api/referrals/user/:userId", async (req: express.Request, res: express.Response) => {
    const userId = String(req.params.userId || '').trim();
    if (!userId) {
      return res.status(400).json({ success: false, error: 'userId is required' });
    }
    const adminSess = getAdminSession(req);
    if (!adminSess) {
      const authUser = await resolveAuthenticatedDerivAccounts(req);
      if (!authUser) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }
      if (!authUser.accounts.some((a) => a.loginid === userId)) {
        return res.status(403).json({ success: false, error: 'Forbidden account lookup' });
      }
    }
    try {
      const dashboard = await db.getUserReferralDashboard(userId);
      res.json({ success: true, ...dashboard });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to fetch referral stats' });
    }
  });

  const buildCsvFromExport = (data: Awaited<ReturnType<typeof db.exportReferralData>>) => {
    const header = [
      'record_type',
      'id',
      'referrer_id',
      'referred_user_id',
      'user_id',
      'contract_id',
      'event_type',
      'source',
      'buy_price',
      'profit',
      'commission',
      'balance',
      'referrals_count',
      'timestamp',
      'currency',
      'method',
      'details',
      'wallet_nickname',
      'status',
      'status_note',
      'transaction_id',
      'amount',
    ];
    const lines = [header.join(',')];

    for (const b of data.balances) {
      lines.push([
        'balance', '', b.userId, '', b.userId, '', 'balance_snapshot', '', '', '', '',
        b.balance, b.referralsCount, b.updatedAt, '', '', '', '', '', '', '', ''
      ].map(sanitizeCsvCell).join(','));
    }
    for (const r of data.referrals) {
      lines.push([
        'referral', `${r.referrerId}:${r.referredUserId}`, r.referrerId, r.referredUserId, r.referredUserId, '', 'referral_link', '', '', '', '', '', '', r.firstTradedAt,
        '', '', '', '', '', '', '', ''
      ].map(sanitizeCsvCell).join(','));
    }
    for (const ev of data.events) {
      lines.push([
        'event', ev.id, ev.referrerId, ev.referredUserId || '', ev.referredUserId || '', '', ev.eventType, ev.source, '', '', '', '', '', ev.timestamp,
        '', '', ev.landingPath || '/', '', '', '', '', ''
      ].map(sanitizeCsvCell).join(','));
    }
    for (const t of data.trades) {
      lines.push([
        'trade', t.contractId, t.referrerId || '', t.userId, t.userId, t.contractId, 'commission', 'trade', t.buyPrice, t.profit, t.commission, '', '', t.timestamp,
        '', '', '', '', '', '', '', ''
      ].map(sanitizeCsvCell).join(','));
    }
    for (const w of data.withdrawals) {
      lines.push([
        'withdrawal',
        w.id,
        '',
        '',
        w.userId,
        '',
        'payout',
        'withdrawal',
        '',
        '',
        '',
        '',
        '',
        new Date(w.timestamp).toISOString(),
        w.currency || 'USD',
        w.method,
        w.details,
        w.walletNickname || '',
        w.status,
        w.statusNote || w.rejectionReason || '',
        w.transactionId || '',
        w.amount,
      ].map(sanitizeCsvCell).join(','));
    }

    return lines.join('\n');
  };

  const parseImportBody = (body: Record<string, unknown>) => {
    const format = String(body.format || 'json').toLowerCase();
    if (format === 'csv' && typeof body.csv === 'string') {
      const rows = parseCsvLines(body.csv);
      const balances: Array<{ userId: string; balance: number; referralsCount: number; updatedAt?: string }> = [];
      const referrals: Array<{ referrerId: string; referredUserId: string; firstTradedAt: string }> = [];
      const trades: Array<{ userId: string; contractId: string; buyPrice: number; profit: number; commission: number; referrerId: string | null; awardedTo: string; timestamp: string }> = [];
      const events: Array<{ id: string; eventType: 'click' | 'visit' | 'signup'; referrerId: string; referredUserId: string | null; source: string; landingPath: string; userAgentHash: string; timestamp: string }> = [];
      const withdrawals: Array<{
        id: string;
        userId: string;
        amount: number;
        currency?: string;
        method: string;
        details: string;
        walletNickname?: string | null;
        status: WithdrawalStatus;
        timestamp: number;
        statusNote?: string | null;
        transactionId?: string | null;
        rejectionReason?: string | null;
      }> = [];

      for (const row of rows) {
        const kind = (row.record_type || '').toLowerCase();
        if (kind === 'balance' && row.user_id) {
          balances.push({
            userId: row.user_id,
            balance: Number(row.balance || 0),
            referralsCount: Number(row.referrals_count || 0),
            updatedAt: row.timestamp || new Date().toISOString(),
          });
        } else if (kind === 'referral' && row.referrer_id && row.referred_user_id) {
          referrals.push({
            referrerId: row.referrer_id,
            referredUserId: row.referred_user_id,
            firstTradedAt: row.timestamp || new Date().toISOString(),
          });
        } else if (kind === 'trade' && row.user_id && row.contract_id) {
          trades.push({
            userId: row.user_id,
            contractId: row.contract_id,
            buyPrice: Number(row.buy_price || 0),
            profit: Number(row.profit || 0),
            commission: Number(row.commission || 0),
            referrerId: row.referrer_id || null,
            awardedTo: row.referrer_id || row.user_id,
            timestamp: row.timestamp || new Date().toISOString(),
          });
        } else if (kind === 'event' && row.referrer_id) {
          const evType = row.event_type === 'signup' ? 'signup' : row.event_type === 'visit' ? 'visit' : 'click';
          events.push({
            id: row.id || `evt_${crypto.randomBytes(8).toString('hex')}`,
            eventType: evType,
            referrerId: row.referrer_id,
            referredUserId: row.referred_user_id || null,
            source: row.source || 'import',
            landingPath: row.details || '/',
            userAgentHash: '',
            timestamp: row.timestamp || new Date().toISOString(),
          });
        } else if (kind === 'withdrawal' && row.user_id) {
          const parsedAmt = Number(row.amount || row.balance || 0);
          const parsedTs = Date.parse(row.timestamp || '') || Number(row.timestamp) || Date.now();
          if (Number.isFinite(parsedAmt) && parsedAmt > 0) {
            const normStatus = normalizeWithdrawalStatus(row.status);
            withdrawals.push({
              id: row.id || `wd_${crypto.randomBytes(8).toString('hex')}`,
              userId: row.user_id,
              amount: parsedAmt,
              currency: row.currency || 'USD',
              method: row.method || 'deriv_wallet',
              details: row.details || '',
              walletNickname: row.wallet_nickname || null,
              status: normStatus,
              timestamp: parsedTs,
              statusNote: row.status_note || null,
              transactionId: row.transaction_id || null,
              rejectionReason: normStatus === 'payment_canceled' ? (row.status_note || null) : null,
            });
          }
        }
      }
      return { balances, referrals, trades, events, withdrawals };
    }

    const dataObj = (body.data && typeof body.data === 'object' ? body.data : body) as Record<string, unknown>;
    return {
      balances: Array.isArray(dataObj.balances) ? dataObj.balances : [],
      referrals: Array.isArray(dataObj.referrals) ? dataObj.referrals : [],
      trades: Array.isArray(dataObj.trades) ? dataObj.trades : [],
      events: Array.isArray(dataObj.events) ? dataObj.events : [],
      withdrawals: Array.isArray(dataObj.withdrawals) ? dataObj.withdrawals : [],
    };
  };

  app.get("/api/referrals/user/:userId/export", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const userId = String(req.params.userId || '').trim();
    const format = String(req.query.format || 'json').toLowerCase();
    if (!userId) return res.status(400).json({ error: 'userId is required' });
    try {
      const data = await db.exportReferralData(userId);
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="refer-earn-${userId.replace(/[^a-zA-Z0-9_-]/g, '')}.csv"`);
        return res.send(buildCsvFromExport(data));
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="refer-earn-${userId.replace(/[^a-zA-Z0-9_-]/g, '')}.json"`);
      return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), userId, ...data }, null, 2));
    } catch (err: unknown) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.post("/api/referrals/user/:userId/import", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const userId = String(req.params.userId || '').trim();
    if (!userId) return res.status(400).json({ success: false, error: 'userId is required' });
    try {
      const parsed = parseImportBody((req.body || {}) as Record<string, unknown>);
      const result = await db.importReferralData(parsed, {
        allowBalanceMutation: false,
        scopeUserId: userId,
      });
      res.json({ success: true, imported: result });
    } catch (err: unknown) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Import failed' });
    }
  });

  app.get("/api/admin/referrals", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    try {
      const summary = await db.getSummary();
      res.json({ success: true, ...summary, storage: db.getStorageInfo() });
    } catch (error: unknown) {
      res.status(500).json({ success: false, error: error instanceof Error ? error.message : "Failed to load referral summary" });
    }
  });

  app.get("/api/admin/referrals/export", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const format = String(req.query.format || 'json').toLowerCase();
    try {
      const data = await db.exportReferralData();
      if (format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="bynex-refer-earn-full.csv"');
        return res.send(buildCsvFromExport(data));
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="bynex-refer-earn-full.json"');
      return res.send(JSON.stringify({ exportedAt: new Date().toISOString(), ...data }, null, 2));
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Export failed' });
    }
  });

  app.post("/api/admin/referrals/import", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    try {
      const parsed = parseImportBody((req.body || {}) as Record<string, unknown>);
      const result = await db.importReferralData(parsed, { allowBalanceMutation: true });
      res.json({ success: true, imported: result });
    } catch (err: unknown) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Import failed' });
    }
  });

  const BYNEX_TRADE_PROOF_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  const registeredBynexTrades = new Map<string, { userId: string; contractId: string; appId: string; createdAt: number }>();

  const getAllowedBynexAppIds = (): string[] => {
    const envAppId = (process.env.VITE_DERIV_APP_ID || '').trim();
    const envClientId = (process.env.VITE_DERIV_CLIENT_ID || '').trim();
    return [envAppId, envClientId, '33xFQTNLPkYu8CHmWGiE2', '32FjINZV8sXfdKQcVvnZf', '111810'].filter(Boolean);
  };

  const signBynexTradeProof = (userId: string, contractId: string, appId: string): string => {
    const body = Buffer.from(
      JSON.stringify({ u: userId, c: contractId, a: appId, t: Date.now() }),
      'utf8'
    ).toString('base64url');
    const sig = crypto.createHmac('sha256', referralCookieSecret).update(`trade:${body}`).digest('base64url');
    return `${body}.${sig}`;
  };

  const verifyBynexTradeProof = (rawProof: unknown, userId: string, contractId: string, appId: string): boolean => {
    if (typeof rawProof !== 'string' || !rawProof.includes('.')) return false;
    const dotIdx = rawProof.lastIndexOf('.');
    const body = rawProof.slice(0, dotIdx);
    const sig = rawProof.slice(dotIdx + 1);
    if (!body || !sig) return false;
    try {
      const expectedSig = crypto.createHmac('sha256', referralCookieSecret).update(`trade:${body}`).digest('base64url');
      const sigBuf = Buffer.from(sig, 'utf8');
      const expBuf = Buffer.from(expectedSig, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return false;
      }
      const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
        u?: string;
        c?: string;
        a?: string;
        t?: number;
      };
      if (decoded?.u !== userId || decoded?.c !== contractId || decoded?.a !== appId) {
        return false;
      }
      const issuedAt = Number(decoded?.t || 0);
      if (!Number.isFinite(issuedAt) || issuedAt <= 0 || Date.now() - issuedAt > BYNEX_TRADE_PROOF_TTL_MS) {
        return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  const isMultiplierContract = (contractType?: unknown, shortcode?: unknown): boolean => {
    const ct = typeof contractType === 'string' ? contractType.trim().toUpperCase() : '';
    const sc = typeof shortcode === 'string' ? shortcode.trim().toUpperCase() : '';
    return ct === 'MULTUP' || ct === 'MULTDOWN' || sc.startsWith('MULTUP_') || sc.startsWith('MULTDOWN_');
  };

  app.post("/api/bynex-trades/register", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ success: false, error: 'Cross-origin request rejected' });
    }
    const authUser = await resolveAuthenticatedDerivAccounts(req).catch(() => null);
    if (!authUser) {
      return res.status(401).json({ success: false, error: 'Authentication required' });
    }

    const { userId, contractId, appId, contractType, shortcode } = req.body || {};
    const cleanUserId = typeof userId === 'string' ? userId.trim() : '';
    const cleanContractId = contractId !== undefined && contractId !== null ? String(contractId).trim() : '';
    const appStr = appId !== undefined && appId !== null ? String(appId).trim() : '';
    if (!cleanUserId || !cleanContractId || !/^\d+$/.test(cleanContractId)) {
      return res.status(400).json({ success: false, error: 'Valid userId and numeric contractId are required' });
    }

    const verifiedAccount = authUser.accounts.find((a) => a.loginid === cleanUserId);
    if (!verifiedAccount) {
      return res.status(403).json({ success: false, error: 'Unauthorized Deriv account' });
    }
    if (verifiedAccount.isVirtual || isVirtualDerivAccount(cleanUserId)) {
      return res.json({ success: false, skipped: true, reason: 'Demo trades are excluded from commission' });
    }
    if (isMultiplierContract(contractType, shortcode)) {
      return res.json({ success: false, skipped: true, reason: 'Multiplier trades are excluded from 2% referral commission' });
    }
    if (!appStr || !getAllowedBynexAppIds().includes(appStr)) {
      return res.json({ success: false, skipped: true, reason: 'External App ID excluded' });
    }

    const nowMs = Date.now();
    if (registeredBynexTrades.size > 5000) {
      for (const [k, v] of registeredBynexTrades.entries()) {
        if (nowMs - v.createdAt > BYNEX_TRADE_PROOF_TTL_MS || registeredBynexTrades.size > 4500) {
          registeredBynexTrades.delete(k);
        }
      }
    }
    registeredBynexTrades.set(`${cleanUserId}:${cleanContractId}`, {
      userId: cleanUserId,
      contractId: cleanContractId,
      appId: appStr,
      createdAt: nowMs,
    });

    const tradeProof = signBynexTradeProof(cleanUserId, cleanContractId, appStr);
    return res.json({ success: true, tradeProof });
  });

  app.post("/api/process-trade", async (req: express.Request, res: express.Response) => {
    if (!isSameOriginRequest(req)) {
      return res.status(403).json({ error: 'Cross-origin request rejected' });
    }
    const { userId, contractId, profit, buyPrice, appId, tradeProof, referrerId, relatedAccountIds, contractType, shortcode } = req.body || {};
    if (typeof userId !== 'string' || !userId.trim() || !contractId) {
      return res.status(400).json({ error: "Missing data" });
    }
    const cleanUserId = userId.trim();
    const cleanContractId = String(contractId).trim();
    const bodyReferrerId = (typeof referrerId === 'string' && referrerId.trim()) ? sanitizeReferralCode(referrerId) : null;

    if (isVirtualDerivAccount(cleanUserId)) {
      return res.json({ success: false, skipped: true, reason: "Demo trades are excluded from commission" });
    }
    if (isMultiplierContract(contractType, shortcode)) {
      registeredBynexTrades.delete(`${cleanUserId}:${cleanContractId}`);
      return res.json({
        success: true,
        commission: 0,
        awardedTo: null,
        skipped: true,
        reason: "Multiplier trades are excluded from 2% referral commission",
      });
    }

    const appStr = appId !== undefined && appId !== null ? String(appId).trim() : '';
    if (!appStr || !getAllowedBynexAppIds().includes(appStr)) {
      return res.json({ success: false, skipped: true, reason: "External trade ignored" });
    }

    try {
      const authUser = await resolveAuthenticatedDerivAccounts(req).catch(() => null);
      if (!authUser) {
        return res.status(401).json({ success: false, error: 'Authentication required' });
      }
      const verifiedAccount = authUser.accounts.find((a) => a.loginid === cleanUserId);
      if (!verifiedAccount) {
        return res.status(403).json({ success: false, error: 'Unauthorized account for trade processing' });
      }
      if (verifiedAccount.isVirtual) {
        return res.json({ success: false, skipped: true, reason: "Demo trades are excluded from commission" });
      }

      const tradeKey = `${cleanUserId}:${cleanContractId}`;
      const regEntry = registeredBynexTrades.get(tradeKey);
      const hasValidProof =
        verifyBynexTradeProof(tradeProof, cleanUserId, cleanContractId, appStr) ||
        Boolean(regEntry && regEntry.appId === appStr && Date.now() - regEntry.createdAt <= BYNEX_TRADE_PROOF_TTL_MS);
      if (!hasValidProof) {
        return res.json({
          success: true,
          commission: 0,
          awardedTo: null,
          skipped: true,
          reason: "Synced Deriv.com or unverified external trade excluded; only Real trades placed inside Bynex Trader qualify.",
        });
      }
      if (regEntry) {
        registeredBynexTrades.delete(tradeKey);
      }

      const bodyRelated = Array.isArray(relatedAccountIds)
        ? relatedAccountIds.filter((id): id is string => typeof id === 'string' && Boolean(id.trim())).map((id) => id.trim())
        : [];
      const verifiedRelated = authUser.accounts.map((a) => a.loginid);
      const mergedRelated = Array.from(new Set([...verifiedRelated, ...bodyRelated])).slice(0, 20);

      // Fall back to unexpired 24h referral cookie if client omitted referrerId
      let effectiveReferrerId = bodyReferrerId;
      if (!effectiveReferrerId) {
        const cookieAttr = verifyReferralCookie(req).payload;
        if (cookieAttr) {
          const ownUpper = new Set([cleanUserId.toUpperCase(), ...mergedRelated.map((id) => id.toUpperCase())]);
          if (!ownUpper.has(cookieAttr.r.toUpperCase())) {
            effectiveReferrerId = cookieAttr.r;
          }
        }
      }

      const result = await db.processTradeCommission({
        userId: cleanUserId,
        contractId: cleanContractId,
        buyPrice: Number(buyPrice || 0),
        profit: Number(profit || 0),
        referrerId: effectiveReferrerId,
        relatedAccountIds: mergedRelated,
      });

      if (!result.awardedTo || result.commission <= 0) {
        return res.json({
          success: true,
          commission: 0,
          awardedTo: null,
          skipped: true,
          reason: "No referrer linked; 2% commission applies only to referred user trades",
        });
      }

      res.json({ success: true, commission: result.commission, awardedTo: result.awardedTo });
    } catch (error: unknown) {
      const statusCode = typeof (error as { statusCode?: number })?.statusCode === 'number'
        ? (error as { statusCode: number }).statusCode
        : 500;
      res.status(statusCode).json({ success: false, error: error instanceof Error ? error.message : "Failed to record trade" });
    }
  });

  // ============================================================================
  // Email Subscribers & Admin Email Broadcasts
  // ============================================================================
  app.post("/api/subscribers", async (req: express.Request, res: express.Response) => {
    const { email, name, userId, consentMarketing, source } = req.body || {};
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ success: false, error: 'Please enter a valid email address.' });
    }
    if (consentMarketing !== true) {
      return res.status(400).json({ success: false, error: 'Explicit opt-in consent is required.' });
    }
    try {
      const sub = await db.upsertSubscriber({
        email: email.trim(),
        name: typeof name === 'string' ? name.trim().slice(0, 128) : null,
        userId: typeof userId === 'string' ? userId.trim().slice(0, 128) : null,
        consentMarketing: true,
        source: typeof source === 'string' ? source.trim().slice(0, 64) : 'popup',
      });
      res.json({ success: true, subscriber: sub });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Subscription failed' });
    }
  });

  app.get("/api/admin/subscribers", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    try {
      const subscribers = await db.getSubscribers(1000);
      const broadcasts = await db.getEmailBroadcasts(30);
      res.json({
        success: true,
        subscribers,
        broadcasts,
        smtpConfigured: getSmtpConfig().configured,
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to load subscribers' });
    }
  });

  app.delete("/api/admin/subscribers/:id", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ success: false, error: 'Subscriber ID required' });
    try {
      const deleted = await db.deleteSubscriber(id);
      res.json({ success: true, deleted });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  app.post("/api/admin/emails/send", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const { subject, body, testEmail } = req.body || {};
    if (typeof subject !== 'string' || !subject.trim() || typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ success: false, error: 'Subject and email message body are required.' });
    }

    const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
    const subscribers = await db.getSubscribers(1000);
    const optedIn = subscribers.filter((s) => s.consentMarketing).map((s) => s.email);
    const recipients = typeof testEmail === 'string' && testEmail.trim()
      ? [testEmail.trim()]
      : optedIn;

    if (recipients.length === 0) {
      return res.status(400).json({ success: false, error: 'No opted-in email subscribers found.' });
    }

    const smtp = getSmtpConfig();
    if (!smtp.configured) {
      const rec = await db.recordEmailBroadcast({
        subject: subject.trim(),
        body: body.trim(),
        recipientCount: recipients.length,
        sentCount: 0,
        status: 'logged_no_smtp',
        errorSummary: 'SMTP environment variables (SMTP_HOST, SMTP_USER, SMTP_PASS) are not configured on the server.',
        sentBy: adminUser,
      });
      return res.json({
        success: true,
        sentCount: 0,
        recipientCount: recipients.length,
        smtpConfigured: false,
        broadcast: rec,
        message: 'Campaign saved to history. Configure SMTP_HOST, SMTP_USER, and SMTP_PASS in .env to deliver live emails, or export subscriber emails.',
      });
    }

    try {
      const transporter = nodemailer.createTransport({
        host: smtp.host,
        port: smtp.port,
        secure: smtp.secure,
        auth: { user: smtp.user, pass: smtp.pass },
      });

      let sentCount = 0;
      const errors: string[] = [];
      for (const recipient of recipients) {
        try {
          await transporter.sendMail({
            from: smtp.from,
            to: recipient,
            subject: subject.trim(),
            text: `${body.trim()}\n\n---\nBynex Trader (Independent Deriv API Interface). You received this message because you opted in to updates.`,
          });
          sentCount++;
        } catch (err: unknown) {
          errors.push(`${recipient}: ${err instanceof Error ? err.message : 'send error'}`);
        }
      }

      const rec = await db.recordEmailBroadcast({
        subject: subject.trim(),
        body: body.trim(),
        recipientCount: recipients.length,
        sentCount,
        status: errors.length === 0 ? 'sent' : 'partial_error',
        errorSummary: errors.length > 0 ? errors.slice(0, 5).join('; ') : null,
        sentBy: adminUser,
      });

      return res.json({
        success: true,
        sentCount,
        recipientCount: recipients.length,
        smtpConfigured: true,
        broadcast: rec,
        message: `Delivered to ${sentCount} of ${recipients.length} recipient(s).`,
      });
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'SMTP delivery failed' });
    }
  });

  // ============================================================================
  // Push Notifications (Public Feed, Subscribers & Admin Broadcast)
  // ============================================================================
  app.get("/api/notifications", async (req: express.Request, res: express.Response) => {
    try {
      const includeAll = String(req.query.includeAll || '') === '1';
      const isReal = String(req.query.isReal || '') === '1';
      const isSubscriber = String(req.query.isSubscriber || '') === '1';
      const list = await db.getNotifications(40);
      const filtered = includeAll
        ? list
        : list.filter((n) => {
            const seg = (n.targetSegment || 'all').toLowerCase();
            if (seg === 'real_traders') return isReal;
            if (seg === 'subscribers') return isSubscriber;
            return true;
          });
      res.json({ success: true, notifications: filtered.slice(0, 25) });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to load notifications' });
    }
  });

  app.post("/api/notifications/subscribe", async (req: express.Request, res: express.Response) => {
    const { clientToken, userId, isRealTrader, browserPermission } = req.body || {};
    if (typeof clientToken !== 'string' || clientToken.trim().length < 8) {
      return res.status(400).json({ success: false, error: 'Valid clientToken is required.' });
    }
    try {
      const subscriber = await db.upsertPushSubscriber({
        clientToken: clientToken.trim().slice(0, 120),
        userId: typeof userId === 'string' && userId.trim() ? userId.trim().slice(0, 120) : null,
        isRealTrader: Boolean(isRealTrader),
        browserPermission: typeof browserPermission === 'string' ? browserPermission.trim().slice(0, 32) : 'default',
      });
      res.json({ success: true, subscriber });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to save push subscription' });
    }
  });

  app.post("/api/notifications/unsubscribe", async (req: express.Request, res: express.Response) => {
    const { clientToken } = req.body || {};
    if (typeof clientToken !== 'string' || !clientToken.trim()) {
      return res.status(400).json({ success: false, error: 'clientToken is required.' });
    }
    try {
      const removed = await db.removePushSubscriber(clientToken.trim());
      res.json({ success: true, removed });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to unsubscribe' });
    }
  });

  app.get("/api/admin/push-subscribers", requireAdminAuth, async (_req: express.Request, res: express.Response) => {
    try {
      const [pushSubs, emailSubs] = await Promise.all([
        db.getPushSubscribers(500),
        db.getSubscribers(1000),
      ]);
      const emailOptedInCount = emailSubs.filter((s) => s.consentMarketing).length;
      const realTraderPushCount = pushSubs.filter((s) => s.isRealTrader).length;
      res.json({
        success: true,
        pushSubscribers: pushSubs,
        counts: {
          pushSubscribers: pushSubs.length,
          emailSubscribers: emailOptedInCount,
          realTraderPush: realTraderPushCount,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to load push subscribers' });
    }
  });

  app.post("/api/admin/notifications", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const { title, body, url, targetSegment, alsoSendEmail } = req.body || {};
    if (typeof title !== 'string' || !title.trim() || typeof body !== 'string' || !body.trim()) {
      return res.status(400).json({ success: false, error: 'Notification title and message body are required.' });
    }

    const safeUrl = url ? validateSafeNavigationUrl(String(url)) : null;
    if (url && String(url).trim() && !safeUrl) {
      return res.status(400).json({ success: false, error: 'URL must be a valid https:// link or relative / path.' });
    }

    try {
      const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
      const normalizedSegment = typeof targetSegment === 'string' && targetSegment.trim() ? targetSegment.trim() : 'all';
      const created = await db.createNotification({
        title: title.trim().slice(0, 180),
        body: body.trim().slice(0, 1000),
        url: safeUrl,
        targetSegment: normalizedSegment,
        sentBy: adminUser,
      });

      const [pushSubs, emailSubs] = await Promise.all([
        db.getPushSubscribers(500),
        db.getSubscribers(1000),
      ]);
      const pushReach = normalizedSegment === 'real_traders'
        ? pushSubs.filter((s) => s.isRealTrader).length
        : pushSubs.length;

      let emailsSent = 0;
      const emailOptedIn = emailSubs.filter((s) => s.consentMarketing).map((s) => s.email);
      if (alsoSendEmail && emailOptedIn.length > 0) {
        const smtp = getSmtpConfig();
        if (smtp.configured) {
          try {
            const transporter = nodemailer.createTransport({
              host: smtp.host,
              port: smtp.port,
              secure: smtp.secure,
              auth: { user: smtp.user, pass: smtp.pass },
            });
            for (const recipient of emailOptedIn) {
              try {
                await transporter.sendMail({
                  from: smtp.from,
                  to: recipient,
                  subject: title.trim(),
                  text: `${body.trim()}${safeUrl ? `\n\nLink: ${safeUrl}` : ''}\n\n---\nBynex Trader Alerts`,
                });
                emailsSent++;
              } catch {
                // continue sending remaining recipients
              }
            }
            await db.recordEmailBroadcast({
              subject: `[Push] ${title.trim()}`,
              body: body.trim(),
              recipientCount: emailOptedIn.length,
              sentCount: emailsSent,
              status: emailsSent === emailOptedIn.length ? 'sent' : 'partial_error',
              errorSummary: null,
              sentBy: adminUser,
            });
          } catch {
            // non-fatal for push publish
          }
        }
      }

      res.json({
        success: true,
        notification: created,
        deliverySummary: {
          pushSubscribersReached: pushReach,
          emailSubscribersMatched: emailOptedIn.length,
          emailsSent,
        },
      });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to publish notification' });
    }
  });

  app.delete("/api/admin/notifications/:id", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const id = String(req.params.id || '').trim();
    if (!id) return res.status(400).json({ success: false, error: 'Notification ID required' });
    try {
      const deleted = await db.deleteNotification(id);
      res.json({ success: true, deleted });
    } catch (err: unknown) {
      res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Delete failed' });
    }
  });

  // ============================================================================
  // Configurable KYC & Profile Links (POI, POA, Profile & Help Centre)
  // ============================================================================
  const getDefaultKycLinks = () => ({
    poiUrl: (process.env.POI_KYC_URL || '').trim() || 'https://home.deriv.com/dashboard/profile/kyc/poi',
    poaUrl: (process.env.POA_KYC_URL || '').trim() || 'https://home.deriv.com/dashboard/profile/kyc/poa',
    personalDetailsUrl:
      (process.env.PROFILE_PERSONAL_DETAILS_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/personal-details',
    homeAddressUrl:
      (process.env.HOME_ADDRESS_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/home-address',
    additionalInformationUrl:
      (process.env.ADDITIONAL_INFORMATION_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/additional-information',
    taxInformationUrl:
      (process.env.TAX_INFORMATION_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/tax-information',
    financialAssessmentUrl:
      (process.env.FINANCIAL_ASSESSMENT || '').trim() ||
      'https://home.deriv.com/dashboard/profile/financial-assessment',
    helpCentreUrl:
      (process.env.HELP_CENTRE || '').trim() ||
      'https://deriv.com/help-centre',
  });

  app.get("/api/kyc-links", async (_req: express.Request, res: express.Response) => {
    const defaults = getDefaultKycLinks();
    try {
      const stored = await db.getKycLinks();
      const poiUrl = validateSafeNavigationUrl(stored?.poiUrl) || defaults.poiUrl;
      const poaUrl = validateSafeNavigationUrl(stored?.poaUrl) || defaults.poaUrl;
      res.json({
        success: true,
        poiUrl,
        poaUrl,
        personalDetailsUrl: validateSafeNavigationUrl(defaults.personalDetailsUrl) || 'https://home.deriv.com/dashboard/profile/personal-details',
        homeAddressUrl: validateSafeNavigationUrl(defaults.homeAddressUrl) || 'https://home.deriv.com/dashboard/profile/home-address',
        additionalInformationUrl: validateSafeNavigationUrl(defaults.additionalInformationUrl) || 'https://home.deriv.com/dashboard/profile/additional-information',
        taxInformationUrl: validateSafeNavigationUrl(defaults.taxInformationUrl) || 'https://home.deriv.com/dashboard/profile/tax-information',
        financialAssessmentUrl: validateSafeNavigationUrl(defaults.financialAssessmentUrl) || 'https://home.deriv.com/dashboard/profile/financial-assessment',
        helpCentreUrl: validateSafeNavigationUrl(defaults.helpCentreUrl) || 'https://deriv.com/help-centre',
        updatedAt: stored?.updatedAt || null,
        updatedBy: stored?.updatedBy || null,
      });
    } catch {
      res.json({
        success: true,
        ...defaults,
        updatedAt: null,
        updatedBy: null,
      });
    }
  });

  app.put("/api/admin/kyc-links", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const { poiUrl, poaUrl } = req.body || {};
    const defaults = getDefaultKycLinks();
    const rawPoi = typeof poiUrl === 'string' && poiUrl.trim() ? poiUrl.trim() : defaults.poiUrl;
    const rawPoa = typeof poaUrl === 'string' && poaUrl.trim() ? poaUrl.trim() : defaults.poaUrl;

    const safePoi = validateSafeNavigationUrl(rawPoi);
    const safePoa = validateSafeNavigationUrl(rawPoa);

    if (!safePoi || !safePoi.startsWith('https://')) {
      return res.status(400).json({ success: false, error: 'Verify Identity (POI) link must be a valid https:// URL.' });
    }
    if (!safePoa || !safePoa.startsWith('https://')) {
      return res.status(400).json({ success: false, error: 'Verify Address (POA) link must be a valid https:// URL.' });
    }

    try {
      const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
      const saved = await db.setKycLinks({ poiUrl: safePoi, poaUrl: safePoa, updatedBy: adminUser });
      return res.json({ success: true, ...saved });
    } catch (err: unknown) {
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : 'Failed to save KYC links' });
    }
  });

  // ============================================================================
  // Configurable Cashier & Withdrawal Redirect URLs
  // ============================================================================
  const getDefaultCashierLinks = () => ({
    depositUsdUrl: 'https://home.deriv.com/dashboard/deposit?from=home&depositSheet=1&returnTo=%2Fhome&currency=USD',
    depositP2pUrl: 'https://dp2p.deriv.com/?operation=buy&lang=en&currency=USD',
    depositCryptoUrl: 'https://home.deriv.com/dashboard/deposit?from=home&depositSheet=1&returnTo=%2Fhome&flow=crypto',
    withdrawUsdUrl: 'https://home.deriv.com/dashboard/withdraw?from=home&returnTo=%2Fhome&currency=USD',
    withdrawP2pUrl: 'https://dp2p.deriv.com/?operation=sell&lang=en&currency=USD',
    withdrawCryptoUrl: 'https://home.deriv.com/dashboard/withdraw?from=home&returnTo=%2Fhome&flow=crypto',
  });

  app.get("/api/cashier-links", async (_req: express.Request, res: express.Response) => {
    const defaults = getDefaultCashierLinks();
    try {
      const stored = await db.getCashierLinks();
      res.json({
        success: true,
        depositUsdUrl: validateSafeNavigationUrl(stored?.depositUsdUrl) || defaults.depositUsdUrl,
        depositP2pUrl: validateSafeNavigationUrl(stored?.depositP2pUrl) || defaults.depositP2pUrl,
        depositCryptoUrl: validateSafeNavigationUrl(stored?.depositCryptoUrl) || defaults.depositCryptoUrl,
        withdrawUsdUrl: validateSafeNavigationUrl(stored?.withdrawUsdUrl) || defaults.withdrawUsdUrl,
        withdrawP2pUrl: validateSafeNavigationUrl(stored?.withdrawP2pUrl) || defaults.withdrawP2pUrl,
        withdrawCryptoUrl: validateSafeNavigationUrl(stored?.withdrawCryptoUrl) || defaults.withdrawCryptoUrl,
        updatedAt: stored?.updatedAt || null,
        updatedBy: stored?.updatedBy || null,
      });
    } catch {
      res.json({
        success: true,
        ...defaults,
        updatedAt: null,
        updatedBy: null,
      });
    }
  });

  app.put("/api/admin/cashier-links", requireAdminAuth, async (req: express.Request, res: express.Response) => {
    const body = req.body || {};
    const defaults = getDefaultCashierLinks();

    const pickUrl = (val: unknown, fallback: string) =>
      typeof val === 'string' && val.trim() ? val.trim() : fallback;

    const raw = {
      depositUsdUrl: pickUrl(body.depositUsdUrl, defaults.depositUsdUrl),
      depositP2pUrl: pickUrl(body.depositP2pUrl, defaults.depositP2pUrl),
      depositCryptoUrl: pickUrl(body.depositCryptoUrl, defaults.depositCryptoUrl),
      withdrawUsdUrl: pickUrl(body.withdrawUsdUrl, defaults.withdrawUsdUrl),
      withdrawP2pUrl: pickUrl(body.withdrawP2pUrl, defaults.withdrawP2pUrl),
      withdrawCryptoUrl: pickUrl(body.withdrawCryptoUrl, defaults.withdrawCryptoUrl),
    };

    const safe = {
      depositUsdUrl: validateSafeNavigationUrl(raw.depositUsdUrl),
      depositP2pUrl: validateSafeNavigationUrl(raw.depositP2pUrl),
      depositCryptoUrl: validateSafeNavigationUrl(raw.depositCryptoUrl),
      withdrawUsdUrl: validateSafeNavigationUrl(raw.withdrawUsdUrl),
      withdrawP2pUrl: validateSafeNavigationUrl(raw.withdrawP2pUrl),
      withdrawCryptoUrl: validateSafeNavigationUrl(raw.withdrawCryptoUrl),
    };

    const labels: Array<[keyof typeof safe, string]> = [
      ['depositUsdUrl', 'Deposit USD URL'],
      ['depositP2pUrl', 'P2P Deposit (Buy) URL'],
      ['depositCryptoUrl', 'Deposit Crypto URL'],
      ['withdrawUsdUrl', 'Withdraw USD URL'],
      ['withdrawP2pUrl', 'P2P Withdraw (Sell) URL'],
      ['withdrawCryptoUrl', 'Withdraw Crypto URL'],
    ];

    for (const [key, label] of labels) {
      const candidate = safe[key];
      if (!candidate || !candidate.startsWith('https://')) {
        return res.status(400).json({
          success: false,
          error: `${label} must be a valid https:// URL.`,
        });
      }
    }

    try {
      const adminUser = (req as express.Request & { adminUser?: string }).adminUser || 'admin';
      const saved = await db.setCashierLinks({
        depositUsdUrl: safe.depositUsdUrl!,
        depositP2pUrl: safe.depositP2pUrl!,
        depositCryptoUrl: safe.depositCryptoUrl!,
        withdrawUsdUrl: safe.withdrawUsdUrl!,
        withdrawP2pUrl: safe.withdrawP2pUrl!,
        withdrawCryptoUrl: safe.withdrawCryptoUrl!,
        updatedBy: adminUser,
      });
      return res.json({ success: true, ...saved });
    } catch (err: unknown) {
      return res.status(500).json({
        success: false,
        error: err instanceof Error ? err.message : 'Failed to save Cashier & Withdrawal URLs',
      });
    }
  });

  // Legacy welcome endpoint kept harmless for older client calls
  app.post("/api/send-welcome-message", (_req: express.Request, res: express.Response) => {
    res.json({ success: true });
  });

  // AI Market Analysis Endpoint
  app.post("/api/ai-analyze", async (req: express.Request, res: express.Response) => {
    const { symbol, timeframe, candles, tradeIn } = req.body;

    if (!symbol || !candles || !Array.isArray(candles) || candles.length === 0) {
      return res.status(400).json({ error: "Missing required fields (symbol, candles)." });
    }

    try {
      const analysis = analyzeMarketData(symbol, timeframe, candles, tradeIn);
      return res.json({ success: true, analysis });
    } catch (err: unknown) {
      console.error("[TECHNICAL ANALYSIS ENGINE ERROR]", err);
      return res.status(500).json({ success: false, error: err instanceof Error ? err.message : "Failed to analyze market data." });
    }
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(rootDir, "dist");
    app.use((req, res, next) => {
      if (req.path.endsWith('.map') || /^\/server\.cjs/i.test(req.path)) {
        return res.status(404).end();
      }
      next();
    });
    const sendHtmlWithEnvMeta = (_req: express.Request, res: express.Response) => {
      const indexFile = path.join(distPath, "index.html");
      const envCodes = getConfiguredDerivSiteVerifyCodes();
      const gaId = getConfiguredGoogleAnalyticsId();
      try {
        let html = fs.readFileSync(indexFile, 'utf8');
        let modified = false;

        if (envCodes.length > 0) {
          const extraTags = envCodes
            .filter((code) => !html.includes(`content="${code}"`) && !html.includes(`content='${code}'`))
            .map((code) => `<meta name="deriv-site-verification" content="${code}">`)
            .join('\n    ');
          if (extraTags) {
            html = html.replace('</head>', `    ${extraTags}\n</head>`);
            modified = true;
          }
        }

        const explicitServerGa = Boolean(
          (process.env.GA_MEASUREMENT_ID || '').trim() ||
          (process.env.GOOGLE_ANALYTICS_ID || '').trim()
        );
        if (explicitServerGa) {
          const strippedHtml = html
            .replace(/<script\s+async\s+src="https:\/\/www\.googletagmanager\.com\/gtag\/js\?id=[^"]+"><\/script>\s*/gi, '')
            .replace(/<script\s+data-bynex-ga="[^"]*">[\s\S]*?<\/script>\s*/gi, '');
          if (strippedHtml !== html) {
            html = strippedHtml;
            modified = true;
          }
        }

        if (gaId && !html.includes(`googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`)) {
          const gaDomains = getConfiguredAnalyticsDomains();
          const gaSnippet = `<script async src="https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}"></script>
    <script data-bynex-ga="${gaId}">
      window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function gtag(){window.dataLayer.push(arguments);};
      window.__BYNEX_GA_IDS__ = window.__BYNEX_GA_IDS__ || [];
      if (!window.__BYNEX_GA_IDS__.includes(${JSON.stringify(gaId)})) {
        window.__BYNEX_GA_IDS__.push(${JSON.stringify(gaId)});
        window.gtag('js', new Date());
        window.gtag('config', ${JSON.stringify(gaId)}, {
          linker: { domains: ${JSON.stringify(gaDomains)} }
        });
      }
    </script>`;
          html = html.replace('</head>', `    ${gaSnippet}\n</head>`);
          modified = true;
        }

        if (!modified) {
          return res.sendFile(indexFile);
        }
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(html);
      } catch {
        return res.sendFile(indexFile);
      }
    };
    app.get('/', sendHtmlWithEnvMeta);
    app.use(express.static(distPath));
    app.get('*all', sendHtmlWithEnvMeta);
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });

  const shutdown = async () => {
    telegramPollingStopped = true;
    clearInterval(scheduledTelegramTimer);
    sessionStore.stop();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', () => { void shutdown(); });
  process.on('SIGINT', () => { void shutdown(); });
}

startServer();

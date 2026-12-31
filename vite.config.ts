import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const TGCLOUD_DERIV_SITE_VERIFY = 'a01ffa69c510af1c4b82a3e205f3d8c6f813dff78f3dc1af133e31fd0ebe39e3';
const DEFAULT_DERIV_SITE_VERIFY = TGCLOUD_DERIV_SITE_VERIFY;
const SAFE_VERIFY_TOKEN_RE = /^[a-zA-Z0-9_-]{8,128}$/;

const extractDerivVerifyCodes = (...rawValues: Array<string | undefined>): string[] => {
  const codes = new Set<string>();
  for (const raw of rawValues) {
    if (!raw || typeof raw !== 'string') continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;

    // Extract content="..." attributes if full <meta ...> HTML tags were pasted
    const contentMatches = trimmed.matchAll(/content\s*=\s*["']([^"']+)["']/gi);
    let matchedMeta = false;
    for (const m of contentMatches) {
      matchedMeta = true;
      const candidate = (m[1] || '').trim();
      if (SAFE_VERIFY_TOKEN_RE.test(candidate)) {
        codes.add(candidate);
      }
    }
    if (matchedMeta) continue;

    // Otherwise support single or comma/space-separated verification hashes
    for (const part of trimmed.split(/[\s,;]+/)) {
      const candidate = part.trim();
      if (SAFE_VERIFY_TOKEN_RE.test(candidate)) {
        codes.add(candidate);
      }
    }
  }
  return Array.from(codes);
};

const escapeHtmlAttr = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const configuredCodes = extractDerivVerifyCodes(
    env.TGCLOUD_DERIV_SITE_VERIFY,
    env.VITE_TGCLOUD_DERIV_SITE_VERIFY,
    env.DERIV_SITE_META,
    env.VITE_DERIV_SITE_META,
    env.VITE_DERIV_SITE_VERIFY,
    env.VITE_DERIV_SITE_VERIFICATION,
    env.DERIV_SITE_VERIFY,
    env.DERIV_SITE_VERIFICATION
  );
  const siteVerifyCode = configuredCodes[0] || DEFAULT_DERIV_SITE_VERIFY;
  const extraVerifyCodes = configuredCodes.filter((c) => c !== TGCLOUD_DERIV_SITE_VERIFY);

  const profileEnvLinks = {
    poiUrl: (env.POI_KYC_URL || '').trim() || 'https://home.deriv.com/dashboard/profile/kyc/poi',
    poaUrl: (env.POA_KYC_URL || '').trim() || 'https://home.deriv.com/dashboard/profile/kyc/poa',
    personalDetailsUrl:
      (env.PROFILE_PERSONAL_DETAILS_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/personal-details',
    homeAddressUrl:
      (env.HOME_ADDRESS_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/home-address',
    additionalInformationUrl:
      (env.ADDITIONAL_INFORMATION_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/additional-information',
    taxInformationUrl:
      (env.TAX_INFORMATION_URL || '').trim() ||
      'https://home.deriv.com/dashboard/profile/tax-information',
    financialAssessmentUrl:
      (env.FINANCIAL_ASSESSMENT || '').trim() ||
      'https://home.deriv.com/dashboard/profile/financial-assessment',
    helpCentreUrl:
      (env.HELP_CENTRE || '').trim() ||
      'https://deriv.com/help-centre',
  };

  return {
    define: {
      __PROFILE_ENV_LINKS__: JSON.stringify(profileEnvLinks),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'inject-deriv-site-verify',
        transformIndexHtml: {
          order: 'pre',
          handler(html) {
            const extraTag = extraVerifyCodes
              .map((code) => `<meta name="deriv-site-verification" content="${escapeHtmlAttr(code)}">`)
              .join('\n    ');
            return html
              .replace(/<!--EXTRA_DERIV_VERIFY-->/g, extraTag)
              .replace(/%VITE_DERIV_SITE_VERIFY%/g, escapeHtmlAttr(siteVerifyCode));
          },
        },
      },
      {
        name: 'emit-static-spa-routes',
        apply: 'build',
        closeBundle() {
          const distDir = path.resolve(process.cwd(), 'dist');
          const indexFile = path.join(distDir, 'index.html');
          if (!fs.existsSync(indexFile)) return;
          const html = fs.readFileSync(indexFile, 'utf8');
          const staticEntryTargets = [
            '404.html',
            'callback.html',
            path.join('callback', 'index.html'),
            'admintrader.html',
            path.join('admintrader', 'index.html'),
            path.join('privacy', 'index.html'),
            path.join('terms', 'index.html'),
            path.join('contact', 'index.html'),
          ];
          for (const relTarget of staticEntryTargets) {
            const absTarget = path.join(distDir, relTarget);
            fs.mkdirSync(path.dirname(absTarget), { recursive: true });
            fs.writeFileSync(absTarget, html, 'utf8');
          }
        },
      },
      {
        name: 'disable-hmr-client-websocket',
        apply: 'serve',
        transform(code, id) {
          if (id.endsWith('/vite/dist/client/client.mjs') || id.endsWith('\\vite\\dist\\client\\client.mjs')) {
            return code.replace(
              'transport.connect(createHMRHandler(handleMessage));',
              '/* HMR disabled in iframe preview */'
            );
          }
          return null;
        },
      },
    ],
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      sourcemap: false,
      minify: 'esbuild',
      rollupOptions: {
        input: {
          main: './index.html'
        },
        output: {
          manualChunks: {
            'vendor-react': ['react', 'react-dom'],
            'vendor-charts': ['klinecharts'],
            'vendor-ui': ['lucide-react', 'framer-motion', 'clsx', 'tailwind-merge']
          }
        }
      }
    },
    server: {
      port: 3000,
      hmr: false,
      ws: false,
    }
  };
});
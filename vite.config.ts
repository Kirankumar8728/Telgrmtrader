import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const TGCLOUD_DERIV_SITE_VERIFY = 'd697f6c551d08dd8a8115dc943a00ed70109b38f996d21d1e0e90182ad48f77d';
const DEFAULT_DERIV_SITE_VERIFY = TGCLOUD_DERIV_SITE_VERIFY;

const escapeHtmlAttr = (value: string) =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const siteVerifyCode = (
    env.VITE_DERIV_SITE_VERIFY ||
    env.VITE_DERIV_SITE_VERIFICATION ||
    env.DERIV_SITE_VERIFY ||
    DEFAULT_DERIV_SITE_VERIFY
  ).trim();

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
            const extraTag =
              siteVerifyCode && siteVerifyCode !== TGCLOUD_DERIV_SITE_VERIFY
                ? `<meta name="deriv-site-verification" content="${escapeHtmlAttr(siteVerifyCode)}">`
                : '';
            return html
              .replace(/<!--EXTRA_DERIV_VERIFY-->/g, extraTag)
              .replace(/%VITE_DERIV_SITE_VERIFY%/g, escapeHtmlAttr(siteVerifyCode));
          },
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
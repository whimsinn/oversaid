import { loadEnv } from 'vite';

const env = loadEnv('production', process.cwd());
const required = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_APPCHECK_SITE_KEY',
];
const missing = required.filter(key => !env[key]?.trim());
if (missing.length) throw new Error('Missing production Firebase settings: ' + missing.join(', '));
const provider = env.VITE_FIREBASE_APPCHECK_PROVIDER?.trim() || 'recaptcha-v3';
if (!['recaptcha-v3', 'recaptcha-enterprise'].includes(provider)) {
  throw new Error('Choose the App Check provider registered for this web app.');
}
if (!['paid', 'free'].includes(env.VITE_CLOUD_BILLING_TIER?.trim().toLowerCase())) {
  throw new Error('Set VITE_CLOUD_BILLING_TIER to match the project so the approval screen uses the correct disclosure.');
}
console.log('Release configuration verified for ' + env.VITE_FIREBASE_PROJECT_ID + ' (' + provider + ').');

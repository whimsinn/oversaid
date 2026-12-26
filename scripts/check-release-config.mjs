import { loadEnv } from 'vite';

const env = loadEnv('production', process.cwd());
const read = key => env[key]?.trim() ?? '';
const stop = message => {
  console.error(message);
  process.exit(1);
};

const required = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
  'VITE_FIREBASE_APPCHECK_SITE_KEY',
];
const missing = required.filter(key => !read(key));
if (missing.length) stop('Missing production Firebase settings: ' + missing.join(', '));
const provider = read('VITE_FIREBASE_APPCHECK_PROVIDER').toLowerCase();
if (!['recaptcha-v3', 'recaptcha-enterprise'].includes(provider)) {
  stop('Set VITE_FIREBASE_APPCHECK_PROVIDER to recaptcha-enterprise or recaptcha-v3, whichever is registered for this web app in Firebase App Check.');
}
const tier = read('VITE_CLOUD_BILLING_TIER').toLowerCase();
if (!['paid', 'free'].includes(tier)) {
  stop('Set VITE_CLOUD_BILLING_TIER to paid if the project is on the Blaze plan, or free if not, so the approval screen shows the correct notice.');
}
console.log(`Release configuration verified for ${read('VITE_FIREBASE_PROJECT_ID')} (${provider}, ${tier} billing tier).`);

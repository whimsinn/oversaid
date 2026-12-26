import { PINNED_CLOUD_MODEL, type CloudBillingTier, type CloudRuntimeStatus } from '../domain/types';

export interface AliasFirebaseEnvConfig {
  readonly apiKey: string;
  readonly authDomain: string;
  readonly projectId: string;
  readonly storageBucket: string;
  readonly messagingSenderId: string;
  readonly appId: string;
  readonly appCheckProvider: 'recaptcha-enterprise' | 'recaptcha-v3';
  readonly appCheckSiteKey: string;
  readonly appCheckDebugToken: string;
  readonly billingTier: CloudBillingTier;
}

export function readFirebaseEnvConfig(): AliasFirebaseEnvConfig {
  const rawProvider = String(import.meta.env.VITE_FIREBASE_APPCHECK_PROVIDER ?? '').trim().toLowerCase();
  const appCheckProvider = rawProvider === 'recaptcha-enterprise' ? rawProvider : 'recaptcha-v3';
  const rawTier = String(import.meta.env.VITE_CLOUD_BILLING_TIER ?? '').trim().toLowerCase();
  const billingTier: CloudBillingTier = rawTier === 'paid' ? 'paid' : 'free';

  return {
    apiKey: String(import.meta.env.VITE_FIREBASE_API_KEY ?? '').trim(),
    authDomain: String(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN ?? '').trim(),
    projectId: String(import.meta.env.VITE_FIREBASE_PROJECT_ID ?? '').trim(),
    storageBucket: String(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET ?? '').trim(),
    messagingSenderId: String(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ?? '').trim(),
    appId: String(import.meta.env.VITE_FIREBASE_APP_ID ?? '').trim(),
    appCheckProvider,
    appCheckSiteKey: String(import.meta.env.VITE_FIREBASE_APPCHECK_SITE_KEY ?? '').trim(),
    appCheckDebugToken: import.meta.env.DEV && ['localhost', '127.0.0.1', '[::1]'].includes(globalThis.location?.hostname)
      ? String(import.meta.env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || '').trim().replace(/^false$/i, '') : '',
    billingTier,
  };
}

export function isCloudConfigPresent(cfg: AliasFirebaseEnvConfig): boolean {
  return Boolean(cfg.apiKey && cfg.projectId && cfg.appId);
}

export function getCloudRuntimeStatus(cfg = readFirebaseEnvConfig()): CloudRuntimeStatus {
  if (!isCloudConfigPresent(cfg)) {
    return {
      configured: false,
      billingTier: cfg.billingTier,
      detail:
        'Cloud review needs the web app’s Firebase API key, project ID and app ID in .env.local.',
    };
  }

  const verified = Boolean(cfg.appCheckDebugToken || cfg.appCheckSiteKey);
  return {
    configured: verified,
    billingTier: cfg.billingTier,
    detail: verified
      ? `Configured for ${PINNED_CLOUD_MODEL}. Firebase verifies App Check when you approve a send.`
      : 'Cloud review needs Firebase App Check. Configure a registered reCAPTCHA site key, or enable App Check debug mode on localhost.',
  };
}

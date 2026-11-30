import { waitWithSignal } from './abort';
import { initializeApp, getApps, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import { getAI, GoogleAIBackend, ThinkingLevel, type AI } from 'firebase/ai';
import {
  initializeAppCheck,
  CustomProvider,
  getToken,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import {
  cloudThinkingForPostCount, PINNED_CLOUD_MODEL, type CloudBillingTier, type CloudRuntimeStatus,
} from '../domain/types';

export interface AliasFirebaseEnvConfig {
  readonly apiKey: string;
  readonly authDomain: string;
  readonly projectId: string;
  readonly storageBucket: string;
  readonly messagingSenderId: string;
  readonly appId: string;
  readonly appCheckProvider: 'recaptcha-enterprise' | 'recaptcha-v3' | '';
  readonly appCheckSiteKey: string;
  readonly appCheckDebugToken: string;
  readonly cloudModel: string;
  readonly billingTier: CloudBillingTier;
}

export function cloudThinkingConfig(earlierPosts: number) {
  return {
    thinkingLevel: cloudThinkingForPostCount(earlierPosts) === 'high' ? ThinkingLevel.HIGH : ThinkingLevel.MEDIUM,
    includeThoughts: false,
  };
}

export function readFirebaseEnvConfig(): AliasFirebaseEnvConfig {
  const rawProvider = String(import.meta.env.VITE_FIREBASE_APPCHECK_PROVIDER ?? '').trim().toLowerCase();
  const appCheckProvider =
    rawProvider === 'recaptcha-enterprise'
      ? 'recaptcha-enterprise'
      : rawProvider === 'recaptcha-v3'
        ? 'recaptcha-v3'
        : '';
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
    cloudModel: PINNED_CLOUD_MODEL,
    billingTier,
  };
}

export function isCloudConfigPresent(cfg: AliasFirebaseEnvConfig): boolean {
  return Boolean(cfg.apiKey && cfg.projectId && cfg.appId);
}

const LOCAL_ONLY_APP_NAME = 'alias-on-device-isolated';
const CLOUD_APP_NAME = 'alias-cloud-approved';

let cachedLocalAI: AI | null = null;
let cachedCloudAI: AI | null = null;
let cachedAppCheck: AppCheck | null = null;

/**
 * Isolated Firebase App & AI instance dedicated EXCLUSIVELY to `InferenceMode.ONLY_ON_DEVICE`.
 *
 * Defense-in-depth (verified against @firebase/ai@3.1.0):
 * This instance intentionally holds NO real Firebase API key, NO real project ID, and NO App Check token.
 * Even if an SDK path attempted an unintended cloud fallback, this instance cannot authenticate or route
 * to any real cloud backend. It also allows on-device Gemini Nano inference to work offline or before
 * cloud credentials are configured.
 */
export function getIsolatedLocalAI(): AI {
  if (cachedLocalAI) return cachedLocalAI;

  const existing = getApps().find((a) => a.name === LOCAL_ONLY_APP_NAME);
  const localApp: FirebaseApp =
    existing ??
    initializeApp(
      {
        apiKey: 'local-only-disabled-key',
        projectId: 'alias-local-only',
        appId: '1:0:web:aliaslocalonly',
      },
      LOCAL_ONLY_APP_NAME,
    );

  cachedLocalAI = getAI(localApp, { backend: new GoogleAIBackend() });
  return cachedLocalAI;
}

/**
 * Cloud Firebase App & AI instance dedicated EXCLUSIVELY to `InferenceMode.ONLY_IN_CLOUD`
 * through Google's Gemini Developer API (GoogleAIBackend) with Firebase App Check.
 */
export async function getApprovedCloudAI(signal?: AbortSignal): Promise<{
  ai: AI;
  config: AliasFirebaseEnvConfig;
}> {
  signal?.throwIfAborted();
  const config = readFirebaseEnvConfig();
  const status = getCloudRuntimeStatus(config);
  if (!status.configured) throw new Error(status.detail);

  // Optional local-dev App Check debug token (must be set BEFORE initializeAppCheck)
  if (config.appCheckDebugToken && typeof self !== 'undefined') {
    const target = self as unknown as Record<string, unknown>;
    target.FIREBASE_APPCHECK_DEBUG_TOKEN =
      config.appCheckDebugToken === 'true' ? true : config.appCheckDebugToken;
  }

  const firebaseOptions: FirebaseOptions = {
    apiKey: config.apiKey,
    authDomain: config.authDomain || undefined,
    projectId: config.projectId,
    storageBucket: config.storageBucket || undefined,
    messagingSenderId: config.messagingSenderId || undefined,
    appId: config.appId,
  };

  const existing = getApps().find((a) => a.name === CLOUD_APP_NAME);
  const cloudApp: FirebaseApp = existing ?? initializeApp(firebaseOptions, CLOUD_APP_NAME);

  // The SDK exchanges a registered debug credential itself. The unused provider
  // must not load reCAPTCHA on localhost or mint its own attestation tokens.
  const provider = config.appCheckDebugToken
    ? new CustomProvider({ getToken: async () => { throw Error('App Check debug mode is inactive.'); } })
    : config.appCheckProvider === 'recaptcha-enterprise'
      ? new ReCaptchaEnterpriseProvider(config.appCheckSiteKey)
      : new ReCaptchaV3Provider(config.appCheckSiteKey);
  cachedAppCheck ??= initializeAppCheck(cloudApp, { provider, isTokenAutoRefreshEnabled: false });
  // The public getToken throws on attestation failure. The AI SDK alone would
  // continue to submit the body with a dummy token on the same failure.
  const tokenTimeout = AbortSignal.timeout(30_000);
  const tokenSignal = signal ? AbortSignal.any([signal, tokenTimeout]) : tokenTimeout;
  const appCheck = cachedAppCheck;
  try {
    await waitWithSignal(tokenSignal, () => getToken(appCheck));
  } catch (error) {
    signal?.throwIfAborted();
    if (tokenTimeout.aborted) throw new Error('App Check timed out before sending the draft. Preview it again to retry.');
    const code = error && typeof error === 'object' && 'code' in error ? error.code : '';
    if (!config.appCheckDebugToken && (code === 'appCheck/initial-throttle' || code === 'appCheck/throttled')) {
      throw new Error('Google temporarily paused verification for this browser. Your draft stayed on this device. You can keep editing and try the cloud review later.');
    }
    throw new Error(config.appCheckDebugToken
      ? 'App Check could not verify this browser. Enable the Firebase App Check API, then register its debug token under App Check → Apps → Manage debug tokens for this web app. The draft stayed on this device.'
      : 'Google could not verify this browser. Your draft stayed on this device. Check your connection and try again, or open Get help in the account menu.');
  }
  signal?.throwIfAborted();
  cachedCloudAI ??= getAI(cloudApp, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true });
  return { ai: cachedCloudAI, config };
}

export function getCloudRuntimeStatus(cfg = readFirebaseEnvConfig()): CloudRuntimeStatus {
  if (!isCloudConfigPresent(cfg)) {
    return {
      configured: false,
      appCheckConfigured: false,
      appCheckProvider: null,
      requestedModel: cfg.cloudModel,
      billingTier: cfg.billingTier,
      detail:
        'Cloud review needs the web app’s Firebase API key, project ID and app ID in .env.local.',
    };
  }

  const provider = cfg.appCheckDebugToken ? 'debug' : cfg.appCheckSiteKey ? cfg.appCheckProvider || 'recaptcha-v3' : null;
  return {
    configured: Boolean(provider),
    appCheckConfigured: Boolean(provider),
    appCheckProvider: provider,
    requestedModel: cfg.cloudModel,
    billingTier: cfg.billingTier,
    detail: provider
      ? `Configured for ${cfg.cloudModel}. Firebase verifies App Check when you approve a send.`
      : 'Cloud review needs Firebase App Check. Configure a registered reCAPTCHA site key, or enable App Check debug mode on localhost.',
  };
}

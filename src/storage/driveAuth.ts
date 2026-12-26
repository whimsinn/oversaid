import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  reauthenticateWithPopup,
  reauthenticateWithRedirect,
  signInWithPopup,
  signInWithRedirect,
  signOut as firebaseSignOut,
  type Auth,
  type UserCredential,
} from 'firebase/auth';
import { isCloudConfigPresent, readFirebaseEnvConfig } from '../ai/cloudConfig';
import type { DriveUserSession } from './driveLibrary';

// Loaded on demand by driveLibrary.ts, so that a first visit does not download Firebase Auth.
export const DRIVE_APPDATA_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const ACCOUNT_APP_NAME = 'alias-account-drive';

let cachedAuth: Auth | null = null;

function getAccountAuth(): Auth {
  if (cachedAuth) return cachedAuth;
  const cfg = readFirebaseEnvConfig();
  if (!isCloudConfigPresent(cfg)) {
    throw new Error('Google Sign-In requires Firebase web app settings in .env.local.');
  }
  const existing = getApps().find((a) => a.name === ACCOUNT_APP_NAME);
  // On the project's Firebase Hosting domains, keep the redirect helper first-party.
  // Local development uses the project's configured, registered Google callback.
  const host = window.location.hostname;
  const authDomain = [`${cfg.projectId}.web.app`, `${cfg.projectId}.firebaseapp.com`].includes(host)
    ? host : cfg.authDomain || `${cfg.projectId}.firebaseapp.com`;
  const app: FirebaseApp =
    existing ??
    initializeApp(
      {
        apiKey: cfg.apiKey,
        authDomain,
        projectId: cfg.projectId,
        storageBucket: cfg.storageBucket || undefined,
        messagingSenderId: cfg.messagingSenderId || undefined,
        appId: cfg.appId,
      },
      ACCOUNT_APP_NAME,
    );
  cachedAuth = getAuth(app);
  return cachedAuth;
}

export async function signedInUser() {
  const auth = getAccountAuth();
  await auth.authStateReady();
  return auth.currentUser;
}

function driveSessionFromResult(result: UserCredential): DriveUserSession {
  const accessToken = GoogleAuthProvider.credentialFromResult(result)?.accessToken;
  if (!accessToken) throw new Error('Approve Google Drive app-folder access and try signing in again.');
  const { uid, email, displayName, photoURL } = result.user;
  return { uid, email, displayName, photoURL, accessToken };
}

export async function finishRedirect(): Promise<DriveUserSession | null> {
  const result = await getRedirectResult(getAccountAuth());
  return result ? driveSessionFromResult(result) : null;
}

/**
 * Signs in with Google via Firebase Auth and requests ONLY the hidden app-private
 * Google Drive folder scope (`drive.appdata`). Oversaid never sees any other Drive files.
 */
export async function signIn(reconnectUid?: string, beforeRedirect?: () => void): Promise<DriveUserSession> {
  const auth = getAccountAuth();
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_APPDATA_SCOPE);
  const returning = auth.currentUser;
  const sameAccount = returning && returning.uid === reconnectUid ? returning : null;
  provider.setCustomParameters(sameAccount?.email ? { login_hint: sameAccount.email } : { prompt: 'select_account' });
  try {
    const result = sameAccount ? await reauthenticateWithPopup(sameAccount, provider) : await signInWithPopup(auth, provider);
    return driveSessionFromResult(result);
  } catch (err: unknown) {
    const code = typeof err === 'object' && err && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      throw new Error('Sign-in cancelled.');
    }
    if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
      if (!beforeRedirect) throw err;
      beforeRedirect();
      return sameAccount ? reauthenticateWithRedirect(sameAccount, provider) : signInWithRedirect(auth, provider);
    }
    if (code === 'auth/user-mismatch') {
      throw new Error('Choose the same Google account to reconnect this workspace.');
    }
    if (code === 'auth/operation-not-allowed') {
      throw new Error('Enable the Google sign-in provider in Firebase Authentication to use Drive sync.');
    }
    if (code === 'auth/unauthorized-domain') {
      throw new Error('Add this domain under Firebase Authentication → Settings → Authorized domains.');
    }
    throw err instanceof Error ? err : new Error(String(err));
  }
}

/** `returning`: an earlier visit left an account signed in, even if this one has not used it yet. */
export async function signOutAccount(returning: boolean): Promise<void> {
  if (cachedAuth || returning) await firebaseSignOut(getAccountAuth());
}

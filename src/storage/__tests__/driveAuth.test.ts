// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as firebaseAuth from 'firebase/auth';

const load = vi.hoisted(() => ({ count: 0, fails: false }));
const auth = vi.hoisted(() => ({ currentUser: null as object | null, authStateReady: async () => {} }));
vi.mock('firebase/app', () => ({ getApps: () => [], initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => auth),
  getRedirectResult: vi.fn(async () => null),
  GoogleAuthProvider: class {
    static credentialFromResult() { return { accessToken: 'grant' }; }
    addScope() {}
    setCustomParameters() {}
  },
  signInWithPopup: vi.fn(async () => ({ user })),
  signInWithRedirect: vi.fn(), reauthenticateWithPopup: vi.fn(), reauthenticateWithRedirect: vi.fn(),
  signOut: vi.fn(async () => {}),
}));

const user = { uid: 'w', email: 'w@example.test', displayName: 'Writer', photoURL: null };
let drive: typeof import('../driveLibrary');

beforeEach(async () => {
  vi.clearAllMocks();
  vi.resetModules();
  Object.assign(load, { count: 0, fails: false });
  auth.currentUser = null;
  localStorage.clear();
  sessionStorage.clear();
  vi.stubEnv('VITE_FIREBASE_API_KEY', 'key');
  vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'project');
  vi.stubEnv('VITE_FIREBASE_APP_ID', 'app');
  vi.doMock('../driveAuth', async (importOriginal) => {
    load.count++;
    if (load.fails) throw new TypeError('Failed to fetch dynamically imported module');
    return importOriginal<object>();
  });
  drive = await import('../driveLibrary');
});
afterEach(() => { vi.unstubAllEnvs(); });

describe('Loading Google sign-in on demand', () => {
  it('loads nothing for a writer who never connected Drive', async () => {
    expect(drive.isDriveAuthConfigured()).toBe(true);
    await expect(drive.returningDriveAccount()).resolves.toBeNull();
    await drive.signOutGoogleDrive();
    expect(load.count).toBe(0);
  });

  it('restores the account of a writer who connected before', async () => {
    drive.rememberDriveConnection({ ...user, accessToken: 'grant' });
    auth.currentUser = user;
    await expect(drive.returningDriveAccount()).resolves.toEqual({ ...user, accessToken: 'grant' });
    expect(load.count).toBe(1);
  });

  it('opens the Google window as part of the click once a menu has loaded the code', async () => {
    drive.warmDriveAuth();
    await vi.waitFor(() => expect(load.count).toBe(1));
    await new Promise(resolve => setTimeout(resolve, 20));
    // Loading the code alone must not contact Google.
    expect(firebaseAuth.getAuth).not.toHaveBeenCalled();
    const signingIn = drive.signInWithGoogleDrive();
    // Only promise callbacks may run before the window opens: a timer or a download would lose the click.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    expect(firebaseAuth.signInWithPopup).toHaveBeenCalledTimes(1);
    await expect(signingIn).resolves.toEqual({ ...user, accessToken: 'grant' });
  });

  it('explains a failed download in plain words and tries again at the next click', async () => {
    load.fails = true;
    await expect(drive.signInWithGoogleDrive()).rejects.toThrow(/Google sign-in could not load\. Check your connection/);
    load.fails = false;
    await expect(drive.signInWithGoogleDrive()).resolves.toMatchObject({ uid: 'w' });
  });

  it('signs out an account left from an earlier visit, but starts nothing for one that never connected', async () => {
    drive.warmDriveAuth();
    await drive.signOutGoogleDrive();
    expect(firebaseAuth.getAuth).not.toHaveBeenCalled();
    drive.rememberDriveConnection({ ...user, accessToken: 'grant' });
    await drive.signOutGoogleDrive();
    expect(firebaseAuth.signOut).toHaveBeenCalledTimes(1);
    await expect(drive.returningDriveAccount()).resolves.toBeNull();
  });
});

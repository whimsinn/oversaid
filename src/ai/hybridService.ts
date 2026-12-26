import type { LocalRuntimeStatus } from '../domain/types';
import { CloudRequestError } from './cloudProviders';
import {
  checkLocalRuntimeStatus,
  getBrowserLanguageModel,
  isEmbeddedNonChromeBrowser,
  localAvailability,
  LocalUnavailableError,
} from './localRuntime';
import { checkWebGpuSupport, getConfiguredWebGpuModelId, initWebGpuLocalEngine, supportedWebGpuModelId } from './webgpuLocal';

/**
 * What the app calls to edit on this device and to review in the cloud. The editor, the reader and Firebase are large
 * and most of a visit is writing, so they load after the page is up.
 */
export { checkLocalRuntimeStatus, LocalUnavailableError };
export { LocalCapacityError } from './localRuntime';

const RETRY = 'Check your connection and try again. If it keeps failing, copy your draft and reload the page.';

function editor() {
  return import('./localEdit').catch((cause) => {
    throw new Error('The editor could not load. Your draft and private note stayed on this device. ' + RETRY, { cause });
  });
}

function reviewer() {
  return import('./cloudReview').catch((cause) => {
    throw new CloudRequestError('The review could not start, so nothing was sent. ' + RETRY, 'failed', { cause });
  });
}

/** Fetches both ahead of the first click, so that a check starts at once and still works if the connection drops. */
export function preloadChecks(): void {
  void import('./localEdit').catch(() => {});
  void import('./cloudReview').catch(() => {});
}

export const runLocalPrivateEdit: typeof import('./localEdit').runLocalPrivateEdit = async (params) =>
  (await editor()).runLocalPrivateEdit(params);

export const runApprovedCloudReview: typeof import('./cloudReview').runApprovedCloudReview = async (params) =>
  (await reviewer()).runApprovedCloudReview(params);

/**
 * Triggers or resumes the one-time local model download.
 * Uses Chrome Gemini Nano via Firebase AI Logic when Chrome Built-in AI is present,
 * or loads the cross-browser WebGPU local model (WebLLM) in Safari/Firefox/Edge.
 * MUST be invoked from a direct user click gesture.
 */
export async function downloadLocalModel(
  onProgress: (progress01: number) => void,
  webGpuModelId?: string,
): Promise<LocalRuntimeStatus> {
  const lm = webGpuModelId ? null : getBrowserLanguageModel();
  if (lm && !isEmbeddedNonChromeBrowser(navigator.userAgent)) {
    const avail = await localAvailability(lm);
    if (avail === 'available' || avail === 'readily' || avail === 'downloadable' || avail === 'after-download' || avail === 'downloading') {
      await (await editor()).downloadNano((progressValue) => {
        onProgress(Math.max(0, Math.min(1, progressValue)));
      });
      return checkLocalRuntimeStatus();
    }
  }

  const support = await checkWebGpuSupport();
  if (support) {
    await initWebGpuLocalEngine(onProgress, webGpuModelId ?? supportedWebGpuModelId(getConfiguredWebGpuModelId(), support.shaderF16));
    return checkLocalRuntimeStatus();
  }

  throw new LocalUnavailableError(
    'Neither Chrome Built-in AI nor WebGPU is available in this browser. Cannot download on-device model.',
  );
}

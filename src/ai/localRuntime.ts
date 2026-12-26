import type { LanguageModelCreateCoreOptions, LanguageModelMessage } from 'firebase/ai';
import type { LocalRuntimeStatus } from '../domain/types';
import {
  checkWebGpuSupport,
  getDownloadedWebGpuModelId,
  getLoadedWebGpuModelId,
  getLoadedWebGpuModelLabel,
  supportedWebGpuModelId,
} from './webgpuLocal';

/**
 * Runtime Chrome Prompt API global type (subset verified against Chrome 158 & @firebase/ai@3.1.0).
 */
export interface BrowserLanguageModelSession {
  prompt(input: LanguageModelMessage[], options?: { responseConstraint?: object }): Promise<string>;
  measureContextUsage?(
    input: LanguageModelMessage[],
    options?: { responseConstraint?: object },
  ): Promise<number>;
  measureInputUsage?(
    input: LanguageModelMessage[],
    options?: { responseConstraint?: object },
  ): Promise<number>;
  inputQuota?: number;
  contextWindow?: number;
  inputUsage?: number;
  contextUsage?: number;
  destroy(): void;
}

export interface BrowserLanguageModelStatic {
  availability(options?: LanguageModelCreateCoreOptions): Promise<string>;
  create(options?: LanguageModelCreateCoreOptions & { signal?: AbortSignal; initialPrompts?: LanguageModelMessage[] }): Promise<BrowserLanguageModelSession>;
}

export const LOCAL_EXPECTED_OPTIONS: LanguageModelCreateCoreOptions & { samplingMode: 'most-predictable' } = {
  samplingMode: 'most-predictable',
  expectedInputs: [{ type: 'text', languages: ['en'] }],
  expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

export class LocalCapacityError extends Error {
  constructor(estimatedInputTokens?: number, tokenCeiling?: number) {
    super(
      (estimatedInputTokens === undefined ? 'This request is too long for the local model.' :
        `This request needs about ${estimatedInputTokens} input tokens. The available input budget is ${tokenCeiling}.`) +
      ' Shorten the draft, private note, or selected excerpts and try again.',
    );
    this.name = 'LocalCapacityError';
  }
}

export class LocalUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LocalUnavailableError';
  }
}

export function getBrowserLanguageModel(): BrowserLanguageModelStatic | null {
  if (typeof window === 'undefined') return null;
  const candidate = (window as unknown as { LanguageModel?: BrowserLanguageModelStatic }).LanguageModel;
  if (
    candidate &&
    typeof candidate.availability === 'function' &&
    typeof candidate.create === 'function'
  ) {
    return candidate;
  }
  return null;
}

export function parseChromeVersion(ua: string): string | null {
  const match = ua.match(/Chrome\/([\d.]+)/);
  return match && match[1] ? match[1] : null;
}

export function isEmbeddedNonChromeBrowser(ua: string): boolean {
  return /\bElectron\//i.test(ua);
}

export async function localAvailability(lm: BrowserLanguageModelStatic): Promise<string> {
  let timer: number | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new LocalUnavailableError('Chrome is still checking its on-device model. Use Check again in a moment.')), 25_000);
    });
    return String(await Promise.race([lm.availability(LOCAL_EXPECTED_OPTIONS), timeout])).toLowerCase();
  } finally {
    window.clearTimeout(timer);
  }
}

async function checkWebGpuFallbackStatus(ua: string, chromeVersion: string | null): Promise<LocalRuntimeStatus | null> {
  const support = await checkWebGpuSupport();
  if (support) {
    const downloaded = await getDownloadedWebGpuModelId();
    const downloadedModelId = downloaded && supportedWebGpuModelId(downloaded, support.shaderF16) === downloaded ? downloaded : undefined;
    return {
      availability: 'downloadable',
      downloadProgress: 0,
      detail: downloadedModelId
        ? 'This browser already holds a local model. Load it to edit on this device.'
        : 'Choose a WebGPU model to download and run on this device. Its weights are cached in this browser.',
      browserUserAgent: ua,
      chromeVersion,
      engine: 'webgpu',
      shaderF16: support.shaderF16,
      downloadedModelId,
    };
  }
  return null;
}

/**
 * Checks local Gemini Nano readiness BEFORE inviting personal content.
 * Falls back to on-device WebGPU (WebLLM) in Safari, Firefox, Edge, or Chrome without Built-in AI.
 * Never triggers a download automatically; downloads require an explicit user click.
 */
export async function checkLocalRuntimeStatus(): Promise<LocalRuntimeStatus> {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const chromeVersion = parseChromeVersion(ua);
  const noEngine = { downloadProgress: null, browserUserAgent: ua, chromeVersion, engine: null, modelLabel: null };
  const nano = { browserUserAgent: ua, chromeVersion, engine: 'chrome_nano' as const, modelLabel: 'Gemini Nano' };
  const modelId = getLoadedWebGpuModelId();
  if (modelId) {
    const modelLabel = getLoadedWebGpuModelLabel();
    return {
      availability: 'available',
      downloadProgress: 1,
      detail: `${modelLabel} is ready. Private editing stays on this device.`,
      browserUserAgent: ua,
      chromeVersion,
      engine: 'webgpu',
      modelLabel,
      modelId,
      shaderF16: (await checkWebGpuSupport())?.shaderF16,
    };
  }
  const lm = getBrowserLanguageModel();

  if (!lm || isEmbeddedNonChromeBrowser(ua)) {
    const webgpu = await checkWebGpuFallbackStatus(ua, chromeVersion);
    if (webgpu) return webgpu;
    return {
      ...noEngine,
      availability: 'unsupported',
      detail: isEmbeddedNonChromeBrowser(ua)
        ? 'Embedded Electron/Chromium preview does not include Google Chrome’s Gemini Nano binary. Open this URL in desktop Google Chrome (or a WebGPU browser) for live on-device inference.'
        : 'On-device editing requires desktop Google Chrome with Built-in AI or a WebGPU-capable browser. Manual editing and explicit cloud review remain available.',
    };
  }

  try {
    const rawAvailability = await localAvailability(lm);

    if (rawAvailability === 'available' || rawAvailability === 'readily') {
      // Do NOT allocate an on-device session on page load; `availability()` already confirms
      // local readiness without spinning up GPU/CPU model weights or risking startup contention.
      return {
        ...nano,
        availability: 'available',
        downloadProgress: 1,
        detail: 'On-device Gemini Nano is ready. Private editing stays strictly on this device.',
      };
    }

    if (rawAvailability === 'downloadable' || rawAvailability === 'after-download') {
      return {
        ...nano,
        availability: 'downloadable',
        downloadProgress: 0,
        detail:
          'Gemini Nano is supported on this device but not yet downloaded. Click "Download local model" to start the one-time Chrome on-device download before preparing locally.',
      };
    }

    if (rawAvailability === 'downloading') {
      return {
        ...nano,
        availability: 'downloading',
        downloadProgress: null,
        detail: 'Chrome is currently downloading the on-device Gemini Nano model.',
      };
    }

    const webgpu = await checkWebGpuFallbackStatus(ua, chromeVersion);
    if (webgpu) return webgpu;

    return {
      ...noEngine,
      availability: 'unavailable',
      detail:
        'On-device Gemini Nano is unavailable on this hardware or browser profile (requires supported desktop Chrome, adequate free disk space, and compatible GPU/CPU). Manual editing and explicit cloud review remain available.',
    };
  } catch (err) {
    const webgpu = await checkWebGpuFallbackStatus(ua, chromeVersion);
    if (webgpu) return webgpu;
    return {
      ...noEngine,
      availability: 'unavailable',
      detail: `Could not verify local model readiness: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

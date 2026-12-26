import { CLOUD_MODEL_LABEL, LIMITS, PINNED_CLOUD_MODEL } from './types';

export type ProviderId = 'openai' | 'anthropic' | 'gemini' | 'openrouter' | 'xai' | 'mistral' | 'deepseek' | 'groq';

export interface CloudModel {
  id: string;
  label?: string;
  /** How many tokens the model reads at once, where the provider says. */
  context?: number;
}

/** Who reads an approved review: the model included with Oversaid, or one the writer pays for with their own key. */
export interface CloudReader {
  /** null for the included model. */
  provider: ProviderId | null;
  /** Who receives the text, as named on every button and message about a send. */
  name: string;
  model: string;
  modelLabel: string;
  /** Largest archive this reader takes, in characters. */
  maxChars: number;
}

export const INCLUDED_READER: CloudReader = {
  provider: null, name: 'Gemini', model: PINNED_CLOUD_MODEL, modelLabel: CLOUD_MODEL_LABEL, maxChars: LIMITS.MAX_SEND_ARCHIVE_CHARS,
};

/** Reviews with the included model before the writer needs their own key. */
export const FREE_RUN_LIMIT = 2;

/** Three characters a token is on the safe side for posts. A quarter of the window stays free for the answer. */
export function maxCharsFor(contextTokens?: number): number {
  if (!contextTokens) return LIMITS.MAX_SEND_ARCHIVE_CHARS;
  return Math.max(8_000, Math.min(LIMITS.MAX_SEND_ARCHIVE_CHARS, Math.floor((contextTokens * 0.75 - 8_000) * 3)));
}

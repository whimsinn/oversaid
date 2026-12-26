export const LIMITS = {
  MAX_DRAFT_CHARS: 6000,
  MAX_PRIVATE_CONTEXT_CHARS: 4000,
  /**
   * Maximum earlier posts in one outbound cloud review. Reviews send the whole archive by default
   * (writers exclude posts rather than pick them), so this matches the library cap.
   */
  MAX_EXCERPTS: 5000,
  /**
   * Estimated reader-packet characters for earlier posts in one cloud review, counting each post's
   * numbered-sentence JSON framing (roughly 200K tokens). Fits ~800 posts of 500 characters or
   * ~1,300 posts of 280. Larger archives send their most relevant posts up to this size.
   */
  MAX_SEND_ARCHIVE_CHARS: 640_000,
  /** Most relevant earlier posts tagged with an on-device reason and listed first in the send preview. */
  DEFAULT_RETRIEVED_EXCERPTS: 18,
  /** Maximum earlier posts stored locally / synced per alias in Google Drive appDataFolder. */
  MAX_LIBRARY_EXCERPTS: 5000,
  MAX_EXCERPT_CHARS: 2500,
  /** A date field accepts any wording, such as "spring 2024". */
  MAX_DATE_CHARS: 40,
  /** Maximum monitored review topics in one check (covers all REVIEW_TOPICS). */
  MAX_CLOUD_FINDINGS: 10,
  /** Maximum elevated topics returned when no specific reviewTopics were requested. */
  MAX_UNFOCUSED_FINDINGS: 3,
  MAX_ATOMIC_EDITS: 16,
} as const;

export const PINNED_CLOUD_MODEL = 'gemini-helium';
export const CLOUD_MODEL_LABEL = 'Gemini Helium';
export const PINNED_FIREBASE_SDK_VERSION = '13.4.0';

export type CloudBillingTier = 'free' | 'paid';

/** Finding a clue across many earlier posts takes harder thinking. */
export function cloudThinkingForPostCount(earlierPosts: number): 'medium' | 'high' {
  return earlierPosts > 10 ? 'high' : 'medium';
}

export const REVIEW_TOPICS = [
  'employer',
  'role_schedule',
  'location',
  'school',
  'relationships',
  'health',
  'identity',
  'finances_legal',
  'community_affiliation',
  'favorite_color',
] as const;
export type ReviewTopic = typeof REVIEW_TOPICS[number];
export const TOPIC_LABELS: Record<ReviewTopic, string> = {
  employer: 'Employer',
  role_schedule: 'Role or schedule',
  location: 'Location',
  school: 'School',
  relationships: 'Personal relationships',
  health: 'Health',
  identity: 'Personal identity',
  finances_legal: 'Finances or legal',
  community_affiliation: 'Group or affiliation',
  favorite_color: 'Favorite color',
};

export type LocalAvailabilityState =
  | 'checking'
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unsupported';

export type LocalEngineKind = 'chrome_nano' | 'webgpu';

export interface LocalRuntimeStatus {
  availability: LocalAvailabilityState;
  downloadProgress: number | null; // 0..1 when downloading
  detail: string;
  browserUserAgent: string;
  chromeVersion: string | null;
  engine?: LocalEngineKind | null;
  modelLabel?: string | null;
  modelId?: string | null;
  /** WebGPU only: false when this graphics device cannot run the q4f16 models. */
  shaderF16?: boolean;
  /** WebGPU only: the model whose files this browser already holds. */
  downloadedModelId?: string;
}

export interface CloudRuntimeStatus {
  configured: boolean;
  billingTier?: CloudBillingTier;
  detail: string;
}

export interface Excerpt {
  readonly id: string;
  /** Opaque application-generated reference (e.g. "E1"). Never derived from label or account info. */
  readonly sourceId: string;
  /** Local-only label for the writer. Excluded from all cloud payloads. */
  readonly localLabel: string;
  readonly text: string;
  /** Optional supplied publication date (not asserted incident date). Sent only when non-empty. */
  readonly suppliedDate: string;
  readonly selected: boolean;
}

export interface ExactPin {
  readonly id: string;
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

/** Outbound allow-listed excerpt shape. Contains NO local labels, account names, or URLs. */
export interface CloudOutboundExcerpt {
  readonly sourceId: string;
  readonly text: string;
  readonly suppliedDate?: string;
}

/** Strict allow-listed outbound personal-content payload sent to Cloud Gemini. */
export interface CloudOutboundPayload {
  readonly reviewTopics?: readonly ReviewTopic[];
  readonly candidateText: string;
  readonly excerpts: readonly CloudOutboundExcerpt[];
}

export interface PublicSnapshot {
  readonly reviewTopics?: readonly ReviewTopic[];
  readonly snapshotId: string;
  readonly candidateVersion: number;
  readonly candidateText: string;
  readonly excerpts: readonly CloudOutboundExcerpt[];
}

export interface ProvenanceCitation {
  /** Either "CANDIDATE" or an excerpt sourceId (e.g. "E1"). */
  readonly sourceId: string;
  readonly exactQuote: string;
}

export interface ValidatedCitation extends ProvenanceCitation {
  readonly verified: true;
  readonly matchStart: number;
  readonly matchEnd: number;
}

export type AttributeLevel = 'elevated' | 'already_public' | 'low';

export interface AttributeRating {
  readonly topic: ReviewTopic;
  readonly level: AttributeLevel;
  /** Verified verbatim excerpt citations when level === 'already_public'. */
  readonly citations?: readonly ValidatedCitation[];
}

export interface ReaderFinding {
  readonly id: string;
  readonly topic: ReviewTopic;
  readonly citations: readonly ValidatedCitation[];
  /** Optional short, non-identifying abstraction target from the cloud reader (validated locally). */
  readonly broadenTo?: string;
}

export type ReviewStatus = 'idle' | 'running' | 'completed' | 'failed';

export type InferenceSourceLabel = 'ON_DEVICE' | 'IN_CLOUD';

export interface CloudReviewResult {
  /** How much of the archive this review could take. Never sent. */
  readonly maxChars?: number;
  readonly reviewId: string;
  readonly requestId: string;
  readonly sessionGeneration: number;
  readonly snapshot: PublicSnapshot;
  readonly inferenceSource: InferenceSourceLabel;
  readonly requestedModel: string;
  readonly observedModel: string;
  readonly attributes?: readonly AttributeRating[];
  readonly findings: readonly ReaderFinding[];
  readonly completedAt: string;
}

export function summarizeReviewRatings(review: CloudReviewResult) {
  const ratings = review.attributes ?? review.findings.map(f => ({ topic: f.topic, level: 'elevated' as const }));
  return ratings.map(({ topic, level }) => ({ topic, level }));
}

export type EditOutcome =
  | 'proposed_change'
  | 'no_change'
  | 'retained_with_limit'
  | 'unresolved_conflict';

export type AtomicEditCategory =
  | 'remove_clue'
  | 'restore_distinction'
  | 'soften_specificity'
  | 'preserve_uncertainty';

export interface RawAtomicEdit {
  readonly id?: string;
  readonly originalText: string;
  readonly replacementText: string;
  readonly rationale: string;
  readonly category: AtomicEditCategory;
}

export interface ValidatedAtomicEdit {
  readonly id: string;
  readonly originalText: string;
  readonly replacementText: string;
  readonly rationale: string;
  readonly category: AtomicEditCategory;
  readonly start: number;
  readonly end: number;
  readonly accepted: boolean;
  readonly editedByUser?: boolean;
  /** Preserves the on-device editor's original suggestion so the writer can Reset after manual edits. */
  readonly suggestedReplacementText?: string;
}

export interface RejectedEditNotice {
  readonly originalText: string;
  readonly replacementText: string;
  readonly reason: string;
}

export interface DisclosureSummary {
  readonly removed: readonly string[];
  readonly newlyStated: readonly string[];
  readonly stillInferable: readonly string[];
}

export type FindingStance =
  | 'addressed_by_edit'
  | 'deliberately_retained'
  | 'not_located'
  | 'disagree_with_note'
  | 'unresolved_conflict';

export interface FindingAssessment {
  readonly editIds?: readonly string[];
  readonly locatedCitations?: readonly ValidatedCitation[];
  readonly findingId: string;
  readonly stance: FindingStance;
  readonly note: string;
}

export interface RawLocalProposalOutput {
  readonly outcome: EditOutcome;
  readonly intendedPointReadback: string;
  readonly edits: readonly RawAtomicEdit[];
  readonly summary: DisclosureSummary;
  readonly conflictExplanation: string | null;
  readonly findingAssessments: readonly FindingAssessment[];
}

export type LocalProposalOrigin = 'local_preparation' | 'local_response_to_cloud';

export interface LocalProposal {
  readonly reviewTopics?: readonly ReviewTopic[];
  readonly proposalId: string;
  readonly requestId: string;
  readonly sessionGeneration: number;
  readonly origin: LocalProposalOrigin;
  readonly linkedCloudReviewId: string | null;
  readonly snapshot: PublicSnapshot;
  readonly privateContextRevision: number;
  readonly inferenceSource: 'ON_DEVICE';
  readonly observedModel: string;
  readonly outcome: EditOutcome;
  readonly intendedPointReadback: string;
  readonly edits: readonly ValidatedAtomicEdit[];
  readonly rejectedEdits: readonly RejectedEditNotice[];
  readonly summary: DisclosureSummary;
  readonly conflictExplanation: string | null;
  readonly findingAssessments: readonly FindingAssessment[];
  readonly elapsedMs: number;
}

export type ReceiptStatus = 'dispatched' | 'received' | 'failed' | 'unknown' | 'cancelled';

export interface DiffSegment {
  readonly kind: 'equal' | 'added' | 'removed';
  readonly text: string;
}

export interface SessionReceipt {
  readonly ratings?: readonly Pick<AttributeRating, 'topic' | 'level'>[];
  readonly scope?: string;
  readonly receiptId: string;
  readonly requestId: string;
  readonly dispatchedAt: string;
  readonly status: ReceiptStatus;
  readonly snapshot: PublicSnapshot;
  readonly requestedModel: string;
  readonly errorMessage: string | null;
}

export interface CandidateHistoryEntry {
  readonly version: number;
  readonly text: string;
  /** Pins this version held that the next one lost. Undo gives them back. */
  readonly lostPins?: readonly ExactPin[];
}

export interface ActiveJob {
  readonly rehearsal?: boolean;
  readonly maxChars?: number;
  readonly requestId: string;
  readonly sessionGeneration: number;
  readonly snapshot: PublicSnapshot;
}

export interface WorkspaceState {
  /** Topics the writer approved for this private note. Null means they have not chosen yet, so an empty list is a choice too. */
  readonly reviewTopics: readonly ReviewTopic[] | null;
  readonly sessionGeneration: number;
  readonly exampleTag: { id: string; label: string } | null;

  // Committed candidate state
  readonly candidateVersion: number;
  readonly candidateText: string;
  readonly candidateHistory: readonly CandidateHistoryEntry[];

  // Private context (local only; NEVER included in cloud payload)
  readonly privateContextRevision: number;
  readonly privateNote: string;
  readonly intendedPoint: string;
  readonly explicitKeepOuts: readonly string[];
  readonly pins: readonly ExactPin[];

  // Earlier posts. The included ones are sent for review.
  readonly excerpts: readonly Excerpt[];
  readonly nextExcerptNumber: number;

  // Local preparation / feedback response state
  readonly localStatus: ReviewStatus;
  readonly localError: string | null;
  readonly activeLocalJob: ActiveJob | null;
  readonly pendingProposal: LocalProposal | null;

  // Cloud review state
  readonly cloudStatus: ReviewStatus;
  readonly cloudError: string | null;
  readonly activeCloudJob: ActiveJob | null;
  readonly cloudReview: CloudReviewResult | null;
  readonly previousCloudReview: CloudReviewResult | null;
  readonly lastRetryableCloudSnapshot: PublicSnapshot | null;
  /** The limit that snapshot was fitted to, so a retry of it is judged the same way. */
  readonly lastRetryableMaxChars?: number;

  // Session-only record of outbound dispatches
  readonly receipts: readonly SessionReceipt[];

  // Copy feedback
  readonly lastCopiedAt: string | null;
}

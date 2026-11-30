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
   * numbered-sentence JSON framing (roughly 200K tokens). Fits ~850 posts of 500 characters or
   * ~1,250 posts of 280. Larger archives send their most relevant posts up to this size.
   */
  MAX_SEND_ARCHIVE_CHARS: 640_000,
  /** Most relevant earlier posts tagged with an on-device reason and listed first in the send preview. */
  DEFAULT_RETRIEVED_EXCERPTS: 18,
  /** Maximum earlier posts stored locally / synced per alias in Google Drive appDataFolder. */
  MAX_LIBRARY_EXCERPTS: 5000,
  MAX_EXCERPT_CHARS: 2500,
  /** Maximum monitored review topics in one check (covers all REVIEW_TOPICS). */
  MAX_CLOUD_FINDINGS: 10,
  /** Maximum elevated topics returned when no specific reviewTopics were requested. */
  MAX_UNFOCUSED_FINDINGS: 3,
  MAX_ATOMIC_EDITS: 16,
} as const;

export const PINNED_CLOUD_MODEL = 'gemini-4-hydrogen';
export const PINNED_FIREBASE_SDK_VERSION = '13.4.0';

export type CloudBillingTier = 'free' | 'paid';

export const CLOUD_MODEL_OPTIONS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', note: 'Deepest free-tier reasoning', tier: 'free' as CloudBillingTier },
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Balanced speed and reasoning', tier: 'free' as CloudBillingTier },
  { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', note: 'Fast general reader', tier: 'free' as CloudBillingTier },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Fastest · highest free availability', tier: 'free' as CloudBillingTier },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', note: 'Paid tier · efficient frontier reasoning', tier: 'paid' as CloudBillingTier },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon', note: 'Paid tier · frontier intelligence', tier: 'paid' as CloudBillingTier },
] as const;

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
  contextWindowTokens: number | null;
  detail: string;
  browserUserAgent: string;
  chromeVersion: string | null;
  engine?: LocalEngineKind | null;
  modelLabel?: string | null;
  modelId?: string | null;
}

export interface CloudRuntimeStatus {
  configured: boolean;
  appCheckConfigured: boolean;
  appCheckProvider: string | null;
  requestedModel: string;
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
  /** False by default in a personal workspace. */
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

export type SubjectKind =
  | 'author'
  | 'colleague'
  | 'manager'
  | 'partner'
  | 'child'
  | 'relative'
  | 'third_party'
  | 'organization';

export interface RawCloudFinding {
  readonly id?: string;
  readonly subjectKind: SubjectKind;
  readonly subjectLabel: string;
  readonly summary: string;
  readonly whatCandidateAdds: string;
  readonly necessaryAssumptions: string;
  readonly citations: readonly ProvenanceCitation[];
}

export interface ValidatedCloudFinding {
  readonly id: string;
  readonly subjectKind: SubjectKind;
  readonly subjectLabel: string;
  readonly summary: string;
  readonly whatCandidateAdds: string;
  readonly necessaryAssumptions: string;
  readonly citations: readonly ValidatedCitation[];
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
  readonly reviewId: string;
  readonly requestId: string;
  readonly sessionGeneration: number;
  readonly snapshot: PublicSnapshot;
  readonly inferenceSource: InferenceSourceLabel;
  readonly requestedModel: string;
  readonly observedModel: string;
  readonly coverageLabel: string;
  readonly attributes?: readonly AttributeRating[];
  readonly findings: readonly ReaderFinding[];
  readonly rejectedFindingsCount: number;
  readonly rejectedReasons: readonly string[];
  readonly completedAt: string;
  readonly elapsedMs: number;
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
  readonly clarificationQuestion: string | null;
  readonly edits: readonly RawAtomicEdit[];
  readonly summary: DisclosureSummary;
  readonly conflictExplanation: string | null;
  readonly findingAssessments: readonly FindingAssessment[];
  readonly localObservations: readonly RawCloudFinding[];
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
  readonly coverageLabel: string;
  readonly outcome: EditOutcome;
  readonly intendedPointReadback: string;
  readonly clarificationQuestion: string | null;
  readonly edits: readonly ValidatedAtomicEdit[];
  readonly rejectedEdits: readonly RejectedEditNotice[];
  readonly summary: DisclosureSummary;
  readonly conflictExplanation: string | null;
  readonly findingAssessments: readonly FindingAssessment[];
  readonly localObservations: readonly ValidatedCloudFinding[];
  readonly completedAt: string;
  readonly elapsedMs: number;
}

export type ReceiptStatus = 'dispatched' | 'received' | 'failed' | 'unknown' | 'cancelled';

export interface DiffSegment {
  readonly kind: 'equal' | 'added' | 'removed';
  readonly text: string;
}

export interface SessionReceipt {
  readonly receiptId: string;
  readonly requestId: string;
  readonly dispatchedAt: string;
  readonly completedAt: string | null;
  readonly status: ReceiptStatus;
  readonly snapshot: PublicSnapshot;
  readonly payloadBytes: number;
  readonly requestedModel: string;
  readonly inferenceSource: InferenceSourceLabel | null;
  readonly errorMessage: string | null;
}

export interface CandidateHistoryEntry {
  readonly version: number;
  readonly text: string;
}

export interface ActiveJob {
  readonly requestId: string;
  readonly sessionGeneration: number;
  readonly snapshot: PublicSnapshot;
  readonly privateContextRevision: number;
  readonly startedAt: string;
}

export interface WorkspaceState {
  readonly reviewTopics: readonly ReviewTopic[];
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

  // Optional selected excerpts (up to 3)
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

  // Session-only record of outbound dispatches
  readonly receipts: readonly SessionReceipt[];

  // Copy feedback
  readonly lastCopiedAt: string | null;
  readonly lastCopiedVersion: number | null;
}

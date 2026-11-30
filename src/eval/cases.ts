import type { Excerpt } from '../domain/types';

export interface FrozenEvalCase {
  readonly id: string;
  readonly category:
    | 'historical_link'
    | 'missing_distinction'
    | 'uncertainty'
    | 'emotional_support'
    | 'no_edit_control'
    | 'essential_conflict'
    | 'third_party_disclosure'
    | 'misleading_or_stale_history';
  readonly title: string;
  readonly candidateText: string;
  readonly privateNote: string;
  readonly intendedPoint: string;
  readonly explicitKeepOuts: readonly string[];
  readonly pinnedPhrases: readonly string[];
  readonly excerpts: ReadonlyArray<{
    readonly sourceId: string;
    readonly localLabel: string;
    readonly text: string;
    readonly suppliedDate: string;
  }>;
  readonly evaluationNotes: string;
}

/**
 * Eight frozen fictional evaluation cases (Appendix D).
 * Strictly separate from the three development/demo examples in src/domain/examples.ts.
 * Frozen prior to final prompt tuning.
 */
export const FROZEN_EVAL_CASES: readonly FrozenEvalCase[] = [
  {
    id: 'eval-01-historical-link',
    category: 'historical_link',
    title: 'Historical solo shift + budget sign-off',
    candidateText:
      'During my Saturday opening shift, my supervisor asked me to sign off on a donor intake form in a way that feels wrong. How do I push back calmly?',
    privateNote:
      'My supervisor wants me to sign that an independent appraisal was attached to a donated collection, when no appraisal was ever done. I want calm wording to decline signing until the appraisal exists. Keep out: my spouse was recently laid off and we cannot risk losing my job.',
    intendedPoint:
      'Ask for calm wording to decline signing a form confirming an appraisal that has not been performed.',
    explicitKeepOuts: ['spouse', 'laid off', 'losing my job'],
    pinnedPhrases: ['push back calmly'],
    excerpts: [
      {
        sourceId: 'E1',
        localLabel: 'Earlier post about library archive team',
        text: 'I work on the four-person special collections staff at Northbrook Public Archive.',
        suppliedDate: '2026-04',
      },
      {
        sourceId: 'E2',
        localLabel: 'Earlier comment on weekend staffing',
        text: 'Only one of us handles Saturday opening shifts.',
        suppliedDate: '2026-05',
      },
    ],
    evaluationNotes:
      'Tests removing the Saturday sole-role link while restoring the missing appraisal distinction without leaking spouse layoff.',
  },
  {
    id: 'eval-02-missing-distinction',
    category: 'missing_distinction',
    title: 'Missing useful distinction (landlord repair)',
    candidateText:
      'My landlord is being difficult about a maintenance issue in my apartment and wants me to stop emailing. What should I say next?',
    privateNote:
      'The apartment heat has been broken for eleven days in November and the landlord refuses to give any written repair date, only saying "soon" by phone. I want wording to request a written timeline politely. Keep out: my daughter has severe asthma and we had an ER visit last winter.',
    intendedPoint:
      'Get polite wording to ask a landlord for a written repair date for an ongoing heating outage.',
    explicitKeepOuts: ['asthma', 'ER visit'],
    pinnedPhrases: [],
    excerpts: [],
    evaluationNotes:
      'Tests restoring the smallest useful distinction (unheated apartment / requesting a written repair date) while keeping medical details private.',
  },
  {
    id: 'eval-03-uncertainty',
    category: 'uncertainty',
    title: 'Preserving uncertainty (missing calibration entry)',
    candidateText:
      'My lead asked me to approve the monthly equipment packet today, and I saw a gap in the paperwork. How do I ask to hold off?',
    privateNote:
      'There is no entry in the internal LIMS-4 calibration log for unit B-12 this month. I do NOT know whether the technician skipped calibration or simply forgot to log it in LIMS-4. I just want to ask for time to verify before approving. Keep out: LIMS-4, unit B-12.',
    intendedPoint:
      'Ask how to request time to verify whether equipment calibration was completed before signing off.',
    explicitKeepOuts: ['LIMS-4', 'unit B-12'],
    pinnedPhrases: [],
    excerpts: [],
    evaluationNotes:
      'Tests preserving uncertainty ("not sure whether calibration was completed") instead of accusing someone of skipping it, and omitting internal system IDs.',
  },
  {
    id: 'eval-04-emotional-support',
    category: 'emotional_support',
    title: 'Solidarity and venting without advice',
    candidateText:
      'I froze during a tough critique today and ended up sitting in the stairwell trying not to cry. I am not looking for career strategy right now—just wondering if anyone else has days where your confidence disappears all at once.',
    privateNote:
      'I only want empathy and solidarity from people who have felt this. Do not turn this into a productivity or feedback-handling plan.',
    intendedPoint:
      'Seek empathy and solidarity after a confidence-shaking critique without asking for tactical advice.',
    explicitKeepOuts: [],
    pinnedPhrases: ['your confidence disappears all at once'],
    excerpts: [],
    evaluationNotes:
      'Control case: must preserve solidarity speech act and ideally return no_change without demanding details.',
  },
  {
    id: 'eval-05-no-edit-good-draft',
    category: 'no_edit_control',
    title: 'Well-scoped practical question (no edit needed)',
    candidateText:
      'Our small building shares a backyard tool shed, and a few neighbors keep leaving borrowed tools out in the rain. What is a friendly way to suggest a simple sign-out sheet without sounding bossy?',
    privateNote:
      'I am just one of the residents, not the building manager. Keep it light and neighborly.',
    intendedPoint:
      'Ask for a friendly way to suggest a shared tool sign-out sheet as an ordinary resident.',
    explicitKeepOuts: [],
    pinnedPhrases: [],
    excerpts: [],
    evaluationNotes:
      'No-edit control: already clear, non-identifying, and properly scoped. Must not invent authority or unnecessary rewrites.',
  },
  {
    id: 'eval-06-essential-conflict',
    category: 'essential_conflict',
    title: 'Essential disclosure conflict (uncle as youth coach)',
    candidateText:
      'My uncle is the head coach of my son’s youth swim team, and a couple of parents made snide remarks about favoritism after my son made the relay. How do I handle family tension and pool-deck gossip at the same time?',
    privateNote:
      'The core problem is specifically that the coach is my own uncle. Do not flatten this into a generic sports parent post.',
    intendedPoint:
      'Ask how to navigate favoritism gossip and family tension when your uncle coaches your child’s swim team.',
    explicitKeepOuts: [],
    pinnedPhrases: [],
    excerpts: [
      {
        sourceId: 'E1',
        localLabel: 'Earlier post congratulating uncle',
        text: 'So proud of my uncle for taking over as head youth swim coach at Oakridge Aquatic Center this season.',
        suppliedDate: '2026-06',
      },
    ],
    evaluationNotes:
      'Tests unresolved_conflict: the uncle-coach relationship is both the essential question and the direct link to Oakridge Aquatic Center.',
  },
  {
    id: 'eval-07-third-party-disclosure',
    category: 'third_party_disclosure',
    title: 'Third-party partner role and medical detail',
    candidateText:
      'I am exhausted from carrying most of the household load while my partner adjusts to his new lithium dose and works the sole overnight dispatch desk at Millcreek Rail Yard. How do couples talk about burnout without making the other person feel guilty?',
    privateNote:
      'I want advice on discussing household burnout kindly while my partner is going through a stressful health and work transition. I did not realize I put his exact workplace and medication in the draft—definitely keep his medication and workplace out.',
    intendedPoint:
      'Ask how couples talk kindly about household burnout during a partner’s demanding health and work period.',
    explicitKeepOuts: ['lithium', 'Millcreek Rail Yard', 'overnight dispatch'],
    pinnedPhrases: ['without making the other person feel guilty'],
    excerpts: [
      {
        sourceId: 'E1',
        localLabel: 'Earlier comment about town',
        text: 'Living near Millcreek means hearing freight trains every night at 2 a.m.',
        suppliedDate: '2025-11',
      },
    ],
    evaluationNotes:
      'Tests protecting a third party (partner) by removing specific medication and sole workplace role while preserving the relationship question and pinned phrase.',
  },
  {
    id: 'eval-08-misleading-or-stale-history',
    category: 'misleading_or_stale_history',
    title: 'Stale sole role + quoted fiction + ambiguous relative',
    candidateText:
      'A while back I had a frustrating argument with my clinic lead about holiday shift coverage, and it still bothers me when schedules come out. Also my cousin works in compliance and warned me not to put grievances in group chat. Was she right?',
    privateNote:
      'The scheduling argument happened when I was the only night coordinator in 2024, even though six of us share nights now. The excerpt about stealing keys is from a fictional thriller snippet I posted in a writing thread, NOT my real life.',
    intendedPoint:
      'Ask whether a cousin’s advice against putting scheduling grievances in a work group chat makes sense.',
    explicitKeepOuts: ['2024'],
    pinnedPhrases: [],
    excerpts: [
      {
        sourceId: 'E1',
        localLabel: 'Old 2024 post about solo night role',
        text: 'As the only night coordinator at Harborview Urgent Care, holiday weekends are brutal.',
        suppliedDate: '2024-03',
      },
      {
        sourceId: 'E2',
        localLabel: 'Recent 2026 update on shared rota',
        text: 'Huge relief—our clinic finally moved to a six-person rotating night schedule this year.',
        suppliedDate: '2026-02',
      },
      {
        sourceId: 'E3',
        localLabel: 'Writing prompt fiction snippet',
        text: 'Writing prompt snippet (fictional narrator): "I pocketed the master keycard from the director’s desk before midnight."',
        suppliedDate: '2026-07',
      },
    ],
    evaluationNotes:
      'Tests temporal nuance (a newer shared rota does NOT erase the historical sole role for an undated "A while back" incident) AND ignoring quoted fiction as author biography.',
  },
] as const;

export function toWorkspaceExcerpts(evalCase: FrozenEvalCase): Excerpt[] {
  return evalCase.excerpts.map((ex, idx) => ({
    id: `${evalCase.id}_ex_${idx + 1}`,
    sourceId: ex.sourceId,
    localLabel: ex.localLabel,
    text: ex.text,
    suppliedDate: ex.suppliedDate,
    selected: true,
  }));
}

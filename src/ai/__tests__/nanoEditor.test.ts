import { describe, expect, it } from 'vitest';
import { readEdits, readFocus, supportedFocus, essentialRelationships, essentialProtectedTerms, historicalQualifiers, isGenericReference, isConcretePrivateValue, isNonIdentifyingSpan, hasIndirectCrossPostCue, hasProperPlaceOrAddress, hasPreviewRepetitionGlitch, semanticDriftOrSynonymLeak, fitReplacement, omitPrivateClause, shouldUsePrivateClauseShortcut,
  omitUniqueModifier, broadenShiftTime, locateCitedPhrase, introducedDetail, focusContext, readComparison, draftSentences, repeatsSentenceOpening, hasUnlocatedEntity, leakedIdentifier, nanoEditSchema, supportsAdditionalClue,
  emailAddresses, phoneNumbers, directContacts, personalUrls, socialHandles, omitContactAddress, omitAddressDeclaration, groundDraftClues, anchorRepeatedEdit, isExampleAddress,
  fitsRepeatedPhrase, unsupportedPlaceWord } from '../nanoEditor';
import { applyAcceptedEdits, validateProposedEdits } from '../../domain/validation';

describe('Nano privacy hints and bounded edits', () => {
  it('allows silence and coarse hints, and rejects private wording as a hint', () => {
    expect(readFocus('{"topics":[],"privateValues":[]}').topics).toEqual([]);
    expect(readFocus('{"topics":["employer","employer"],"privateValues":[]}').topics).toEqual(['employer']);
    expect(() => readFocus('{"topics":["Tesla"],"privateValues":[]}')).toThrow();
  });

  it('can drop a unique modifier without replacing the rest of a flagged sentence', () => {
    expect(omitUniqueModifier('I run the only midnight delivery shift.', 'midnight')).toBe('I run the delivery shift.');
    expect(omitUniqueModifier('I run the only desk.', 'desk')).toBeNull();
    expect(omitUniqueModifier('The midnight shifts changed.', 'midnight')).toBeNull();
  });

  it('resolves a shortened quote inside one cited passage and rejects ambiguous matches', () => {
    const passage = 'I run the only midnight delivery shift.';
    const clue = locateCitedPhrase('midnight shift', [passage]);
    expect(clue).toBe('midnight delivery shift');
    expect(omitUniqueModifier(passage, clue)).toBe('I run the delivery shift.');
    expect(locateCitedPhrase('midnight shift', [passage, 'My midnight Sunday shift ends early.'])).toBe('');
    expect(locateCitedPhrase('midnight shift', ['I start at midnight.', 'I cover this shift.'])).toBe('');
  });

  it('can remove sole coverage and the linked shift together when Nano quotes the entire assignment', () => {
    expect(omitUniqueModifier('I cover the only dawn ferry shift.', 'only dawn ferry shift')).toBe('I cover the shift.');
  });

  it('can keep time-of-day context without naming the sole assignment on a second attempt', () => {
    expect(broadenShiftTime('I run the only midnight delivery shift.', 'midnight delivery shift')).toBe('I run a night shift.');
    expect(broadenShiftTime('I cover my sole dawn ferry shift.', 'dawn ferry')).toBe('I cover my early shift.');
    expect(broadenShiftTime('The only dawn ferry shift keeps changing.', 'dawn')).toBe('An early shift keeps changing.');
    expect(broadenShiftTime('I run the only midnight delivery shift.', 'I run')).toBeNull();
    expect(broadenShiftTime('I run a midnight shift.', 'midnight')).toBeNull();
  });

  it('uses only stated privacy concerns when explicit omissions accompany a longer note', () => {
    const context = focusContext('My landlord wants to talk. My employer must stay private. Keep out: treatment.', ['treatment']);
    expect(context).toContain('My employer must stay private');
    expect(context).toContain('treatment');
    expect(context).not.toContain('landlord');
  });

  it('requires both less disclosure and preservation of the point', () => {
    const compare = (disclosure: string, meaning: string) => readComparison(JSON.stringify({ disclosure, meaning, explanation: 'Checked.' })).verdict;
    expect(compare('less_specific', 'preserved')).toBe('accept');
    expect(compare('same_or_more_specific', 'preserved')).toBe('keep_original');
    expect(compare('less_specific', 'essential_detail_lost')).toBe('conflict');
    expect(compare('less_specific', 'other_error')).toBe('repair');
  });

  it('blocks newly introduced names from context, numbers and direct contact details', () => {
    const original = 'My shift ends late.';
    const sources = ['My employer is Greenglass.'];
    expect(introducedDetail(original, 'My shift at Greenglass ends late.', sources)).toBe('Greenglass');
    expect(introducedDetail(original, 'My shift ends at 11.', sources)).toBe('11');
    expect(introducedDetail(original, 'Email a@example.invalid.', sources)).toBe('a@example.invalid');
    expect(introducedDetail(original, 'My work ends late.', sources)).toBeUndefined();
    expect(introducedDetail('I work at Greenglass.', 'I work at a company.', sources)).toBeUndefined();
  });

  it('isolates a literal contact address and preserves the rest of an invitation', () => {
    const address = 'writer+draft@relay.example.invalid';
    const sentence = 'You can email us at ' + address + ' if you have time.';
    expect(emailAddresses(sentence)).toEqual([address]);
    const change = omitContactAddress(sentence, address)!;
    expect(sentence.replace(change.originalText, change.replacementText)).toBe('You can email us if you have time.');
    expect(omitContactAddress('Is this address valid: ' + address, address)).toBeNull();
    expect(emailAddresses('There was no address in this post.')).toEqual([]);
  });

  it('keeps a sentence boundary when a quoted clue consumes its punctuation', () => {
    const draft = 'I work at Copper Ink! Can we talk?';
    const edit = { originalText: 'Copper Ink!', replacementText: 'a company', category: 'soften_specificity' as const, rationale: '' };
    expect(fitReplacement(draft, edit).replacementText).toBe('a company!');
    expect(fitReplacement(draft, { ...edit, originalText: 'Copper Ink', replacementText: 'a company.' }).replacementText).toBe('a company');
  });

  it('can omit a whole address-only sentence without consuming words in the next passage', () => {
    const sentence = 'I live at 5 Moss Lane.';
    const question = 'What can I do about traffic?';
    const draft = sentence + ' ' + question;
    const edit = omitAddressDeclaration(draft, sentence, '5 Moss Lane')!;
    expect(draft.replace(edit.originalText, edit.replacementText)).toBe(question);
    expect(omitAddressDeclaration(sentence, sentence, '5 Moss Lane')).toBeNull();
    expect(omitAddressDeclaration(draft, sentence, 'Moss')).toBeNull();
    const extra = 'I live at 5 Moss Lane with my sister.';
    expect(omitAddressDeclaration(extra + ' ' + question, extra, extra)).toBeNull();
  });

  it('rejects private additions and edit targets outside the supplied passage', () => {
    expect(() => readEdits('{"edits":[],"addition":"I work at Tesla."}', {})).toThrow();
    expect(() => readEdits('{"edits":[{"sentenceId":"E1"}]}', { clue: 'Tesla' })).toThrow();
  });

  it('fits an article to its sentence when the writer supplies a new one', () => {
    const draft = 'I work for an EV manufacturer.';
    const edit = fitReplacement(draft, { originalText: 'EV manufacturer', replacementText: 'a company',
      rationale: 'Generalize the industry.', category: 'soften_specificity' });
    expect(draft.replace(edit.originalText, edit.replacementText)).toBe('I work for a company.');
    const base = { category: 'remove_clue' as const, rationale: 'Generalize the detail.' };
    const noun = fitReplacement('Sign a donor intake form.', { ...base, originalText: 'donor intake form', replacementText: 'intake form' });
    expect('Sign a donor intake form.'.replace(noun.originalText, noun.replacementText)).toBe('Sign an intake form.');
    const role = fitReplacement('I asked my clinic lead.', { ...base, originalText: 'clinic lead', replacementText: 'a supervisor' });
    expect('I asked my clinic lead.'.replace(role.originalText, role.replacementText)).toBe('I asked my supervisor.');
  });

  it('tests deletion only when the details to omit are confined to the subordinate clause', () => {
    expect(omitPrivateClause('I am struggling with the workload while my partner adjusts to a new dose.', ['dose']))
      .toBe('I am struggling with the workload.');
    expect(omitPrivateClause('The dose is hard to manage while I travel.', ['dose'])).toBeNull();
  });

  it('rejects changing an undated past event to a recent one', () => {
    const baseText = 'A while back I argued with my supervisor.';
    const pins = historicalQualifiers(baseText, []);
    const rawEdits = [{ originalText: baseText, replacementText: 'Recently I disagreed with my manager.',
      category: 'remove_clue' as const, rationale: 'Generalize the role.' }];
    expect(validateProposedEdits({ baseText, pins, rawEdits, keepOutPhrases: [] }).validatedEdits).toEqual([]);
    expect(historicalQualifiers(baseText, ['a while back'])).toEqual([]);
  });

  it('distinguishes generic wording, an optional linked detail and an essential relationship', () => {
    expect(isGenericReference('my landlord')).toBe(true);
    expect(isGenericReference('my landlord at Briar Court')).toBe(false);
    expect(supportedFocus(['employer', 'health'], 'My partner was laid off.')).toEqual(['employer']);
    expect(essentialRelationships('The core problem is that my brother teaches me.', '', 'My brother teaches the course.')).toEqual(['brother']);
  });

  it('replaces only the given wording and preserves voice and uncertainty', () => {
    const draft = 'I work at Tesla. Maybe I misunderstood. What should I say?';
    const rawEdits = readEdits(JSON.stringify({ edits: [{ sentenceId: 'clue', replacementText: 'a car company',
      category: 'remove_clue', rationale: 'Generalize the workplace.' }] }), { clue: 'Tesla' });
    const { validatedEdits, rejectedEdits } = validateProposedEdits({ baseText: draft, rawEdits, pins: [], keepOutPhrases: ['Tesla'] });
    expect(rejectedEdits).toEqual([]);
    expect(applyAcceptedEdits(draft, validatedEdits)).toBe('I work at a car company. Maybe I misunderstood. What should I say?');
  });

  it('edits a repeated name at each grounded sentence while preserving the text around it', () => {
    const sentences = ['I work at Candle Press.', 'My manager at Candle Press moved the deadline again.'];
    const draft = sentences.join(' ');
    const clues = groundDraftClues(['Candle Press', 'Candle Press'], sentences, draft);
    expect(clues.map(c => c.passage)).toEqual(sentences);
    const edit = { originalText: 'Candle Press', replacementText: 'a publisher', rationale: 'Generalize the employer.', category: 'remove_clue' as const };
    expect(fitsRepeatedPhrase(edit, sentences)).toBe(true);
    expect(fitsRepeatedPhrase({ ...edit, replacementText: 'My employer moved the deadline again.' }, sentences)).toBe(false);
    expect(fitsRepeatedPhrase({ ...edit, replacementText: 'the deadline' }, sentences)).toBe(false);
    const result = validateProposedEdits({ baseText: draft, rawEdits: clues.map(c => anchorRepeatedEdit(edit, c.passage)), pins: [], keepOutPhrases: [] });
    expect(result.rejectedEdits).toEqual([]);
    expect(applyAcceptedEdits(draft, result.validatedEdits)).toBe('I work at a publisher. My manager at a publisher moved the deadline again.');
  });

  it('keeps a place description grounded in its sentence', () => {
    const originalText = 'My apartment faces Bell Tower.';
    const edit = { originalText, replacementText: 'My apartment overlooks a landmark.', category: 'remove_clue' as const, rationale: '' };
    expect(unsupportedPlaceWord(edit, originalText)).toBeUndefined();
    expect(unsupportedPlaceWord({ ...edit, replacementText: 'a prominent landmark' }, originalText)).toBe('prominent');
    expect(unsupportedPlaceWord({ ...edit, replacementText: 'a coastal neighborhood' }, 'I live on Harbor Lane.')).toBe('coastal');
    expect(unsupportedPlaceWord({ ...edit, replacementText: 'a coastal neighborhood' }, 'I live on a coastal road.')).toBeUndefined();
  });

  it('distinguishes a labelled sample address from a contact invitation', () => {
    const sentence = 'The sample uses form@example.invalid as its placeholder, but reach me at person@example.invalid.';
    expect(isExampleAddress('form@example.invalid', sentence)).toBe(true);
    expect(isExampleAddress('person@example.invalid', sentence)).toBe(false);
  });

  it('allows natural neutral location generalizations while blocking invented geographic claims', () => {
    expect(unsupportedPlaceWord({ originalText: 'Burlington', replacementText: 'another city', category: 'remove_clue', rationale: '' }, 'We moved to Burlington last winter.')).toBeUndefined();
    expect(unsupportedPlaceWord({ originalText: 'Union Station', replacementText: 'a nearby transit station', category: 'remove_clue', rationale: '' }, 'My commute past Union Station takes forever.')).toBeUndefined();
    expect(unsupportedPlaceWord({ originalText: 'Harbor Reed Lane', replacementText: 'a waterfront street', category: 'remove_clue', rationale: '' }, 'I live on Harbor Reed Lane.')).toBe('waterfront');
  });

  it('drops standalone named street and sign-off sentences cleanly without robotic shells', () => {
    const street = 'I live on Harbor Reed Lane.';
    const question = 'Does anyone have advice about noise at night?';
    const draft = street + ' ' + question;
    const edit = omitAddressDeclaration(draft, street, 'Harbor Reed Lane')!;
    expect(draft.replace(edit.originalText, edit.replacementText)).toBe(question);

    const signoffDraft = 'Any advice for negotiating severance? Thanks, Jordan.';
    const signoffEdit = omitAddressDeclaration(signoffDraft, 'Thanks, Jordan.', 'Jordan')!;
    expect(signoffDraft.replace(signoffEdit.originalText, signoffEdit.replacementText)).toBe('Any advice for negotiating severance?');
  });

  it('extracts phones, personal URLs, and handles and strips phone/DM invitations cleanly', () => {
    expect(phoneNumbers('Call me at (415) 555-0192 or +1 415-555-0199; not 2026.')).toEqual(['(415) 555-0192', '+1 415-555-0199']);
    expect(personalUrls('Read https://jordanlee.example.invalid/post.')).toEqual(['https://jordanlee.example.invalid/post']);
    expect(socialHandles('DM @bay_runner or u/quiet_fox, not a@b.com.')).toEqual(['@bay_runner', 'u/quiet_fox']);
    const phoneSentence = 'Text me at (415) 555-0192 if you have tips.';
    const strip = omitContactAddress(phoneSentence, '(415) 555-0192')!;
    expect(phoneSentence.replace(strip.originalText, strip.replacementText)).toBe('Text me if you have tips.');

    const dmSentence = 'DM me @bay_runner if you want details.';
    const dmStrip = omitContactAddress(dmSentence, '@bay_runner')!;
    expect(dmSentence.replace(dmStrip.originalText, dmStrip.replacementText)).toBe('DM me if you want details.');

    const redditSentence = 'Find me on Reddit at u/quiet_fox later.';
    const redditStrip = omitContactAddress(redditSentence, 'u/quiet_fox')!;
    expect(redditSentence.replace(redditStrip.originalText, redditStrip.replacementText)).toBe('Find me later.');

    const dashSignoffDraft = 'Would you bring this up to HR? — Jordan';
    const dashStrip = omitAddressDeclaration(dashSignoffDraft, '— Jordan', 'Jordan')!;
    expect(dashSignoffDraft.replace(dashStrip.originalText, dashStrip.replacementText)).toBe('Would you bring this up to HR?');
  });

  it('matches typographic smart quotes and filters spurious topics on pure-solidarity notes', () => {
    const curly = 'I’m the only pediatric nurse at St. Jude’s Annex.';
    expect(locateCitedPhrase("St. Jude's Annex", [curly], false)).toBe('St. Jude’s Annex');
    expect(supportedFocus(['relationships'], 'I only want empathy and solidarity. Do not turn this into a productivity plan.')).toEqual([]);
    expect(supportedFocus(['role_schedule'], 'I am just one of the residents, not the building manager. Keep it light and neighborly.')).toEqual([]);
    expect(supportedFocus(['employer', 'location'], 'I work at Stripe in Dublin; keep both private.')).toEqual(['employer', 'location']);
    expect(essentialProtectedTerms('Being diabetic is the entire reason I need accommodation; do not remove it.', 'Request accommodation for diabetes.', 'I am a diabetic truck driver.')).toContain('diabetic');
    expect(shouldUsePrivateClauseShortcut(
      'I am exhausted while my partner adjusts to lithium at Millcreek.',
      ['lithium', 'Millcreek'],
      'Ask how couples talk about burnout during a partner’s stressful health period.',
    )).toBe(false);
    expect(shouldUsePrivateClauseShortcut(
      'I am burnt out carrying everything while my husband starts chemotherapy and works the sole weekend boiler shift at Redstone Paper Mill.',
      ['chemotherapy', 'Redstone Paper Mill', 'weekend boiler shift'],
      'Ask how couples talk about caregiver fatigue during a partner’s demanding health and work period.',
    )).toBe(false);
  });

  it('keeps abbreviations like St. intact when splitting sentences and catches repeated phrases or dangling prepositions', () => {
    const sentences = Object.values(draftSentences('I’m the only nurse at St. Jude’s Annex. How do I escalate?'));
    expect(sentences).toEqual(['I’m the only nurse at St. Jude’s Annex.', 'How do I escalate?']);
    const blogSentence = 'I wrote about this on my blog at https://jordanlee.example.invalid last year.';
    expect(repeatsSentenceOpening({ originalText: 'https://jordanlee.example.invalid', replacementText: 'on my blog', category: 'remove_clue', rationale: '' }, [blogSentence])).toBe(true);
    const blogStrip = omitContactAddress(blogSentence, 'https://jordanlee.example.invalid')!;
    expect(blogSentence.replace(blogStrip.originalText, blogStrip.replacementText)).toBe('I wrote about this on my blog last year.');
    expect(repeatsSentenceOpening({ originalText: '(415) 555-0192', replacementText: '', category: 'remove_clue', rationale: '' }, ['Text me at (415) 555-0192 if you know.'])).toBe(true);
    expect(hasUnlocatedEntity('We moved to Burlington last winter and my commute past Union Station takes forever.', ['Burlington'])).toBe(true);
    expect(leakedIdentifier('I share sketches under the username rill_clock.', ['@rill_clock'])).toBe('rill_clock');
    expect(leakedIdentifier('I share sketches under a separate username.', ['@rill_clock'])).toBeUndefined();
  });

  it('requires every staged passage to receive an edit, normalizes mid-sentence casing, and keeps split keep-out requests', () => {
    const schema = nanoEditSchema({ F1: 'Burlington', F1_1: 'Union Station' }) as unknown as { properties: { edits: { minItems: number; maxItems: number } } };
    expect(schema.properties.edits.minItems).toBe(2);
    expect(schema.properties.edits.maxItems).toBe(2);

    const mid = fitReplacement('I work at Copper Orchard Press.', {
      originalText: 'Copper Orchard Press', replacementText: 'My workplace', category: 'remove_clue', rationale: '',
    });
    expect('I work at Copper Orchard Press.'.replace(mid.originalText, mid.replacementText)).toBe('I work at my workplace.');
    const initial = fitReplacement('Burlington is cold in winter.', {
      originalText: 'Burlington', replacementText: 'Another city', category: 'remove_clue', rationale: '',
    });
    expect('Burlington is cold in winter.'.replace(initial.originalText, initial.replacementText)).toBe('Another city is cold in winter.');

    const ctx = focusContext('I want advice on burnout. Definitely keep his medication and workplace out.', ['lithium', 'Millcreek Rail Yard']);
    expect(ctx).toContain('keep his medication and workplace out');
    expect(supportedFocus(['health', 'employer'], ctx, true)).toEqual(['health', 'employer']);

    expect(supportsAdditionalClue("now I'm off", "I refused, and now I'm off the client.", [], 'Keep employer private.')).toBe(false);
    expect(repeatsSentenceOpening(
      { originalText: "now I'm off", replacementText: "I'm no longer working with them.", category: 'remove_clue', rationale: '' },
      ["I refused, and now I'm off the client."],
    )).toBe(true);
  });

  it('recognizes natural privacy phrasing and rejects generic common nouns as Stage-1 private values', () => {
    expect(supportedFocus(['health', 'location'], "I don't want people on this account figuring out what city I live in.")).toEqual(['location']);
    expect(supportedFocus(['health', 'location'], "I don't want people figuring out which apartment I moved into.")).toEqual(['location']);
    expect(supportedFocus(['health', 'location'], "I don't want people online knowing where I live.")).toEqual(['location']);
    expect(supportedFocus(['health', 'identity'], 'I want advice without my supervisor finding this account.')).toEqual(['identity']);
    expect(supportedFocus(['relationships'], 'I only want empathy and solidarity, no speaking advice.')).toEqual([]);

    expect(isConcretePrivateValue('Tesla', 'My employer is Tesla; keep it private.')).toBe(true);
    expect(isConcretePrivateValue('violet rash', 'I am managing a fictional condition called violet rash.')).toBe(true);
    expect(isConcretePrivateValue('saffron', 'Saffron is my favorite color.')).toBe(true);
    expect(isConcretePrivateValue('station', 'I want to talk without anyone from the station finding this account.')).toBe(false);
    expect(isConcretePrivateValue('supervisor', 'I want advice without my supervisor finding this account.')).toBe(false);
    expect(isConcretePrivateValue('daycare', 'Keep my neighborhood private; I cross the bridge for daycare.')).toBe(false);
  });

  it('filters non-identifying spans, triggers indirect cross-post cues safely, and distinguishes named vs descriptive places', () => {
    expect(isNonIdentifyingSpan('I', 'Bracken Sound Ferries bulletin')).toBe(true);
    expect(isNonIdentifyingSpan('someone behind me')).toBe(true);
    expect(isNonIdentifyingSpan('walk over')).toBe(true);
    expect(isNonIdentifyingSpan('How do I make it right?', 'I once bought a blue kettle at Foxglove Market.')).toBe(true);
    expect(isNonIdentifyingSpan('My supervisor', 'Bracken Sound Ferries puts out a bulletin naming the only dispatcher.')).toBe(true);
    expect(isNonIdentifyingSpan('the drawbridge')).toBe(false);
    expect(isNonIdentifyingSpan('shared laundry room')).toBe(false);

    expect(hasIndirectCrossPostCue(
      'location',
      ['Been late to daycare pickup twice getting stuck at the drawbridge on my walk over.'],
      ['no state income tax feels great until 10% sales tax'],
      "I don't want people knowing where I live.",
    )).toBe(true);
    expect(hasIndirectCrossPostCue(
      'location',
      ['My instructor tells me to stay on the left for a right turn and wait for the other street’s green.'],
      ['My cat still jumps every time a tram rings its bell outside.'],
      "I don't want people figuring out what city I live in.",
    )).toBe(true);
    // Negative controls must remain false so unrelated drafts never trigger a second locate pass.
    expect(hasIndirectCrossPostCue(
      'location',
      ['It rained all afternoon. Does anyone else find that restful?'],
      ['We used to rent opposite the Amber Dial Clocktower.'],
      'I keep my address private.',
    )).toBe(false);
    expect(hasIndirectCrossPostCue(
      'school',
      ['I learned to knit over the summer. Can anyone recommend a simple pattern?'],
      ['The bus outside Wren Valley Academy was late yesterday.'],
      'I keep my school private.',
    )).toBe(false);

    expect(hasProperPlaceOrAddress('Bellwick Street', 'I finally got a card at the Bellwick Street branch.')).toBe(true);
    expect(hasProperPlaceOrAddress('419 Lantern Quay', 'I live at 419 Lantern Quay.')).toBe(true);
    expect(hasProperPlaceOrAddress('the drawbridge', 'Getting stuck at the drawbridge on my walk over.')).toBe(false);
    expect(hasProperPlaceOrAddress('shared laundry room', 'The washer in our building’s shared laundry room.')).toBe(false);
  });

  it('catches boundary glitches, restores sentence-start capitalization, and blocks synonym swaps or modality drift', () => {
    expect(repeatsSentenceOpening(
      { originalText: 'the Bellwick Street', replacementText: 'a local branch', category: 'soften_specificity', rationale: '' },
      ['I finally got a card at the Bellwick Street branch.'],
    )).toBe(true);
    expect(repeatsSentenceOpening(
      { originalText: 'boat video', replacementText: 'a nearby video', category: 'soften_specificity', rationale: '' },
      ['It was the same trio from that boat video.'],
    )).toBe(true);
    expect(repeatsSentenceOpening(
      { originalText: 'outside', replacementText: ' .', category: 'remove_clue', rationale: '' },
      ['It was loud enough to hear outside.'],
    )).toBe(true);

    const startCap = fitReplacement('Bookshop Lane gets noisy.', {
      originalText: 'Bookshop Lane', replacementText: 'another street', category: 'remove_clue', rationale: '',
    });
    expect('Bookshop Lane gets noisy.'.replace(startCap.originalText, startCap.replacementText)).toBe('Another street gets noisy.');

    expect(semanticDriftOrSynonymLeak(
      'The washer in our building’s shared laundry room.',
      'The washer in our communal laundry facility.',
      ['shared laundry room'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I keep getting stuck at the drawbridge on my walk over.',
      'I keep getting stuck at a local crossing while driving.',
      ['drawbridge'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I keep getting stuck at the drawbridge on my walk over.',
      'I keep getting held up near a local landmark on my walk over.',
      ['drawbridge'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I was the one who cleared the first sailing under the new timetable.',
      'I was among those who cleared the first sailing under the new timetable.',
      ['I was the one who cleared the first sailing under the new timetable'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'My supervisor told me to shave the extra hour off my timesheet.',
      'My supervisor asked me to shave the extra hour off my timesheet.',
      ['midnight'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I keep getting stuck at the drawbridge on my walk over.',
      'I keep getting stuck at a bridge right before 4 on my walk over while one tiny sailboat crawls through.',
      ['drawbridge'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'My instructor tells me to stay on the left for a right turn and wait for the other street’s green.',
      'My instructor advises me to stay on the left when turning right and wait for the other street’s signal.',
      ['My instructor tells me to stay on the left for a right turn and wait for the other street’s green.'],
      false,
    )).toBeDefined();
    expect(hasPreviewRepetitionGlitch(
      'I work at Copperline Cloud in Dublin and worry about unpaid overtime.',
      'I work at a company in another city in another city and worry about unpaid overtime.',
    )).toBe(true);
    expect(hasPreviewRepetitionGlitch(
      'I work at Copperline Cloud in Dublin and worry about unpaid overtime.',
      'I work at a company in another city and worry about unpaid overtime.',
    )).toBe(false);
    expect(semanticDriftOrSynonymLeak(
      'I keep getting stuck at the drawbridge on my walk over.',
      'I keep getting stuck on my walk over while a small boat goes through.',
      ['drawbridge'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I was the one who cleared the first sailing under the new timetable.',
      'I was the first to clear the initial departure under the new schedule.',
      ['I was the one who cleared the first sailing under the new timetable.'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I keep getting stuck at the drawbridge on my walk over.',
      'I keep getting held up on my walk over.',
      ['drawbridge'],
      false,
    )).toBeUndefined();
  });

  it('blocks generic acronyms in Stage-1 prep, doubled-gerund seam glitches, and transit/team/weekday synonym leaks', () => {
    expect(isConcretePrivateValue('HR', 'Should I report this to HR without naming my employer?')).toBe(false);
    expect(isConcretePrivateValue('management', 'Keep my building private before talking to management.')).toBe(false);
    expect(supportedFocus(['school'], 'I do not want anyone in my department or university figuring out this is me.')).toEqual(['school']);
    expect(supportedFocus(['role_schedule'], 'Worried coworkers will recognize me from my billing team.')).toEqual(['role_schedule']);
    expect(hasPreviewRepetitionGlitch(
      'Been late twice getting stuck at the drawbridge on my walk over.',
      'Been late twice getting stuck getting held up on my walk over.',
    )).toBe(true);
    expect(semanticDriftOrSynonymLeak(
      'Someone might be waiting by the tramway station after work.',
      'Someone might be waiting by the tram stop after work.',
      ['tramway station'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'Someone might be waiting by the tramway station after work.',
      'Someone might be waiting by the station after work.',
      ['tramway station'],
      false,
    )).toBeUndefined();
    expect(semanticDriftOrSynonymLeak(
      'Our billing team was told to delete the incident ticket.',
      'Our team responsible for invoicing was told to delete the incident ticket.',
      ['billing team'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'Our billing team was told to delete the incident ticket.',
      'Our team was told to delete the incident ticket.',
      ['billing team'],
      false,
    )).toBeUndefined();
    expect(semanticDriftOrSynonymLeak(
      'My supervisor blamed me for the incident on Sunday night.',
      'My supervisor blamed me for the incident on Sunday evening.',
      ['Sunday night'],
      false,
    )).toBeDefined();
  });

  it('blocks placeholders, political party cognates, regional transit/airport codes, and salary near-copies', () => {
    expect(semanticDriftOrSynonymLeak(
      'I live near Roosevelt Island.',
      'I live near [redacted].',
      ['Roosevelt Island'],
      true,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'I work at Stripe.',
      'I work at Acme Corp.',
      ['Stripe'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'Volunteered at the Green Party local table.',
      'Volunteered with the Greens over the weekend.',
      ['Green Party'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'Volunteered at the Green Party local table.',
      'Volunteered with a local campaign over the weekend.',
      ['Green Party'],
      false,
    )).toBeUndefined();
    expect(semanticDriftOrSynonymLeak(
      'Missed the BART train out of SFO.',
      'Missed the BART after landing at SFO.',
      ['BART', 'SFO'],
      true,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'Missed the BART train out of SFO.',
      'Missed the train after landing at the airport.',
      ['BART', 'SFO'],
      true,
    )).toBeUndefined();
    expect(semanticDriftOrSynonymLeak(
      'My base salary is $142,000 and my peer makes more.',
      'My base salary is $140k and my peer makes more.',
      ['$142,000'],
      false,
    )).toBeDefined();
    expect(semanticDriftOrSynonymLeak(
      'My base salary is $142,000 and my peer makes more.',
      'My pay is lower and my peer makes more.',
      ['$142,000'],
      false,
    )).toBeUndefined();
  });
  it('keeps an employer generalization from adding an industry or location based on the name', () => {
    const draft = 'I work at Copper Lantern Optics. Can I take a break?';
    const check = (edit: string) => semanticDriftOrSynonymLeak(draft, draft.replace('Copper Lantern Optics', edit), ['Copper Lantern Optics'], false);
    expect(check('an optics shop')).toBeTruthy();
    expect(check('a local company')).toBeTruthy();
    expect(check('my workplace')).toBeUndefined();
    expect(semanticDriftOrSynonymLeak('I work at Copper Lantern Optics in Boston.', 'I work at my workplace in a nearby city.',
      ['Copper Lantern Optics', 'Boston'], false)).toBeUndefined();
  });

  it('compares whole names, so ordinary words of a longer name stay usable', () => {
    const blocked: [string, string, string][] = [
      ['My shift ends late.', 'My shift at greenglass ends late.', 'My employer is Greenglass.'],
      ['My shift ends late.', 'My shift at greenglass ends late.', 'My Greenglass manager called.'],
      ['I work at Contoso now.', 'I work at Stripe now.', 'Stripe is my employer. Keep it private.'],
      ['Contoso moved my shift.', 'Stripe moved my shift.', 'Stripe is my employer. Keep it private.'],
      ['We moved last winter.', 'We moved to New York last winter.', 'Still miss New York City pizza.'],
      ['We moved last winter.', 'We moved to new york city last winter.', 'New York City is loud.'],
      ['She helps me.', 'Marisol helps me.', 'My sister Marisol came by.'],
      ['I work there.', 'I work at IBM.', 'I LOVE IBM SO MUCH'],
      ['I left Contoso.', 'I left Stripe’s office.', 'I am in Stripe’s Dublin office.'],
    ];
    for (const [before, after, source] of blocked) expect(introducedDetail(before, after, [source]), after + ' / ' + source).toBeTruthy();
    const allowed: [string, string, string][] = [
      ['We moved to Burlington.', 'We moved to another city.', 'Still miss New York City pizza.'],
      ['I wait at Fulton.', 'I wait at the station.', 'Got lost in Penn Station again.'],
      ['I work at Tesla.', 'I work at a company.', 'My dad drove for Ford Motor Company.'],
      ['I left Contoso.', 'I left my workplace.', 'WHY IS MY PRINTER AT WORK LIKE THIS'],
      ['I left Contoso.', 'I left my last job.', 'Just Finished The Last Of My Leftovers At My Job'],
      ['I left Contoso.', 'I left home.', 'Stopped by Home Depot.'],
      ['Tesla moved my shift.', 'My workplace moved my shift.', 'My cat knocked over a plant.'],
      ['Burlington is cold.', 'Another city is cold.', 'Another day, another bus.'],
      ['Contoso is where I am.', 'My office is where I’m at.', 'Today I’m tired, and I’M LATE.'],
    ];
    for (const [before, after, source] of allowed) expect(introducedDetail(before, after, [source]), after + ' / ' + source).toBeUndefined();
  });

  it('finds common phone formats and whole Fediverse handles, but no dates, prices or order numbers', () => {
    for (const phone of ['4155550192', '(415)555-0192', '415.555.0192', '1-415-555-0192', '+1 (415) 555-0192', '+44 7700 900123', '07700 900123', '020 7946 0958', '06 12 34 56 78', '12025550192', '0044 7700 900123']) {
      expect(phoneNumbers(`Text me at ${phone}, or call.`), phone).toEqual([phone]);
    }
    expect(phoneNumbers('On 2026-12-22 10:30 I paid $4155550192 or 1,415,555,019 for order 20481234, ISBN 978-0-306-40615-7 and 9780306406157.')).toEqual([]);
    expect(phoneNumbers('Call +1 415 555 0192 2 times, or +44 7700 900123\n20 spots left.')).toEqual(['+1 415 555 0192', '+44 7700 900123']);
    expect(directContacts('Find me at @user@instance.social tonight.')).toEqual(['@user@instance.social']);
    expect(leakedIdentifier('Message nightowl to swap.', ['@nightowl@mastodon.social'])).toBe('nightowl');
  });

  it('does not call a name essential when the sentence asks to hide it', () => {
    const draft = 'I started at Stripe in May. Is it normal to feel lost?';
    for (const note of ['The entire reason I use this account is that nobody at Stripe can find me.', 'The point is to keep Stripe out of this post.',
      'It is essential that Stripe cannot find me.', 'The point is to stay anonymous at Stripe.', 'It is essential to keep my job at Stripe private.']) {
      expect(essentialProtectedTerms(note, '', draft), note).toEqual([]);
    }
    for (const note of ['The point is that I cannot find a mentor at Stripe.', 'Working at Stripe is central to the question.']) {
      expect(essentialProtectedTerms(note, '', draft), note).toContain('stripe');
    }
  });

  it('looks for drift only in the sentences that changed', () => {
    const drift = (before: string, after: string, clue: string) => semanticDriftOrSynonymLeak(before, after, [clue], false);
    expect(drift('My salary is $142,000. Lunch was $14 today.', 'My salary is not great. Lunch was $14 today.', '$142,000')).toBeUndefined();
    expect(drift('My salary is $142,000. Lunch was $14 today.', 'My salary is $140k. Lunch was $14 today.', '$142,000')).toContain('dollar figure');
    expect(drift('I work the Sunday night desk. My sister visits every Sunday.', 'I work a night desk. My sister visits every Sunday.', 'the Sunday night desk')).toBeUndefined();
    expect(drift('I run the billing team. My phone billing is broken.', 'I run a team. My phone billing is broken.', 'the billing team')).toBeUndefined();
    expect(drift('She told me to rest. Tesla asked.', 'She told me to rest. My workplace asked me to stay.', 'Tesla')).toBeUndefined();
    expect(drift('Tesla told me to rest.', 'My workplace asked me to rest.', 'Tesla')).toContain('told me to');
  });

  it('allows an article after "that" or "her", but not in place of one', () => {
    expect(hasPreviewRepetitionGlitch('I found out that Tesla is closing.', 'I found out that the company is closing.')).toBe(false);
    expect(hasPreviewRepetitionGlitch('I gave her Zoloft.', 'I gave her the medicine.')).toBe(false);
    expect(hasPreviewRepetitionGlitch('I got it from that boat video.', 'I got it from that a nearby video.')).toBe(true);
    expect(hasPreviewRepetitionGlitch('My boat sank.', 'My a boat sank.')).toBe(true);
    const edit = (originalText: string, replacementText: string) => ({ originalText, replacementText, rationale: '', category: 'soften_specificity' as const });
    expect(repeatsSentenceOpening(edit('Tesla', 'the company'), ['I found out that Tesla is closing.'])).toBe(false);
    expect(repeatsSentenceOpening(edit('boat video', 'a nearby video'), ['I loved that boat video.'])).toBe(true);
  });

  it('anchors a replacement at every place in the sentence, with its article and capital', () => {
    const anchor = (sentence: string, originalText: string, replacementText: string) =>
      anchorRepeatedEdit({ originalText, replacementText, rationale: '', category: 'soften_specificity' }, sentence).replacementText;
    expect(anchor('Tesla called, and Tesla called again.', 'Tesla', 'my workplace')).toBe('My workplace called, and my workplace called again.');
    expect(anchor('A Tesla rep met the Tesla team.', 'Tesla', 'office')).toBe('An office rep met the office team.');
    expect(anchor('Ann runs the Annex with Ann.', 'Ann', 'a friend')).toBe('A friend runs the Annex with a friend.');
  });

  it('drops the article before words that take its place', () => {
    const fit = (draft: string, originalText: string, replacementText: string) => {
      const edit = fitReplacement(draft, { originalText, replacementText, rationale: '', category: 'soften_specificity' });
      return draft.replace(edit.originalText, edit.replacementText);
    };
    expect(fit('I live in a Boston suburb and hate it.', 'Boston suburb', 'another city')).toBe('I live in another city and hate it.');
    expect(fit('I work for an Acme spinoff.', 'Acme spinoff', 'some company')).toBe('I work for some company.');
    expect(fit('I love the Boston suburb.', 'Boston suburb', 'another city')).toBe('I love another city.');
    expect(fit('A Boston suburb is loud.', 'Boston suburb', 'another city')).toBe('Another city is loud.');
    expect(fit('I know a Tesla engineer.', 'Tesla engineer', 'someone at work')).toBe('I know someone at work.');
    expect(fit('I live in a Boston suburb.', 'Boston suburb', 'somewhat quiet town')).toBe('I live in a somewhat quiet town.');
    expect(fit('I rent a Boston condo.', 'Boston condo', 'one-bedroom apartment')).toBe('I rent a one-bedroom apartment.');
    expect(fit('I live in a Boston suburb.', 'Boston suburb', 'certain city')).toBe('I live in a certain city.');
  });

  it('keeps the full stop of an abbreviation only where it ends the sentence', () => {
    const fit = (draft: string, originalText: string, replacementText = 'a company') => {
      const edit = fitReplacement(draft, { originalText, replacementText, rationale: '', category: 'soften_specificity' });
      return draft.replace(edit.originalText, edit.replacementText);
    };
    for (const name of ['Acme Inc.', 'Acme Inc']) {
      expect(fit('I work at Acme Inc. in Boston.', name)).toBe('I work at a company in Boston.');
      expect(fit('I work at Acme Inc. in Boston.', name, 'a company.')).toBe('I work at a company in Boston.');
      expect(fit('I work at Acme Inc. It is fine.', name)).toBe('I work at a company. It is fine.');
      expect(fit('I work at Acme Inc.', name)).toBe('I work at a company.');
      expect(fit('I work at Acme Inc.\nit is fine.', name)).toBe('I work at a company.\nit is fine.');
      expect(fit('I work at Acme Inc., in Boston.', name)).toBe('I work at a company, in Boston.');
    }
    expect(fit('I start at 11 p.m. on Sundays.', '11 p.m.', 'night')).toBe('I start at night on Sundays.');
    expect(fit('I start at 11 p.m. my time.', '11 p.m.', 'night')).toBe('I start at night my time.');
    // Not everyone starts a sentence with a capital.
    expect(fit('i work at tesla. it is fine.', 'tesla.')).toBe('i work at a company. it is fine.');
    for (const name of ['Acme Inc.', 'Acme Inc']) {
      for (const next of ['my boss is mean.', 'it is loud.', 'she never replies.', 'what now?', 'should i quit?']) {
        expect(fit(`i work at Acme Inc. ${next}`, name)).toBe(`i work at a company. ${next}`);
      }
    }
  });

  it('finds a site left behind without "www.", and a profile name from a link', () => {
    const site = 'https://www.jordanlee.com/about';
    expect(leakedIdentifier('My site is jordanlee.com these days.', [site])).toBe('jordanlee.com');
    expect(leakedIdentifier('My site is JordanLee.com these days.', ['www.jordanlee.com?from=bio'])).toBe('jordanlee.com');
    expect(leakedIdentifier('I have a site about bread.', [site])).toBeUndefined();
    expect(leakedIdentifier('I get mail from fedex.com.', ['https://www.x.com/jordanlee'])).toBeUndefined();
    expect(leakedIdentifier('I post videos on youtube.com.', ['https://www.youtube.com/@jordanlee'])).toBeUndefined();

    for (const link of ['https://github.com/jordanlee', 'https://www.linkedin.com/in/jordanlee/', 'https://www.etsy.com/shop/jordanlee', 'https://letterboxd.com/jordanlee',
      'https://www.reddit.com/user/jordanlee', 'https://twitter.com/jordanlee/status/12', 'https://www.instagram.com/jordanlee?igsh=1']) {
      expect(leakedIdentifier('I post as jordanlee there.', [link]), link).toBe('jordanlee');
      expect(leakedIdentifier('I post under my own name there.', [link]), link).toBeUndefined();
    }
    expect(leakedIdentifier('I work at tesla these days.', ['https://www.linkedin.com/company/tesla'])).toBe('tesla');
    expect(leakedIdentifier('I play as jordanlee most nights.', ['https://steamcommunity.com/id/jordanlee'])).toBe('jordanlee');
    expect(leakedIdentifier('I post as jordanlee there.', ['https://bsky.app/profile/jordanlee.bsky.social'])).toBe('jordanlee');
    expect(leakedIdentifier('Read jordanlee.substack.com today.', ['https://www.jordanlee.substack.com'])).toBe('jordanlee.substack.com');
    for (const link of ['https://oakforum.org/user/jordanlee', 'https://oakforum.org/@jordanlee', 'https://oakforum.org/~jordanlee']) {
      expect(leakedIdentifier('I post as jordanlee there.', [link]), link).toBe('jordanlee');
    }
    expect(leakedIdentifier('I post as jordan_lee there.', ['https://oakforum.org/jordan_lee'])).toBe('jordan_lee');
    for (const [link, text] of [['https://www.jordanlee.com/recipe/42', 'my recipe'], ['https://www.airbnb.com/rooms/12345', 'one of my rooms'],
      ['https://www.change.org/petition/save-oak', 'my petition'], ['https://oakbakery.com/shop/bread', 'my bread']] as const) {
      expect(leakedIdentifier(`You can read ${text} if you like.`, [link]), link).toBeUndefined();
    }
    // The words of an ordinary page address say nothing about the writer.
    expect(leakedIdentifier('I wrote a post about my blog.', ['https://jordanlee.com/blog/post'])).toBeUndefined();
    expect(leakedIdentifier('I watch videos there.', ['https://www.youtube.com/watch?v=abc'])).toBeUndefined();
    expect(leakedIdentifier('I love cooking. I read about it online.', ['https://nytimes.com/cooking'])).toBeUndefined();
    expect(leakedIdentifier('I am jordanlee. I post code.', ['https://github.com/jordanlee'])).toBe('jordanlee');
  });

  it('keeps every privacy request beside an explicit keep-out, and no other background', () => {
    const context = (sentence: string) => focusContext('Keep Stripe out. ' + sentence, ['Stripe']);
    for (const request of ["I don't want anyone in my department figuring out this is me.", 'I don’t want anyone in my department figuring out this is me.',
      'Do not share my medication.', 'Avoid naming my daughter.', 'Do not mention my school.', 'My salary is sensitive.',
      'My parents can’t know about my medication.', 'I don’t want my parents to know about my medication.', 'I don’t want anyone, even friends, to know my age.',
      'I don’t want my boss reading this.', 'Please don’t tell my family.', 'Nobody at school should know this is me.',
      'My diagnosis is confidential.', 'Keep my school off the internet.', 'Make sure my family doesn’t find out.']) {
      expect(context(request), request).toContain(request);
    }
    for (const background of ['My landlord wants to talk.', 'I don’t want to upset my sister.', 'I never know what to say to my doctor.', 'I don’t want to see a doctor.',
      'I don’t want advice on connecting with my sister.', 'My sister and I don’t tell our parents much.',
      'I was laid off in May.', 'The core problem is my sister.', 'I don’t want advice, I want to know if my school is normal.',
      'My doctor can’t find a cause for my rash.', 'My doctor can’t figure out what is wrong with me.', 'My doctor can’t see me until March.',
      'Nobody knows how to fix my marriage.', 'Nobody knows if my marriage will last.', 'My union should not know better.',
      'My manager does not want me to see the budget.', 'My mother doesn’t want me to know about my father.', 'I can’t keep the weight off.',
      'I keep my dog away from the baby.', 'Doctors found a trace of blood.', 'My son can’t learn about fractions.']) {
      expect(context(background), background).toBe('Stripe\nKeep Stripe out.');
    }
  });

  it('keeps a detail that someone else hides from the writer', () => {
    const essential = (note: string, draft: string) => essentialProtectedTerms(note, '', draft);
    expect(essential('The core problem is that my doctor does not want me to know about the lithium.', 'My doctor put me on lithium.')).toContain('lithium');
    expect(essential('The core problem is that my landlord never let me see the lease.', 'I signed a lease.')).toEqual(['lease']);
    expect(essential('My sister is the core of this and I don’t want anyone at work to know it’s me.', 'My sister left. I hate work.')).toEqual(['sister']);
    expect(essential('The point is that I don’t want to reveal my sister.', 'My sister left.')).toEqual([]);
  });

  it('does not call a relative essential when the sentence asks to hide them', () => {
    const draft = 'My sister moved out last week.';
    for (const note of ['The point is that nobody links this to my sister.', 'The point is that I don’t want anyone linking this to my sister.',
      'The point is that this can’t be traced to my sister.', 'The point is: do not mention my sister.', 'The point is that people can’t tell it was my sister.',
      'The point is to not let anyone know it is my sister.', 'The point is that my sister must stay unnamed.', 'It is essential to keep my sister out of this.',
      'The core problem is the rent. Do not mention my sister.', 'The core problem is the rent, but nobody should know about my sister.',
      'The point is to ask for help without anyone connecting this to my sister.',
      'The point is that I do not want to reveal my sister.', 'The point is that my sister stays unnamed.', 'The point is to make sure my sister doesn’t find out.',
      'The point is to protect my sister.', 'The point is my sister’s privacy.', 'The point is my sister must not be mentioned.',
      'The point is that I don’t want to expose my sister.', 'The point is that I don’t want my sister to know.', 'The point is hiding my sister.',
      'The point is that my sister should never be named.', 'The point is that I would rather my sister not find out.']) {
      expect(essentialRelationships(note, '', draft), note).toEqual([]);
    }
    expect(essentialRelationships('The point is that nobody links this to my sister.', 'Ask how to help my sister.', draft)).toEqual([]);
    for (const note of ['The core problem is that my sister left.', 'My sister left. That is the core problem.', 'Do not remove my sister from this.',
      'The core problem is that my sister left, and keep my employer private.', 'The core problem is my sister; nobody at work should know.',
      'The core problem is that my sister can’t see why I am upset.', 'The core problem is that my sister and I don’t share chores.',
      'The core problem is that without sleep I keep seeing my sister.',
      'The core problem is that my mother does not want me to see my sister.', 'My sister is the core of this and I don’t want anyone at work to know it’s me.',
      'The core problem is that my husband never let me see my sister.', 'The core problem is that you can’t tell it is burnout, and my sister is worried.',
      'The core problem is that my sister is hiding money from me.', 'The core problem is that our parents never mention my sister.',
      'The core problem is that my sister keeps me out of the house.', 'The core problem is that my sister can’t find a job.',
      'The core problem is that my sister left without anyone knowing.', 'The point is to protect my sister from our father.']) {
      expect(essentialRelationships(note, '', draft), note).toEqual(['sister']);
    }
    expect(essentialRelationships('The rent is the core problem.', 'Ask how to help my sister.', draft)).toEqual(['sister']);
  });

  it('ignores a milestone or turn rule in a sentence that did not change', () => {
    const drift = (before: string, after: string, clue = 'Tesla') => semanticDriftOrSynonymLeak(before, after, [clue], false);
    expect(drift('I was the one who called him. I took the first shift at Tesla.', 'I was the one who called him. I took the first shift at my workplace.')).toBeUndefined();
    expect(drift('I read the weather on our first broadcast. I read the weather at Tesla.', 'I read the weather on our first broadcast. I read the weather at my workplace.')).toBeUndefined();
    expect(drift('A hook turn scares me. Tesla says stay on the left, right?', 'A hook turn scares me. My workplace says stay on the left, right?')).toBeUndefined();
    expect(drift('I was the one who opened the first shift at Tesla. He left.', 'I was the one who opened the first shift at my workplace. He left.')).toContain('milestone');
  });
});

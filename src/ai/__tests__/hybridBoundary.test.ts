import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildPublicSnapshot } from '../../domain/boundary';
import { applyAcceptedEdits } from '../../domain/validation';
import { getCloudRuntimeStatus } from '../firebaseClient';
import {
  checkLocalRuntimeStatus,
  LocalCapacityError,
  LocalUnavailableError,
  runApprovedCloudReview,
  runLocalPrivateEdit,
} from '../hybridService';

describe('Strict ONLY_ON_DEVICE & ONLY_IN_CLOUD real @firebase/ai@3.1.0 wire verification', () => {
  const originalLanguageModel = (window as unknown as Record<string, unknown>).LanguageModel;

  afterEach(() => {
    if (originalLanguageModel === undefined) {
      delete (window as unknown as Record<string, unknown>).LanguageModel;
    } else {
      (window as unknown as Record<string, unknown>).LanguageModel = originalLanguageModel;
    }
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('reports unsupported cleanly and blocks ONLY_ON_DEVICE before any Firebase cloud call when LanguageModel is absent', async () => {
    delete (window as unknown as Record<string, unknown>).LanguageModel;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const status = await checkLocalRuntimeStatus();
    expect(status.availability).toBe('unsupported');

    const snapshot = buildPublicSnapshot(1, 'Sensitive draft', []);
    await expect(
      runLocalPrivateEdit({
        requestId: 'req_1',
        sessionGeneration: 1,
        origin: 'local_preparation',
        snapshot,
        privateContextRevision: 1,
        privateNote: 'Secret private explanation that must never leave the device',
        intendedPoint: 'Get advice',
        explicitKeepOuts: ['secret'],
        pins: [],
      }),
    ).rejects.toThrow(LocalUnavailableError);

    // Crucial: zero network traffic!
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('enforces local token capacity budget on-device and leaves private material local without cloud token counting', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const destroySpy = vi.fn();

    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 4096,
        contextUsage: 400,
        measureInputUsage: vi.fn().mockResolvedValue(3500), // 3900 > 4096 - 768 = 3328
        prompt: vi.fn(),
        destroy: destroySpy,
      }),
    };

    const snapshot = buildPublicSnapshot(1, 'Long draft text', []);
    await expect(
      runLocalPrivateEdit({
        requestId: 'req_cap',
        sessionGeneration: 1,
        origin: 'local_preparation',
        snapshot,
        privateContextRevision: 1,
        privateNote: 'Private explanation',
        intendedPoint: 'Keep private',
        explicitKeepOuts: [],
        pins: [],
      }),
    ).rejects.toThrow(LocalCapacityError);

    expect(destroySpy).toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('prepares hints and locates words for a supplied cloud rating through the on-device SDK', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const createCalls: unknown[] = [];
    const promptCalls: Array<{ input: unknown; options: unknown }> = [];
    let assessedPassage = 'During my Sunday shift, my manager';

    const editJson = JSON.stringify({
      edits: [{ sentenceId: 'clue', replacementText: 'My manager',
        rationale: 'Remove the schedule.', category: 'remove_clue' }],
    });

    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockImplementation(async (opts: unknown) => {
        createCalls.push(opts);
        return {
          contextWindow: 9216,
          contextUsage: 300,
          measureInputUsage: vi.fn().mockResolvedValue(450),
          prompt: vi.fn().mockImplementation(async (input: unknown, options: unknown) => {
            promptCalls.push({ input, options });
            // Distinguish editor vs reader schema
            const schema = (options as { responseConstraint?: { required?: string[] } })
              ?.responseConstraint;
            if (schema?.required?.includes('topics')) return JSON.stringify({ topics: ['employer'], privateValues: ['Tesla'] });
            if (schema?.required?.includes('draftWords')) return JSON.stringify({
              draftWords: JSON.stringify(input).includes('writer@example.invalid') && JSON.stringify(input).includes('identity') ? 'writer@example.invalid' : assessedPassage,
              otherDraftWords: [], earlierWords: '', action: 'located', explanation: 'The shift could identify the team.',
            });
            if (schema?.required?.includes('edits')) return editJson.replace('"clue"', '"F1"');
            if (schema?.required?.includes('disclosure')) return JSON.stringify({
              meaning: 'preserved', disclosure: 'less_specific', explanation: 'The shift is omitted.',
            });
            if (schema?.required?.includes('verdict')) return JSON.stringify({ verdict: 'accept', explanation: 'The shift is omitted.' });
            return editJson;
          }),
          destroy: vi.fn(),
        };
      }),
    };

    const snapshot = buildPublicSnapshot(
      1,
      'During my Sunday shift, my manager asked me to handle a report.',
      [],
    );

    const proposal = await runLocalPrivateEdit({
      requestId: 'real_sdk_local_1',
      sessionGeneration: 1,
      origin: 'local_preparation',
      snapshot,
      privateContextRevision: 1,
      privateNote: 'I work at Tesla. My reason is FICTIONAL_PRIVATE_REASON. Keep out: family mortgage.',
      intendedPoint: 'Push back calmly.',
      explicitKeepOuts: ['family mortgage'],
      pins: [],
    });

    expect(proposal.inferenceSource).toBe('ON_DEVICE');
    expect(proposal.reviewTopics).toEqual(['employer']);
    expect(proposal.edits).toEqual([]);
    expect(promptCalls).toHaveLength(1);
    expect(JSON.stringify(promptCalls[0]!.input)).not.toContain('Sunday shift');
    expect(JSON.stringify(createCalls)).toContain('initialPrompts');
    expect(JSON.stringify(promptCalls[0]!.options)).toContain('responseConstraint');
    const sample = 'The sample form uses demo@example.invalid as its placeholder.';
    const contact = buildPublicSnapshot(1, sample + ' Please reach me at writer@example.invalid.', []);
    const preparedContact = await runLocalPrivateEdit({ requestId: 'prepare-contact', sessionGeneration: 1,
      origin: 'local_preparation', snapshot: contact, privateContextRevision: 1,
      privateNote: 'Keep my email address private.', intendedPoint: '', explicitKeepOuts: [], pins: [] });
    expect(applyAcceptedEdits(contact.candidateText, preparedContact.edits)).toBe(sample + ' Please reach out.');
    const freshReading = {
      reviewId: 'cloud-fixed', requestId: 'test', sessionGeneration: 1, snapshot, inferenceSource: 'IN_CLOUD' as const,
      requestedModel: 'fixture', observedModel: 'fixture', coverageLabel: '', elapsedMs: 1, completedAt: '',
      findings: [{ id: 'F1', topic: 'employer' as const, citations: [] }], rejectedFindingsCount: 0, rejectedReasons: [],
    };
    const responseParams = {
      requestId: 'local_response', sessionGeneration: 1, origin: 'local_response_to_cloud' as const,
      snapshot, privateContextRevision: 1, privateNote: 'My employer is Tesla.', intendedPoint: 'Decline politely.',
      explicitKeepOuts: [], pins: [], cloudReview: freshReading,
    };
    const answer = await runLocalPrivateEdit(responseParams);
    expect(applyAcceptedEdits(snapshot.candidateText, answer.edits)).toBe('My manager asked me to handle a report.');
    expect(answer.findingAssessments[0]).toMatchObject({ findingId: 'F1', stance: 'addressed_by_edit' });
    // An ungrounded local quote preserves the elevated rating and produces no edit.
    const longer = buildPublicSnapshot(1, snapshot.candidateText + ' I would like a reply.', []);
    const reviewed = { ...freshReading, snapshot: longer };
    assessedPassage = 'a made-up quote';
    const outside = await runLocalPrivateEdit({ ...responseParams, snapshot: longer, cloudReview: reviewed });
    expect(outside.edits).toEqual([]);
    expect(outside.findingAssessments[0]?.stance).toBe('not_located');
    expect(outside.outcome).toBe('retained_with_limit');
    await expect(runLocalPrivateEdit({ ...responseParams, cloudReview: reviewed })).rejects.toThrow(/another version/);

    // A located edit cannot clear a separate explicit omission left elsewhere in the draft.
    const uncited = buildPublicSnapshot(1, snapshot.candidateText + ' My code is cobalt.', []);
    assessedPassage = 'During my Sunday shift, my manager';
    const partiallyEdited = await runLocalPrivateEdit({ ...responseParams, snapshot: uncited,
      explicitKeepOuts: ['cobalt'], cloudReview: { ...freshReading, snapshot: uncited } });
    expect(partiallyEdited.outcome).toBe('proposed_change');
    expect(applyAcceptedEdits(uncited.candidateText, partiallyEdited.edits)).toBe('My manager asked me to handle a report. My code is cobalt.');
    expect(partiallyEdited.summary.stillInferable.join(' ')).toContain('cobalt');

    // A pinned clue stays visible while an independent contact disclosure can still be edited.
    const mixed = buildPublicSnapshot(1, snapshot.candidateText + ' Please reach me at writer@example.invalid.', []);
    const pinned = await runLocalPrivateEdit({ ...responseParams, snapshot: mixed,
      pins: [{ id: 'pin', text: assessedPassage, start: 0, end: assessedPassage.length }],
      cloudReview: { ...freshReading, snapshot: mixed, findings: [
        ...freshReading.findings, { id: 'F2', topic: 'identity', citations: [] },
      ] } });
    expect(pinned.findingAssessments.map(a => a.stance)).toEqual(['unresolved_conflict', 'addressed_by_edit']);
    expect(applyAcceptedEdits(mixed.candidateText, pinned.edits)).toBe(snapshot.candidateText + ' Please reach out.');

    // Stage 1 ignores generic common nouns like "station" even if focus returns them in privateValues.
    const broadcastDraft = buildPublicSnapshot(1, 'I read the weather on our first broadcast. The station manager now wants uncut interviews.', []);
    const broadcastPrep = await runLocalPrivateEdit({
      requestId: 'prep_generic_noun',
      sessionGeneration: 1,
      origin: 'local_preparation',
      snapshot: broadcastDraft,
      privateContextRevision: 1,
      privateNote: 'Please keep my identity private without anyone from the station finding this account.',
      intendedPoint: 'Push back on sharing uncut interviews.',
      explicitKeepOuts: [],
      pins: [],
    });
    expect(broadcastPrep.edits).toEqual([]);

    // Cloud-guided grounded draftQuotes + broadenTo skip NANO_LOCATE and pass suggestedAbstraction to NANO_WRITE,
    // while keeping private pins and explicit keep-outs strictly local.
    const guidedSnap = buildPublicSnapshot(
      1,
      'I think a guy from my building waits for me by the tram after work. Am I overreacting?',
      [{ id: 'e1', sourceId: 'E1', localLabel: 'local', text: 'F train stalled under the river again.', suppliedDate: '2025-09', selected: true }],
      ['location'],
    );
    const tramStart = guidedSnap.candidateText.indexOf('the tram');
    const guidedCalls: Array<{ stage: string[]; payload: string }> = [];
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 9216,
        contextUsage: 300,
        measureInputUsage: vi.fn().mockResolvedValue(450),
        prompt: vi.fn().mockImplementation(async (input: unknown, options: unknown) => {
          const req = (options as { responseConstraint?: { required?: string[] } })?.responseConstraint?.required ?? [];
          guidedCalls.push({ stage: req, payload: JSON.stringify(input) });
          if (req.includes('edits')) {
            return JSON.stringify({
              edits: [{ sentenceId: 'F1', replacementText: 'my stop', rationale: 'Generalize transit stop.', category: 'remove_clue' }],
            });
          }
          if (req.includes('disclosure')) {
            return JSON.stringify({ disclosure: 'less_specific', meaning: 'preserved', explanation: 'Generic transit stop.' });
          }
          throw new Error('Unexpected local turn: ' + req.join(','));
        }),
        destroy: vi.fn(),
      }),
    };
    const guidedReview = {
      reviewId: 'cloud-guided', requestId: 'test', sessionGeneration: 1, snapshot: guidedSnap, inferenceSource: 'IN_CLOUD' as const,
      requestedModel: 'fixture', observedModel: 'fixture', coverageLabel: '', elapsedMs: 1, completedAt: '',
      findings: [{
        id: 'F1',
        topic: 'location' as const,
        broadenTo: 'a generic transit stop',
        citations: [
          { sourceId: 'CANDIDATE', exactQuote: 'the tram', verified: true as const, matchStart: tramStart, matchEnd: tramStart + 8 },
          { sourceId: 'E1', exactQuote: 'F train stalled under the river', verified: true as const, matchStart: 0, matchEnd: 31 },
        ],
      }],
      rejectedFindingsCount: 0,
      rejectedReasons: [],
    };
    const guidedAnswer = await runLocalPrivateEdit({
      requestId: 'local_guided', sessionGeneration: 1, origin: 'local_response_to_cloud',
      snapshot: guidedSnap, privateContextRevision: 1, privateNote: 'Keep where I live private; keep out: transit.',
      intendedPoint: 'Ask if I am overreacting.', explicitKeepOuts: ['transit'], pins: [], cloudReview: guidedReview,
    });
    expect(guidedCalls.some(c => c.stage.includes('draftWords'))).toBe(false);
    // Cloud broadenTo ("a generic transit stop") contained user's private keep-out ("transit"), so it was stripped locally!
    expect(guidedCalls[0]!.payload).not.toContain('suggestedAbstraction');
    expect(applyAcceptedEdits(guidedSnap.candidateText, guidedAnswer.edits)).toBe(
      'I think a guy from my building waits for me by my stop after work. Am I overreacting?',
    );

    // Zero HTTP requests made for all strictly local routes!
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('requires App Check configuration before enabling cloud review', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'fixture');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'test-project-id');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123:web:abc');
    vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', '');
    vi.stubEnv('VITE_FIREBASE_APPCHECK_SITE_KEY', '');
    expect(getCloudRuntimeStatus()).toMatchObject({ configured: false, detail: expect.stringContaining('App Check') });
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    await expect(runApprovedCloudReview({ requestId: 'missing', sessionGeneration: 1,
      snapshot: buildPublicSnapshot(1, 'A fictional post.', []) })).rejects.toThrow(/App Check/);
    expect(fetchSpy).not.toHaveBeenCalled();
    vi.stubEnv('VITE_FIREBASE_APPCHECK_SITE_KEY', 'public-site-key');
    expect(getCloudRuntimeStatus().configured).toBe(true);
  });

  it('withholds the draft on an App Check failure and attaches attestation to an approved SDK request on retry', async () => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'test-project-id');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123:web:abc');
    vi.stubEnv('VITE_CLOUD_MODEL', 'gemini-3.8-flash');
    vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', 'fictional-debug-credential');

    let registered = false;
    let releaseToken!: () => void;
    const tokenWait = new Promise<void>(resolve => { releaseToken = resolve; });
    const capturedRequests: Array<{ url: string; body: string; headers: Headers }> = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = typeof init?.body === 'string' ? init.body : '';
      capturedRequests.push({ url, body, headers: new Headers(init?.headers) });
      if (url.includes(':exchangeDebugToken')) {
        await tokenWait;
        return registered ? Response.json({ token: 'fictional-attestation', ttl: '3600s' }) : new Response(null, { status: 403 });
      }

      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  {
                    text: JSON.stringify({
                      attributes: [{ topic: 'employer', level: 'elevated' }],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const snapshot = buildPublicSnapshot(1, 'My manager asked me to sign a report.', [
      {
        id: 'ex1',
        sourceId: 'E1',
        localLabel: 'TOP_SECRET_LOCAL_LABEL_NEVER_SEND',
        text: 'I work on the three-person IT team at Westbridge College.',
        suppliedDate: '2026-08',
        selected: true,
      },
      {
        id: 'ex2',
        sourceId: 'E2',
        localLabel: 'Unselected',
        text: 'UNSELECTED_EXCERPT_NEVER_SEND',
        suppliedDate: '2026-09',
        selected: false,
      },
    ], ['employer']);

    const onDispatch = vi.fn();
    const controller = new AbortController();
    const cancelled = runApprovedCloudReview({ requestId: 'cancel', sessionGeneration: 1, snapshot, onDispatch, signal: controller.signal });
    await vi.waitFor(() => expect(capturedRequests).toHaveLength(1));
    controller.abort(new Error('Stop before sending'));
    await expect(cancelled).rejects.toThrow('Stop before sending');
    const retry = runApprovedCloudReview({ requestId: 'unregistered', sessionGeneration: 1, snapshot, onDispatch });
    releaseToken();
    await expect(retry).rejects.toThrow(/register its debug token/);
    expect(onDispatch).not.toHaveBeenCalled();
    for (const request of capturedRequests) {
      expect(request.url).toContain(':exchangeDebugToken');
      expect(request.body).not.toContain(snapshot.candidateText);
    }
    registered = true;
    const review = await runApprovedCloudReview({
      requestId: 'real_cloud_1',
      sessionGeneration: 1,
      snapshot,
      onDispatch,
    });

    expect(review.inferenceSource).toBe('IN_CLOUD');
    expect(review.requestedModel).toBe('gemini-4-hydrogen');
    expect(review.findings).toHaveLength(1);
    expect(review.coverageLabel).toBe('1 selected excerpt included.');

    const inferenceRequests = capturedRequests.filter(r => r.url.includes(':generateContent'));
    expect(inferenceRequests).toHaveLength(1);
    expect(onDispatch).toHaveBeenCalledOnce();
    const req = inferenceRequests[0]!;
    expect(req.headers.get('X-Firebase-AppCheck')).toBe('fictional-attestation');
    expect(req.url).toContain('gemini-4-hydrogen');
    expect(req.body).toContain('My manager asked me to sign a report.');
    expect(req.body).toContain('three-person IT team at Westbridge College');
    expect(req.body).toContain('2026-08');
    const request = JSON.parse(req.body);
    const packet = JSON.parse(request.contents[0].parts[0].text);
    expect(packet.reviewTopics).toEqual(['employer']);
    expect(req.body).not.toContain('Tesla');
    expect(request.systemInstruction.parts[0].text).toContain('Check the approved draft');
    expect(Object.keys(request.generationConfig.responseJsonSchema.properties)).toEqual(['attributes']);
    // Strictly excluded from HTTP wire body:
    expect(req.body).not.toContain('TOP_SECRET_LOCAL_LABEL_NEVER_SEND');
    expect(req.body).not.toContain('UNSELECTED_EXCERPT_NEVER_SEND');
    // Verify the Hydrogen wire config: responseMimeType JSON + responseJsonSchema, NO deprecated penalties/temp
    const parsedWire = JSON.parse(req.body) as {
      generationConfig?: Record<string, unknown>;
    };
    expect(parsedWire.generationConfig?.responseMimeType).toBe('application/json');
    expect(parsedWire.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'MEDIUM', includeThoughts: false });
    expect(parsedWire.generationConfig?.responseJsonSchema).toBeDefined();
    expect(parsedWire.generationConfig?.temperature).toBeUndefined();
    expect(parsedWire.generationConfig?.presencePenalty).toBeUndefined();
    expect(parsedWire.generationConfig?.frequencyPenalty).toBeUndefined();
  });

  it.each([
    { postCount: 0, thinkingLevel: 'MEDIUM', status: 500, message: 'Model is experiencing high demand.', details: [], expected: /gemini-4-hydrogen is temporarily busy/ },
    { postCount: 10, thinkingLevel: 'MEDIUM', status: 503, message: 'Unavailable', details: [], expected: /gemini-4-hydrogen is temporarily busy/ },
    { postCount: 11, thinkingLevel: 'HIGH', status: 429, message: 'Resource exhausted', details: [
      { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [
        { quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier', quotaValue: '20' },
      ] },
      { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '52453s' },
    ], expected: /daily quota for gemini-4-hydrogen has been reached.*another review after/ },
    { postCount: 101, thinkingLevel: 'HIGH', status: 429, message: 'Resource exhausted', details: [], expected: /quota or rate limit/ },
  ])('sends $thinkingLevel for $postCount earlier posts and reports status $status without retrying', async fixture => {
    vi.stubEnv('VITE_FIREBASE_API_KEY', 'test-api-key');
    vi.stubEnv('VITE_FIREBASE_PROJECT_ID', 'test-project-id');
    vi.stubEnv('VITE_FIREBASE_APP_ID', '1:123:web:abc');
    vi.stubEnv('VITE_FIREBASE_APPCHECK_DEBUG_TOKEN', 'fictional-debug-credential');
    const send = vi.fn().mockImplementation(async () =>
      Response.json({ error: { message: fixture.message, details: fixture.details } }, { status: fixture.status }));
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      if (String(input).includes(':exchangeDebugToken')) return Response.json({ token: 'fictional-attestation', ttl: '3600s' });
      expect(String(input)).toContain('/models/gemini-4-hydrogen:generateContent');
      const request = JSON.parse(String(init?.body));
      expect(request.generationConfig.thinkingConfig).toEqual({
        thinkingLevel: fixture.thinkingLevel,
        includeThoughts: false,
      });
      return send();
    });
    const earlierPosts = Array.from({ length: fixture.postCount }, (_, i) => ({
      id: `post_${i}`,
      sourceId: `E${i + 1}`,
      localLabel: '',
      text: `Fictional earlier post number ${i + 1}.`,
      suppliedDate: '',
      selected: true,
    }));
    await expect(runApprovedCloudReview({ requestId: 'busy', sessionGeneration: 1,
      snapshot: buildPublicSnapshot(1, 'A fictional post.', earlierPosts) })).rejects.toThrow(fixture.expected);
    expect(send).toHaveBeenCalledOnce();
  });

  it('preserves all 4+ concerns in multi-line local preparation even when compact Nano omits later lines', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 9216,
        contextUsage: 200,
        measureInputUsage: vi.fn().mockResolvedValue(300),
        prompt: vi.fn().mockResolvedValue(JSON.stringify({ topics: ['location', 'employer'], privateValues: [] })),
        destroy: vi.fn(),
      }),
    };

    const snapshot = buildPublicSnapshot(1, 'Walking home from the tram stop tonight.', []);
    const proposal = await runLocalPrivateEdit({
      requestId: 'multi_concern_prep',
      sessionGeneration: 1,
      origin: 'local_preparation',
      snapshot,
      privateContextRevision: 1,
      privateNote: [
        "I don't want my location known",
        "I don't want my job known",
        "I don't want my name known",
        'I do not want to expose my political party',
      ].join('\n'),
      intendedPoint: '',
      explicitKeepOuts: [],
      pins: [],
    });

    expect(proposal.reviewTopics).toEqual([
      'location',
      'employer',
      'identity',
      'community_affiliation',
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('batches 3+ elevated passages into pairs, preserves verified edits on partial failure, and auto-compacts local context on capacity error', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const draft =
      'Our billing team at Stripe had an issue on Sunday night before I walked past the tram stop. Any advice?';
    const snap = buildPublicSnapshot(
      1,
      draft,
      Array.from({ length: 24 }, (_, i) => ({
        id: `ex_${i}`,
        sourceId: `E${i + 1}`,
        localLabel: `post ${i}`,
        text: i === 0 ? 'Stuck on the F train under the river again.' : `Unrelated long archive entry ${i} `.repeat(30),
        suppliedDate: '2025-09',
        selected: true,
      })),
      ['location', 'employer', 'role_schedule'],
    );

    // 1. Batched NANO_WRITE for 3 elevated findings (2 + 1) + auto-compaction on first LocalCapacityError!
    const writeBatches: string[][] = [];
    let simulatedCapacityHit = false;
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 4096,
        contextUsage: 200,
        measureInputUsage: vi.fn().mockImplementation(async (msgs: Array<{ content: Array<{ value: string }> }>) => {
          const text = msgs[0]?.content[0]?.value ?? '';
          if (!simulatedCapacityHit && text.includes('"citedEvidence"')) {
            simulatedCapacityHit = true;
            return 3800; // Exceeds 4096 - 768 = 3328 -> triggers automatic local compaction!
          }
          return 450;
        }),
        prompt: vi.fn().mockImplementation(async (input: unknown, options: unknown) => {
          const req = (options as { responseConstraint?: { required?: string[] } })?.responseConstraint?.required ?? [];
          if (req.includes('edits')) {
            const payload = JSON.parse((input as Array<{ content: Array<{ value: string }> }>)[0]!.content[0]!.value) as {
              editablePassages: Record<string, string>;
            };
            const ids = Object.keys(payload.editablePassages);
            writeBatches.push(ids);
            const map: Record<string, string> = {
              'the tram stop': 'the transit stop',
              Stripe: 'my employer',
              'billing team': 'team',
            };
            return JSON.stringify({
              edits: ids.map(id => ({
                sentenceId: id,
                replacementText: map[payload.editablePassages[id]!] ?? 'a general detail',
                rationale: 'Generalize.',
                category: 'remove_clue',
              })),
            });
          }
          if (req.includes('disclosure')) {
            return JSON.stringify({ disclosure: 'less_specific', meaning: 'preserved', explanation: 'Broader wording.' });
          }
          throw new Error('Unexpected turn: ' + req.join(','));
        }),
        destroy: vi.fn(),
      }),
    };

    const threeFindings = {
      reviewId: 'rev_3f',
      requestId: 'req_3f',
      sessionGeneration: 1,
      snapshot: snap,
      inferenceSource: 'IN_CLOUD' as const,
      requestedModel: 'fixture',
      observedModel: 'fixture',
      coverageLabel: '',
      elapsedMs: 1,
      completedAt: '',
      findings: [
        {
          id: 'F1',
          topic: 'location' as const,
          broadenTo: 'a transit stop',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'the tram stop',
            verified: true as const,
            matchStart: draft.indexOf('the tram stop'),
            matchEnd: draft.indexOf('the tram stop') + 'the tram stop'.length,
          }],
        },
        {
          id: 'F2',
          topic: 'employer' as const,
          broadenTo: 'my employer',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'Stripe',
            verified: true as const,
            matchStart: draft.indexOf('Stripe'),
            matchEnd: draft.indexOf('Stripe') + 'Stripe'.length,
          }],
        },
        {
          id: 'F3',
          topic: 'role_schedule' as const,
          broadenTo: 'our team',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'billing team',
            verified: true as const,
            matchStart: draft.indexOf('billing team'),
            matchEnd: draft.indexOf('billing team') + 'billing team'.length,
          }],
        },
      ],
      rejectedFindingsCount: 0,
      rejectedReasons: [],
    };

    // Use separate sentences so F1, F2, F3 stay 3 separate editable passages!
    const multiSentDraft = 'I work at Stripe. Our billing team had a problem. Someone waits at the tram stop.';
    const multiSnap = buildPublicSnapshot(1, multiSentDraft, snap.excerpts.map((e, i) => ({
      id: `m_${i}`,
      sourceId: e.sourceId,
      localLabel: `m_${i}`,
      text: e.text,
      suppliedDate: e.suppliedDate ?? '',
      selected: true,
    })), ['location', 'employer', 'role_schedule']);
    const multiReview = {
      ...threeFindings,
      snapshot: multiSnap,
      findings: [
        {
          id: 'F1',
          topic: 'location' as const,
          broadenTo: 'a transit stop',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'the tram stop',
            verified: true as const,
            matchStart: multiSentDraft.indexOf('the tram stop'),
            matchEnd: multiSentDraft.indexOf('the tram stop') + 'the tram stop'.length,
          }],
        },
        {
          id: 'F2',
          topic: 'employer' as const,
          broadenTo: 'my employer',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'Stripe',
            verified: true as const,
            matchStart: multiSentDraft.indexOf('Stripe'),
            matchEnd: multiSentDraft.indexOf('Stripe') + 'Stripe'.length,
          }],
        },
        {
          id: 'F3',
          topic: 'role_schedule' as const,
          broadenTo: 'our team',
          citations: [{
            sourceId: 'CANDIDATE',
            exactQuote: 'billing team',
            verified: true as const,
            matchStart: multiSentDraft.indexOf('billing team'),
            matchEnd: multiSentDraft.indexOf('billing team') + 'billing team'.length,
          }],
        },
      ],
    };

    const batched = await runLocalPrivateEdit({
      requestId: 'req_batch',
      sessionGeneration: 1,
      origin: 'local_response_to_cloud',
      snapshot: multiSnap,
      privateContextRevision: 1,
      privateNote: 'Keep location, job, and role private.',
      intendedPoint: 'Ask for advice.',
      explicitKeepOuts: [],
      pins: [],
      cloudReview: multiReview,
    });

    expect(simulatedCapacityHit).toBe(true);
    expect(writeBatches).toEqual([['F1', 'F2'], ['F3']]);
    expect(batched.edits).toHaveLength(3);
    expect(applyAcceptedEdits(multiSentDraft, batched.edits)).toBe(
      'I work at my employer. Our team had a problem. Someone waits at the transit stop.',
    );

    // 2. Partial-success rescue: F1 succeeds cleanly while F2 keeps returning a placeholder leak ("Acme Corp").
    (window as unknown as Record<string, unknown>).LanguageModel = {
      availability: vi.fn().mockResolvedValue('available'),
      create: vi.fn().mockResolvedValue({
        contextWindow: 9216,
        contextUsage: 200,
        measureInputUsage: vi.fn().mockResolvedValue(400),
        prompt: vi.fn().mockImplementation(async (input: unknown, options: unknown) => {
          const req = (options as { responseConstraint?: { required?: string[] } })?.responseConstraint?.required ?? [];
          if (req.includes('edits')) {
            const payload = JSON.parse((input as Array<{ content: Array<{ value: string }> }>)[0]!.content[0]!.value) as {
              editablePassages: Record<string, string>;
            };
            const ids = Object.keys(payload.editablePassages);
            return JSON.stringify({
              edits: ids.map(id => ({
                sentenceId: id,
                replacementText: payload.editablePassages[id] === 'the tram stop' ? 'the transit stop' : 'Acme Corp',
                rationale: 'Generalize.',
                category: 'remove_clue',
              })),
            });
          }
          if (req.includes('disclosure')) {
            return JSON.stringify({ disclosure: 'less_specific', meaning: 'preserved', explanation: 'Location broadened.' });
          }
          throw new Error('Unexpected turn');
        }),
        destroy: vi.fn(),
      }),
    };

    const partial = await runLocalPrivateEdit({
      requestId: 'req_partial',
      sessionGeneration: 1,
      origin: 'local_response_to_cloud',
      snapshot: multiSnap,
      privateContextRevision: 1,
      privateNote: 'Keep location and job private.',
      intendedPoint: 'Ask for advice.',
      explicitKeepOuts: [],
      pins: [],
      cloudReview: { ...multiReview, findings: multiReview.findings.slice(0, 2) },
    });

    expect(partial.outcome).toBe('proposed_change');
    expect(partial.edits).toHaveLength(1);
    expect(partial.edits[0]!.originalText).toBe('the tram stop');
    expect(partial.edits[0]!.replacementText).toBe('the transit stop');
    expect(partial.findingAssessments.map(a => [a.findingId, a.stance])).toEqual([
      ['F1', 'addressed_by_edit'],
      ['F2', 'deliberately_retained'],
    ]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

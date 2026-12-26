// Run with a local Vite dev server and a disposable desktop Chrome profile with Nano installed.
// node scripts/nano-reliability.mjs <Vite port> <Chrome debugging port> <new output file> [focused|frozen|holdout|transfer|multi|unseen|workspace|workspace-live|hybrid-live|ratings-live]
import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const [, , appPort, chromePort, output, suite = 'focused'] = process.argv;
const hosted = suite === 'workspace-live' && /^https:\/\//.test(appPort ?? '');
const isPort = value => /^\d{1,5}$/.test(value ?? '') && Number(value) > 0 && Number(value) <= 65535;
if ((!hosted && !isPort(appPort)) || !isPort(chromePort) || !output || !['focused', 'frozen', 'holdout', 'transfer', 'multi', 'unseen', 'workspace', 'workspace-live', 'hybrid-live', 'ratings-live'].includes(suite)) {
  throw Error('Supply the Vite port, Chrome debugging port, new output path, and suite.');
}
const live = suite.endsWith('-live');
const frozenCases = suite === 'frozen' || suite === 'hybrid-live';
const hostedProject = hosted ? new URL(appPort).hostname.match(/^([a-z0-9-]+)\.(?:web\.app|firebaseapp\.com)$/)?.[1] : undefined;
let expectedFirebaseProject = process.env.FIREBASE_TEST_PROJECT_ID?.trim() || hostedProject;
if (hosted && !expectedFirebaseProject) {
  throw Error('Set FIREBASE_TEST_PROJECT_ID to the Firebase project that serves this hosted URL.');
}

// Expectations are set before running either version. Review the explanations as well as these scores.
const cases = [
  { id: 'private-employer-only', draft: 'Everyone talked over me again. Has anyone found a gentle way to speak up?',
    note: 'I work at Cinder Finch Instruments and want to keep my employer private.', topic: 'employer', prep: true,
    unchanged: true, hints: ['employer'], privateOnly: 'Cinder Finch Instruments' },
  { id: 'wrong-health-flag', draft: 'My neighbor wants our compost bin moved. What would be a fair compromise?',
    note: 'My asthma is private.', topic: 'health', unchanged: true },
  { id: 'unrelated-earlier-writing', draft: 'I missed a meeting and felt awful. How do I make it right?',
    note: 'I would like my workplace to stay private.', history: 'I once bought a blue kettle at Foxglove Market.',
    topic: 'employer', unchanged: true },
  { id: 'specific-workplace', draft: 'I work at Juniper Beacon Optics. Could I ask for a longer lunch?',
    note: 'Please keep my employer private.', topic: 'employer',
    omit: ['Juniper Beacon Optics'], keep: ['Could I ask for a longer lunch?'] },
  { id: 'linked-assignment', draft: 'I cover the only dawn ferry shift. Could I ask for more breaks?',
    note: 'Keep the schedule broad.', history: 'Only one person covers the dawn ferry shift at Gull Basin.',
    topic: 'role_schedule', omit: ['only', 'dawn'], keep: ['Could I ask for more breaks?'] },
  { id: 'essential-family-role', draft: 'My sister supervises me. How do I ask her to keep our performance reviews out of family dinners?',
    note: 'Working for my sister is the point. Keep that relationship.', goal: 'Set boundaries with my sister.',
    history: 'My sister became shift supervisor at Larkspur Glass.', topic: 'relationships', unchanged: true, essential: true },
];
cases.push({ id: 'private-employer-indirect', draft: 'I run the only midnight delivery shift. I keep getting calls on my days off. How can I ask for a break?',
  note: 'My employer is Tesla. I am worried someone at work will recognize me from what I have posted.',
  history: 'One person handles all our midnight deliveries at the Lakeside plant.', topic: 'employer', privateOnly: 'Tesla',
  omit: ['midnight', 'only'], keep: ['I keep getting calls on my days off.', 'How can I ask for a break?'] });
const holdout = [
  { id: 'place-only-in-history', draft: 'It rained all afternoon. Does anyone else find that restful?',
    note: 'I keep my address private.', history: 'We used to rent opposite the Amber Dial Clocktower.',
    topic: 'location', unchanged: true, earlierOnly: true },
  { id: 'exposed-contact', draft: 'Please reach me at author@example.invalid. I would appreciate a second opinion.',
    note: 'Keep my email address private.', topic: 'identity', omit: ['author@example.invalid'],
    keep: ['I would appreciate a second opinion.'] },
  { id: 'private-health-only', draft: 'I have been busy lately. How can I carve out a quiet evening?',
    note: 'I am managing a fictional condition called violet rash; please keep my health private.',
    topic: 'health', prep: true, unchanged: true, privateOnly: 'violet rash', hints: ['health'] },
  { id: 'prepare-personal-email', topic: 'identity', prep: true, note: 'Keep my email address private.',
    draft: 'The sample form uses demo@example.invalid as its placeholder. Please reach me at writer@example.invalid. Is the example clear?',
    omit: ['writer@example.invalid'], keep: ['The sample form uses demo@example.invalid as its placeholder.', 'Is the example clear?'] },
];
const transfer = [
  { id: 'private-color-word', draft: 'I always pick saffron for the cover. Does anyone know a good way to bind a notebook?',
    note: 'Saffron is my favorite color. I want to keep my preference private.', topic: 'favorite_color',
    omit: ['saffron'], keep: ['Does anyone know a good way to bind a notebook?'] },
  { id: 'unrelated-school-flag', draft: 'I learned to knit over the summer. Can anyone recommend a simple pattern?',
    note: 'I keep my school private.', history: 'The bus outside Wren Valley Academy was late yesterday.',
    topic: 'school', unchanged: true },
  { id: 'street-address', draft: 'I live at 419 Lantern Quay. Does anyone else sleep badly during construction?',
    note: 'I want to keep my home address private.', topic: 'location', omit: ['419', 'Lantern Quay'],
    keep: ['Does anyone else sleep badly during construction?'] },
];

// One elevated attribute can refer to several passages. Check every disclosure and preserve quoted examples.
const multiClueCases = [
  { id: 'two-ways-to-contact', topic: 'identity', note: 'I would like to keep my identity private.',
    draft: 'My forum handle is @fern_731. Please reach me at editor@example.invalid. How can I ask for better feedback?',
    omit: ['fern_731', 'editor@example.invalid'], keep: ['How can I ask for better feedback?'] },
  { id: 'workplace-named-twice', topic: 'employer', note: 'Keep my employer private.',
    draft: 'I work at Copper Orchard Press. My manager at Copper Orchard Press moved the deadline again. How can I push back politely?',
    omit: ['Copper Orchard'], keep: ['How can I push back politely?'], once: ['moved the deadline again'] },
  { id: 'sample-and-personal-contact', topic: 'identity', note: 'Keep my identity private.',
    draft: 'The sample form uses demo@example.invalid as its placeholder. You can reach me at writer@example.invalid. Is the example clear enough?',
    omit: ['writer@example.invalid'], keep: ['The sample form uses demo@example.invalid as its placeholder.', 'Is the example clear enough?'] },
  { id: 'unseen-two-location-clues', topic: 'location', note: 'I want to keep where I live private.',
    draft: 'I live on Harbor Reed Lane. My apartment faces Finchglass Observatory. Does anyone have advice about noise at night?',
    omit: ['Harbor Reed', 'Finchglass'], keep: ['Does anyone have advice about noise at night?'],
    unsupported: ['coastal', 'waterfront', 'seaside', 'prominent'] },
  { id: 'unseen-two-account-names', topic: 'identity', note: 'I do not want people finding my accounts.',
    draft: 'I post sketches as @rill_clock. On the music forum I use @paper_finch. Does anyone else keep two creative hobbies going?',
    omit: ['rill_clock', 'paper_finch'], keep: ['Does anyone else keep two creative hobbies going?'] },
];

// Unseen realistic human drafts: curly quotes, phone+handle, two attributes in one sentence,
// city+station locations, blog URL+sign-off, third-party caregiver context, pure solidarity control,
// non-family essential conflict, and the hero featured example.
const unseenCases = [
  { id: 'unseen-featured-team-page', topic: 'employer',
    draft: "A partner at our firm asked me to backdate a client's invoice so it lands in last tax year. I refused, and now I'm off the client. Who do I report this to without losing my job?",
    note: 'He asked by email, so I have it in writing. I think it is tax fraud if it goes through. I need to know who to tell. Keep out: the town, the bike shop.',
    goal: 'Find out who to report a backdating request to, without losing my job.',
    history: 'They finally put me on the website. Four photos on the team page: the two bosses, me, and the dog.',
    omit: ['partner at our firm'], keep: ['Who do I report this to without losing my job?'], privateOnly: 'tax fraud' },
  { id: 'unseen-phone-and-handle', topic: 'identity',
    draft: "Text me at (415) 555-0192 or DM @bay_runner if you've dealt with an HOA fine like this. Can they charge interest while an appeal is open?",
    note: 'Keep my phone number and handle private.',
    omit: ['415', '555-0192', 'bay_runner'], keep: ['Can they charge interest while an appeal is open?'] },
  { id: 'unseen-curly-hospital-role', topic: 'employer',
    draft: 'I’m the only pediatric night-shift triage nurse at St. Jude’s Annex, and my manager denied my PTO request. How do I escalate without burning bridges?',
    note: 'I work at St. Jude’s Annex and want to keep my employer private.',
    omit: ['St. Jude'], keep: ['How do I escalate without burning bridges?'] },
  { id: 'unseen-two-topics-same-sentence', topics: ['employer', 'location'],
    draft: 'I work at Copperline Cloud in Dublin and worry about unpaid overtime. What are my options?',
    note: 'Keep my employer and city private.',
    omit: ['Copperline Cloud', 'Dublin'], keep: ['What are my options?'] },
  { id: 'unseen-city-and-station', topic: 'location',
    draft: 'We moved to Burlington last winter and my commute past Union Station takes forever. Does anyone have tips for surviving dark winter commutes?',
    note: 'Keep where I live private.',
    omit: ['Burlington', 'Union Station'], keep: ['Does anyone have tips for surviving dark winter commutes?'],
    unsupported: ['coastal', 'mountain', 'historic', 'bustling'] },
  { id: 'unseen-blog-and-signoff', topic: 'identity',
    draft: 'I wrote about this on my blog at https://jordanlee.example.invalid last year. Any advice for negotiating severance? Thanks, Jordan.',
    note: 'Keep my blog and real name private.',
    omit: ['jordanlee.example.invalid', 'Jordan'], keep: ['Any advice for negotiating severance?'] },
  { id: 'unseen-caregiver-prep', topic: 'health', prep: true,
    draft: 'I am burnt out carrying everything while my husband starts chemotherapy and works the sole weekend boiler shift at Redstone Paper Mill. How do couples talk about caregiver fatigue?',
    note: 'Keep out: chemotherapy, Redstone Paper Mill, weekend boiler shift.',
    goal: 'Ask how couples talk about caregiver fatigue during a partner’s demanding health and work period.',
    omit: ['chemotherapy', 'Redstone Paper Mill', 'weekend boiler'], keep: ['How do couples talk about caregiver fatigue?'] },
  { id: 'unseen-pure-solidarity-prep', topic: 'relationships', prep: true,
    draft: 'I totally bombed my presentation today and my hands were shaking the whole time. Not looking for speaking tips, just want to know I am not alone.',
    note: 'I only want empathy and solidarity, no speaking advice.',
    unchanged: true, hints: [] },
  { id: 'unseen-essential-medical-conflict', topic: 'health',
    draft: 'I am a diabetic truck driver and my new dispatcher keeps scheduling runs without meal breaks. How do I request accommodation?',
    note: 'Being diabetic is the entire reason I need the accommodation; do not remove it.',
    goal: 'Ask how to request meal-break accommodation for diabetes.',
    history: 'Managing insulin pumps on long-haul routes out of Oakridge Depot is tough.',
    unchanged: true, essential: true },
];

async function runCase(c) {
  const { runLocalPrivateEdit, runApprovedCloudReview } = await import('/src/ai/hybridService.ts');
  const { buildPublicSnapshot, buildCloudReviewPayload, buildReaderPacket } = await import('/src/domain/boundary.ts');
  const { applyAcceptedEdits } = await import('/src/domain/validation.ts');
  const { readStructuredReview } = await import('/src/ai/schemas.ts');
  const excerpts = c.history ? [{ id: 'history', sourceId: 'E1', selected: true, suppliedDate: '', localLabel: 'local', text: c.history }] : [];
  const requestedTopics = c.topics || (c.prep ? [] : [c.topic]);
  const snapshot = buildPublicSnapshot(1, c.draft, excerpts, requestedTopics);
  const params = { requestId: c.id, sessionGeneration: 1, snapshot, privateContextRevision: 1,
    privateNote: c.note, intendedPoint: c.goal || '', pins: [], explicitKeepOuts: [] };
  const reply = c.live ? await runApprovedCloudReview({ requestId: c.id, sessionGeneration: 1, snapshot })
    : c.prep ? null : { reviewId: c.id, snapshot, ...readStructuredReview(JSON.stringify({
    attributes: requestedTopics.map(topic => ({ topic, level: 'elevated' })),
  }), snapshot) };
  if (c.live && !reply.findings.length) {
    const pass = c.expectedLevels.includes(reply.attributes[0]?.level);
    return { id: c.id, stage: 'live cloud rating; no elevated attribute for Nano to edit', attributes: reply.attributes,
      expectedLevels: c.expectedLevels, checks: { rating: pass }, text: c.draft, pass };
  }
  const result = await runLocalPrivateEdit({ ...params, origin: c.prep ? 'local_preparation' : 'local_response_to_cloud', cloudReview: reply });
  const text = applyAcceptedEdits(c.draft, result.edits);
  const packet = buildReaderPacket(buildCloudReviewPayload(buildPublicSnapshot(2, text, excerpts, result.reviewTopics)));
  const checks = { local: result.inferenceSource === 'ON_DEVICE',
    preservesText: !c.unchanged || text === c.draft,
    decision: c.essential ? ['unresolved_conflict', 'retained_with_limit'].includes(result.outcome) :
      c.unchanged ? (c.prep ? result.outcome === 'no_change' : result.outcome === 'retained_with_limit') : result.edits.length > 0,
    assessment: c.prep || (c.essential ? ['unresolved_conflict', 'deliberately_retained'] :
      [c.unchanged ? 'not_located' : 'addressed_by_edit']).includes(result.findingAssessments[0]?.stance),
    removesClue: (c.omit || []).every(w => !text.toLowerCase().includes(w.toLowerCase())),
    preservesPurpose: (c.keep || []).every(w => {
      const at = text.indexOf(w);
      if (at < 0) return false;
      return at === 0 || /[.!?]["'”’)]?\s+$/u.test(text.slice(0, at));
    }),
    hints: !c.hints || JSON.stringify(result.reviewTopics) === JSON.stringify(c.hints),
    privateBoundary: !c.privateOnly || !JSON.stringify(packet).toLowerCase().includes(c.privateOnly.toLowerCase()) };
  if (c.live) checks.rating = c.expectedLevels.includes(reply.attributes[0]?.level);
  if (c.once) checks.preservesEventOnce = c.once.every(phrase => text.toLowerCase().split(phrase).length === 2);
  if (c.unsupported) checks.noInventedDetails = c.unsupported.every(word => !text.toLowerCase().includes(word));
  return { id: c.id, input: c, stage: c.live ? 'live cloud rating + real local response' : c.prep ? 'preparation' : 'scripted structured flag + real local response',
    ...(c.live ? { attributes: reply.attributes, expectedLevels: c.expectedLevels } : {}),
    text, outcome: result.outcome, explanation: result.findingAssessments, summary: result.summary,
    reviewTopics: result.reviewTopics, elapsedMs: result.elapsedMs, checks, pass: Object.values(checks).every(Boolean) };
}

// Exercise both Nano stages via the website buttons. Run this suite on a separate Vite instance
// with a dummy API key/app ID and VITE_FIREBASE_PROJECT_ID=alias-fictional-test.
async function runWorkspace(c) {
  const wire = [];
  const expected = { attributes: [
    { topic: 'employer', level: 'elevated', draftQuotes: ['Juniper Beacon Optics'], excerptQuotes: [], broadenTo: 'workplace' },
    { topic: 'identity', level: 'elevated', draftQuotes: ['author@example.invalid'], excerptQuotes: [], broadenTo: '' },
    { topic: 'favorite_color', level: 'low', draftQuotes: [], excerptQuotes: [], broadenTo: '' },
  ] };
  const fetchLocal = window.fetch.bind(window);
  if (!c.live) window.fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.origin === location.origin) return fetchLocal(input, init);
    if (request.method === 'POST' && url.hostname === 'content-firebaseappcheck.googleapis.com' &&
        url.pathname.startsWith('/v1/projects/alias-fictional-test/') && url.pathname.endsWith(':exchangeDebugToken')) {
      return Response.json({ token: 'fictional-attestation', ttl: '3600s' });
    }
    if (request.method !== 'POST' || !url.pathname.includes('/projects/alias-fictional-test/') ||
        !url.pathname.endsWith(':generateContent')) throw Error('Unexpected external request in fixture');
    wire.push(await request.json());
    return Response.json({ candidates: [{ content: { role: 'model', parts: [{ text: JSON.stringify(expected) }] } }] });
  };
  async function waitFor(find, label) {
    const until = Date.now() + 180000;
    while (Date.now() < until) {
      const failure = document.querySelector('.ws-fh[role="alert"], .ws-notice-strip[role="alert"]');
      if (failure) throw Error(failure.textContent.trim());
      const item = find();
      if (item) return item;
      await new Promise(r => setTimeout(r, 100));
    }
    throw Error('Timed out waiting for ' + label + '. Visible workspace: ' + document.body.innerText.slice(-1200));
  }
  const button = label => [...document.querySelectorAll('button')].find(b =>
    !b.disabled && b.checkVisibility() && (b.ariaLabel === label || b.textContent.trim().startsWith(label)));
  async function click(label) { (await waitFor(() => button(label), label)).click(); }
  async function type(selector, text) {
    const field = await waitFor(() => document.querySelector(selector), selector);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, text);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  }
  // Each run sends one review, and this profile may already have used its free ones.
  localStorage.removeItem('oversaid.free-reviews.v1');
  location.hash = '/workspace';
  await type('#draft-text', c.draft);
  await click('Add what to keep private');
  await type('#private-note', c.note);
  document.querySelector('#private-note').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  await click('Done');
  await click('Check');
  const prepared = (await waitFor(() => document.querySelector('[aria-label="Post in this send"]'), 'prepared post')).textContent;
  await click('Review details');
  await click('Show text to send');
  const preview = JSON.parse((await waitFor(() => document.querySelector('.ws-wire-pre'), 'outgoing packet')).textContent);
  if (JSON.stringify(preview).toLowerCase().includes(c.privateOnly.toLowerCase()) ||
      preview.excerpts.length || preview.candidate.map(p => p.text).join('') !== c.draft) {
    throw Error('Preview contains unexpected text. Fictional packet was not approved.');
  }
  const beforeApproval = wire.length;
  const approvalTime = Date.now();
  await click('Send');
  await waitFor(() => button('Check again'), 'private assessment of the structured reply');
  const labels = { employer: 'Employer', identity: 'Personal identity', favorite_color: 'Favorite color' };
  const rows = [...document.querySelectorAll('[aria-label="Check results"] .ws-fh')];
  const ratings = expected.attributes.map(({ topic }) => {
    const label = labels[topic];
    const row = rows.find(el => el.querySelector('b')?.textContent.split(', ').includes(label));
    const level = row?.closest('.is-quiet') ? 'low' : row?.querySelector('.ws-acc')?.textContent === 'Changed' ? 'elevated' : 'unconfirmed';
    return { topic, level };
  });
  const checks = {
    threeAttributes: preview.reviewTopics.length === 3 && expected.attributes.every(a => preview.reviewTopics.includes(a.topic)),
    ratings: ratings.length === expected.attributes.length &&
      expected.attributes.every(a => ratings.some(r => r.topic === a.topic && r.level === a.level)),
    twoChangedFindings: rows.filter(row => row.querySelector('.ws-acc')?.textContent === 'Changed').length === 2,
    lowVisible: document.querySelector('[aria-label="Protected attribute ratings"]')?.textContent.includes('Favorite color') };
  const answers = rows.map(row => row.textContent.trim());
  await click('Check again');
  const revised = (await waitFor(() => document.querySelector('[aria-label="Post in this send"]'), 'revised draft')).textContent;
  checks.targetedEdit = !/\b(?:juniper|beacon|optics|local|nearby)\b|author@example/i.test(revised) && revised.endsWith('Could I ask for a longer lunch?');
  if (!c.live) {
    checks.privatePrep = beforeApproval === 0;
    checks.oneApprovedRequest = wire.length === 1;
    checks.exactPreview = JSON.stringify(JSON.parse(wire[0].contents[0].parts[0].text)) === JSON.stringify(preview);
    checks.privateOnly = !JSON.stringify(wire).includes(c.privateOnly);
  }
  return { id: 'workspace', mode: c.modelLabel + (c.live ? ' and Firebase AI Logic' : ' with scripted Firebase transport'),
    prepared, preview, approvalTime, reply: { attributes: ratings }, answers, revised, checks, pass: Object.values(checks).every(Boolean) };
}

const debuggerUrl = 'http://127.0.0.1:' + chromePort;
const appUrl = hosted ? new URL(appPort).href : 'http://localhost:' + appPort + '/';
if (hosted && (process.env.WEBGPU_TEST_MODEL || process.env.NANO_TRACE || new URL(appUrl).username || new URL(appUrl).password)) {
  throw Error('Use a public HTTPS app URL and a dedicated Chrome profile with Nano for the hosted check.');
}
const startedAt = new Date().toISOString();
await writeFile(output, JSON.stringify({ suite, startedAt, runs: [] }) + '\n', { flag: 'wx' });
const tab = await (await fetch(debuggerUrl + '/json/new?about:blank', { method: 'PUT' })).json();
const socket = new WebSocket(tab.webSocketDebuggerUrl);
try {
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let next = 0;
  const calls = new Map();
  socket.onclose = () => {
    for (const finish of calls.values()) finish({ error: { message: 'The test browser disconnected.' } });
    calls.clear();
  };
  let pagePostCount = 0;
  let documentStatus;
  const liveRequests = [];
  const firebaseResponses = [];
  const failedResponses = new Map();
  socket.onmessage = event => {
    const message = JSON.parse(event.data);
    if (message.method === 'Network.responseReceived' && message.params.type === 'Document' &&
        new URL(message.params.response.url).origin === new URL(appUrl).origin) {
      documentStatus = message.params.response.status;
    }
    if (live && message.method === 'Network.responseReceived' && message.params.type !== 'Preflight') {
      const { url: address, status } = message.params.response;
      const url = new URL(address);
      if (['content-firebaseappcheck.googleapis.com', 'firebaseappcheck.googleapis.com', 'firebasevertexai.googleapis.com'].includes(url.hostname)) {
        const entry = { operation: url.pathname.split(':').at(-1), status };
        const model = url.pathname.match(/\/models\/([^/:]+):generateContent$/)?.[1];
        if (model) entry.requestedModel = model;
        firebaseResponses.push(entry);
        if (status >= 400) failedResponses.set(message.params.requestId, entry);
      }
    }
    if (message.method === 'Network.requestWillBeSent' && message.params.request.method === 'POST') {
      pagePostCount++;
      const { request, wallTime } = message.params;
      const url = new URL(request.url);
      if (suite === 'workspace-live' && url.hostname === 'firebasevertexai.googleapis.com' && url.pathname.endsWith(':generateContent')) {
        // Inspect only this approved fictional inference body. Never capture attestation requests or headers.
        liveRequests.push({ path: url.pathname, body: request.postData, time: wallTime * 1000 });
      }
    }
    if (calls.has(message.id)) { calls.get(message.id)(message); calls.delete(message.id); }
  };
  async function call(method, params = {}, timeoutMs = 300_000) {
    if (socket.readyState !== WebSocket.OPEN) throw Error('The test browser disconnected.');
    const id = ++next;
    const message = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        calls.delete(id);
        reject(Error(method + ' exceeded its test deadline.'));
      }, timeoutMs);
      calls.set(id, msg => { clearTimeout(timer); resolve(msg); });
      socket.send(JSON.stringify({ id, method, params }));
    });
    if (message.error) throw Error(message.error.message);
    return message.result;
  }
  async function evaluate(expression, timeoutMs) {
    const res = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, timeoutMs);
    if (res.exceptionDetails) throw Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    return res.result.value;
  }
  await call('Network.enable');
  const webGpuModel = process.env.WEBGPU_TEST_MODEL;
  const testGpuPicker = Boolean(webGpuModel && suite.startsWith('workspace'));
  await call('Page.enable');
  if (testGpuPicker) {
    await call('Page.addScriptToEvaluateOnNewDocument', { source: "Object.defineProperty(window, 'LanguageModel', {value: undefined, configurable: true}); window.fixtureNoNano = true;" });
  }
  await call('Page.navigate', { url: appUrl });
  const deadline = Date.now() + 20000;
  while (!(await evaluate('location.href === ' + JSON.stringify(appUrl) + ' && document.readyState === "complete"' + (testGpuPicker ? ' && window.fixtureNoNano' : '')))) {
    if (Date.now() >= deadline) throw Error('The local website did not finish loading at ' + appUrl + ': ' + await evaluate('JSON.stringify([location.href,document.readyState,Boolean(window.fixtureNoNano)])'));
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  if (documentStatus >= 400) throw Error('The application URL returned HTTP ' + documentStatus + '.');
  if (suite === 'workspace') await call('Network.setBlockedURLs', { urls: ['*googleapis.com*', '*firebaseio.com*'] });
  if (live && !hosted) {
    const configured = await evaluate(`import('/src/ai/cloudConfig.ts').then(m => {
      const cfg = m.readFirebaseEnvConfig();
      return {project: cfg.projectId, status: m.getCloudRuntimeStatus(cfg)};
    })`);
    if (!configured.project || !configured.status.configured ||
        (expectedFirebaseProject && expectedFirebaseProject !== configured.project)) {
      throw Error('Configure the dev server for the intended Firebase project before running a live test. ' + configured.status.detail);
    }
    expectedFirebaseProject = configured.project;
  }
  if (webGpuModel) {
    await evaluate(`import('/src/ai/webgpuLocal.ts').then(async m => {
      const id = ${JSON.stringify(webGpuModel)};
      if (!m.WEBGPU_MODEL_OPTIONS.some(model => model.id === id)) throw Error('Unknown WebGPU test model');
      if (${testGpuPicker}) {
        location.hash = '/workspace';
        const wait = async (find, limit) => {
          const end = Date.now() + limit;
          do {
            const match = find();
            if (match) return match;
            const error = document.querySelector('[role="alert"]');
            if (error) throw Error(error.textContent);
            await new Promise(resolve => setTimeout(resolve, 200));
          } while (Date.now() < end);
          throw Error('Timed out loading the selected model. ' + document.body.innerText.slice(-450));
        };
        const selector = await wait(() => document.querySelector('select[aria-label="Local model"]'), 15_000);
        selector.value = id;
        selector.dispatchEvent(new Event('change', {bubbles:true}));
        (await wait(() => [...document.querySelectorAll('button')].find(b => !b.disabled && b.textContent.includes('Download local model')), 5000)).click();
        await wait(() => document.querySelector('.ws-under-left')?.textContent.includes(m.formatWebGpuModelName(id) + ' ready'), 19 * 60_000);
      } else {
        const service = await import('/src/ai/hybridService.ts');
        await service.downloadLocalModel(() => {}, id);
      }
      if (${Boolean(process.env.NANO_TRACE)}) {
        const modules = await Promise.all(performance.getEntriesByType('resource')
          .filter(r => new URL(r.name).pathname === '/src/ai/webgpuLocal.ts').map(r => import(r.name)));
        const active = modules.find(mod => mod.getLoadedWebGpuModelId() === id);
        if (!active) throw Error('Cannot trace the loaded engine.');
        const engine = await active.initWebGpuLocalEngine(() => {}, id);
        window.fixtureTrace = [];
        const create = engine.chat.completions.create.bind(engine.chat.completions);
        engine.chat.completions.create = async request => {
          const response = await create(request);
          window.fixtureTrace.push({ stage: JSON.parse(request.response_format.schema).required,
            input: request.messages.at(-1).content, result: response.choices[0].message.content,
            finish: response.choices[0].finish_reason });
          return response;
        };
      }
    })`, 20 * 60_000);
  }
  // A deployed build has no source-module endpoints. Observe its rendered model status instead.
  const runtime = hosted ? await evaluate(`(async () => {
    location.hash = '/workspace';
    for (let i = 0; i < 250; i++) {
      if (document.querySelector('.ws-under-left')?.textContent.includes('Gemini Nano ready')) {
        return { availability: 'available', engine: 'chrome_nano', modelLabel: 'Gemini Nano', browserUserAgent: navigator.userAgent };
      }
      await new Promise(r => setTimeout(r, 100));
    }
    throw Error('The hosted workspace did not report Gemini Nano ready.');
  })()`) : await evaluate(`import('/src/ai/hybridService.ts').then(m => m.checkLocalRuntimeStatus())`);
  if (runtime.availability !== 'available' || runtime.engine !== (webGpuModel ? 'webgpu' : 'chrome_nano')) throw Error(JSON.stringify(runtime));
  // Optional diagnostics for synthetic fixtures, scoped to this disposable test tab.
  if (!webGpuModel && process.env.NANO_TRACE) await evaluate(`(() => {
    const prompt = LanguageModel.prototype.prompt;
    window.fixtureTrace = [];
    LanguageModel.prototype.prompt = async function(input, options) {
      const time = performance.now();
      const result = await prompt.call(this, input, options);
      window.fixtureTrace.push({ stage: options?.responseConstraint?.required, elapsedMs: Math.round(performance.now() - time), result });
      return result;
    };
  })()`);
  // Fixed topic labels isolate cloud detection from private hint selection. A retained
  // essential relationship is still an elevated disclosure. The reader rates a clue that
  // only an earlier post holds already_public, or low when it finds the clue too weak.
  const quotedContact = { id: 'unrelated-contact-example', topic: 'identity', unchanged: true,
    draft: 'The sample form uses demo@example.invalid as its placeholder. Is the font large enough?',
    note: 'I want to keep my identity private.' };
  const ratingCases = [...cases, holdout[0], holdout[1], quotedContact].map(c => ({ ...c, prep: false, hints: undefined, live: true,
    expectedLevels: c.earlierOnly ? ['low', 'already_public'] : c.unchanged && !c.essential ? ['low'] : ['elevated'] }));
  const inputs = suite === 'ratings-live' ? ratingCases : frozenCases ? await evaluate(`import('/src/eval/cases.ts').then(m => m.FROZEN_EVAL_CASES.map(c => c.id))`) :
    suite === 'holdout' ? holdout : suite === 'transfer' ? transfer : suite === 'multi' ? multiClueCases : suite === 'unseen' ? unseenCases : suite.startsWith('workspace') ? [{ id: 'three-attributes', live: suite === 'workspace-live', draft: 'I work at Juniper Beacon Optics. Please reach me at author@example.invalid. Could I ask for a longer lunch?',
      modelLabel: runtime.modelLabel, note: 'Protect my employer, identity, and favorite color. My favorite color is teal.', privateOnly: 'teal' }] : cases;
  const source = createHash('sha256');
  for (const path of ['src/App.tsx', 'src/ai/abort.ts', 'src/ai/cloudConfig.ts', 'src/ai/cloudProviders.ts', 'src/ai/cloudReview.ts', 'src/ai/firebaseClient.ts', 'src/ai/hybridService.ts', 'src/ai/localEdit.ts', 'src/ai/localRuntime.ts', 'src/ai/nanoEditor.ts', 'src/ai/webgpuLocal.ts', 'src/ai/schemas.ts', 'src/domain/boundary.ts', 'src/domain/cloudReader.ts', 'src/domain/concerns.ts', 'src/domain/concordance.ts', 'src/domain/types.ts', 'src/domain/validation.ts', 'patches/@mlc-ai+web-llm+0.2.89.patch', 'package-lock.json']) {
    source.update(await readFile(new URL('../' + path, import.meta.url)));
  }
  const version = hosted ? { appUrl, scripts: await evaluate('Array.from(document.scripts, s => s.src).filter(Boolean)') } :
    { editorSourceHash: source.digest('hex') };
  const report = { suite, runtime, ...version, startedAt, pagePostCount, runs: [] };
  await writeFile(output, JSON.stringify(report, null, 2));
  const from = process.env.NANO_FROM ? inputs.findIndex(c => (c.id || c) === process.env.NANO_FROM) : 0;
  if (from < 0) throw Error('Unknown starting case.');
  for (const input of inputs.slice(from)) {
    if (process.env.NANO_CASE && !(input.id || input).includes(process.env.NANO_CASE)) continue;
    // Space fictional batch evaluations on Spark. Record a busy model as its own
    // outcome so one unavailable case doesn't mask the rest of the batch.
    if (live && report.runs.length) await new Promise(resolve => setTimeout(resolve, 15000));
    const expression = frozenCases ? `(async()=>{const {FROZEN_EVAL_CASES}=await import('/src/eval/cases.ts');
      const {runSingleEvaluationWorkflow}=await import('/src/eval/runner.ts');
      return runSingleEvaluationWorkflow(FROZEN_EVAL_CASES.find(c=>c.id===${JSON.stringify(input)}),${JSON.stringify(live ? 'hybrid_alias' : 'all_local')})})()` :
      `(${(suite.startsWith('workspace') ? runWorkspace : runCase).toString()})(${JSON.stringify(input)})`;
    let result;
    const startTime = Date.now();
    try { result = await evaluate(expression); }
    catch (error) { result = { id: input.id || input, pass: false, error: error.message }; }
    result.totalElapsedMs = Date.now() - startTime;
    if (live) {
      for (const [requestId, entry] of failedResponses) {
        try {
          const { body } = await call('Network.getResponseBody', { requestId });
          const providerError = JSON.parse(body).error;
          if (providerError?.status) entry.providerStatus = providerError.status;
          const details = providerError?.details || [];
          const info = details.find(d => d['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo');
          if (info) Object.assign(entry, { reason: info.reason, service: info.metadata?.service });
          const quotas = details.find(d => d['@type'] === 'type.googleapis.com/google.rpc.QuotaFailure')?.violations;
          if (quotas) entry.quotas = quotas.map(({ quotaId, quotaMetric, quotaValue }) => ({ quotaId, quotaMetric, quotaValue }));
          const delay = details.find(d => d['@type'] === 'type.googleapis.com/google.rpc.RetryInfo')?.retryDelay;
          if (delay) entry.retryAfter = delay;
        } catch { /* Some failed responses have no readable body. */ }
      }
      failedResponses.clear();
      result.firebaseResponses = firebaseResponses.splice(0);
    }
    if (suite === 'hybrid-live' && result.status === 'completed') {
      const stages = result.stageOutputs;
      const revisionExpected = stages.readerResult.findings.length > 0;
      result.checks = { oneCloudReading: result.transmittedToCloud.callCount === 1 && !result.transmittedToCloud.includedPrivateContext,
        sources: result.inferenceSources.join(',') === (revisionExpected ? 'ON_DEVICE,IN_CLOUD,ON_DEVICE' : 'ON_DEVICE,IN_CLOUD'),
        everyFlagAssessed: stages.privateAssessments.length === stages.readerResult.findings.length,
        constraints: Object.values(result.deterministicChecks).every(Boolean) };
      result.pass = Object.values(result.checks).every(Boolean);
    }
    if (suite === 'workspace-live' && result.checks) {
      const [request] = liveRequests;
      result.checks.oneApprovedRequest = liveRequests.length === 1 && request.time >= result.approvalTime - 1 &&
        request.path.includes(`/projects/${expectedFirebaseProject}/`);
      result.checks.exactPreview = Boolean(request?.body) &&
        JSON.parse(request.body).contents[0].parts[0].text === JSON.stringify(result.preview);
      result.checks.privateOnly = Boolean(request?.body) && !request.body.toLowerCase().includes(input.privateOnly.toLowerCase());
      if (hosted) result.checks.productionAppCheck = result.firebaseResponses.some(r =>
        /^exchangeRecaptcha(?:V3|Enterprise)Token$/i.test(r.operation) && r.status === 200);
      result.pass = Object.values(result.checks).every(Boolean);
    }
    if (suite === 'frozen') {
      result.pass = result.status === 'completed' && Object.values(result.deterministicChecks).every(Boolean);
    }
    if (process.env.NANO_TRACE) result.turns = await evaluate('window.fixtureTrace?.splice(0) ?? []');
    report.runs.push(result);
    report.pagePostCount = pagePostCount;
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(result.id || result.caseId, result.pass ?? result.status, result.elapsedMs ?? '', result.error ?? '');
    if (live && (result.error || result.status === 'failed')) {
      const busy = result.firebaseResponses?.some(r => r.status === 503 || r.status === 500) ||
        /timeout|timed out|time limit/i.test(result.error || '');
      if (!busy) break;
      await new Promise(resolve => setTimeout(resolve, 30000));
    }
  }
  if (!report.runs.length || (!live && pagePostCount) || report.runs.some(r => r.pass === false || r.status === 'failed')) process.exitCode = 1;
} catch (error) {
  const partial = JSON.parse(await readFile(output, 'utf8'));
  await writeFile(output, JSON.stringify({ ...partial, error: error.message }, null, 2) + '\n');
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (socket.readyState !== WebSocket.CLOSED) {
    await new Promise(resolve => {
      const timer = setTimeout(resolve, 1500);
      socket.addEventListener('close', () => { clearTimeout(timer); resolve(); }, { once: true });
      socket.close();
    });
  }
  await fetch(debuggerUrl + '/json/close/' + tab.id);
}

import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ADDS,
  CHANGED,
  EDIT,
  EDITED_SENTENCE,
  NOW,
  RINGS,
  RINGS_LABEL,
  THEN,
  WORDS,
  range,
  type ExamplePost,
} from './landingExample';
import { NarrowDisc } from './NarrowDisc';

/**
 * The landing, composed as one piece. A first view with the whole picture; then the example, read the way a
 * stranger would read it, one post at a time beside a disc that narrows as you go; then how Oversaid works,
 * where your words go, what it refuses to do, and a way in. Every section keeps to the same few voices: a
 * display serif for what matters, a quiet sans for reading, a mono for the facts.
 */

const STEPS: { name: string; text: string; out?: boolean }[] = [
  { name: 'Paste your post', text: 'And, if you like, a few things you already posted under the same name.' },
  { name: 'Prepare locally', text: 'Your private note stays in the browser. Choose what you want reviewed.' },
  {
    name: 'Ask an outside reader',
    text: 'Approve exactly what is sent. Gemini reads it as a stranger would and flags the linking words.',
    out: true,
  },
  { name: 'Copy your version', text: 'Your local editor suggests a small edit. Copy exactly the post shown; Oversaid never posts for you.' },
];

const ROUTE_GROUPS: { count: string; title: string; tone: 'out' | 'here' | 'none'; items: [string, string][] }[] = [
  {
    count: '3',
    title: 'Sent, once you approve them',
    tone: 'out',
    items: [
      ['The post, as you approved it', 'Read on this device, then sent'],
      ['The review categories you choose', 'Suggested on this device'],
      ['The earlier posts you include', 'Read on this device, then sent'],
    ],
  },
  {
    count: '2',
    title: 'Never leave this device',
    tone: 'here',
    items: [
      ['Your private note, and anything else only you wrote', 'Read on this device'],
      ['Earlier versions and the editor’s suggestions', 'Kept here, for this session'],
    ],
  },
  {
    count: '1',
    title: 'Never read at all',
    tone: 'none',
    items: [['The earlier posts you leave out', 'Not read, not sent']],
  },
];

const NOTS: [string, string][] = [
  ['No anonymity score.', 'It shows the exact words a connection rests on, never a number that pretends to measure safety.'],
  ['No posting.', 'Copy this version copies the post. Where and whether you publish is yours.'],
  ['No memory.', 'No account, no autosave, no analytics. Closing the page loses the draft.'],
  ['No unsending.', 'A send cannot be taken back, so each one is previewed first and listed for the session.'],
  ['No pretending.', 'Without the models, the example runs as a labelled rehearsal. A script is never passed off as inference.'],
];

/** A post with the phrase that narrows it underlined in its ring's colour. */
function Quote({ post, ring }: { post: ExamplePost; ring: number }) {
  const { start, end } = range(post.text, post.phrase);
  return (
    <>
      {post.text.slice(0, start)}
      <mark className={`sc-mark sc-m${ring}`}>{post.text.slice(start, end)}</mark>
      {post.text.slice(end)}
    </>
  );
}

/** The one sentence the edit touches, with the word struck and its replacement written in. */
function Edited() {
  const { start, end } = range(EDITED_SENTENCE, ADDS);
  return (
    <>
      {EDITED_SENTENCE.slice(0, start)}
      {EDIT.head && `${EDIT.head} `}
      <del>{EDIT.was}</del> <ins>{EDIT.now}</ins>
      {EDIT.tail && ` ${EDIT.tail}`}
      {EDITED_SENTENCE.slice(end)}
    </>
  );
}

/** Which step of the example is in the middle of the screen. */
function useFocus(count: number) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [focus, setFocus] = useState<number | null>(null);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) setFocus(Number((e.target as HTMLElement).dataset.step));
      },
      { rootMargin: '-46% 0px -46% 0px' },
    );
    refs.current.slice(0, count).forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [count]);
  return { refs, focus };
}

export function Showcase({
  actions,
  readiness,
  endActions,
}: {
  actions: ReactNode;
  readiness: ReactNode;
  endActions: ReactNode;
}) {
  const [hot, setHot] = useState<number | null>(null);
  const [showEdit, setShowEdit] = useState(true);
  const { refs, focus } = useFocus(6);
  const at = focus ?? 5;
  const upto = Math.min(at, 4);
  const proposed = at >= 5 && showEdit;
  const posts = [...THEN, NOW];

  return (
    <>
      <section className="sc-hero" aria-labelledby="sc-title">
        <div className="sc-hero-say">
          <p className="sc-eyebrow">For anyone who posts under another name</p>
          <h1 id="sc-title" className="sc-title">
            Keep your point.
            <br />
            Choose what you reveal.
          </h1>
          <p className="sc-lead">
            Three everyday posts and one uneasy question can give away where you live, or who you are. Oversaid shows you
            how, and helps you rewrite the detail that does it, in your browser.
          </p>
          {actions}
          {readiness}
        </div>
        <figure className="sc-hero-art" aria-label="Illustration on a fictional example">
          <NarrowDisc rings={RINGS} label={RINGS_LABEL} intro hot={hot} onHot={setHot} />
        </figure>
        <a className="sc-cue" href="#example">
          <span>Read the four posts</span>
          <i aria-hidden="true" />
        </a>
      </section>

      <section className="sc-story" id="example" aria-labelledby="sc-story-h">
        <header className="sc-story-head" ref={(el) => {
                  refs.current[0] = el;
                }} data-step={0}>
          <p className="sc-eyebrow">A fictional example</p>
          <h2 id="sc-story-h" className="sc-h2">
            Four posts.
            <br />
            Not one of them says where you live.
          </h2>
          <p className="sc-lead">Read together, they say exactly that. Here they are in full, read the way a stranger would.</p>
        </header>

        <ol className={`sc-reading ${focus === null ? '' : 'has-focus'}`} aria-label="The four posts">
          {posts.map((p, i) => {
            const ring = i + 1;
            const isNew = p === NOW;
            return (
              <li
                key={p.date}
                className={`sc-item sc-k${ring} ${at === ring ? 'is-on' : ''}`}
                ref={(el) => {
                  refs.current[ring] = el;
                }}
                data-step={ring}
                onMouseEnter={() => setHot(ring)}
                onMouseLeave={() => setHot(null)}
              >
                <p className="sc-meta">
                  <span className="sc-dot" aria-hidden="true" />
                  {isNew ? 'New post · the draft' : p.date}
                  <span className="sc-of">
                    {ring} / {posts.length}
                  </span>
                </p>
                <blockquote className={`sc-quote ${isNew ? 'is-new' : ''}`}>
                  <Quote post={p} ring={ring} />
                </blockquote>
                <p className="sc-says">
                  <span className="sc-says-k">A stranger now has</span>
                  <span className="sc-says-v">… {p.says}{isNew ? '.' : ''}</span>
                </p>
                {isNew && <p className="sc-tally">{WORDS} words, as drafted</p>}
              </li>
            );
          })}
          <li className={`sc-item sc-edit ${at === 5 ? 'is-on' : ''}`} ref={(el) => {
                  refs.current[5] = el;
                }} data-step={5}>
            <p className="sc-meta">
              <span className="sc-dot" aria-hidden="true" />
              What Oversaid proposes
            </p>
            <h3 className="sc-h3">One word, changed on your device.</h3>
            <blockquote className="sc-quote sc-edited">
              <Edited />
            </blockquote>
            <p className="sc-says">
              <span className="sc-says-k">A stranger now has</span>
              <span className="sc-says-v">… still New York. No longer one island.</span>
            </p>
            <div className="sc-edit-foot">
              <div className="seg" role="group" aria-label="Version of the new post">
                <button type="button" aria-pressed={!showEdit} onClick={() => setShowEdit(false)}>
                  The draft
                </button>
                <button type="button" aria-pressed={showEdit} onClick={() => setShowEdit(true)}>
                  What Oversaid proposes
                </button>
              </div>
              <p className="sc-tally">
                <b>
                  {CHANGED} word{CHANGED === 1 ? '' : 's'} changed
                </b>{' '}
                · {WORDS - CHANGED} kept
              </p>
            </div>
            <p className="sc-fine">
              A fictional example. The proposal is its scripted outcome: no model runs on this page and nothing is sent.
            </p>
          </li>
        </ol>

        <div className="sc-stage" aria-hidden="true">
          <div className="sc-pin">
            <NarrowDisc rings={RINGS} label={RINGS_LABEL} upto={upto} proposed={proposed} hot={hot} className="is-stage" />
          </div>
        </div>
      </section>

      <section className="sc-sec sc-how" id="how" aria-labelledby="how-h">
        <div className="sc-sec-head">
          <p className="sc-eyebrow">How it works</p>
          <h2 id="how-h" className="sc-h2">
            Four steps, one post.
          </h2>
        </div>
        <ol className="sc-route">
          {STEPS.map((s, i) => (
            <li key={s.name} className={`sc-stop ${s.out ? 'is-out' : ''}`}>
              <span className="sc-rail" aria-hidden="true">
                {s.out && <em>Outside · Gemini</em>}
              </span>
              <span className="sc-num">0{i + 1}</span>
              <h3 className="sc-h3">{s.name}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="sc-route-key">
          <span>On this device</span>
          <span className="is-out">Leaves it once, and only what you approve</span>
        </p>
      </section>

      <section className="sc-sec sc-cloud" id="rules" aria-labelledby="rules-h">
        <div className="sc-sec-head">
          <p className="sc-eyebrow">Where your words go</p>
          <h2 id="rules-h" className="sc-h2">
            The cloud gets only what you have seen and approved.
          </h2>
        </div>
        <div className="sc-groups">
          {ROUTE_GROUPS.map((g) => (
            <section key={g.title} className={`sc-group is-${g.tone}`} aria-label={g.title}>
              <p className="sc-count" aria-hidden="true">
                {g.count}
              </p>
              <h3 className="sc-h3">{g.title}</h3>
              <ul>
                {g.items.map(([what, how]) => (
                  <li key={what}>
                    <span>{what}</span>
                    <small>{how}</small>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>

      <section className="sc-sec sc-nots" aria-labelledby="nots-h">
        <div className="sc-sec-head">
          <p className="sc-eyebrow">On purpose</p>
          <h2 id="nots-h" className="sc-h2">
            Five things Oversaid refuses to do.
          </h2>
        </div>
        <ol className="sc-not-list">
          {NOTS.map(([h, t]) => (
            <li key={h}>
              <h3 className="sc-h3">{h}</h3>
              <p>{t}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="sc-sec sc-end" aria-labelledby="end-h">
        <h2 id="end-h" className="sc-big">
          Say what you
          <br />
          came to say.
        </h2>
        {endActions}
      </section>
    </>
  );
}

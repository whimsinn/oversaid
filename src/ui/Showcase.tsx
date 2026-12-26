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
  { name: 'Add your draft', text: 'Paste what you want to post. Include older posts from the same account if you want to check them together.' },
  { name: 'Write a private note', text: 'Tell the editor what you want to keep private, such as where you work. The note stays in this tab.' },
  {
    name: 'Review what Gemini will see',
    text: 'Choose which posts and topics to send. Gemini checks what a reader could learn from them.',
    out: true,
  },
  { name: 'Choose your wording', text: 'Review the suggested edits, keep the ones you like, then copy your post.' },
];

const ROUTE_GROUPS: { title: string; tone: 'out' | 'here' | 'none'; items: string[] }[] = [
  {
    title: 'Sent to Gemini with your approval',
    tone: 'out',
    items: [
      'The draft shown in the preview',
      'The earlier posts you include and any dates you add to them',
      'The topics you choose, such as location or employer',
    ],
  },
  {
    title: 'Kept in this tab',
    tone: 'here',
    items: [
      'Your private note and editing instructions',
      'Your draft history',
    ],
  },
  {
    title: 'Saved to Google Drive if you connect it',
    tone: 'none',
    items: ['Earlier writing for each alias', 'The approved post and ratings from each finished run when account history is on'],
  },
];

const QUESTIONS: [string, string][] = [
  ['Which browsers can I use?', 'You can write, import posts and preview a cloud review in a modern browser. Private editing needs a supported on-device model, such as Gemini Nano in desktop Chrome or a downloadable model on a compatible WebGPU device. The fictional example also works without a local model.'],
  ['What does a clear result mean?', 'The review found no identifying detail for the topics it checked. A reader who knows you may still recognize something.'],
  ['Can Oversaid publish a post?', 'Only you can publish it. Copy the version you want and paste it into the site where you post.'],
  ['Will my draft be here later?', 'Reloading clears the editor. When signed in, the post you sent and its ratings are saved to your account by default. You can change this under Settings in the account menu.'],
  ['Can I use my own AI model?', 'Yes. Your first two reviews use the included Gemini model. After that, add an API key from OpenAI, Anthropic, Google, OpenRouter, xAI, Mistral, DeepSeek or Groq under Settings, and pick the model there.'],
  ['Can I take back a review?', 'Once you send a review, editing or deleting your draft here won’t recall it. Open Run history and select a run to inspect what you shared.'],
  ['When is an example scripted?', 'Always, until you change it. The example on this page and the one in the workspace show scripted results, send nothing and use no free review. Once you change the post, private note or earlier posts, your version gets a real check.'],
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

/** The one sentence the edit touches, with the word struck and its replacement written in. A screen reader gets the proposed wording alone. */
function Edited() {
  const { start, end } = range(EDITED_SENTENCE, ADDS);
  return (
    <>
      {EDITED_SENTENCE.slice(0, start)}
      {EDIT.head && `${EDIT.head} `}
      <del aria-hidden="true">{EDIT.was}</del> <ins>{EDIT.now}</ins>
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
          <h1 id="sc-title" className="sc-title">
            What could someone learn from your posts?
          </h1>
          <p className="sc-lead">
            An old post mentions your train line. A new one mentions the stop near home. Oversaid checks your draft
            alongside earlier posts and suggests edits to details that could identify you.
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
            How four posts point to one neighborhood
          </h2>
          <p className="sc-lead">These posts all come from the same account. The underlined phrases narrow down where the writer lives.</p>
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
            <h3 className="sc-h3">A less specific way to describe the stop</h3>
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
                {showEdit ? (
                  <>
                    <b>
                      {CHANGED} word{CHANGED === 1 ? '' : 's'} changed
                    </b>{' '}
                    · {WORDS - CHANGED} kept
                  </>
                ) : (
                  `${WORDS} words, as drafted`
                )}
              </p>
            </div>
            <blockquote className={`sc-quote sc-edited ${showEdit ? '' : 'sc-k4'}`} aria-live="polite" aria-atomic="true">
              {showEdit ? <Edited /> : <Quote post={{ ...NOW, text: EDITED_SENTENCE }} ring={4} />}
            </blockquote>
            <p className="sc-says" aria-live="polite" aria-atomic="true">
              <span className="sc-says-k">A stranger now has</span>
              <span className="sc-says-v">… {showEdit ? 'still New York. No longer one island.' : `${NOW.says}.`}</span>
            </p>
            <p className="sc-fine">
              This walkthrough uses a scripted edit. Open the example in the workspace to try a scripted review.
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
          <h2 id="how-h" className="sc-h2">
            How to check a post
          </h2>
        </div>
        <ol className="sc-route">
          {STEPS.map((s, i) => (
            <li key={s.name} className={`sc-stop ${s.out ? 'is-out' : ''}`}>
              <span className="sc-rail" aria-hidden="true">
                {s.out && <em>Gemini</em>}
              </span>
              <span className="sc-num">0{i + 1}</span>
              <h3 className="sc-h3">{s.name}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
        <p className="sc-route-key">
          <span>On this device</span>
          <span className="is-out">Cloud review</span>
        </p>
      </section>

      <section className="sc-sec sc-cloud" id="rules" aria-labelledby="rules-h">
        <div className="sc-sec-head">
          <h2 id="rules-h" className="sc-h2">
            Where your writing goes
          </h2>
        </div>
        <div className="sc-groups">
          {ROUTE_GROUPS.map((g) => (
            <section key={g.title} className={`sc-group is-${g.tone}`} aria-label={g.title}>
              <h3 className="sc-h3">{g.title}</h3>
              <ul>
                {g.items.map((item) => (
                  <li key={item}>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </section>

      <section className="sc-sec sc-nots" aria-labelledby="nots-h">
        <div className="sc-sec-head">
          <h2 id="nots-h" className="sc-h2">
            Common questions
          </h2>
        </div>
        <ol className="sc-not-list">
          {QUESTIONS.map(([h, t]) => (
            <li key={h}>
              <h3 className="sc-h3">{h}</h3>
              <p>{t}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="sc-sec sc-end" aria-labelledby="end-h">
        <h2 id="end-h" className="sc-big">
          Check your own draft
        </h2>
        {endActions}
      </section>
    </>
  );
}

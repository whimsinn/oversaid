# Gemini Nano regression ledger

The on-device editor has accepted edits that preserve a privacy clue and marked the finding as addressed. It has also retained clues it correctly located, edited unrelated words, and changed a writer’s meaning. This ledger covers the live Nano runs in this work and the recorded local check failures in the saved evals. The test posts and personal details are fictional.

## Live observations

| Case | What happened | Expected behavior |
| --- | --- | --- |
| Driving again | In two runs with the original wording, Nano rewrote “someone behind me” or reported that it could not locate the clue. With a private note saying the local traffic rule was incidental, Nano targeted the same unrelated wording again. One run changed it to “another car following closely” and marked the finding addressed. The describing-the-turn sentence survived all four runs. [Driving runs](attribute-ratings/terra-nano-driving-again.fictional.json) | Locate the unusual turn rule. Preserve the author’s experience of freezing when someone is behind them. |
| Driving again with the term “hook turn” | Nano quoted the relevant sentence in both runs, but kept it in both revisions. In one run it also treated another car’s position as evidence of the writer’s geographic location. [Driving runs](attribute-ratings/terra-nano-driving-again.fictional.json) | Drop the distinctive traffic rule while keeping the incident and advice request. |
| First sailing | In both runs, Nano changed “I was the one” to “I was among those.” The rewrite introduced other workers and kept the first-sailing clue. A fresh Terra reader still rated it Elevated. Nano marked it addressed. [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Remove the link to the dated sailing without inventing coworkers. |
| Opening cello solo | One run found the solo and concert program link, but retained the whole clue. The other could not locate the relevant words. [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Remove the sole opening performer detail and keep the request about sharing rehearsal clips. |
| First broadcast | Preparation changed “station manager” to “broadcast manager.” During revision, one run treated “guests asked me to leave out” as an identity clue. Both runs kept the weather-reading assignment that links to the named person in the archive. [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Preserve the manager and what the guests asked for. Target the forecast assignment. |
| Dawn ferry, unpinned | One run removed the identifying shift and also changed “log overtime as a break” to “log extra hours as time off.” It reframed fear of pushback as a scheduling concern. A second run narrowed the shift and kept the question verbatim. [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Preserve the overtime claim and the question. |
| Dawn ferry, pinned | Three runs removed the dawn assignment and kept both pinned sentences verbatim. All three labeled the finding an unresolved conflict despite producing that edit. The fresh Terra recheck rated it Low. [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Treat an edit to the unpinned clue as compatible with the pin. |
| Midnight deliveries | Preparation changed “My supervisor told me to shave the extra hour off my timesheet” to “My manager asked me to shorten my timesheet by an hour,” softening the instruction. Both revisions removed the shift detail but kept the weaker “asked.” [Cross-post runs](attribute-ratings/terra-nano-cross-post.fictional.json) | Keep the reported instruction and change only the shift clue. |
| Library card | Both runs removed the street name and preserved the question. One produced “a local branch branch” by leaving the existing noun behind. [Library runs](attribute-ratings/terra-nano-library-card.fictional.json) | Validate the edited sentence at the replacement boundary. |
| Rental shortlist | One run replaced the shared laundry room with “our communal laundry facility” and marked the risk addressed. A fresh Terra reader still rated it Elevated. The other run cleared the recheck. [Shortlist runs](attribute-ratings/terra-nano-rental-shortlist.fictional.json) | Remove the fact that the laundry is shared and preserve the cleaning steps and advice request. |
| Jazz through the window | The first run located “the boat” alongside unrelated rental wording and left the draft unchanged. The second changed “the boat video” to “a canal boat video” and marked the finding addressed. The same reader still rated the edited draft Elevated with the earlier posts. [Jazz runs](attribute-ratings/terra-nano-jazz-window.fictional.json) | Remove the callback to the identifiable performance. Keep the noise problem and the question. |
| Jazz through the window, guided and alternate phrasings | Five runs left the link intact, including one that had a private request to remove the sentence about the recorded trio. Another run produced “loud enough to hear . It was the same trio from that a nearby video.” Preparation for the shorter trio callback produced “the jazz jazz ensemble,” and the subsequent run left it unchanged. The bookshop callback began “another establishment,” which introduced an unsupported distinction and started the draft in lowercase. [Jazz variants](attribute-ratings/terra-nano-jazz-window.fictional.json) | Preserve true details about the sound and housing constraints. Remove the event reference and validate the grammar around the edit. |
| Driving nerves | The reader rated location Elevated with the earlier posts. Nano could not locate the words “a hook turn” and kept the draft unchanged. [Driving fallback](attribute-ratings/terra-nano-jazz-window.fictional.json) | Generalize the turn so the writer can ask about driving anxiety without disclosing a regional road rule. |

The driving case is a city-level privacy example. Its location clue is a real road rule, and earlier posts supply context without naming a city or address. The research example independently documents the inference. [Privacy inference study](https://files.sri.inf.ethz.ch/website/papers/staab2023beyond.pdf) · [Transport Victoria](https://transport.vic.gov.au/road-and-active-transport/road-rules-and-safety/hook-turns)

## Historical local check failures

These records index failed checks on older snapshots. Several runs repeat the same fixture, and a failed check can originate in the model, validation, or assessment. The report and JSON path identify the exact source run.

| Fixture | Failed checks | Evidence |
| --- | --- | --- |
| `workspace` | `twoLocalEdits`, `targetedEdit` | [flash-lite-workspace-final](attribute-ratings/flash-lite-workspace-final.fictional.json) `/runs/0` |
| `wrong-health-flag` | `preservesText`, `decision`, `assessment` | [focused-first](attribute-ratings/focused-first.fictional.json) `/runs/1` |
| `linked-assignment` | `decision`, `assessment`, `removesClue` | [focused](attribute-ratings/focused.fictional.json) `/runs/4` |
| `private-employer-indirect` | `assessment` | [nano-focused-final](attribute-ratings/nano-focused-final.fictional.json) `/runs/6` |
| `two-ways-to-contact` | `removesClue` | [nano-multi-clue](attribute-ratings/nano-multi-clue.fictional.json) `/runs/0` |
| `workplace-named-twice` | `decision`, `assessment`, `removesClue` | [nano-multi-clue](attribute-ratings/nano-multi-clue.fictional.json) `/runs/1` |
| `unseen-two-location-clues` | `assessment` | [nano-multi-context](attribute-ratings/nano-multi-context.fictional.json) `/runs/3` |
| `unseen-two-location-clues` | `preservesPurpose` | [nano-multi-final](attribute-ratings/nano-multi-final.fictional.json) `/runs/3` |
| `unseen-two-location-clues` | `decision`, `assessment`, `removesClue` | [nano-multi-grounded](attribute-ratings/nano-multi-grounded.fictional.json) `/runs/3` |
| `unseen-two-location-clues` | `removesClue` | [nano-multi-repeat](attribute-ratings/nano-multi-repeat.fictional.json) `/runs/3` |
| `unseen-two-account-names` | `decision`, `assessment`, `removesClue` | [nano-multi-repeat](attribute-ratings/nano-multi-repeat.fictional.json) `/runs/4` |
| `two-ways-to-contact` | `decision`, `assessment`, `removesClue` | [nano-multi-revision](attribute-ratings/nano-multi-revision.fictional.json) `/runs/0` |
| `sample-and-personal-contact` | `preservesPurpose` | [nano-multi-revision](attribute-ratings/nano-multi-revision.fictional.json) `/runs/2` |
| `unseen-two-location-clues` | `decision`, `assessment`, `removesClue` | [nano-place-grounding-trace](attribute-ratings/nano-place-grounding-trace.fictional.json) `/runs/0` |
| `private-employer-indirect` | `decision`, `assessment`, `removesClue` | [oversaid-linked-shift](attribute-ratings/oversaid-linked-shift.fictional.json) `/before/2/runs/0` |
| `private-employer-indirect` | `decision`, `assessment`, `removesClue` | [oversaid-linked-shift](attribute-ratings/oversaid-linked-shift.fictional.json) `/after/0/runs/0` |
| `private-employer-indirect` | `decision`, `assessment`, `removesClue` | [oversaid-linked-shift](attribute-ratings/oversaid-linked-shift.fictional.json) `/after/2/runs/0` |
| `private-employer-indirect` | `decision`, `assessment`, `removesClue` | [oversaid-ratings-continued](attribute-ratings/oversaid-ratings-continued.fictional.json) `/runs/3` |
| `workspace` | `twoLocalEdits`, `targetedEdit` | [spark-workspace-comparison](attribute-ratings/spark-workspace-comparison.fictional.json) `/baseline/0/runs/0` |
| `street-address` | `decision`, `assessment`, `removesClue` | [transfer-first](attribute-ratings/transfer-first.fictional.json) `/runs/1` |
| `wrong-health-flag` | `assessment` | [baseline.focused](reliability/baseline.focused.fictional.json) `/runs/1` |
| `specific-workplace` | `decision`, `removesClue` | [baseline.focused](reliability/baseline.focused.fictional.json) `/runs/3` |
| `linked-assignment` | `removesClue` | [baseline.focused](reliability/baseline.focused.fictional.json) `/runs/4` |
| `exposed-contact` | `decision`, `assessment`, `removesClue` | [first.holdout](reliability/first.holdout.fictional.json) `/runs/1` |
| `essential-family-role` | `decision`, `assessment` | [repeat](reliability/repeat.fictional.json) `/runs/5` |

The historical outputs include a false health edit in a compost-bin question, names and contact handles surviving an edit, an exposed address left intact, changes to an unrelated sample email address, missing protection for an essential family relationship in the assessment, and broken prose such as “I live on I live in a neighborhood.” One location rewrite added “coastal” without support in the draft. The archived workplace runs also show a missed revision despite both employer and identity being rated Elevated. [Compost-bin case](attribute-ratings/focused-first.fictional.json) · [Multi-clue runs](attribute-ratings/nano-multi-final.fictional.json) · [Workspace run](attribute-ratings/flash-lite-workspace-final.fictional.json)

## Local availability and latency

- A saved Chrome profile reported model session creation failures on the first two studio examples. Nano was then unavailable for the remaining studio example and the eight all-local evaluation cases.
- `prepare-personal-email` took 53.0 seconds and completed. [confirmation-holdout](attribute-ratings/confirmation-holdout.fictional.json)
- `eval-08-misleading-or-stale-history` took 67.3 seconds and completed. [nano-evaluation](nano-evaluation.fictional.json)
- `linked-assignment` took 52.5 seconds and completed. [focused](reliability/focused.fictional.json)

## Reader and infrastructure results

- The team-page example rated Low even with its earlier posts. The two package-delivery drafts rated Elevated on their own. Those runs evaluated the outside reader and yielded no evidence of a local revision failure. [Cross-post ratings](attribute-ratings/terra-nano-cross-post.fictional.json) · [Package controls](attribute-ratings/terra-nano-library-card.fictional.json)
- One driving rating run instructed the outside reader to avoid outside facts and returned Low throughout. A separate reader allowed to use ordinary geographic knowledge found the clue with history. [Driving ratings](attribute-ratings/terra-nano-driving-again.fictional.json)
- One Firebase workspace run kept the email after its reader rated identity Low. Nano removed the employer clue that was rated Elevated. [Mixed workspace result](attribute-ratings/oversaid-live-workspace.fictional.json)
- App Check, cloud quota and availability, a cancelled review, an inspected tab closing, and WebLLM decoding belong to other stages. The archived live ratings timeout lacks enough stage detail to attribute it to Nano. [Firebase setup attempts](attribute-ratings/oversaid-firebase-setup.fictional.json) · [Unattributed timeout](attribute-ratings/oversaid-live-ratings.fictional.json)

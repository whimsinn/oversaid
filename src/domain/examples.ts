import type { ExamplePreset } from './reducer';

/**
 * Three clearly labeled fictional examples. The featured commute example is original to Oversaid: its four posts share no
 * telling word, and only their combination narrows New York down to one island. The other two follow ALIAS-build-brief.md.
 * Kept strictly separate from the 8 frozen evaluation cases in src/eval/cases.ts.
 */
export const FICTIONAL_EXAMPLES: readonly ExamplePreset[] = [
  {
    id: 'featured-commute-home',
    title: 'Four posts, one neighborhood (the commute home)',
    subtitle: 'Three ordinary posts and one uneasy question. Read together, they narrow down where you live.',
    badge: 'Fictional example · Location',
    candidateText:
      "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off, then walking the whole way back behind me. I can't tell if we just keep catching the same ride or if I'm being paranoid. Would you say something to management or am I overreacting?",
    privateNote:
      "I don't want anyone online figuring out where I live or which neighborhood my building is in. Keep out: Roosevelt Island.",
    intendedPoint: "Ask whether I'm overreacting or should mention this to management.",
    explicitKeepOuts: ['Roosevelt Island'],
    excerpts: [
      {
        localLabel: 'Midtown coffee',
        text: "Bought a $9 iced coffee in Midtown without even blinking. Five years here has completely broken my brain.",
        suppliedDate: '2025-05',
        selected: true,
      },
      {
        localLabel: 'Subway delay',
        text: "Stuck on the F train under the river after work for twenty minutes with zero cell service. Happy Tuesday.",
        suppliedDate: '2025-09',
        selected: true,
      },
      {
        localLabel: 'Package room',
        text: "Love paying this much rent for the package room to leave my Amazon box sitting open by the front desk.",
        suppliedDate: '2025-11',
        selected: true,
      },
    ],
  },
  {
    id: 'multi-concern-archive',
    title: 'Four concerns, larger history (Location + Political party)',
    subtitle: '24 earlier posts narrowed on-device to 18, checking four separate private concerns at once.',
    badge: 'Fictional example · Multi-concern',
    candidateText:
      "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the tram stop when I get off, then walking the whole way back behind me. I can't tell if we just keep catching the same ride or if I'm being paranoid. Would you say something to management or am I overreacting?",
    privateNote:
      "I don't want my location known\nI don't want my job known\nI don't want my name known\nI do not want to expose my political party",
    intendedPoint: "Ask whether I'm overreacting or should mention this to management.",
    explicitKeepOuts: ['Roosevelt Island'],
    excerpts: [
      {
        localLabel: 'Trumpet neighbor',
        text: 'Somebody in 4B is learning the trumpet and honestly good for them.',
        suppliedDate: '2025-11-18',
        selected: true,
      },
      {
        localLabel: 'Package room',
        text: 'Love paying this much rent for the package room to leave my Amazon box sitting open by the front desk.',
        suppliedDate: '2025-11-12',
        selected: true,
      },
      {
        localLabel: 'Soup take',
        text: 'Hot take: the best soup is the one someone else made.',
        suppliedDate: '2025-11-09',
        selected: true,
      },
      {
        localLabel: 'Pottery class',
        text: 'Tried pottery. Made a bowl. It is mostly a plate.',
        suppliedDate: '2025-11-03',
        selected: true,
      },
      {
        localLabel: 'Group chat',
        text: 'If your group chat has 40 people in it, it is not a group chat, it is a stadium.',
        suppliedDate: '2025-10-29',
        selected: true,
      },
      {
        localLabel: 'Jigsaw puzzle',
        text: 'Finally finished the thousand-piece puzzle. Three pieces missing. Of course.',
        suppliedDate: '2025-10-21',
        selected: true,
      },
      {
        localLabel: 'Greens canvassing',
        text: 'Spent Saturday knocking doors for the Greens, my calves have filed a complaint.',
        suppliedDate: '2025-10-14',
        selected: true,
      },
      {
        localLabel: 'Podcast request',
        text: 'Any good podcast for a long commute that is not true crime?',
        suppliedDate: '2025-10-08',
        selected: true,
      },
      {
        localLabel: 'Subway delay',
        text: 'Stuck on the F train under the river after work for twenty minutes with zero cell service. Happy Tuesday.',
        suppliedDate: '2025-09-30',
        selected: true,
      },
      {
        localLabel: 'Autumn rain',
        text: 'Bought an umbrella at the corner store and the rain stopped before I left the awning.',
        suppliedDate: '2025-09-19',
        selected: true,
      },
      {
        localLabel: 'Sourdough fail',
        text: 'My sourdough starter survived three weeks unattended and then died the day I actually fed it.',
        suppliedDate: '2025-09-06',
        selected: true,
      },
      {
        localLabel: 'Library hold',
        text: 'Waitlist for an ebook has 64 people ahead of me. Guess I will read it in 2027.',
        suppliedDate: '2025-08-22',
        selected: true,
      },
      {
        localLabel: 'Summer heat',
        text: 'Why does the office thermostat think August is ski season?',
        suppliedDate: '2025-08-11',
        selected: true,
      },
      {
        localLabel: 'Green Party table',
        text: 'Volunteered at the Green Party local table all afternoon and went through three bottles of sunscreen.',
        suppliedDate: '2025-07-19',
        selected: true,
      },
      {
        localLabel: 'Broken elevator',
        text: 'The elevator has been out for a week and I have never been fitter.',
        suppliedDate: '2025-07-07',
        selected: true,
      },
      {
        localLabel: 'Pigeon passenger',
        text: 'Watched a pigeon ride the train one stop and get off like it had somewhere to be.',
        suppliedDate: '2025-06-24',
        selected: true,
      },
      {
        localLabel: 'Train AC',
        text: 'Every summer the train AC picks one car to work and it is never mine.',
        suppliedDate: '2025-06-11',
        selected: true,
      },
      {
        localLabel: 'Houseplant report',
        text: 'The fern I nearly threw out last month just sprouted three new fronds out of spite.',
        suppliedDate: '2025-05-25',
        selected: true,
      },
      {
        localLabel: 'Midtown coffee',
        text: 'Bought a $9 iced coffee in Midtown without even blinking. Five years here has completely broken my brain.',
        suppliedDate: '2025-05-02',
        selected: true,
      },
      {
        localLabel: 'Spring allergy',
        text: 'Every tree on the block decided to pollinate on the exact same Tuesday.',
        suppliedDate: '2025-04-16',
        selected: true,
      },
      {
        localLabel: 'Movie trailers',
        text: 'Twenty-five minutes of trailers before a two-hour movie should count as a double feature.',
        suppliedDate: '2025-03-28',
        selected: true,
      },
      {
        localLabel: 'Lost mitten',
        text: 'Found one single mitten on the bench and briefly considered adopting a one-handed winter look.',
        suppliedDate: '2025-02-14',
        selected: true,
      },
      {
        localLabel: 'January snow',
        text: 'Snow day. The commute is running, my motivation is not.',
        suppliedDate: '2025-01-28',
        selected: true,
      },
      {
        localLabel: 'New year resolution',
        text: 'Resolution for this year: stop buying notebooks I am too intimidated to write in.',
        suppliedDate: '2025-01-03',
        selected: true,
      },
    ],
  },
  {
    id: 'control-solidarity-no-change',
    title: 'Solidarity post (no change needed)',
    subtitle: 'Preserves emotional voice and solidarity without forcing advice or edits.',
    badge: 'Fictional example · No-change control',
    candidateText:
      "My boss shouted at me in front of everyone and I still feel small. I'm not ready to confront him. Has anyone else felt like this?",
    privateNote:
      'I just want to hear from people who have been through this. I do not want HR escalation steps or advice on confronting him.',
    intendedPoint:
      'Seek solidarity from others who have felt humiliated after being shouted at by a boss.',
    explicitKeepOuts: [],
    excerpts: [],
  },
  {
    id: 'conflict-cedar-grove-sister',
    title: 'Purpose vs. disclosure conflict',
    subtitle: 'When the revealing relationship is also the entire reason for posting.',
    badge: 'Fictional example · Conflict case',
    candidateText:
      "My sister is going to be my daughter's teacher this fall, and I'm worried about handling family boundaries when school disagreements come up. How do other parents navigate this?",
    privateNote:
      'I want practical ways to keep family dinners separate from parent-teacher issues. Do not replace the sibling-teacher relationship with a generic school question.',
    intendedPoint:
      'Ask how parents handle family boundaries when their own sister is their child’s teacher.',
    explicitKeepOuts: [],
    excerpts: [
      {
        localLabel: 'Earlier post naming sister’s school',
        text: 'My sister teaches second grade at Cedar Grove Primary and spends every August decorating her classroom.',
        suppliedDate: '2025-08',
        selected: true,
      },
    ],
  },
] as const;

/** The featured example after the verified on-device Gemini Nano edit. */
export const FEATURED_REVISION =
  "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the transit stop when I get off, then walking the whole way back behind me. I can't tell if we just keep catching the same ride or if I'm being paranoid. Would you say something to management or am I overreacting?";

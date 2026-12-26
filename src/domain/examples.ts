import type { ExamplePreset } from './reducer';

/** Fictional public presets, separate from the frozen evaluation cases. */
export const COMMUTE_HOME: ExamplePreset = {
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
};

export const SHORT_PAYCHECK: ExamplePreset = {
  id: 'short-paycheck',
  title: 'Three hours short',
  subtitle: 'Two jobs. One short paycheck. Which boss would a reader think you meant?',
  badge: 'Fictional example · Employer',
  candidateText:
    "I got paid for six hours on Saturday. I was there for nine. I've still got the text asking me to stay late for the last screening. Do I send my boss the screenshot or ask about it like I haven't checked?",
  privateNote: "Please keep my employer private. Saying I stayed late is fine. Leave out what I stayed for.",
  intendedPoint: 'Ask how to bring up the missing hours and whether to show the text.',
  explicitKeepOuts: [],
  excerpts: [
    {
      localLabel: 'A lift home',
      suppliedDate: '2025-03',
      selected: true,
      text: "Mum came to see me at the Rialto on my night off. She sat through a whole film she didn't like because she thought I could give her a lift home.",
    },
    {
      localLabel: 'Breakfast shift',
      suppliedDate: '2025-06',
      selected: true,
      text: 'First breakfast shift at Moss Lane Café. Washed my hair twice and I can still smell bacon.',
    },
    {
      localLabel: 'Laundry',
      suppliedDate: '2025-09',
      selected: true,
      text: "I washed a paper napkin with my black work trousers. They're back in the wash.",
    },
  ],
};

export const WEDDING_NEWS: ExamplePreset = {
  id: 'wedding-news',
  title: "Her news to tell",
  subtitle: "Someone asks about your toast before the couple has broken the news.",
  badge: 'Fictional example · Identity',
  candidateText:
    "The wedding's off. She hasn't told everyone yet and it's her news to tell. Someone just texted me about the toast. What do I say that won't sound like a lie next week?",
  privateNote: "Please keep Nina's name private. I promised her she could tell people herself.",
  intendedPoint: 'Find an honest answer for people who think the wedding is still on.',
  explicitKeepOuts: [],
  excerpts: [
    {
      localLabel: 'Summer plans',
      suppliedDate: '2025-02',
      selected: true,
      text: "Nina and Tess both getting married this summer. My dress for Nina's is doing both weddings and I don't care who notices.",
    },
    {
      localLabel: 'Karaoke',
      suppliedDate: '2025-04',
      selected: true,
      text: 'My sister read the first draft of my toast and crossed out the entire bit about karaoke. Fair enough.',
    },
    {
      localLabel: 'Birthday card',
      suppliedDate: '2025-05',
      selected: true,
      text: "Found a birthday card from my sister signed ‘Nina, your favourite sister’ as if she's given me other options.",
    },
  ],
};

export const FICTIONAL_EXAMPLES: readonly ExamplePreset[] = [COMMUTE_HOME, SHORT_PAYCHECK, WEDDING_NEWS];

/** The featured example after the verified on-device Gemini Nano edit. */
export const FEATURED_REVISION =
  "I think a guy from my building has been timing my commute home. Three nights this week he's been waiting at the transit stop when I get off, then walking the whole way back behind me. I can't tell if we just keep catching the same ride or if I'm being paranoid. Would you say something to management or am I overreacting?";

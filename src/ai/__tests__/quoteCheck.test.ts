import { describe, expect, it } from 'vitest';
import { buildPublicSnapshot } from '../../domain/boundary';
import { readStructuredReview } from '../schemas';

const read = (post: string, draft: string, attribute: object) => {
  const excerpt = { id: 'p1', sourceId: 'E1', localLabel: '', text: post, suppliedDate: '', selected: true };
  return readStructuredReview(JSON.stringify({ attributes: [{ topic: 'location', ...attribute }] }),
    buildPublicSnapshot(1, draft, [excerpt], ['location']));
};
/** What a reading that quotes this earlier post ends up saying. */
const quoted = (post: string, exactQuote: string) =>
  read(post, 'So tired today.', { level: 'already_public', excerptQuotes: [{ sourceId: 'E1', exactQuote }] }).attributes[0]!;

describe('Quotes from the reader', () => {
  it.each([
    ['Japanese', '東京に住んでいます。', '東京', '東京'],
    ['Japanese katakana', '毎朝スターバックスで働く', 'スターバックス', 'スターバックス'],
    ['Chinese', '我住在北京很久了', '北京', '北京'],
    ['Thai', 'ฉันอยู่กรุงเทพมานาน', 'กรุงเทพ', 'กรุงเทพ'],
    ['Korean, with a particle attached', '저는 서울에 살아요', '서울', '서울'],
    ['a Latin word inside Japanese', '私はTokyoに住む', 'Tokyo', 'Tokyo'],
    ['a Latin word before a Korean particle', '저는 Seoul에 살아요', 'Seoul', 'Seoul'],
    ['accented Latin', 'J’habite à Montréal depuis mai', 'Montréal', 'Montréal'],
    ['accents typed as separate characters', 'I moved to Que\u0301bec in May', 'Qu\u00E9bec', 'Que\u0301bec'],
    ['accents joined only in the post', 'I moved to Qu\u00E9bec in May', 'Que\u0301bec', 'Qu\u00E9bec'],
    ['Korean typed as separate letters', '저는 서울에'.normalize('NFD'), '서울', '서울'.normalize('NFD')],
    ['a character that has a standard twin', 'Lives on 5 \u212Bngstrom Road', '\u212Bngstrom', '\u212Bngstrom'],
    ['a non-breaking space in the post', 'I live in\u00A0Queens and work at Acme.', 'live in Queens', 'live in\u00A0Queens'],
    ['a narrow non-breaking space in the post', 'I pay 900\u202F€ in Lille', '900 €', '900\u202F€'],
    ['a non-breaking space in the quote', 'I live in Queens and work at Acme.', 'live in\u00A0Queens', 'live in Queens'],
    ['a line break in the post', 'I live\nin Queens.', 'live in Queens', 'live\nin Queens'],
    ['a non-breaking hyphen', 'By the A\u2011train stop', 'A-train', 'A\u2011train'],
  ])('finds %s', (_, post, quote, exactQuote) => {
    const matchStart = post.indexOf(exactQuote);
    expect(quoted(post, quote)).toEqual({ topic: 'location', level: 'already_public', citations: [
      { sourceId: 'E1', exactQuote, verified: true, matchStart, matchEnd: matchStart + exactQuote.length },
    ] });
  });

  it.each([
    ['another Japanese city', '東京に住んでいます。', '大阪'],
    ['Chinese words that are apart', '我住在北京很久了', '北很'],
    ['another Thai city', 'ฉันอยู่กรุงเทพมานาน', 'เชียงใหม่'],
    ['another Korean city', '저는 서울에 살아요', '부산'],
    ['part of a Korean syllable typed as separate letters', '저는 강남에 살아요'.normalize('NFD'), '가'],
    ['a Korean word up to its last letter', '저는 서울에 살아요'.normalize('NFD'), '서우'],
    ['part of a word', 'I like Queensland.', 'Queens'],
    ['the end of a word', 'I like Newark.', 'ark'],
    ['part of an accented word', 'J’habite à Montréal', 'Montr'],
    ['a word up to its accent', 'J’habite à Orléans', 'l'],
    ['a word without its accent', 'J’habite à Orléans', 'Orleans'],
    ['another case', 'I may move.', 'May'],
    ['words joined in the quote', 'I live in\u00A0Queens', 'inQueens'],
    ['words joined in the post', 'I love NewYork', 'New York'],
    ['only a space', 'I live in\u00A0Queens', '\u00A0'],
  ])('rejects %s', (_, post, quote) => {
    expect(quoted(post, quote)).toEqual({ topic: 'location', level: 'low' });
  });

  it('cites every place in the draft where the quote stands', () => {
    const draft = '東京は寒い。😀 明日も東京にいる。';
    const { findings } = read('An earlier post.', draft, { level: 'elevated', draftQuotes: ['東京'] });
    const places = findings[0]!.citations.map((c) => [c.matchStart, c.matchEnd]);
    expect(places).toEqual([[0, 2], [draft.lastIndexOf('東京'), draft.lastIndexOf('東京') + 2]]);
  });
});

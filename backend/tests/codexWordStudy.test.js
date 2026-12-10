import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthAgent, bootstrapTestAdmin, getApp } from './helpers.js';
import { prisma } from '../src/db/prisma.js';
import { swordService } from '../src/services/swordService.js';

vi.mock('../src/services/factbookSummaryService.js', async (importOriginal) => ({
  ...await importOriginal(),
  generateWordStudyEntry: async (query, _normalized, context) => ({ query, ...context }),
}));

afterEach(() => vi.restoreAllMocks());

describe('Codex word study', () => {
  it.each(['english', 'original'])('matches complete verses in %s mode using the configured module', async (studyType) => {
    const agent = createAuthAgent(await getApp());
    await bootstrapTestAdmin(agent);
    const module = 'TEST';
    await prisma.appSetting.create({ data: { key: 'codex_default_module', value: module } });
    const words = ['For', 'God', 'so', 'loved', 'the', 'world', 'that', 'He', 'gave'];
    const keys = ['G1063', 'G2316', 'G3779', 'G25', 'G3588', 'G2889', 'G5620', 'G846', 'G1325'];
    const query = words.join(' ');
    const makeVerse = (verse, from, to) => ({
      book: 'John', chapter: 3, verse,
      text: words.slice(from, to).join(' '),
      strongsSequence: keys.slice(from, to).map((key) => [key]),
    });
    const index = vi.spyOn(swordService, 'buildModuleIndex').mockResolvedValue({
      verses: [makeVerse(16, 0, words.length), makeVerse(17, 0, 4), makeVerse(18, 4, words.length)],
    });
    vi.spyOn(swordService, 'listInstalledModules').mockReturnValue([]);

    const response = await agent.post('/api/codex/word-study')
      .send({ query, studyType, strongsSequence: studyType === 'original' ? keys : [] })
      .expect(200);
    expect(index.mock.calls).toEqual([[module]]);
    expect(response.body).toMatchObject({
      query, studyType, occurrences: [{ book: 'John', chapter: 3, verse: 16, text: query }],
    });
  });
});

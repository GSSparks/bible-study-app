import { expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { findReferencesInText } from '../src/services/referenceParser.js';
import { listMatchingPersonalCommentary, listPersonalCommentaryEntryRefs } from '../src/services/personalModuleService.js';

it('keeps adjacent citations separately addressable', () => {
  expect(findReferencesInText('John 3:16, 17').map(ref => ref.osis)).toEqual(['John.3.16', 'John.3.17']);
});

it('marks overlapping commentary across chapter boundaries for its owner only', async () => {
  const userId = 'reader';
  await prisma.user.create({ data: { id: userId, username: userId, passwordHash: 'test' } });
  await prisma.note.create({ data: {
    userId, reference: 'Jn 3:36-4:2', body: 'Range', tags: ['personal-commentary'],
  } });
  expect(await listPersonalCommentaryEntryRefs('John 4:', userId)).toEqual(['John 4:1', 'John 4:2']);
  expect(await listMatchingPersonalCommentary('John 3:36', userId)).toMatchObject([{ body: 'Range' }]);
  expect(await listMatchingPersonalCommentary('John 4:3', userId)).toEqual([]);
  expect(await listMatchingPersonalCommentary('John 4:1', 'other')).toEqual([]);
});

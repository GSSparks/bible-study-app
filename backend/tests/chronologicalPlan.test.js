import { expect, it } from 'vitest';
import { prisma } from '../src/db/prisma.js';
import { ensureBuiltInPlans } from '../src/services/readingPlanService.js';
import { bootstrapTestAdmin, createAuthAgent, getApp } from './helpers.js';
import { chronologicalPlan } from '../src/services/chronologicalPlan.js';

const counts = {
  'Gen': 50,
  'Exod': 40,
  'Lev': 27,
  'Num': 36,
  'Deut': 34,
  'Josh': 24,
  'Judg': 21,
  'Ruth': 4,
  '1Sam': 31,
  '2Sam': 24,
  '1Kgs': 22,
  '2Kgs': 25,
  '1Chr': 29,
  '2Chr': 36,
  'Ezra': 10,
  'Neh': 13,
  'Esth': 10,
  'Job': 42,
  'Ps': 150,
  'Prov': 31,
  'Eccl': 12,
  'Song': 8,
  'Isa': 66,
  'Jer': 52,
  'Lam': 5,
  'Ezek': 48,
  'Dan': 12,
  'Hos': 14,
  'Joel': 3,
  'Amos': 9,
  'Obad': 1,
  'Jonah': 4,
  'Mic': 7,
  'Nah': 3,
  'Hab': 3,
  'Zeph': 3,
  'Hag': 2,
  'Zech': 14,
  'Mal': 4,
  'Matt': 28,
  'Mark': 16,
  'Luke': 24,
  'John': 21,
  'Acts': 28,
  'Rom': 16,
  '1Cor': 16,
  '2Cor': 13,
  'Gal': 6,
  'Eph': 6,
  'Phil': 4,
  'Col': 4,
  '1Thess': 5,
  '2Thess': 3,
  '1Tim': 6,
  '2Tim': 4,
  'Titus': 3,
  'Phlm': 1,
  'Heb': 13,
  'Jas': 5,
  '1Pet': 5,
  '2Pet': 3,
  '1John': 5,
  '2John': 1,
  '3John': 1,
  'Jude': 1,
  'Rev': 22,
};

it('covers the 66 books once in 365 numbered days with matching labels', () => {
  const { schedule } = chronologicalPlan;
  expect(schedule).toHaveLength(365);
  const expected = Object.entries(counts).flatMap(([book, n]) =>
    Array.from({ length: n }, (_, i) => book + ' ' + (i + 1)));
  expect(expected).toHaveLength(1189);
  const refs = schedule.flatMap(day => day.passages);
  expect([...refs].sort()).toEqual(expected.sort());
  schedule.forEach(({ day, label, passages }, i) => {
    expect(day).toBe(i + 1);
    const expanded = label.split(' · ').flatMap(segment => {
      const [, book, first, last] = segment.match(/^(.+) (\d+)(?:–(\d+))?$/);
      return Array.from({ length: Number(last || first) - Number(first) + 1 },
        (_, j) => book.replace(/ /g, '') + ' ' + (Number(first) + j));
    });
    expect(expanded).toEqual(passages);
  });
  expect(schedule[149].passages).toEqual(['Ps 119']);
  expect(refs.indexOf('Ps 119')).toBe(refs.indexOf('1Kgs 2') + 1);
  expect(refs.slice(refs.indexOf('Acts 14'), refs.indexOf('Acts 15') + 1)).toEqual([
    'Acts 14', 'Jas 1', 'Jas 2', 'Jas 3', 'Jas 4', 'Jas 5',
    'Gal 1', 'Gal 2', 'Gal 3', 'Gal 4', 'Gal 5', 'Gal 6', 'Acts 15',
  ]);
  expect(refs.indexOf('Ps 59')).toBe(refs.indexOf('1Sam 19') + 1);
  expect(refs.indexOf('Dan 8')).toBeLessThan(refs.indexOf('Dan 5'));
  expect(refs.indexOf('John 19')).toBeLessThan(refs.indexOf('Matt 28'));
});

it('seeds fresh installs and upgrades once without replacing custom plans or progress', async () => {
  const user = await bootstrapTestAdmin(createAuthAgent(await getApp()));
  await ensureBuiltInPlans();
  const plans = await prisma.readingPlan.findMany();
  expect(plans).toHaveLength(3);
  const builtIn = plans.find(p => p.name === chronologicalPlan.name);
  expect(builtIn).toMatchObject(chronologicalPlan);

  // Simulate an installation with only the earlier built-ins and a namesake custom plan.
  await prisma.readingPlan.delete({ where: { id: builtIn.id } });
  const custom = await prisma.readingPlan.create({
    data: { name: chronologicalPlan.name, schedule: [chronologicalPlan.schedule[0]] },
  });
  const progress = await prisma.readingPlanProgress.create({
    data: { userId: user.id, planId: custom.id, dayNumber: 1 },
  });
  const existing = await prisma.readingPlan.findMany();
  await ensureBuiltInPlans();
  await ensureBuiltInPlans();
  const upgraded = await prisma.readingPlan.findMany();
  expect(upgraded).toHaveLength(4);
  expect(upgraded).toEqual(expect.arrayContaining([...existing, expect.objectContaining(chronologicalPlan)]));
  expect(await prisma.readingPlanProgress.findMany()).toEqual([progress]);
});

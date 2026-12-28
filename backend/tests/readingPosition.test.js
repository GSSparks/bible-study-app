import { expect, it } from 'vitest';
import { getApp, createAuthAgent, bootstrapTestAdmin, loginAs, createTestUser } from './helpers.js';

it('keeps positions private and accepts just one competing write per revision', async () => {
  const app = await getApp();
  const a = createAuthAgent(app);
  const b = createAuthAgent(app);
  const guest = createAuthAgent(app);
  const { id } = await bootstrapTestAdmin(a);
  const url = '/api/auth/me/reading-position';
  const header = 'X-Reading-Account';
  const get = agent => agent.get(url).set(header, id);
  const put = (reference, revision) => a.put(url).set(header, id).send({ reference, revision });
  const enable = syncReadingPosition => a.patch('/api/auth/me').send({ syncReadingPosition });
  await get(guest).expect(401);
  expect((await a.get('/api/auth/me')).body.user.syncReadingPosition).toBe(false);
  await get(a).expect(403);
  await put('John 1:1', 0).expect(403);
  await enable('true').expect(400);
  await enable(true).expect(200);
  await createTestUser(a, { username: 'reader' });
  await loginAs(b, 'reader', 'userpass123');
  expect((await b.get('/api/auth/me')).body.user.syncReadingPosition).toBe(false);
  await b.patch('/api/auth/me').send({ syncReadingPosition: true }).expect(200);
  await get(b).expect(403);
  await b.put(url).set(header, id).send({ userId: id, reference: 'John 1:1', revision: 1 }).expect(403);
  const initial = (await get(a)).body;
  expect(initial.readingReference).toBeNull();
  const rev = initial.readingRevision;
  for (const ref of ['John 22:1', 'John 1:52', 'John 1:0', 'John 1:1-3', 'BAD 3:5', 'John 1', null]) {
    await put(ref, rev).expect(400);
  }
  await put('Rom 8:28', '1').expect(400);
  const results = await Promise.all([put('Rom 8:28', rev), put('John 1:1', rev)]);
  expect(results.map(r => r.status).sort()).toEqual([200, 409]);
  const saved = (await get(a)).body;
  expect(saved.readingRevision).toBe(rev + 1);
  expect(Date.parse(saved.readingUpdatedAt)).toBeGreaterThan(0);
  await put(saved.readingReference, rev + 1).expect(409);
  await enable(false).expect(200);
  await enable(true).expect(200);
  await put('Ps 119:105', rev + 1).expect(409);
  expect((await get(a)).body.readingReference).toBe(saved.readingReference);
  await a.post('/api/auth/logout').expect(200);
  await get(a).expect(401);
});

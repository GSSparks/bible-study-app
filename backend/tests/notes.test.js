import { describe, it, expect, beforeAll } from 'vitest';
import { getApp, createAuthAgent, bootstrapTestAdmin, createTestUser, loginAs } from './helpers.js';

describe('Notes routes', () => {
  let app;
  let agent;

  beforeAll(async () => {
    app = await getApp();
  });

  // Each test gets a fresh agent after cleanDb runs in afterEach,
  // so we re-bootstrap and login inside tests that need auth, OR
  // use a shared beforeEach block per describe. Here we use beforeAll
  // inside each describe block to keep things self-contained.

  describe('Unauthenticated access', () => {
    it('POST /api/notes without auth returns 401', async () => {
      // Bootstrap so blockUntilBootstrapped passes
      const adminAgent = createAuthAgent(app);
      await bootstrapTestAdmin(adminAgent);
      const anonAgent = createAuthAgent(app);
      const res = await anonAgent.post('/api/notes').send({ body: 'test' });
      expect(res.status).toBe(401);
    });
  });

  describe('Authenticated CRUD', () => {
    let noteId;

    it('derives and refreshes explicit associations while preserving the direct reference', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const body = [
        '[[John 3:16-4:3]] [[Jn 3:16]] [[Rom 5:8]] [[John 3:999]] [[John 3:16-99]]',
        'Isaiah 53:5 `[[Matthew 5:4]]` \\[[Matthew 5:5]]',
        '```md\n[[Matthew 5:6]]\n```',
      ].join('\n\n');
      const note = await agent.post('/api/notes').send({ reference: 'John 3:16', body }).expect(201);
      expect(note.body.invalidScriptureTags).toEqual(['John 3:999', 'John 3:16-99']);
      expect(note.body.body).toBe(body);
      const chapter = (reference) => agent.get('/api/notes/scripture').query({ reference }).expect(200);
      expect((await chapter('John 3')).body['16']).toBe(1);
      expect((await chapter('John 4')).body).toEqual({ 1: 1, 2: 1, 3: 1 });
      expect((await chapter('Romans 5')).body).toEqual({ 8: 1 });
      expect((await chapter('Isaiah 53')).body).toEqual({});
      expect((await chapter('Matthew 5')).body).toEqual({});
      const tagged = await agent.post('/api/notes').send({ body: '[[John 3:16]]' }).expect(201);
      expect((await chapter('John 3')).body['16']).toBe(2);
      await agent.put('/api/notes/' + note.body.id).send({ body: '[[Eph 2:4-5]]' }).expect(200);
      expect((await chapter('Romans 5')).body).toEqual({});
      expect((await chapter('Ephesians 2')).body).toEqual({ 4: 1, 5: 1 });
      expect((await chapter('John 3')).body['16']).toBe(2);
      await agent.delete('/api/notes/' + tagged.body.id).expect(204);
      expect((await chapter('John 3')).body['16']).toBe(1);
    });

    it('tracks private verse associations across note types, ranges, updates and deletes', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const chapter = () => agent.get('/api/notes/scripture').query({ reference: 'Jn 3' }).expect(200);
      const verse = () => agent.get('/api/notes/scripture').query({ reference: 'John 3:16' }).expect(200);
      const note = await agent.post('/api/notes').send({ reference: 'John.3.16', body: 'Quick note' }).expect(201);
      const range = await agent.post('/api/notes').send({ reference: 'John 3:15-17', module: 'KJV', body: 'Passage note' }).expect(201);
      await agent.post('/api/notes').send({ body: 'John 3:16 in the note body' }).expect(201);
      await agent.post('/api/notes').send({ reference: 'book:John', body: 'Book note' }).expect(201);
      expect((await chapter()).body).toEqual({ 15: 1, 16: 2, 17: 1 });
      expect((await verse()).body.map((entry) => entry.id)).toEqual(expect.arrayContaining([note.body.id, range.body.id]));
      const passage = await agent.get('/api/notes/scripture')
        .query({ reference: 'John 3:16–18', details: 'true' }).expect(200);
      expect(passage.body.map((entry) => entry.id).sort()).toEqual([note.body.id, range.body.id].sort());
      await createAuthAgent(app).get('/api/notes/scripture').query({ reference: 'John 3:16' }).expect(401);
      await createTestUser(agent, { username: 'other-reader' });
      const otherReader = createAuthAgent(app);
      await loginAs(otherReader, 'other-reader', 'userpass123');
      const privateNotes = await otherReader.get('/api/notes/scripture').query({ reference: 'John 3:16' }).expect(200);
      expect(privateNotes.body).toEqual([]);
      await agent.put(`/api/notes/${note.body.id}`).send({ body: 'Edited' }).expect(200);
      expect((await chapter()).body[16]).toBe(2);
      await agent.put(`/api/notes/${note.body.id}`).send({ reference: 'John 3:18' }).expect(200);
      expect((await chapter()).body).toEqual({ 15: 1, 16: 1, 17: 1, 18: 1 });
      await agent.delete(`/api/notes/${range.body.id}`).expect(204);
      expect((await chapter()).body).toEqual({ 18: 1 });
      expect((await verse()).body).toEqual([]);
    });

    it('returns one cross-chapter My Studies note for every associated verse', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const reference = 'John 3:36-4:2';
      await agent.put('/api/personal-modules/commentary-entry')
        .send({ reference, title: 'A passage note', bodyMd: '**Across chapters**' }).expect(200);

      const list = await agent.get('/api/personal-modules/entries').expect(200);
      expect(list.body).toMatchObject([{ reference, title: 'A passage note' }]);
      const [{ id }] = list.body;
      const notes = (reference) => agent.get('/api/notes/scripture').query({ reference }).expect(200);
      expect((await notes('John 3')).body).toEqual({ 36: 1 });
      expect((await notes('John 4')).body).toEqual({ 1: 1, 2: 1 });
      for (const verse of ['John 3:36', 'John 4:1', 'John 4:2']) {
        expect((await notes(verse)).body).toMatchObject([{ id, reference, body: '**Across chapters**' }]);
      }
      expect((await notes('John 4:3')).body).toEqual([]);
    });

    it('includes imported commentary while keeping ordinary notes out of the commentary editor', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      await agent.post('/api/notes').send({ reference: 'John 3:16', body: 'Ordinary note' }).expect(201);
      const entry = () => agent.get('/api/personal-modules/commentary-entry').query({ reference: 'John 3:16' });
      await entry().expect(204);

      const markdown = 'Imported commentary [[Rom 5:8]]\n\n```\n## Matthew 5:3\n[[Matthew 5:4]]\n```';
      await agent.post('/api/personal-modules/import')
        .attach('file', Buffer.from('## John 3:16\n\n' + markdown), 'commentary.md')
        .expect(200, { imported: 1 });

      expect((await entry().expect(200)).body).toMatchObject({ bodyMd: markdown, tags: ['personal-commentary'] });
      const tagged = await agent.get('/api/notes/scripture').query({ reference: 'Romans 5' }).expect(200);
      expect(tagged.body).toEqual({ 8: 1 });
      const code = await agent.get('/api/notes/scripture').query({ reference: 'Matthew 5' }).expect(200);
      expect(code.body).toEqual({});
      const exported = await agent.get('/api/personal-modules/export').expect(200);
      expect(exported.text).toContain(markdown);
      const response = await agent.get('/api/notes/scripture').query({ reference: 'John 3' }).expect(200);
      expect(response.body).toEqual({ 16: 2 });
    });

    it('POST /api/notes creates a note', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const res = await agent
        .post('/api/notes')
        .send({ title: 'My Note', reference: 'John 3:16', body: 'God so loved the world' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ title: 'My Note', reference: 'John 3:16', body: 'God so loved the world' });
      noteId = res.body.id;
    });

    it('GET /api/notes returns all notes for user', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      await agent.post('/api/notes').send({ body: 'First note' });
      await agent.post('/api/notes').send({ body: 'Second note' });
      const res = await agent.get('/api/notes');
      expect(res.status).toBe(200);
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(2);
    });

    it('GET /api/notes?reference= filters by reference', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      await agent.post('/api/notes').send({ reference: 'John 3:16', body: 'love' });
      await agent.post('/api/notes').send({ reference: 'Romans 8:1', body: 'condemnation' });
      const res = await agent.get('/api/notes?reference=John 3:16');
      expect(res.status).toBe(200);
      expect(res.body.length).toBe(1);
      expect(res.body[0].reference).toBe('John 3:16');
    });

    it('PUT /api/notes/:id updates body', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const create = await agent.post('/api/notes').send({ body: 'original body' });
      const id = create.body.id;
      const res = await agent.put(`/api/notes/${id}`).send({ body: 'updated body' });
      expect(res.status).toBe(200);
      expect(res.body.body).toBe('updated body');
    });

    it('DELETE /api/notes/:id deletes the note', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const create = await agent.post('/api/notes').send({ body: 'to be deleted' });
      const id = create.body.id;
      const del = await agent.delete(`/api/notes/${id}`);
      expect(del.status).toBe(204);
      const get = await agent.get(`/api/notes/${id}`);
      expect(get.status).toBe(404);
    });

    it('GET /api/notes/:id returns 404 for non-existent note', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const res = await agent.get('/api/notes/nonexistentid123');
      expect(res.status).toBe(404);
    });

    it('POST /api/notes returns 400 when body is missing (non-highlight)', async () => {
      agent = createAuthAgent(app);
      await bootstrapTestAdmin(agent);
      const res = await agent.post('/api/notes').send({ title: 'No body here' });
      expect(res.status).toBe(400);
    });
  });
});

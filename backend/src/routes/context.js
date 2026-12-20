import { Router } from 'express';
import { getAiProfileBio } from '../services/aiProfileContext.js';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { buildPassageContext, askStudyAssistant } from '../services/contextBuilder.js';
import { filterAvailableModules } from '../services/moduleVisibilityService.js';
import { prisma } from '../db/prisma.js';
import { requireLogin, requireAiEnabled } from '../middleware/auth.js';

export const contextRouter = Router();

const noop = (req, res, next) => next();
const aiLimiter = process.env.NODE_ENV === 'test' ? noop : rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  keyGenerator: (req) => req.user?.id || ipKeyGenerator(req),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests. Please wait a moment before asking again.' },
});

// The whole Study Assistant costs real API money per use — gated
// behind login for the entire router rather than per-route, so a
// future route added here can't accidentally end up unprotected by
// forgetting its own requireLogin call.
contextRouter.use(requireLogin);
contextRouter.use(requireAiEnabled);

// POST /api/context/build
// { sources: [{ module, reference, kind, title }], noteIds?: [], includeAllCommentaries?: bool, includeWordStudies?: bool }
contextRouter.post('/build', async (req, res, next) => {
  try {
    const { sources, noteIds, includeAllCommentaries, includeWordStudies, documentIds } = req.body;
    if ((!Array.isArray(sources) || sources.length === 0) && (!Array.isArray(documentIds) || documentIds.length === 0)) {
      return res.status(400).json({ error: 'sources[] or documentIds[] is required' });
    }
    const context = await buildPassageContext({
      sources: sources || [],
      noteIds: noteIds || [],
      // IMPORTANT: buildPassageContext auto-includes notes anchored to
      // the open reference — that query needs to be scoped by userId
      // too (in contextBuilder.js itself, not yet fixed here), or a
      // logged-in user's assistant context could silently pull in
      // another user's notes. Passing userId through regardless, so
      // that fix has what it needs once it's made.
      userId: req.user.id,
      isAdmin: req.user.role === 'admin',
      includeAllCommentaries: Boolean(includeAllCommentaries),
      includeWordStudies: Boolean(includeWordStudies),
      documentIds: Array.isArray(documentIds) ? documentIds : [],
    });
    res.json(context);
  } catch (err) {
    next(err);
  }
});

// POST /api/context/ask
// { context, messages: [{ role: 'user', content: '...' }], sessionId?, title?, kind? }
contextRouter.post('/ask', aiLimiter, async (req, res, next) => {
  try {
    const { context, messages, sessionId, title, kind } = req.body;
    if (!Array.isArray(context?.passages) || !Array.isArray(messages)
        || messages.some((message) => !['user', 'assistant'].includes(message?.role) || typeof message.content !== 'string')) {
      return res.status(400).json({ error: 'context and messages[] are required' });
    }

    // IMPORTANT: updating an existing session needs an ownership check,
    // same IDOR concern as notes.js's single-item routes — without it,
    // a logged-in user could read and append to another user's saved
    // conversation just by supplying their sessionId. 404 (not 403) so
    // a user probing ids can't tell the difference between "doesn't
    // exist" and "exists but isn't yours".
    if (sessionId) {
      const existing = await prisma.studySession.findUnique({ where: { id: sessionId } });
      if (!existing || existing.userId !== req.user.id) {
        const err = new Error('Session not found.');
        err.status = 404;
        throw err;
      }
    }
    if (req.user.role !== 'admin') {
      const modules = context.passages.map(({ module }) => ({ name: module }));
      if ((await filterAvailableModules(modules)).length !== modules.length) {
        return res.status(404).json({ error: 'A study module is unavailable.' });
      }
    }
    const { reply } = await askStudyAssistant({ context, messages, profileBio: getAiProfileBio(req.user) });
    const updatedMessages = [...messages, { role: 'assistant', content: reply }];
    const firstPassage = context.passages[0];
    const sessionKind = kind === 'guide' ? 'guide' : 'conversation';
    let session;
    if (sessionId) {
      session = await prisma.studySession.update({
        where: { id: sessionId },
        data: { messages: updatedMessages, contextSnapshot: context },
      });
    } else {
      session = await prisma.studySession.create({
        data: {
          userId: req.user.id,
          reference: firstPassage?.reference || null,
          module: firstPassage?.module || null,
          title: title || null,
          kind: sessionKind,
          messages: updatedMessages,
          contextSnapshot: context,
        },
      });
    }

    res.json({ reply, sessionId: session.id });
  } catch (err) {
    next(err);
  }
});

// GET /api/context/guide/:reference
// Returns the most recently generated passage guide for this user + reference,
// or 404 if none has been generated yet.
contextRouter.get('/guide/:reference', async (req, res, next) => {
  try {
    const session = await prisma.studySession.findFirst({
      where: { userId: req.user.id, reference: req.params.reference, kind: 'guide' },
      orderBy: { updatedAt: 'desc' },
    });
    if (!session) return res.status(404).json({ error: 'No guide found.' });
    res.json(session);
  } catch (err) {
    next(err);
  }
});

// GET /api/context/sessions — most recent conversations across every
// reference, for a "recent conversations" list. Placed before
// /sessions/:reference below as good practice, though the two don't
// actually collide — :reference requires a path segment to be present,
// so a bare /sessions request was never going to match it regardless
// of registration order.
contextRouter.get('/sessions', async (req, res, next) => {
  try {
    const q = (req.query.q || '').trim();
    const where = { userId: req.user.id };
    if (q) {
      where.OR = [
        { title: { contains: q, mode: 'insensitive' } },
        { reference: { contains: q, mode: 'insensitive' } },
      ];
    }
    res.json(
      await prisma.studySession.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        take: q ? 10 : 20,
        select: { id: true, title: true, reference: true, kind: true, updatedAt: true },
      })
    );
  } catch (err) {
    next(err);
  }
});

// GET /api/context/session/:id — fetch a single session with full messages
contextRouter.get('/session/:id', async (req, res, next) => {
  try {
    const session = await prisma.studySession.findUnique({ where: { id: req.params.id } });
    if (!session || session.userId !== req.user.id) return res.status(404).json({ error: 'Not found.' });
    res.json(session);
  } catch (err) {
    next(err);
  }
});

contextRouter.get('/sessions/:reference', async (req, res, next) => {
  try {
    res.json(
      await prisma.studySession.findMany({
        where: { reference: req.params.reference, userId: req.user.id },
        orderBy: { updatedAt: 'desc' },
      })
    );
  } catch (err) {
    next(err);
  }
});

// PATCH /api/context/sessions/:id — rename a session title
contextRouter.patch('/sessions/:id', async (req, res, next) => {
  try {
    const { title } = req.body;
    const existing = await prisma.studySession.findUnique({ where: { id: req.params.id } });
    if (!existing || existing.userId !== req.user.id) {
      return res.status(404).json({ error: 'Session not found.' });
    }
    const session = await prisma.studySession.update({
      where: { id: req.params.id },
      data: { title: title ?? existing.title },
    });
    res.json(session);
  } catch (err) {
    next(err);
  }
});

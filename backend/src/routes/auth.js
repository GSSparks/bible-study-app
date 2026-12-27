import { toOsis } from '../services/referenceParser.js';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { isBootstrapNeeded, bootstrapAdmin, verifyLogin, verifyPassword, createUser, changePassword, listUsers, updateProfile } from '../services/authService.js';
import { requireAdmin, requireLogin } from '../middleware/auth.js';
import { prisma } from '../db/prisma.js';

export const authRouter = Router();

const noop = (req, res, next) => next();

const loginLimiter = process.env.NODE_ENV === 'test' ? noop : rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please try again later.' },
});

// Bootstrap creates the account that owns the whole instance — an even
// more sensitive action than a regular login, so a tighter limit.
const bootstrapLimiter = process.env.NODE_ENV === 'test' ? noop : rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many setup attempts. Please try again later.' },
});

authRouter.get('/bootstrap-status', async (req, res, next) => {
  try {
    res.json({ setupRequired: await isBootstrapNeeded() });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/bootstrap', bootstrapLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body;
    const user = await bootstrapAdmin({ username, password });
    req.session.userId = user.id;
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', loginLimiter, async (req, res, next) => {
  try {
    const { username, password } = req.body;
    const user = await verifyLogin({ username, password });
    if (!user) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }
    // Regenerate the session on login — a narrow but real mitigation
    // against session fixation: an attacker who got a victim to load
    // the site with a known/attacker-chosen session id beforehand can't
    // reuse that id to inherit the now-authenticated session, since a
    // fresh session id is issued at the moment of successful login.
    req.session.regenerate((err) => {
      if (err) return next(err);
      req.session.userId = user.id;
      res.json({ user });
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/logout', (req, res, next) => {
  req.session.destroy((err) => {
    if (err) return next(err);
    res.clearCookie('connect.sid');
    res.json({ status: 'logged out' });
  });
});

authRouter.get('/me', (req, res) => {
  res.set('Cache-Control', 'no-store');
  // attachUser clears a deleted account's ID, but preserves it on lookup failure.
  if (req.session.userId && !req.user) return res.status(503).json({ error: 'Session unavailable.' });
  if (req.user?.suspended) return res.status(403).json({ error: 'Account suspended.' });
  if (req.user && !req.user.syncReadingPosition) {
    delete req.user.readingReference;
    delete req.user.readingRevision;
  }
  res.json({ user: req.user || null });
});

// A stale tab may share cookies with a newly signed-in account. The header
// is only a precondition. All reads and updates use the session's identity.
authRouter.route('/me/reading-position')
  .all(requireLogin, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (req.get('X-Reading-Account') !== req.user.id || !req.user.syncReadingPosition) {
      return res.sendStatus(403);
    }
    next();
  })
  .get(async (req, res, next) => {
    try {
      const position = await prisma.user.findUnique({
        where: { id: req.user.id, syncReadingPosition: true },
        select: { readingReference: true, readingRevision: true, readingUpdatedAt: true },
      });
      if (!position) return res.sendStatus(403);
      res.json(position);
    } catch (err) { next(err); }
  })
  .put(async (req, res, next) => {
    try {
      const { reference, revision } = req.body ?? {};
      if (!Number.isInteger(revision) || revision < 0 || revision >= 2147483647 ||
          typeof reference !== 'string' || !/^[1-3]?[A-Za-z]{2,12} [1-9]\d{0,2}:[1-9]\d{0,2}$/.test(reference) ||
          toOsis(reference) !== reference.replace(/[ :]/g, '.')) {
        return res.status(400).json({ error: 'Invalid reading position.' });
      }
      const result = await prisma.user.updateMany({
        where: {
          id: req.user.id, syncReadingPosition: true, readingRevision: revision,
          OR: [{ readingReference: null }, { readingReference: { not: reference } }],
        },
        data: { readingReference: reference, readingRevision: { increment: 1 }, readingUpdatedAt: new Date() },
      });
      if (!result.count) return res.sendStatus(409);
      res.json({ readingReference: reference, readingRevision: revision + 1 });
    } catch (err) { next(err); }
  });

authRouter.delete('/me', requireLogin, async (req, res, next) => {
  try {
    const { password } = req.body;
    if (!password) {
      return res.status(400).json({ error: 'Password is required to delete your account.' });
    }
    const user = await prisma.user.findUnique({ where: { id: req.user.id } });
    const valid = await verifyPassword(user.passwordHash, password);
    if (!valid) {
      return res.status(403).json({ error: 'Incorrect password.' });
    }
    if (req.user.role === 'admin') {
      const adminCount = await prisma.user.count({ where: { role: 'admin' } });
      if (adminCount <= 1) {
        return res.status(400).json({ error: 'Cannot delete the only admin account. Promote another user to admin first.' });
      }
    }
    await prisma.user.delete({ where: { id: req.user.id } });
    req.session.destroy(() => {
      res.clearCookie('connect.sid');
      res.status(204).end();
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me/export', requireLogin, async (req, res, next) => {
  try {
    const userId = req.user.id;
    const [notes, highlights, bookmarks, studySessions, personalModules] = await Promise.all([
      prisma.note.findMany({
        where: { userId },
        select: { id: true, title: true, reference: true, module: true, quote: true, body: true, tags: true, fromAssistant: true, createdAt: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.highlight.findMany({
        where: { userId },
        select: { id: true, reference: true, module: true, color: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.bookmark.findMany({
        where: { userId },
        select: { id: true, reference: true, module: true, label: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.studySession.findMany({
        where: { userId },
        select: { id: true, title: true, kind: true, reference: true, module: true, messages: true, createdAt: true, updatedAt: true },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.personalModule.findMany({
        where: { userId },
        include: {
          entries: {
            select: { id: true, key: true, reference: true, title: true, body: true, bodyMd: true, createdAt: true },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    res.json({
      exportedAt: new Date().toISOString(),
      username: req.user.username,
      bio: req.user.bio,
      notes,
      highlights,
      bookmarks,
      studySessions,
      personalModules: personalModules.map(({ userId: _uid, ...m }) => m),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.patch('/me', requireLogin, async (req, res, next) => {
  try {
    const { displayName, bio, aiOptOut, readingTextSize, readingLineSpacing, syncReadingPosition, bibleReadingLayout } = req.body;
    const user = await updateProfile({ userId: req.user.id, displayName, bio, aiOptOut, readingTextSize, readingLineSpacing, syncReadingPosition, bibleReadingLayout });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});

// Same rate-limit reasoning as login: even though this requires the
// correct current password to succeed, an attacker who found an
// already-logged-in session (without knowing the password itself)
// could otherwise brute-force the current-password check with
// unlimited attempts.
authRouter.post('/change-password', requireLogin, loginLimiter, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'currentPassword and newPassword are both required' });
    }
    await changePassword({ userId: req.user.id, currentPassword, newPassword });
    res.json({ status: 'password changed' });
  } catch (err) {
    next(err);
  }
});

// Admin-only: lists every account, for the admin user-management view.
authRouter.get('/users', requireAdmin, async (req, res, next) => {
  try {
    res.json(await listUsers());
  } catch (err) {
    next(err);
  }
});

// Admin-only: creates a regular (or additional admin) account. No
// public self-signup anywhere in this router — every account past the
// first is provisioned by an admin.
authRouter.post('/users', requireAdmin, async (req, res, next) => {
  try {
    const { username, password, role } = req.body;
    const user = await createUser({ username, password, role });
    res.json({ user });
  } catch (err) {
    next(err);
  }
});
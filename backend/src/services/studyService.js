import Anthropic from '@anthropic-ai/sdk';
import { sendPersonalizedAiRequest, withAiProfile } from './aiProfileContext.js';
import { config } from '../config.js';
import { prisma } from '../db/prisma.js';
import { getScriptorium } from './scriptoriumService.js';
import { swordService } from './swordService.js';

// Same pattern as contextBuilder.js — instantiated once at module
// load, null (not thrown) when no key is configured, so every
// LLM-calling function below checks for it explicitly rather than
// this module failing to import at all in an environment without one.
const anthropic = config.anthropicApiKey ? new Anthropic({ apiKey: config.anthropicApiKey }) : null;

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;

function validateTitle(title) {
  if (!title || !title.trim()) {
    const err = new Error('A title is required.');
    err.status = 400;
    throw err;
  }
  if (title.length > MAX_TITLE_LENGTH) {
    const err = new Error(`Title must be ${MAX_TITLE_LENGTH} characters or fewer.`);
    err.status = 400;
    throw err;
  }
}

/** Group studies (scriptoriumId set) inherit their Scriptorium's own
 *  visibility/membership rules entirely — reuses getScriptorium rather
 *  than re-implementing the private/public + membership check a
 *  second time. Solo studies (scriptoriumId null) are private to their
 *  creator only — the simple default, no sharing model for these yet. */
async function assertCanViewStudy(study, viewerId) {
  if (study.scriptoriumId) {
    await getScriptorium(study.scriptoriumId, viewerId); // throws 404 if not visible
  } else if (study.creatorId !== viewerId) {
    const err = new Error('Study not found.');
    err.status = 404;
    throw err;
  }
}

/** Same 404-masking pattern as everywhere else — a non-owner shouldn't
 *  learn a study exists (or what it's called) via an error message
 *  that distinguishes "not found" from "found but not yours". */
async function assertOwnerOfStudy(studyId, userId) {
  const study = await prisma.study.findUnique({ where: { id: studyId } });
  if (!study || study.creatorId !== userId) {
    const err = new Error('Study not found.');
    err.status = 404;
    throw err;
  }
  return study;
}

/** Passes for the study creator OR any member of the linked Scriptorium
 *  with "owner" or "collaborator" role. Used to gate lesson and resource
 *  editing without requiring the caller to be the study's original creator. */
async function assertCanEditStudy(studyId, userId) {
  const study = await prisma.study.findUnique({ where: { id: studyId } });
  if (!study) { const err = new Error('Study not found.'); err.status = 404; throw err; }
  if (study.creatorId === userId) return study;
  if (study.scriptoriumId) {
    const membership = await prisma.scriptoriumMembership.findUnique({
      where: { scriptoriumId_userId: { scriptoriumId: study.scriptoriumId, userId } },
    });
    if (membership?.role === 'owner' || membership?.role === 'collaborator') return study;
  }
  const err = new Error('Study not found.');
  err.status = 404;
  throw err;
}

/** Owner is automatically a participant, same pattern as Scriptorium's
 *  owner-is-automatically-a-member — created in one transaction so the
 *  two can't end up inconsistent with each other. Any member of the
 *  linked Scriptorium can create a study within it (not owner-only) —
 *  matches the same "any member can contribute" pattern already
 *  established for Scriptorium invites and wall posts. */
export async function createStudy({ creatorId, title, description, scriptoriumId }) {
  validateTitle(title);
  if (scriptoriumId) {
    const scriptorium = await getScriptorium(scriptoriumId, creatorId); // throws 404 if not visible
    if (!scriptorium.isMember) {
      const err = new Error('Join this Scriptorium to create a study in it.');
      err.status = 403;
      throw err;
    }
  }
  return prisma.$transaction(async (tx) => {
    const study = await tx.study.create({
      data: { title: title.trim(), description: description?.trim() || null, scriptoriumId: scriptoriumId || null, creatorId },
    });
    await tx.studyParticipant.create({ data: { studyId: study.id, userId: creatorId, role: 'owner' } });
    return study;
  });
}

export async function getStudy(studyId, viewerId) {
  const study = await prisma.study.findUnique({ where: { id: studyId } });
  if (!study) {
    const err = new Error('Study not found.');
    err.status = 404;
    throw err;
  }
  await assertCanViewStudy(study, viewerId);
  const [participant, scriptoriumMembership] = await Promise.all([
    prisma.studyParticipant.findUnique({ where: { studyId_userId: { studyId, userId: viewerId || '' } } }),
    study.scriptoriumId && viewerId
      ? prisma.scriptoriumMembership.findUnique({ where: { scriptoriumId_userId: { scriptoriumId: study.scriptoriumId, userId: viewerId } } })
      : null,
  ]);
  return {
    ...study,
    isParticipant: Boolean(participant),
    myRole: participant?.role || null,
    myScriptoriumRole: scriptoriumMembership?.role || null,
  };
}

export async function listMyStudies(userId) {
  const participations = await prisma.studyParticipant.findMany({
    where: { userId },
    include: { study: true },
    orderBy: { joinedAt: 'desc' },
  });
  return participations.map((p) => ({ ...p.study, myRole: p.role }));
}

export async function listScriptoriumStudies(scriptoriumId, viewerId) {
  await getScriptorium(scriptoriumId, viewerId); // visibility check
  return prisma.study.findMany({ where: { scriptoriumId }, orderBy: { createdAt: 'desc' } });
}

/** Only group studies can be joined this way — a solo study has no
 *  concept of joining. Also masks a solo study's id the same way a
 *  private one would, rather than a distinct error revealing "this id
 *  is real but not joinable", which would leak more than intended. */
export async function joinStudy(studyId, userId) {
  const study = await prisma.study.findUnique({ where: { id: studyId } });
  if (!study || !study.scriptoriumId) {
    const err = new Error('Study not found.');
    err.status = 404;
    throw err;
  }
  const scriptorium = await getScriptorium(study.scriptoriumId, userId); // throws 404 if not visible
  if (!scriptorium.isMember) {
    const err = new Error('Join the Scriptorium first.');
    err.status = 403;
    throw err;
  }
  const existing = await prisma.studyParticipant.findUnique({ where: { studyId_userId: { studyId, userId } } });
  if (existing) {
    const err = new Error('Already a participant.');
    err.status = 409;
    throw err;
  }
  return prisma.studyParticipant.create({ data: { studyId, userId, role: 'participant' } });
}

/** Owner can't leave via this — deleteStudy is the equivalent action
 *  for them, same reasoning and same limitation as Scriptoriums: no
 *  ownership-transfer flow exists yet. */
/** Mirrors Scriptorium's listMembers exactly — visibility-only (same
 *  as browsing anything else about a study), not participation-gated,
 *  since seeing who's doing a study together is reference information
 *  like anything else you can browse. */
export async function listParticipants(studyId, viewerId) {
  await getStudy(studyId, viewerId); // visibility check, throws 404 if not visible
  const participants = await prisma.studyParticipant.findMany({
    where: { studyId },
    include: { user: { select: { id: true, username: true, avatarUrl: true, displayName: true } } },
    orderBy: { joinedAt: 'asc' },
  });
  return participants
    .map((p) => ({ participantId: p.id, id: p.user?.id, username: p.user?.username, displayName: p.user?.displayName, avatarUrl: p.user?.avatarUrl, role: p.role, joinedAt: p.joinedAt }))
    .sort((a, b) => (a.role === b.role ? 0 : a.role === 'owner' ? -1 : 1));
}

export async function leaveStudy(studyId, userId) {
  const participant = await prisma.studyParticipant.findUnique({ where: { studyId_userId: { studyId, userId } } });
  if (!participant) {
    const err = new Error('Not a participant.');
    err.status = 404;
    throw err;
  }
  if (participant.role === 'owner') {
    const err = new Error("The owner can't leave — delete the study instead.");
    err.status = 400;
    throw err;
  }
  await prisma.studyParticipant.delete({ where: { id: participant.id } });
}

export async function deleteStudy(studyId, userId) {
  await assertOwnerOfStudy(studyId, userId);
  await prisma.study.delete({ where: { id: studyId } }); // cascades lessons/participants/completions
}

export async function updateStudy(studyId, userId, { title, description }) {
  await assertOwnerOfStudy(studyId, userId);
  validateTitle(title);
  return prisma.study.update({
    where: { id: studyId },
    data: { title: title.trim(), description: description?.trim() || null },
  });
}

/** Lesson content (the leader's shared write-up) is owner-authored
 *  only — "leader" in the product sense maps directly to "owner" here,
 *  same as every other owner-gated action in this app. */
export async function createLesson(studyId, callerId, { order, title, module, reference, body }) {
  await assertCanEditStudy(studyId, callerId);
  validateTitle(title);
  return prisma.studyLesson.create({
    data: {
      studyId,
      order: order ?? 0,
      title: title.trim(),
      module: module || null,
      reference: reference || null,
      body: body?.trim() || null,
    },
  });
}

const MAX_BULK_LESSONS = 52; // a sanity cap (a year's worth of weeks), not a real business rule

/** Accepts a whole batch of lessons (e.g. a reviewed-and-edited draft
 *  from AI generation, or just a leader planning a whole study up
 *  front) in one call. Runs as a single transaction — if one lesson
 *  in the batch fails validation, the entire batch rolls back rather
 *  than leaving a partially-created study, matching the "accept the
 *  whole draft" UX this exists for. */
export async function bulkCreateLessons(studyId, callerId, lessons) {
  await assertCanEditStudy(studyId, callerId);
  if (!Array.isArray(lessons) || lessons.length === 0) {
    const err = new Error('lessons[] is required and must not be empty.');
    err.status = 400;
    throw err;
  }
  if (lessons.length > MAX_BULK_LESSONS) {
    const err = new Error(`Too many lessons in one request (max ${MAX_BULK_LESSONS}).`);
    err.status = 400;
    throw err;
  }
  for (const l of lessons) {
    validateTitle(l.title);
  }
  return prisma.$transaction(async (tx) => {
    const created = [];
    for (const l of lessons) {
      const lesson = await tx.studyLesson.create({
        data: {
          studyId,
          order: l.order ?? 0,
          title: l.title.trim(),
          module: l.module || null,
          reference: l.reference || null,
          body: l.body?.trim() || null,
        },
      });
      created.push(lesson);
    }
    return created;
  });
}

export async function updateLesson(lessonId, callerId, { order, title, module, reference, body, reflectionPrompt }) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await assertCanEditStudy(lesson.studyId, callerId);
  validateTitle(title);
  return prisma.studyLesson.update({
    where: { id: lessonId },
    data: {
      order: order ?? lesson.order,
      title: title.trim(),
      module: module || null,
      reference: reference || null,
      body: body?.trim() || null,
      reflectionPrompt: reflectionPrompt?.trim() || null,
    },
  });
}

export async function deleteLesson(lessonId, callerId) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await assertCanEditStudy(lesson.studyId, callerId);
  await prisma.studyLesson.delete({ where: { id: lessonId } }); // cascades completions
}

export async function listLessons(studyId, viewerId) {
  await getStudy(studyId, viewerId); // visibility check, throws 404 if not visible
  const lessons = await prisma.studyLesson.findMany({ where: { studyId }, orderBy: { order: 'asc' } });
  if (!viewerId) return lessons.map((l) => ({ ...l, myReflection: null }));
  const lessonIds = lessons.map((l) => l.id);
  const reflections = await prisma.studyLessonReflection.findMany({
    where: { lessonId: { in: lessonIds }, userId: viewerId },
  });
  const reflectionMap = Object.fromEntries(reflections.map((r) => [r.lessonId, r]));
  return lessons.map((l) => ({ ...l, myReflection: reflectionMap[l.id] || null }));
}

export async function getLesson(lessonId, viewerId) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await getStudy(lesson.studyId, viewerId); // visibility check
  const myReflection = viewerId
    ? await prisma.studyLessonReflection.findUnique({
        where: { lessonId_userId: { lessonId, userId: viewerId } },
      })
    : null;
  return { ...lesson, myReflection: myReflection || null };
}

/** Requires being a participant — you can't track progress on a study
 *  you haven't joined. Upsert rather than create, so marking an
 *  already-complete lesson complete again is a harmless no-op instead
 *  of a unique-constraint error. */
export async function markLessonComplete(lessonId, userId) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  const participant = await prisma.studyParticipant.findUnique({
    where: { studyId_userId: { studyId: lesson.studyId, userId } },
  });
  if (!participant) {
    const err = new Error('Join this study to track progress.');
    err.status = 403;
    throw err;
  }
  if (lesson.reflectionPrompt) {
    const reflection = await prisma.studyLessonReflection.findUnique({
      where: { lessonId_userId: { lessonId, userId } },
    });
    if (!reflection) {
      const err = new Error('Please answer the reflection prompt before marking this lesson complete.');
      err.status = 400;
      throw err;
    }
  }
  return prisma.studyLessonCompletion.upsert({
    where: { lessonId_userId: { lessonId, userId } },
    create: { lessonId, userId },
    update: {},
  });
}

export async function unmarkLessonComplete(lessonId, userId) {
  const completion = await prisma.studyLessonCompletion.findUnique({
    where: { lessonId_userId: { lessonId, userId } },
  });
  if (completion) {
    await prisma.studyLessonCompletion.delete({ where: { id: completion.id } });
  }
}

export async function getProgress(studyId, userId) {
  await getStudy(studyId, userId); // visibility check
  const lessons = await prisma.studyLesson.findMany({ where: { studyId } });
  const completions = await prisma.studyLessonCompletion.findMany({
    where: { userId, lessonId: { in: lessons.map((l) => l.id) } },
  });
  const completedLessonIds = completions.map((c) => c.lessonId);
  return { total: lessons.length, completed: completedLessonIds.length, completedLessonIds };
}

const MAX_COMMENT_LENGTH = 1000;

/** 403 (not the visibility-check's 404) — the caller CAN see this
 *  lesson (that was already confirmed by the time this runs), they
 *  just haven't joined, which is a real, honest thing to tell them
 *  rather than something to mask. */
async function assertIsParticipant(studyId, userId) {
  const participant = await prisma.studyParticipant.findUnique({ where: { studyId_userId: { studyId, userId } } });
  if (!participant) {
    const err = new Error('Join this study first.');
    err.status = 403;
    throw err;
  }
}

/** Viewing comments only requires being able to view the lesson —
 *  same visibility-only rule as browsing a study at all. Each comment
 *  is annotated with its like count and whether the viewer themselves
 *  has liked it, so the frontend can render a filled/unfilled heart
 *  without a second round trip per comment. */
export async function listComments(lessonId, viewerId) {
  await getLesson(lessonId, viewerId); // visibility check, throws 404 if not visible
  const comments = await prisma.studyComment.findMany({
    where: { lessonId },
    include: { author: { select: { id: true, username: true } }, likes: true },
    orderBy: { createdAt: 'asc' },
  });
  return comments.map((c) => ({
    id: c.id,
    author: c.author,
    body: c.body,
    createdAt: c.createdAt,
    likeCount: c.likes.length,
    likedByMe: c.likes.some((l) => l.userId === viewerId),
  }));
}

/** Requires participation — visibility alone isn't enough to post,
 *  same asymmetry as progress-tracking: browsing a study doesn't
 *  require joining, contributing to it does. Checked in order
 *  (visibility first, then participation) so a non-viewer gets the
 *  masked 404 rather than a 403 that would confirm the lesson exists. */
export async function createComment(lessonId, authorId, body) {
  if (!body || !body.trim()) {
    const err = new Error('Comment cannot be empty.');
    err.status = 400;
    throw err;
  }
  if (body.length > MAX_COMMENT_LENGTH) {
    const err = new Error(`Comment must be ${MAX_COMMENT_LENGTH} characters or fewer.`);
    err.status = 400;
    throw err;
  }
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await getStudy(lesson.studyId, authorId); // visibility check
  await assertIsParticipant(lesson.studyId, authorId);
  return prisma.studyComment.create({ data: { lessonId, authorId, body: body.trim() } });
}

export async function deleteComment(commentId, userId) {
  const comment = await prisma.studyComment.findUnique({ where: { id: commentId } });
  if (!comment || comment.authorId !== userId) {
    const err = new Error('Comment not found.');
    err.status = 404;
    throw err;
  }
  await prisma.studyComment.delete({ where: { id: commentId } }); // cascades likes
}

/** Upsert rather than create — liking an already-liked comment is a
 *  harmless no-op instead of a unique-constraint error, same pattern
 *  as markLessonComplete. */
export async function likeComment(commentId, userId) {
  const comment = await prisma.studyComment.findUnique({ where: { id: commentId } });
  if (!comment) {
    const err = new Error('Comment not found.');
    err.status = 404;
    throw err;
  }
  const lesson = await prisma.studyLesson.findUnique({ where: { id: comment.lessonId } });
  await getStudy(lesson.studyId, userId); // visibility check
  await assertIsParticipant(lesson.studyId, userId);
  return prisma.studyCommentLike.upsert({
    where: { commentId_userId: { commentId, userId } },
    create: { commentId, userId },
    update: {},
  });
}

export async function unlikeComment(commentId, userId) {
  const like = await prisma.studyCommentLike.findUnique({ where: { commentId_userId: { commentId, userId } } });
  if (like) {
    await prisma.studyCommentLike.delete({ where: { id: like.id } });
  }
}

const MIN_WEEK_COUNT = 1;
const MAX_WEEK_COUNT = 26;

/**
 * Generates a draft multi-week study plan via the LLM — NOT persisted.
 * Returns the draft array for the leader to review/edit in the
 * frontend before accepting it via bulkCreateLessons (or individual
 * createLesson calls for one-off tweaks). Deliberately a single,
 * non-tool-using call rather than reusing contextBuilder's
 * runWithPassageTool loop — that loop returns freeform joined text,
 * not parsed JSON, and the get_passage tool it offers doesn't fit a
 * planning task where the model is proposing session boundaries
 * rather than discussing an already-fixed passage.
 *
 * module is required (not optional) specifically so every proposed
 * reference can be validated against real installed text before
 * reaching the caller — a reference proposed from the model's general
 * knowledge of the material, not grounded in the actual fetched text
 * the rest of this app insists on everywhere else, can and does
 * hallucinate a chapter/verse that doesn't exist. Rather than let a
 * broken reference silently flow into what becomes a real
 * StudyLesson record, an unresolvable one is cleared here — the
 * title/body are still a useful starting draft either way, and the
 * leader can fill in the reference by hand.
 */
export async function generateLessonDrafts(studyId, callerId, { topic, weekCount, module, outline, profileBio }) {
  await assertCanEditStudy(studyId, callerId);

  if (!anthropic) {
    throw new Error('ANTHROPIC_API_KEY is not configured on the server');
  }
  if (!topic || !topic.trim()) {
    const err = new Error('A topic is required.');
    err.status = 400;
    throw err;
  }

  if (outline) {
    const system = [
      'You are helping a Bible study leader prepare a study guide for a small group.',
      `Write a study guide for: "${topic.trim()}".`,
      '',
      'If the topic is not a Bible passage, book, theological theme, or Christian study subject,',
      'respond with exactly the single word: OFFTOPIC',
      '',
      'Otherwise, write a substantive, readable study guide a leader can teach from directly.',
      'It should feel like real teaching content — not a list of what the passage is "about",',
      'but actual explanation, context, and insight the leader can share and discuss.',
      '',
      'Structure (use ## headings):',
      '## Background',
      '  2–3 sentences of historical/literary context the group needs to understand the passage.',
      '',
      '## [2–3 thematic sections drawn from the text]',
      '  Each section: a short explanatory paragraph (3–5 sentences) unpacking the key idea,',
      '  followed by 2–3 discussion questions on their own lines, each prefixed with **Q:**',
      '',
      '## Application',
      '  A short paragraph connecting the passage to everyday life, followed by 1–2 **Q:** questions.',
      '',
      '## Closing Prayer Focus',
      '  2–3 sentence prompt for how to close the session in prayer.',
      '',
      'Verse references should appear inline (e.g. v. 3, 1 Pet 1:3–5).',
      'Write in plain, clear prose — no bullet lists except for the **Q:** lines.',
      'Respond with ONLY the markdown — no preamble, no explanation, no code fences.',
    ].join('\n');

    const response = await sendPersonalizedAiRequest((request) => anthropic.messages.create(request), {
      model: config.anthropicModel,
      max_tokens: 4096,
      ...withAiProfile({ system, messages: [{ role: 'user', content: 'Generate the study guide now.' }] }, profileBio),
    }, profileBio);

    const body = response.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('\n')
      .trim()
      .replace(/^```(?:markdown)?\n?/, '')
      .replace(/\n?```$/, '');

    if (body.trim() === 'OFFTOPIC') {
      const err = new Error('That topic doesn\'t look like a Bible passage or study subject. Please enter a passage, book, or theological theme.');
      err.status = 400;
      throw err;
    }

    return [{ order: 1, title: '', module: module || null, reference: null, body }];
  }

  if (!module) {
    const err = new Error('A Bible module is required, so proposed references can be checked against real text.');
    err.status = 400;
    throw err;
  }
  const count = Number(weekCount);
  if (!Number.isInteger(count) || count < MIN_WEEK_COUNT || count > MAX_WEEK_COUNT) {
    const err = new Error(`weekCount must be a whole number between ${MIN_WEEK_COUNT} and ${MAX_WEEK_COUNT}.`);
    err.status = 400;
    throw err;
  }

  const system = [
    'You are helping a Bible study leader plan a multi-week structured',
    `study. Generate a ${count}-week study plan on: "${topic.trim()}".`,
    '',
    'Respond with ONLY a JSON array, no preamble, no markdown code fences,',
    'no explanation before or after it — just the raw JSON array itself,',
    'matching this exact shape for each week:',
    '{"order": <1-based week number>, "title": "<short session title>",',
    '"reference": "<a specific, real Bible reference or range for this',
    'week, short enough to cover meaningfully in one session>", "body":',
    '"<a brief 2-4 sentence summary of what this session will focus on',
    'and why it matters -- a starting draft the leader will expand on,',
    'not a finished lesson>"}',
    '',
    `Return exactly ${count} entries, ordered 1 through ${count}, moving`,
    'through the material in a sensible sequence.',
  ].join('\n');

  const response = await sendPersonalizedAiRequest((request) => anthropic.messages.create(request), {
    model: config.anthropicModel,
    max_tokens: 4096,
    ...withAiProfile({ system, messages: [{ role: 'user', content: `Generate the ${count}-week study plan now.` }] }, profileBio),
  }, profileBio);

  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

  let drafts;
  try {
    // Defensive: strip accidental markdown fences even though the
    // prompt explicitly asks for none — models don't always comply.
    const cleaned = text.replace(/^```(?:json)?\n?/, '').replace(/\n?```$/, '');
    drafts = JSON.parse(cleaned);
  } catch {
    const err = new Error("The assistant's response couldn't be parsed as a valid study plan. Please try again.");
    err.status = 502;
    throw err;
  }
  if (!Array.isArray(drafts)) {
    const err = new Error("The assistant's response wasn't in the expected format. Please try again.");
    err.status = 502;
    throw err;
  }

  return drafts.map((d, i) => {
    let reference = typeof d.reference === 'string' ? d.reference.trim() : '';
    if (reference) {
      try {
        const verses = swordService.getPassage(module, reference);
        if (!verses || verses.length === 0) reference = '';
      } catch {
        reference = '';
      }
    }
    return {
      order: Number.isInteger(d.order) ? d.order : i + 1,
      title: typeof d.title === 'string' && d.title.trim() ? d.title.trim().slice(0, MAX_TITLE_LENGTH) : `Week ${i + 1}`,
      module,
      reference: reference || null,
      body: typeof d.body === 'string' ? d.body.trim().slice(0, 2000) : null,
    };
  });
}

const VALID_RESOURCE_TYPES = ['commentary', 'module', 'link', 'note'];
const MAX_LABEL_LENGTH = 80;
const MAX_NOTE_BODY_LENGTH = 10000;

function validateResourceInput({ type, label, moduleCode, url, body }) {
  if (!VALID_RESOURCE_TYPES.includes(type)) {
    const err = new Error('type must be "commentary", "module", "link", or "note".');
    err.status = 400;
    throw err;
  }
  if (!label || !label.trim()) {
    const err = new Error('A label is required.');
    err.status = 400;
    throw err;
  }
  if (label.length > MAX_LABEL_LENGTH) {
    const err = new Error(`Label must be ${MAX_LABEL_LENGTH} characters or fewer.`);
    err.status = 400;
    throw err;
  }
  if ((type === 'commentary' || type === 'module') && !moduleCode) {
    const err = new Error('moduleCode is required for a module resource.');
    err.status = 400;
    throw err;
  }
  if (type === 'link' && !url) {
    const err = new Error('url is required for a link resource.');
    err.status = 400;
    throw err;
  }
  if (type === 'note') {
    if (!body || !body.trim()) {
      const err = new Error('body is required for a note resource.');
      err.status = 400;
      throw err;
    }
    if (body.length > MAX_NOTE_BODY_LENGTH) {
      const err = new Error(`Note must be ${MAX_NOTE_BODY_LENGTH} characters or fewer.`);
      err.status = 400;
      throw err;
    }
  }
}

/** Leader-curated only (owner-only, same as lesson authoring) — this
 *  is deliberately a short, deliberate list the leader picks, not
 *  "every installed commentary module", matching the mockup's
 *  "+ Add Resource" framing. "note" is a fourth resource shape
 *  alongside commentary/link — free text written directly, rather than
 *  pointing at external/SWORD content, so other participants get a
 *  shared library of the leader's own notes as part of the study's
 *  resources, not just links elsewhere. */
export async function addResource(studyId, callerId, { type, label, moduleCode, moduleType, url, body, order }) {
  await assertCanEditStudy(studyId, callerId);
  validateResourceInput({ type, label, moduleCode, url, body });
  const isModuleType = type === 'commentary' || type === 'module';
  return prisma.studyResource.create({
    data: {
      studyId,
      type,
      label: label.trim(),
      moduleCode: isModuleType ? moduleCode : null,
      moduleType: type === 'module' ? (moduleType || null) : null,
      url: type === 'link' ? url.trim() : null,
      body: type === 'note' ? body.trim() : null,
      order: order ?? 0,
    },
  });
}

export async function removeResource(resourceId, callerId) {
  const resource = await prisma.studyResource.findUnique({ where: { id: resourceId } });
  if (!resource) {
    const err = new Error('Resource not found.');
    err.status = 404;
    throw err;
  }
  await assertCanEditStudy(resource.studyId, callerId);
  await prisma.studyResource.delete({ where: { id: resourceId } });
}

/** Visibility-only, same as listComments/listLessons — browsing the
 *  curated resource list is "reference material", not a contribution,
 *  so it doesn't require participation the way posting or liking do. */
export async function listResources(studyId, viewerId) {
  await getStudy(studyId, viewerId); // visibility check, throws 404 if not visible
  return prisma.studyResource.findMany({ where: { studyId, status: 'approved' }, orderBy: { order: 'asc' } });
}

/** Any participant can suggest a resource — it lands in a pending queue
 *  for editors to approve before it appears in the shared resource list. */
export async function suggestResource(studyId, callerId, { type, label, moduleCode, moduleType, url, body, order }) {
  await assertIsParticipant(studyId, callerId);
  validateResourceInput({ type, label, moduleCode, url, body });
  const isModuleType = type === 'commentary' || type === 'module';
  return prisma.studyResource.create({
    data: {
      studyId,
      type,
      label: label.trim(),
      moduleCode: isModuleType ? moduleCode : null,
      moduleType: type === 'module' ? (moduleType || null) : null,
      url: type === 'link' ? url.trim() : null,
      body: type === 'note' ? body.trim() : null,
      order: order ?? 0,
      status: 'pending',
      suggestorId: callerId,
    },
    include: { suggestor: { select: { id: true, username: true, displayName: true } } },
  });
}

export async function listPendingResources(studyId, callerId) {
  await assertCanEditStudy(studyId, callerId);
  return prisma.studyResource.findMany({
    where: { studyId, status: 'pending' },
    include: { suggestor: { select: { id: true, username: true, displayName: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

export async function approveResource(resourceId, callerId) {
  const resource = await prisma.studyResource.findUnique({ where: { id: resourceId } });
  if (!resource) { const err = new Error('Resource not found.'); err.status = 404; throw err; }
  await assertCanEditStudy(resource.studyId, callerId);
  return prisma.studyResource.update({ where: { id: resourceId }, data: { status: 'approved' } });
}

export async function listAllReflections(studyId, callerId) {
  await assertOwnerOfStudy(studyId, callerId);
  const lessons = await prisma.studyLesson.findMany({
    where: { studyId, reflectionPrompt: { not: null } },
    orderBy: { order: 'asc' },
    select: {
      id: true,
      title: true,
      order: true,
      reflectionPrompt: true,
      reflections: {
        include: {
          user: { select: { id: true, username: true, displayName: true } },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
  });
  return lessons;
}

export async function getReflection(lessonId, userId) {
  await getLesson(lessonId, userId); // visibility check
  return prisma.studyLessonReflection.findUnique({
    where: { lessonId_userId: { lessonId, userId } },
  });
}

export async function saveReflection(lessonId, userId, body, shared = false) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await getStudy(lesson.studyId, userId); // visibility check
  const participant = await prisma.studyParticipant.findUnique({
    where: { studyId_userId: { studyId: lesson.studyId, userId } },
  });
  if (!participant) {
    const err = new Error('Join this study to save a reflection.');
    err.status = 403;
    throw err;
  }
  if (!body || !body.trim()) {
    const err = new Error('Reflection cannot be empty.');
    err.status = 400;
    throw err;
  }
  return prisma.studyLessonReflection.upsert({
    where: { lessonId_userId: { lessonId, userId } },
    create: { lessonId, userId, body: body.trim(), shared: Boolean(shared) },
    update: { body: body.trim(), shared: Boolean(shared) },
  });
}

/** Shared reflections are visible to all study participants —
 *  the sharer has opted in, so this doesn't need owner gating. */
export async function listSharedReflections(lessonId, viewerId) {
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson) { const err = new Error('Lesson not found.'); err.status = 404; throw err; }
  await getStudy(lesson.studyId, viewerId); // visibility + participant check handled by getStudy
  return prisma.studyLessonReflection.findMany({
    where: { lessonId, shared: true, userId: { not: viewerId } },
    include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
    orderBy: { createdAt: 'asc' },
  });
}

/** The actual footer-drawer content for one resource against one
 *  lesson's passage. Sanity-checks the resource and lesson belong to
 *  the same study — a resourceId from one study shouldn't be usable
 *  against an unrelated lessonId just because both ids are individually
 *  valid. Only meaningful for "commentary" resources (real text to
 *  fetch); "link" resources just return their url for the frontend to
 *  open, since there's no server-side content to pull. */
export async function getResourceContent(resourceId, lessonId, viewerId) {
  const resource = await prisma.studyResource.findUnique({ where: { id: resourceId } });
  if (!resource) {
    const err = new Error('Resource not found.');
    err.status = 404;
    throw err;
  }
  const lesson = await prisma.studyLesson.findUnique({ where: { id: lessonId } });
  if (!lesson || lesson.studyId !== resource.studyId) {
    const err = new Error('Lesson not found.');
    err.status = 404;
    throw err;
  }
  await getStudy(resource.studyId, viewerId); // visibility check

  if (resource.type === 'link') {
    return { type: 'link', label: resource.label, url: resource.url };
  }

  if (resource.type === 'note') {
    return { type: 'note', label: resource.label, text: resource.body };
  }

  // 'module' and legacy 'commentary' both render SWORD passage content
  if (!lesson.reference) {
    return { type: resource.type, label: resource.label, text: null, note: 'This lesson has no reference set yet.' };
  }
  try {
    const verses = swordService.getPassage(resource.moduleCode, lesson.reference);
    const text = swordService.versesToText(verses);
    return { type: resource.type, label: resource.label, text };
  } catch {
    return { type: resource.type, label: resource.label, text: null, note: `No ${resource.label} entry found for ${lesson.reference}.` };
  }
}

export async function exportStudy(studyId, userId) {
  const study = await prisma.study.findUnique({
    where: { id: studyId },
    include: {
      lessons: { orderBy: { order: 'asc' } },
      resources: { orderBy: { order: 'asc' } },
    },
  });
  if (!study) throw Object.assign(new Error('Study not found.'), { status: 404 });
  await assertCanViewStudy(study, userId);

  return {
    version: 1,
    format: 'scriptorium-study',
    exportedAt: new Date().toISOString(),
    title: study.title,
    description: study.description || null,
    bannerUrl: study.bannerUrl || null,
    lessons: study.lessons.map((l) => ({
      order: l.order,
      title: l.title,
      module: l.module || null,
      reference: l.reference || null,
      body: l.body || null,
      videoUrl: l.videoUrl || null,
      reflectionPrompt: l.reflectionPrompt || null,
    })),
    resources: study.resources.map((r) => ({
      type: r.type,
      label: r.label,
      moduleCode: r.moduleCode || null,
      moduleType: r.moduleType || null,
      url: r.url || null,
      body: r.body || null,
      order: r.order,
    })),
  };
}

export async function importStudy({ scriptoriumId, creatorId, data }) {
  if (!data || data.format !== 'scriptorium-study') {
    throw Object.assign(new Error('Invalid study module — expected a .study.json file exported from Scriptorium.'), { status: 400 });
  }
  if (!data.title?.trim()) {
    throw Object.assign(new Error('Study module has no title.'), { status: 400 });
  }

  if (scriptoriumId) {
    const scriptorium = await getScriptorium(scriptoriumId, creatorId);
    if (!scriptorium.isMember) {
      throw Object.assign(new Error('Join this Scriptorium to import a study into it.'), { status: 403 });
    }
  }

  return prisma.$transaction(async (tx) => {
    const study = await tx.study.create({
      data: {
        title: data.title.trim(),
        description: data.description?.trim() || null,
        bannerUrl: data.bannerUrl || null,
        scriptoriumId: scriptoriumId || null,
        creatorId,
      },
    });

    await tx.studyParticipant.create({
      data: { studyId: study.id, userId: creatorId, role: 'owner' },
    });

    if (Array.isArray(data.lessons) && data.lessons.length > 0) {
      await tx.studyLesson.createMany({
        data: data.lessons.map((l, i) => ({
          studyId: study.id,
          order: Number.isFinite(l.order) ? l.order : i + 1,
          title: l.title || 'Untitled',
          module: l.module || null,
          reference: l.reference || null,
          body: l.body || null,
          videoUrl: l.videoUrl || null,
          reflectionPrompt: l.reflectionPrompt || null,
        })),
      });
    }

    if (Array.isArray(data.resources) && data.resources.length > 0) {
      const VALID = ['commentary', 'module', 'link', 'note'];
      await tx.studyResource.createMany({
        data: data.resources
          .filter((r) => VALID.includes(r.type) && r.label)
          .map((r, i) => ({
            studyId: study.id,
            type: r.type,
            label: r.label,
            moduleCode: r.moduleCode || null,
            moduleType: r.moduleType || null,
            url: r.url || null,
            body: r.body || null,
            order: Number.isFinite(r.order) ? r.order : i,
          })),
      });
    }

    return study;
  });
}
// ─── Discussion Posts (unified posts + findings with replies) ─────────────────

const POST_AUTHOR = { select: { id: true, username: true, displayName: true, avatarUrl: true } };

/** Creates a study-level post. type='post' for free-form; type='finding' for
 *  a passage-anchored note shared from the reading pane. */
export async function createStudyPost(studyId, authorId, { type = 'post', reference, module, title, body, mediaUrls = [] }) {
  await assertIsParticipant(studyId, authorId);
  if (!body?.trim()) throw Object.assign(new Error('body is required.'), { status: 400 });
  if (type === 'finding' && !reference?.trim()) throw Object.assign(new Error('reference is required for a finding.'), { status: 400 });
  return prisma.studyPost.create({
    data: {
      studyId,
      authorId,
      type,
      reference: reference?.trim() || null,
      module: module?.trim() || null,
      title: title?.trim() || null,
      body: body.trim(),
      mediaUrls: mediaUrls.length ? mediaUrls : undefined,
    },
    include: { author: POST_AUTHOR },
  });
}

/** Creates a reply to an existing top-level post or finding. */
export async function createStudyReply(parentId, authorId, body) {
  const parent = await prisma.studyPost.findUnique({ where: { id: parentId } });
  if (!parent || parent.parentId !== null) throw Object.assign(new Error('Post not found.'), { status: 404 });
  await assertIsParticipant(parent.studyId, authorId);
  if (!body?.trim()) throw Object.assign(new Error('body is required.'), { status: 400 });
  return prisma.studyPost.create({
    data: { studyId: parent.studyId, authorId, type: 'reply', body: body.trim(), parentId },
    include: { author: POST_AUTHOR },
  });
}

/** Returns all top-level posts (posts + findings) with their replies nested,
 *  ordered chronologically. */
export async function listStudyPosts(studyId, viewerId) {
  const study = await prisma.study.findUnique({ where: { id: studyId } });
  if (!study) throw Object.assign(new Error('Study not found.'), { status: 404 });
  await assertCanViewStudy(study, viewerId);
  return prisma.studyPost.findMany({
    where: { studyId, parentId: null },
    include: {
      author: POST_AUTHOR,
      replies: { include: { author: POST_AUTHOR }, orderBy: { createdAt: 'asc' } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function deleteStudyPost(postId, userId) {
  const post = await prisma.studyPost.findUnique({ where: { id: postId } });
  if (!post) throw Object.assign(new Error('Post not found.'), { status: 404 });
  const study = await prisma.study.findUnique({ where: { id: post.studyId } });
  const isAuthor = post.authorId === userId;
  const isOwner = study?.creatorId === userId;
  if (!isAuthor && !isOwner) throw Object.assign(new Error('Not authorized.'), { status: 403 });
  await prisma.studyPost.delete({ where: { id: postId } });
}

export async function updateStudyPost(postId, userId, { body, title }) {
  const post = await prisma.studyPost.findUnique({ where: { id: postId } });
  if (!post) throw Object.assign(new Error('Post not found.'), { status: 404 });
  if (post.authorId !== userId) throw Object.assign(new Error('Not authorized.'), { status: 403 });
  if (!body?.trim()) throw Object.assign(new Error('body is required.'), { status: 400 });
  return prisma.studyPost.update({
    where: { id: postId },
    data: { body: body.trim(), title: title?.trim() || null },
    include: { author: POST_AUTHOR },
  });
}

/** Returns finding-type posts from all studies the caller participates in,
 *  anchored to the given reference/prefix. Used by the reading pane. */
export async function listMyStudyFindings(userId, { reference, prefix } = {}) {
  if (!reference && !prefix) throw Object.assign(new Error('reference or prefix is required.'), { status: 400 });
  const participations = await prisma.studyParticipant.findMany({ where: { userId } });
  const studyIds = participations.map((p) => p.studyId);
  if (studyIds.length === 0) return [];
  const refFilter = prefix ? { reference: { startsWith: prefix } } : { reference };
  return prisma.studyPost.findMany({
    where: { studyId: { in: studyIds }, type: 'finding', ...refFilter },
    include: {
      author: POST_AUTHOR,
      study: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

// ─── Research: Shared Highlights ─────────────────────────────────────────────

export async function createStudyHighlight(studyId, authorId, { reference, module, color = 'yellow' }) {
  await assertIsParticipant(studyId, authorId);
  if (!reference?.trim() || !module?.trim()) throw Object.assign(new Error('reference and module are required.'), { status: 400 });
  return prisma.studyHighlight.upsert({
    where: { studyId_authorId_reference_module: { studyId, authorId, reference: reference.trim(), module: module.trim() } },
    create: { studyId, authorId, reference: reference.trim(), module: module.trim(), color },
    update: { color },
    include: { author: { select: { id: true, username: true, displayName: true } } },
  });
}

export async function deleteStudyHighlight(highlightId, userId) {
  const highlight = await prisma.studyHighlight.findUnique({ where: { id: highlightId } });
  if (!highlight) throw Object.assign(new Error('Highlight not found.'), { status: 404 });
  const study = await prisma.study.findUnique({ where: { id: highlight.studyId } });
  const isAuthor = highlight.authorId === userId;
  const isOwner = study?.creatorId === userId;
  if (!isAuthor && !isOwner) throw Object.assign(new Error('Not authorized.'), { status: 403 });
  await prisma.studyHighlight.delete({ where: { id: highlightId } });
}

export async function listMyStudyHighlights(userId, { reference, prefix, module } = {}) {
  if (!reference && !prefix) throw Object.assign(new Error('reference or prefix is required.'), { status: 400 });
  if (!module) throw Object.assign(new Error('module is required.'), { status: 400 });
  const participations = await prisma.studyParticipant.findMany({ where: { userId } });
  const studyIds = participations.map((p) => p.studyId);
  if (studyIds.length === 0) return [];
  const refFilter = prefix ? { reference: { startsWith: prefix } } : { reference };
  return prisma.studyHighlight.findMany({
    where: { studyId: { in: studyIds }, ...refFilter, module },
    include: {
      author: { select: { id: true, username: true, displayName: true } },
      study: { select: { id: true, title: true } },
    },
    orderBy: { createdAt: 'asc' },
  });
}

// ─── Progress Dashboard ───────────────────────────────────────────────────────

/** Returns each participant paired with their lesson completions — used
 *  by the editor-only progress dashboard in the Members tab. */
export async function getAllParticipantProgress(studyId, callerId) {
  await assertCanEditStudy(studyId, callerId);
  const [participants, lessons, completions] = await Promise.all([
    prisma.studyParticipant.findMany({
      where: { studyId },
      include: { user: { select: { id: true, username: true, displayName: true, avatarUrl: true } } },
      orderBy: [{ role: 'asc' }, { joinedAt: 'asc' }],
    }),
    prisma.studyLesson.findMany({ where: { studyId }, select: { id: true, title: true, order: true }, orderBy: { order: 'asc' } }),
    prisma.studyLessonCompletion.findMany({
      where: { lesson: { studyId } },
      select: { userId: true, lessonId: true, completedAt: true },
    }),
  ]);
  const completionsByUser = {};
  for (const c of completions) {
    if (!completionsByUser[c.userId]) completionsByUser[c.userId] = new Set();
    completionsByUser[c.userId].add(c.lessonId);
  }
  return {
    lessons,
    participants: participants.map((p) => ({
      ...p.user,
      role: p.role,
      joinedAt: p.joinedAt,
      completedLessonIds: [...(completionsByUser[p.user.id] || [])],
    })),
  };
}

// ─── Activity Feed ────────────────────────────────────────────────────────────

const ACTIVITY_USER = { select: { id: true, username: true, displayName: true, avatarUrl: true } };

/** Computes a unified activity timeline for a study from existing records.
 *  Requires at least participant access to the study. */
export async function getActivityFeed(studyId, viewerId) {
  await getStudy(studyId, viewerId); // visibility check
  const [participants, lessons, completions, reflections, posts, resources] = await Promise.all([
    prisma.studyParticipant.findMany({
      where: { studyId },
      include: { user: ACTIVITY_USER },
      orderBy: { joinedAt: 'desc' },
      take: 30,
    }),
    prisma.studyLesson.findMany({
      where: { studyId },
      select: { id: true, title: true, order: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.studyLessonCompletion.findMany({
      where: { lesson: { studyId } },
      include: { user: ACTIVITY_USER, lesson: { select: { id: true, title: true, order: true } } },
      orderBy: { completedAt: 'desc' },
      take: 30,
    }),
    prisma.studyLessonReflection.findMany({
      where: { lesson: { studyId }, shared: true },
      include: { user: ACTIVITY_USER, lesson: { select: { id: true, title: true, order: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 30,
    }),
    prisma.studyPost.findMany({
      where: { studyId, parentId: null },
      include: { author: ACTIVITY_USER },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
    prisma.studyResource.findMany({
      where: { studyId, status: 'approved' },
      select: { id: true, label: true, type: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 30,
    }),
  ]);

  const events = [
    ...participants.map((p) => ({ type: 'joined', ts: p.joinedAt, user: p.user })),
    ...lessons.map((l) => ({ type: 'lesson_added', ts: l.createdAt, lesson: { id: l.id, title: l.title, order: l.order } })),
    ...completions.map((c) => ({ type: 'completed', ts: c.completedAt, user: c.user, lesson: c.lesson })),
    ...reflections.map((r) => ({ type: 'reflection_shared', ts: r.updatedAt, user: r.user, lesson: r.lesson })),
    ...posts.map((p) => ({ type: 'discussion_post', ts: p.createdAt, user: p.author, preview: p.title || p.body?.slice(0, 80) })),
    ...resources.map((r) => ({ type: 'resource_added', ts: r.createdAt, resource: { id: r.id, label: r.label, resourceType: r.type } })),
  ];

  events.sort((a, b) => new Date(b.ts) - new Date(a.ts));
  return events.slice(0, 50);
}

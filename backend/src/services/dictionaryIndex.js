import Database from 'better-sqlite3';
import { setTimeout as pause } from 'node:timers/promises';

export function fold(value) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ς', 'σ').trim();
}

const greek = Object.fromEntries([...'αβγδεζηθικλμνξοπρστυφχψω'].map((c, i) =>
  [c, 'a b g d e z e th i k l m n x o p r s t y ph ch ps o'.split(' ')[i]]));

export function latin(value) {
  return fold(value).replace(/[α-ω]/g, c => greek[c] || c);
}

export function strongKey(key, prefix = '') {
  const m = /^([gh]?)0*(\d{1,5})$/i.exec(key.trim());
  return m && (m[1] || prefix) ? (m[1] || prefix).toUpperCase() + Number(m[2]) : '';
}

const entities = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
function plain(value = '') {
  return String(value).replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]{1,2048}>/g, ' ')
    .replace(/&(amp|quot|apos|lt|gt|nbsp|#\d{1,7}|#x[\da-f]{1,6});/gi, (_, name) => {
      if (name[0] !== '#') return entities[name.toLowerCase()];
      const n = Number(name.slice(1).replace(/^x/i, '0x'));
      return n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }).replace(/\s+/g, ' ').trim();
}

// Keep display values separate from search-only spellings and pronunciation.
export function describe({ key, raw = '', lemma = '', transliteration = '', title = '', grammar = '' }, prefix) {
  const strong = strongKey(key, prefix);
  raw = String(raw || '').slice(0, 262144);
  const orth = [...raw.matchAll(/<orth\b([^>]*)>([^<]*)<\/orth>/gi)];
  if (orth.length) {
    lemma ||= orth.find(m => !/\btype=["'](?:writing|trans)/i.test(m[1]))?.[2] || '';
    transliteration ||= orth.find(m => /\btype=["']trans/i.test(m[1]))?.[2] || '';
    raw = raw.replace(/<(?:orth|pron)\b[^>]*>[^<]*<\/(?:orth|pron)>/gi, ' ');
  }
  const header = strong && raw.match(/^\s*(\d+)[ \t]+(\S+(?: \S+)*)[ \t]{2,}[^\r\n]+\r?\n/);
  if (header && Number(header[1]) === Number(strong.slice(1))) {
    transliteration ||= header[2];
    raw = raw.slice(header[0].length);
  }
  lemma = plain(lemma).slice(0, 160);
  transliteration = plain(transliteration).slice(0, 160);
  title = plain(title).slice(0, 160);
  const body = plain(raw);
  let preview = body;
  for (const label of [key, lemma, grammar, title]) {
    if (!label || !preview.toLowerCase().startsWith(label.toLowerCase())) continue;
    const rest = preview.slice(label.length);
    if (!/^[\p{L}\p{N}]/u.test(rest)) preview = rest.replace(/^[\s,:;.—]+/, '');
  }
  if (strong) {
    preview = preview.replace(/\s+see (?:GREEK|HEBREW) for \d+.*$/i, '')
      .replace(/^(?:from |middle voice from |plural of |a primitive |of |apparently from )[^;]{0,140};\s*/i, '');
  }
  const gloss = preview.split(':--')[1] || '';
  const words = text => fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ');
  const trans = fold(transliteration).replace(/^['‘’]+/, '');
  const alias = strong.startsWith('H') ? trans.replace(/iy/g, 'i') : latin(lemma || key);
  return {
    key, strong, title, lemma, transliteration,
    preview: preview.length > 112 ? preview.slice(0, 111).trimEnd() + '…' : preview,
    k: fold(key), l: fold(lemma), t: trans, h: fold(title), alias,
    gloss: words(gloss.slice(0, 200)), primaryText: words(preview.slice(0, 96)),
    body: fold(body),
  };
}

export const pageSize = 40;
export async function buildIndex(file, entries, prefix) {
  const db = new Database(file);
  try {
    // Disposable staging file. Publish only after the last successful commit.
    db.exec("PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; PRAGMA cache_size=-2048;");
    db.exec("CREATE TABLE entries(key, strong, title, lemma, transliteration, preview, k, l, t, h, alias, gloss, primaryText, sortKey);" +
      "CREATE VIRTUAL TABLE words USING fts5(body, content='');");
    const insert = db.prepare('INSERT INTO entries VALUES (@key,@strong,@title,@lemma,@transliteration,@preview,@k,@l,@t,@h,@alias,@gloss,@primaryText,@sortKey)');
    const words = db.prepare('INSERT INTO words(rowid,body) VALUES (?,?)');
    let count = 0;
    db.exec('BEGIN');
    for await (const entry of entries) {
      if (!entry.key || typeof entry.key !== 'string' || entry.key.length > 1024) continue;
      const row = describe(entry, prefix);
      const sortKey = (row.strong || (prefix && /^\d/.test(row.k) ? prefix + row.k : row.k)).replace(/\d+/g, n => n.padStart(10, '0'));
      const { lastInsertRowid } = insert.run({ ...row, sortKey });
      words.run(lastInsertRowid, row.body);
      if (++count % 48 === 0) {
        db.exec('COMMIT; BEGIN');
        await pause(5);
      }
    }
    db.exec('COMMIT; CREATE INDEX browse ON entries(sortKey); CREATE INDEX numbers ON entries(strong); CREATE INDEX keys ON entries(k)');
    return count;
  } finally {
    db.close();
  }
}

export function searchIndex(file, query, offset, info = {}) {
  const db = new Database(file, { readonly: true, fileMustExist: true });
  try {
    info.numbered = Boolean(db.prepare("SELECT 1 FROM entries WHERE strong > '' LIMIT 1").get());
    const q = fold(query);
    const fields = 'key,strong,title,lemma,transliteration,preview';
    const page = ' LIMIT @limit OFFSET @offset';
    const args = { q, limit: pageSize + 1, offset };
    if (!q) return db.prepare('SELECT ' + fields + ' FROM entries ORDER BY sortKey' + page).all(args);
    const number = /^[gh]?\d{1,8}$/.test(q);
    const tokens = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 12);
    // Numeric requests only search identifiers. A cited number is not a headword.
    if (number && info.numbered) {
      return db.prepare('SELECT ' + fields + ' FROM entries WHERE strong IN (@g,@h) OR k=@q ORDER BY sortKey' + page)
        .all({ ...args, g: strongKey(q, 'G') || '-', h: strongKey(q, 'H') || '-' });
    }
    const match = number || !tokens ? '' : tokens.map(t => '"' + t + '"*').join(' AND ');
    const hits = match
      ? 'SELECT rowid,bm25(words) AS score FROM words WHERE words MATCH @match'
      : 'SELECT NULL AS rowid, NULL AS score WHERE 0';
    const sql = `
      WITH hits AS MATERIALIZED (${hits}), ranked AS (
        SELECT ${fields}, sortKey, hits.score, CASE
          WHEN k=@q THEN 0
          WHEN l=@q THEN 1
          WHEN t=@q OR alias=@q OR instr(' · '||h||' · ',' · '||@q||' · ') THEN 2
          WHEN instr(k,@q)=1 OR instr(l,@q)=1 OR instr(h,@q)=1 OR instr(t,@q)=1 OR instr(alias,@q)=1 THEN 3
          WHEN instr(' '||gloss||' ',' '||@q||' ') AND hits.rowid IS NOT NULL THEN 4
          WHEN instr(' '||primaryText||' ',' '||@q||' ') AND hits.rowid IS NOT NULL THEN 5
          WHEN instr(k,@q) OR instr(h,@q) OR instr(l,@q) OR instr(t,@q) THEN 6
          WHEN hits.rowid IS NOT NULL THEN 7
        END AS priority
        FROM entries LEFT JOIN hits ON entries.rowid=hits.rowid
      )
      SELECT ${fields} FROM ranked WHERE priority IS NOT NULL ORDER BY priority,score,sortKey${page}`;
    return db.prepare(sql).all({ ...args, match });
  } finally {
    db.close();
  }
}

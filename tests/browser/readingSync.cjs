// Run in a disposable Playwright environment with a fresh isolated app.
// The first run bootstraps a synthetic admin. Never target a live installation.
const { chromium, firefox, webkit, request } = require('playwright');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');

const baseURL = process.env.TEST_BASE_URL;
const endpoint = '/api/auth/me/reading-position';
const login = { username: 'readerqa', password: process.env.TEST_PASSWORD };
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function run(engine, admin) {
  const browser = await engine.launch();
  try {
    const data = { username: 'reader' + Date.now(), password: randomUUID() };
    assert.ok((await admin.post('/api/auth/users', { data })).ok());
    async function device(width, module, reference) {
      const context = await browser.newContext({ baseURL, viewport: { width, height: 820 }, hasTouch: width < 1024 });
      const auth = await context.request.post('/api/auth/login', { data });
      assert.ok(auth.ok(), 'test login ' + auth.status());
      const { user } = await auth.json();
      const page = await context.newPage();
      const calls = [];
      page.on('request', r => { if (r.url().endsWith(endpoint)) calls.push(r.method()); });
      page.on('pageerror', e => console.error(engine.name(), e.message));
      page.setDefaultTimeout(10000);
      const storage = 'workspace-layout-v2:user:' + user.id;
      await page.addInitScript(({ storage, module, reference }) => {
        if (!localStorage.getItem(storage)) localStorage.setItem(storage, JSON.stringify({
          focus: reference, columns: [{ flex: 1, rows: [{
            type: 'bible', flex: 1, activeTabIndex: 0, tabs: [{ module, title: module, reference }],
          }] }],
        }));
      }, { storage, module, reference });
      const verse = ref => page.locator('[data-versekey="' + ref.replace(/[ :]/g, '-') + '"]:visible').first();
      async function open(ref) {
        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await verse(ref).waitFor();
        await wait(650);
        const offset = await verse(ref).evaluate(el => {
          const root = el.closest('.overflow-y-auto');
          return el.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight * .35;
        });
        assert.ok(Math.abs(offset) < 5, ref + ' anchor ' + offset);
      }
      async function scroll(ref) {
        await verse(ref).evaluate(el => {
          const root = el.closest('.overflow-y-auto');
          // Simulate scrollbar input followed by native scroll events at a known verse.
          root.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
          root.scrollTop += el.getBoundingClientRect().top - root.getBoundingClientRect().top - root.clientHeight * .35 + 4;
        });
        await wait(120);
      }
      async function saved(ref) {
        await wait(2300);
        const me = await context.request.get('/api/auth/me');
        assert.equal((await me.json()).user.readingReference, ref);
      }
      return { page, calls, open, scroll, saved, context, storage };
    }
    const desk = await device(1320, 'KJV', 'Luke 24:50');
    const pad = await device(810, 'BSB', 'Rom 8:12');
    await desk.open('Luke 24:50');
    await desk.scroll('Luke 24:51');
    await wait(2200);
    assert.deepEqual(desk.calls, []);
    await desk.page.getByText('Settings', { exact: true }).filter({ visible: true }).first().click();
    await desk.page.locator('#reading-position').selectOption('sync');
    await wait(850);
    await desk.page.getByText('Cell', { exact: true }).filter({ visible: true }).first().click();
    await wait(500);
    console.log(engine.name(), 'enable+open', desk.calls);
    desk.calls.length = 0;
    await desk.page.mouse.move(640, 420);
    await desk.page.mouse.wheel(0, 180);
    await wait(200);
    for (const ref of ['Luke 24:52', 'Luke 24:53', 'John 1:1']) await desk.scroll(ref);
    await desk.saved('John 1:1');
    assert.deepEqual(desk.calls, ['PUT']);
    const preferences = await pad.context.request.patch('/api/auth/me', { data: { bibleReadingLayout: 'verse-by-verse', readingTextSize: 115, readingLineSpacing: 'spacious' } });
    assert.ok(preferences.ok());
    await pad.open('John 1:1');
    assert.equal(await pad.page.locator('[data-line-spacing="spacious"]:visible').count(), 1);
    assert.deepEqual(pad.calls, []);
    assert.equal(await pad.page.evaluate(k => JSON.parse(localStorage.getItem(k)).columns[0].rows[0].tabs[0].module, pad.storage), 'BSB');
    await pad.page.setViewportSize({ width: 1025, height: 730 });
    await wait(500);
    await pad.page.setViewportSize({ width: 810, height: 1040 });
    await wait(2200);
    assert.deepEqual(pad.calls, []);
    await pad.page.keyboard.press('ArrowRight');
    await wait(400);
    await pad.page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await pad.saved('John 2:1');
    assert.deepEqual(pad.calls, ['PUT']);
    await desk.page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await wait(800);
    assert.equal(await desk.page.evaluate(k => JSON.parse(localStorage.getItem(k)).focus, desk.storage), 'John 2:1');
    assert.deepEqual(desk.calls, ['PUT', 'GET']);
    // Use the reader's reference entry to move to Romans.
    await pad.page.setViewportSize({ width: 1100, height: 810 });
    const input = pad.page.getByRole('main').getByPlaceholder('Reference or keyword — / to focus');
    await input.fill('Romans 8:20');
    await input.press('Enter'); await input.blur();
    await wait(900);
    await pad.page.setViewportSize({ width: 810, height: 1100 });
    await wait(400);
    await pad.scroll('Rom 8:28');
    await pad.saved('Rom 8:28');
    await desk.open('Rom 8:28');
    await wait(2200);
    assert.deepEqual(desk.calls, ['PUT', 'GET']);
    assert.deepEqual(pad.calls, ['PUT', 'PUT']);
    console.log(engine.name(), 'PASS desktop', desk.calls, 'tablet', pad.calls);
  } finally { await browser.close(); }
}

(async () => {
  assert.ok(baseURL && login.password);
  const admin = await request.newContext({ baseURL });
  const setup = (await (await admin.get('/api/auth/bootstrap-status')).json()).setupRequired;
  assert.ok((await admin.post('/api/auth/' + (setup ? 'bootstrap' : 'login'), { data: login })).ok());
  try {
    for (const engine of [chromium, firefox, webkit]) {
      if (!process.env.ENGINE || engine.name() === process.env.ENGINE) await run(engine, admin);
    }
  } finally { await admin.dispose(); }
})().catch(error => { console.error(error); process.exitCode = 1; });

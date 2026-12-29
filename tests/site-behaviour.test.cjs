/** Checks what pages do in a real browser: the book's drawer and search, scenery beside words, long values, failures and retries. */
const assert = require('node:assert/strict');
const os = require('node:os');
const test = require('node:test');
const {STATES, PHONE, DESKTOP, start, open, problems} = require('./site-pages.cjs');

const PATIENCE = 300000, PAGES = Math.min(5, os.availableParallelism());
let site;
test.before(async () => { site = await start(); });
test.after(() => site.stop());

/** Runs `check` for every item, a few pages at a time. */
async function each(t, items, check) {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const queue = [...items];
  await Promise.all(Array.from({length: PAGES}, async () => { for (let item; (item = queue.shift());) await check(item); }));
}
const tall = width => ({width, height: width < 600 ? 844 : 900});

test('the longest version a release can have fits every place that shows one', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, Object.keys(STATES).filter(name => name.endsWith('long-version')), async name => {
    for (const touch of [true, false]) {
      const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
      for (const width of [320, 390, 768, 1024, 1201, 1280, 1440].filter(width => (width < 1080) === touch)) {
        await page.setViewportSize(tall(width));
        await page.waitForTimeout(50);
        const {overflow, outside, clipped, overlap} = await problems(page, {accessibility: false});
        if (overflow || outside || clipped || overlap) wrong[`${name} ${width}`] = {overflow, outside, clipped, overlap};
      }
      await page.done();
    }
  });
  assert.deepEqual(wrong, {});
});

test('scenery never stands behind a heading, a line of text or a key', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['home', 'home-offline', 'official-mod', 'mods', 'mods-signed-in', 'mods-session-failed', 'not-found'].flatMap(name => [[name, true], [name, false]]), async ([name, touch]) => {
    const page = await open(site, name, {viewport: touch ? PHONE : DESKTOP, touch});
    for (const width of [320, 344, 360, 390, 430, 480, 600, 640, 768, 900, 1024, 1100, 1200, 1280, 1440].filter(width => (width < 1080) === touch)) {
      await page.setViewportSize(tall(width));
      await page.waitForTimeout(250);
      // Reads the drawn pixels: the moon is the only large pale shape, and only crystals and ore glow red.
      const found = await page.evaluate(() => {
        const canvas = document.querySelector('canvas[data-scene="surface"]'), box = canvas.getBoundingClientRect(), unit = box.width / canvas.width;
        const {data} = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height), hero = canvas.parentElement.parentElement, hits = [];
        const seen = node => node.checkVisibility({visibilityProperty: true}) && !node.closest('.visually-hidden, [aria-hidden="true"]:not(.press), .channel-menu, .warning');
        const header = hero.matches('.hero, .lost') ? [...document.querySelectorAll('.site-header a')] : [];
        const places = [...hero.querySelectorAll('a, button'), ...header].filter(seen).map(node => [node, [node.getBoundingClientRect()]]);
        const walker = document.createTreeWalker(hero, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) { const node = walker.currentNode; if (!node.data.trim() || !seen(node.parentElement)) continue; const range = document.createRange(); range.selectNodeContents(node); places.push([node.parentElement, [...range.getClientRects()].filter(line => line.width > 1)]); }
        for (const [node, lines] of places) { let pale = 0, red = 0;
          for (const line of lines) for (let y = Math.max(0, Math.floor((line.top + line.height * .15 - box.top) / unit)); y < Math.min(canvas.height, (line.bottom - line.height * .15 - box.top) / unit); y++) for (let x = Math.max(0, Math.floor((line.left - box.left) / unit)); x < Math.min(canvas.width, (line.right - box.left) / unit); x++) {
            const at = (y * canvas.width + x) * 4, r = data[at], b = data[at + 2];
            if (r > 170 && r > b + 60) red++; else if (b > 130 && r > 75) pale++;
          }
          if (red > 5 || pale > 14) hits.push(`${node.tagName.toLowerCase()} "${node.textContent.trim().slice(0, 28)}": ${red} red, ${pale} pale`);
        }
        return hits;
      });
      if (found.length) wrong[`${name} ${width}`] = found;
    }
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('the book’s drawer keeps focus while it is open, gives it back, and makes way for search', {timeout: PATIENCE}, async t => {
  await each(t, [390, 768, 1024], async width => {
    const page = await open(site, 'docs-guide', {viewport: tall(width), touch: true});
    const drawer = () => page.locator('#mdbook-sidebar-toggle-anchor').isChecked(), toggle = page.locator('#mdbook-sidebar-toggle');
    const focused = () => page.evaluate(() => ({id: document.activeElement.id, inside: Boolean(document.activeElement.closest('#mdbook-sidebar'))}));
    await toggle.click();
    assert.equal(await drawer(), true);
    // Forwards past the last chapter and backwards past the first, nothing under the drawer takes focus.
    for (const [key, times] of [['Tab', 70], ['Shift+Tab', 12]]) for (let press = 0; press < times; press++) {
      await page.keyboard.press(key);
      const at = await focused();
      assert.ok(at.inside || at.id === 'mdbook-sidebar-toggle-anchor', `${width}: ${key} ${press + 1} reached ${JSON.stringify(at)}`);
    }
    await page.keyboard.press('Escape');
    assert.equal(await drawer(), false);
    assert.equal((await focused()).id, 'mdbook-sidebar-toggle-anchor', `${width}: Escape returns focus`);
    await toggle.click();
    await page.mouse.click(width - 12, 500);
    assert.equal(await drawer(), false, `${width}: a tap beside the drawer closes it`);
    assert.equal((await focused()).id, 'mdbook-sidebar-toggle-anchor', `${width}: a tap beside the drawer returns focus`);
    // Search opens over a closed drawer, by its key and by its shortcut, and its results can be reached.
    for (const way of ['key', 'shortcut']) {
      await toggle.click();
      if (way === 'key') await page.locator('#mdbook-search-toggle').click(); else await page.keyboard.press('/');
      assert.equal(await drawer(), false, `${width}: search by ${way} closes the drawer`);
      await page.waitForFunction(() => document.activeElement.id === 'mdbook-searchbar');
      await page.keyboard.type(way === 'key' ? 'hud' : 'camera');
      const result = page.locator('#mdbook-searchresults li').first();
      await result.waitFor();
      await page.waitForTimeout(400);
      assert.ok(await result.evaluate(node => { const {left, right, top, height} = node.getBoundingClientRect(); return [left + 8, (left + right) / 2, right - 8].every(x => node.contains(document.elementFromPoint(x, top + height / 2))); }), `${width}: the first result is clear`);
      assert.equal(await page.evaluate(() => document.querySelectorAll('[inert]').length), 0);
      await page.locator('#mdbook-search-toggle').click();
    }
    await page.done();
  });
});

test('the book’s footer links stay together on phones', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, [320, 390, 480, 600, 700], async width => {
    const page = await open(site, 'docs-guide', {viewport: tall(width), touch: true});
    const gaps = await page.locator('.site-foot nav a').evaluateAll(nodes => nodes.map(node => { const range = document.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); })
      .flatMap((box, at, all) => at && Math.abs(all[at - 1].top - box.top) < 4 ? [Math.round(box.left - all[at - 1].right)] : []));
    if (Math.max(...gaps) - Math.min(...gaps) > 2 || Math.max(...gaps) > 32) wrong[width] = gaps;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

test('the book’s copy keys stand beside the code, and its tables never cut a word', {timeout: PATIENCE}, async t => {
  const wrong = [];
  await each(t, [['docs-guide', 390], ['docs-guide', 1440], ['docs-tables', 320], ['docs-tables', 390], ['docs-tables', 600], ['docs-tables', 768], ['docs-tables', 1440], ['docs-reference', 320], ['docs', 390]], async ([name, width]) => {
    const touch = width < 1080, page = await open(site, name, {viewport: tall(width), touch});
    wrong.push(...await page.evaluate(least => {
      const found = [];
      for (const key of document.querySelectorAll('.content pre > .buttons button')) {
        const box = key.getBoundingClientRect(), code = key.closest('pre').querySelector('code').getBoundingClientRect();
        if (box.width < least || box.height < least) found.push(`copy key ${Math.round(box.width)}×${Math.round(box.height)}`);
        if (box.left < code.right && box.right > code.left && box.top < code.bottom && box.bottom > code.top) found.push('copy key over the code');
      }
      const walker = document.createTreeWalker(document.querySelector('.content main'), NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) { const text = walker.currentNode; if (!text.parentElement.closest('td, th')) continue;
        for (const {0: word, index} of text.data.matchAll(/[^\s\-/]+[-/]?/g)) { const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + word.length); if (new Set([...range.getClientRects()].map(line => Math.round(line.top))).size > 1) found.push(`"${word}" is cut`); } }
      return [...new Set(found)];
    }, touch ? 48 : 44).then(found => found.map(problem => `${name} ${width}: ${problem}`)));
    await page.done();
  });
  assert.deepEqual(wrong, []);
});

test('the marketplace and the benchmarks can be reached from every chapter at every width', {timeout: PATIENCE}, async t => {
  await each(t, ['docs-guide', 'docs-staff'].flatMap(name => [320, 390, 700, 768, 900, 1024, 1100, 1200, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080}), links = href => page.locator(`.site-header a[href="${href}"], #mdbook-sidebar a[href="${href}"]`);
    const shown = async href => (await Promise.all((await links(href).all()).map(link => link.isVisible()))).some(Boolean);
    if (!await shown('/mods/') || !await shown('/benchmarks/')) await page.locator('#mdbook-sidebar-toggle').click();
    for (const href of ['/mods/', '/benchmarks/']) assert.ok(await shown(href), `${name} ${width}: ${href}`);
    await page.done();
  });
});

test('fonts that arrive late barely move a page at any common width', {timeout: PATIENCE}, async t => {
  const shifts = {};
  await each(t, ['home', 'official-mod', 'mods', 'docs-guide', 'dashboard', 'not-found'].flatMap(name => [390, 768, 1024, 1280, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080, fonts: 700});
    await page.waitForTimeout(300);
    const {shift, moved} = await page.evaluate(() => ({shift: window.shift, moved: [...new Set(window.shifted)].slice(0, 6).join(' | ')}));
    if (shift >= .05) shifts[`${name} ${width}`] = `${shift.toFixed(3)} ${moved}`;
    await page.done();
  });
  assert.deepEqual(shifts, {});
});

test('a published release never contradicts how it was checked, and sensitive permissions say so', async t => {
  await each(t, ['mod-detail-automatic', 'mod-detail-permissions'], async name => {
    const page = await open(site, name), review = await page.locator('.review-status').innerText();
    if (name === 'mod-detail-automatic') {
      assert.match(review, /Published automatically/);
      assert.doesNotMatch(review, /Staff review every release by hand before it goes live/);
    } else {
      assert.match(review, /Staff review every release by hand/);
      const packets = page.locator('.project-content .perm-list li', {hasText: 'Session packets'});
      assert.equal(await packets.locator('.tag').innerText(), 'Sensitive');
      assert.equal(await page.locator('.project-content .perm-list li', {hasText: 'WASI runtime'}).locator('.tag').count(), 0);
    }
    await page.done();
  });
});

test('an account that fails to load says so beside its place, keeps the mods and can be tried again', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mods-session-failed');
  assert.equal(await page.locator('.mod-card').count(), 8);
  assert.match(await page.locator('#account').innerText(), /account didn’t load/i);
  assert.equal(await page.locator('#feedback').innerText(), '');
  await page.route('**/v1/me', route => route.fulfill({status: 200, headers: {'access-control-allow-origin': site.origin, 'access-control-allow-credentials': 'true'}, json: {account: null, library: [], csrf: 'x'}}));
  await page.locator('#account').getByRole('button', {name: 'Try again'}).click();
  await page.locator('#account').getByRole('button', {name: 'Sign in with Google'}).waitFor();
  assert.equal(await page.locator('.mod-card').count(), 8);
  await page.done();
});

test('a picture that fails explains itself, and the chosen picture is marked', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mod-detail'), keys = page.locator('.gallery-thumbs button');
  assert.deepEqual(await keys.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-pressed'))), ['true', 'false']);
  const frames = await keys.evaluateAll(nodes => nodes.map(node => getComputedStyle(node).borderImageSource));
  assert.notEqual(frames[0], frames[1]);
  await page.route('**/media/**', route => route.abort());
  await keys.nth(1).click();
  const notice = page.locator('.project-content .notice');
  await notice.waitFor();
  assert.match(await notice.innerText(), /picture didn’t load/i);
  assert.doesNotMatch(await notice.innerText(), /session|release status/i);
  await page.unroute('**/media/**');
  await notice.getByRole('button', {name: 'Try again'}).click();
  await page.locator('.gallery-picture').waitFor();
  await page.done();
});

test('a report can be cancelled, and its key is away while the form is open', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mod-report');
  assert.equal(await page.locator('.report-link').isVisible(), false);
  await page.getByRole('button', {name: 'Cancel'}).click();
  assert.equal(await page.locator('#report-details').count(), 0);
  assert.ok(await page.locator('.report-link').isVisible());
  assert.equal(await page.evaluate(() => document.activeElement.className.includes('report-link')), true);
  await page.done();
});

test('the score line drops yesterday’s figures when the chart fails, and the chart writes times one way', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'home'), score = name => page.locator(`[data-score="${name}"]`).innerText();
  assert.equal(await score('peak'), '207');
  const [first, , last] = await page.locator('#history-plot text:not([text-anchor="end"]), #history-plot text[text-anchor="end"]').evaluateAll(nodes => nodes.map(node => node.textContent).filter(text => /[A-Z]/i.test(text)));
  assert.match(first, /^Sat 14:05$/);
  assert.match(last, /^Sun 14:05$/);
  assert.match(await page.locator('#history-detail').innerText(), /UTC/);
  await page.route('**/v1/presence/history**', route => route.abort());
  await page.locator('[data-history-range="7d"]').click();
  await page.locator('#history-retry').waitFor();
  assert.deepEqual([await score('peak'), await score('average')], ['--', '--']);
  assert.equal(await page.locator('[data-trend]').isVisible(), false);
  await page.done();
});

test('every audit entry says when it happened', async t => {
  if (!site.browser) return t.skip('Chrome unavailable for browser checks');
  const page = await open(site, 'mods-audit'), rows = await page.locator('#app tbody tr').count();
  assert.equal(await page.locator('#app thead th').first().textContent(), 'When');
  const times = await page.locator('#app tbody time').allInnerTexts();
  assert.equal(times.length, rows);
  assert.ok(times.every(time => /^\d{1,2} \w{3,4} 2026, \d\d:\d\d UTC$/.test(time)), times[0]);
  await page.done();
});

test('everything in a hero stays between the page’s margins', {timeout: PATIENCE}, async t => {
  const wrong = {};
  await each(t, ['home', 'official-mod'].flatMap(name => [320, 390, 480, 640, 641, 700, 768, 800, 801, 900, 1024, 1100, 1280, 1440].map(width => [name, width])), async ([name, width]) => {
    const page = await open(site, name, {viewport: tall(width), touch: width < 1080});
    const past = await page.evaluate(() => {
      const hero = document.querySelector('.hero'), {paddingLeft, paddingRight} = getComputedStyle(hero), left = parseFloat(paddingLeft), right = hero.clientWidth - parseFloat(paddingRight);
      return [...hero.querySelectorAll('.hud, .scoreline, .warning, .hero-main, .hero-grid, .split')].filter(node => { const box = node.getBoundingClientRect(); return box.width && (box.left < left - 1 || box.right > right + 1); }).map(node => `${node.className} ends at ${Math.round(node.getBoundingClientRect().right)} of ${Math.round(right)}`);
    });
    if (past.length) wrong[`${name} ${width}`] = past;
    await page.done();
  });
  assert.deepEqual(wrong, {});
});

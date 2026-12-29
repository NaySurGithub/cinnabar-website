const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const { parseHTML } = require('linkedom');
const M = require('../marketplace-core.js');
const Mock = require('../marketplace-mock.js');
const { createHttpApi } = require('../marketplace-http.js');
const root = path.join(__dirname, '..');
const ID = 'AbCdEf123456';
const CLIP = { id: ID, title: '<b>Triple</b>', owner: null, seconds: 30, width: 1080, height: 1920, bytes: 5, created_at: '2026-12-28T00:00:00.000Z' };
const LIMITS = { limit: 20, max_bytes: 1000, max_seconds: 120 };

/** Settle the page's short chain of asynchronous API requests. */
async function settle() { for (let i = 0; i < 12; i++) await new Promise(resolve => setImmediate(resolve)); }

/** A live API stand-in with one public clip, for someone signed in as `role` or nobody. */
function liveApi(role, answers = {}) {
  const api = { calls: [], published: [], signIns: 0, signIn: () => { api.signIns++; },
    account: role && { id: 'account-1', username: 'Player', email: 'player@example.test', role, suspended: false },
    clipVideo: id => 'https://api.invalid/v1/clips/' + id + '/video',
    publishClip: async (file, options) => { api.published.push({ file, options }); return answers.publish || { status: 200, body: CLIP }; },
    request: async (method, route, body) => {
      api.calls.push({ method, route, body });
      if (route === '/me') return { status: 200, body: { account: api.account, csrf: 'token' } };
      const fixed = { ['GET /clips/' + ID]: CLIP, 'GET /clips/mine': { clips: [CLIP], ...LIMITS }, 'GET /clips/reports': { reports: [] } };
      return answers[method + ' ' + route] || (method + ' ' + route in fixed ? { status: 200, body: fixed[method + ' ' + route] }
        : method === 'POST' ? { status: 200, body: {} } : { status: 404, body: { error: 'Missing.' } });
    } };
  return api;
}

/** Run a real page and its script, over the preview's API unless `http` is given. */
async function page(name, { http, pathname = '/clip/' + ID, clipboard = [] } = {}) {
  const file = name === 'clip' ? 'dist/clip.html' : 'dist/clips/index.html';
  const { window, document } = parseHTML(fs.readFileSync(path.join(root, file), 'utf8'));
  const memory = new Map();
  const location = { pathname, origin: 'https://cinnabar.gg', search: '', hash: '' };
  Object.defineProperty(document, 'activeElement', { value: document.body, writable: true });
  window.HTMLElement.prototype.focus = function () { document.activeElement = this; };
  const context = vm.createContext({ document, location, URLSearchParams, Date, window: { CinnabarMarket: M, CinnabarMarketMock: Mock,
    CinnabarMarketHttp: { createHttpApi: () => http }, CINNABAR_DOWNLOADS: { marketplace: { backend: http ? 'http' : 'mock', api_url: 'https://api.invalid/v1' } },
    localStorage: { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value), removeItem: key => memory.delete(key) },
    navigator: { clipboard: { writeText: async text => { clipboard.push(text); } } }, fetch() {}, location } });
  for (const script of ['marketplace-page.js', name + '.js']) vm.runInContext(fs.readFileSync(path.join(root, script), 'utf8'), context);
  await settle();
  return { document, clipboard, text: () => document.getElementById('app').textContent, feedback: () => document.getElementById('feedback').textContent,
    async press(label) {
      const item = [...document.querySelectorAll('button')].find(button => button.textContent.startsWith(label));
      assert.ok(item, label); item.dispatchEvent(new window.Event('click', { bubbles: true })); await settle();
    },
    async submit(form = document.querySelector('form')) { form.dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true })); await settle(); } };
}

test('a clip page plays the clip in its address and treats its title as text', async () => {
  const p = await page('clip', { http: liveApi() });
  assert.equal(p.document.querySelector('video').getAttribute('src'), 'https://api.invalid/v1/clips/' + ID + '/video');
  assert.equal(p.document.getElementById('title').textContent, CLIP.title);
  assert.equal(p.document.querySelector('b'), null);
  await p.press('Copy link');
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + ID]);
});

test('a wrong or deleted clip says so without asking the API about an impossible ID', async () => {
  const http = liveApi();
  const wrong = await page('clip', { http, pathname: '/clip/..%2Fme' });
  assert.match(wrong.text(), /isn’t here/);
  assert.deepEqual(http.calls, []);
  assert.match((await page('clip', { http, pathname: '/clip/zzzzzzzzzzzz' })).text(), /deleted/);
});

test('reporting a clip needs sign-in, then sends the reason', async () => {
  const visitor = liveApi();
  const before = await page('clip', { http: visitor });
  await before.press('Report'); await before.press('Sign in');
  assert.equal(visitor.signIns, 1);
  const http = liveApi('player');
  const p = await page('clip', { http });
  await p.press('Report');
  p.document.querySelector('#report-details').value = ' My name ';
  await p.submit();
  assert.deepEqual({ ...http.calls.at(-1).body, reason: 'private' }, { reason: 'private', details: 'My name' });
  assert.match(p.feedback(), /Report sent/);
});

test('nothing is uploaded until the player chose a small enough video and confirmed it is public', async () => {
  const http = liveApi('player');
  const p = await page('clips', { http });
  const file = p.document.querySelector('#clip-file'), confirmed = p.document.querySelector('#clip-confirmed');
  await p.submit();
  Object.defineProperty(file, 'files', { value: [{ size: 1001 }], configurable: true });
  confirmed.checked = true;
  await p.submit();
  Object.defineProperty(file, 'files', { value: [{ size: 1000 }], configurable: true });
  confirmed.checked = false;
  await p.submit();
  assert.deepEqual(http.published, []);
  assert.match(p.text(), /Confirm that the clip will be public/);
  confirmed.checked = true;
  // The test document leaves an untouched checkbox undefined, where browsers say false.
  p.document.querySelector('#clip-named').checked = false;
  p.document.querySelector('#clip-title').value = ' Ace ';
  await p.submit();
  assert.equal(http.published.length, 1);
  assert.deepEqual({ ...http.published[0].options }, { title: 'Ace', named: false });
  assert.deepEqual(p.clipboard, ['https://cinnabar.gg/clip/' + ID]);
});

test('a refused upload keeps the form and shows why', async () => {
  const p = await page('clips', { http: liveApi('player', { publish: { status: 422, body: { error: 'Too long.' } } }) });
  Object.defineProperty(p.document.querySelector('#clip-file'), 'files', { value: [{ size: 10 }] });
  p.document.querySelector('#clip-confirmed').checked = true;
  await p.submit();
  assert.match(p.text(), /Too long\./);
});

test('deleting a clip asks once more', async () => {
  const http = liveApi('player');
  const p = await page('clips', { http });
  const deletes = () => http.calls.filter(call => call.route.endsWith('/delete')).length;
  await p.press('Delete'); await p.press('Keep');
  assert.equal(deletes(), 0);
  await p.press('Delete'); await p.press('Delete for good');
  assert.equal(deletes(), 1);
});

test('only staff load reports and can remove a clip with a reason', async () => {
  const player = liveApi('player');
  await page('clips', { http: player });
  assert.ok(!player.calls.some(call => call.route === '/clips/reports'));
  const http = liveApi('moderator', { 'GET /clips/reports': { status: 200, body: { reports: [{ clip_id: ID, title: '', uploader: 'Player', reason: 'private', details: '' }] } } });
  const p = await page('clips', { http });
  assert.match(p.text(), /Shows private information/);
  const form = [...p.document.querySelectorAll('form')].at(-1);
  form.querySelector('input').value = 'Private chat';
  await p.submit(form);
  assert.deepEqual({ ...http.calls.find(call => call.route.endsWith('/remove')).body }, { reason: 'Private chat' });
});

test('the preview publishes, lists and deletes a sample clip', async () => {
  const memory = new Map();
  const api = Mock.createMockApi({ getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) });
  assert.equal((await api.publishClip({ size: 9 }, { title: '' })).status, 401);
  await api.request('POST', '/auth/preview', { id: Mock.PERSONAS[0].id });
  const { body } = await api.publishClip({ size: 9 }, { title: 'Ace', named: false });
  assert.equal((await api.request('GET', '/clips/' + body.id)).body.title, 'Ace');
  assert.equal((await api.request('GET', '/clips/mine')).body.clips.length, 1);
  await api.request('POST', '/clips/' + body.id + '/delete');
  assert.equal((await api.request('GET', '/clips/' + body.id)).status, 404);
});

test('publishing sends the file itself with the session, the token and the confirmation', async () => {
  const sent = [];
  const api = createHttpApi('https://api.invalid/v1/', async (url, init) => {
    sent.push({ url, init });
    return { status: 200, json: async () => url.endsWith('/me') ? { account: {}, csrf: 'token' } : CLIP };
  }, {});
  await api.request('GET', '/me');
  const file = { size: 5 };
  assert.deepEqual(await api.publishClip(file, { title: 'A & B', named: true }), { status: 200, body: CLIP });
  const { url, init } = sent.at(-1);
  assert.equal(url, 'https://api.invalid/v1/clips?public=1&title=A+%26+B&show_owner=1');
  assert.equal(init.body, file);
  assert.deepEqual([init.method, init.credentials, init.headers['Content-Type'], init.headers['X-Cinnabar-CSRF']], ['POST', 'include', 'video/mp4', 'token']);
  assert.deepEqual((await api.request('GET', '/clips/' + ID)).body, CLIP);
});

test('both pages load every shared script before their own', () => {
  const scripts = file => [...parseHTML(fs.readFileSync(path.join(root, file), 'utf8')).document.querySelectorAll('script[src]')].map(item => item.getAttribute('src'));
  const shared = scripts('dist/dashboard/index.html').filter(item => item !== '/dashboard.js');
  assert.deepEqual(scripts('dist/clip.html'), [...shared, '/clip.js']);
  assert.deepEqual(scripts('dist/clips/index.html'), [...shared, '/clips.js']);
});

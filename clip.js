(function () {
  'use strict';
  const { safeStorage, connect, h, button, showDashboardTab, REPORT_REASONS } = window.CinnabarPage;
  const app = document.getElementById('app');
  const feedback = document.getElementById('feedback');
  const storage = safeStorage();
  const backend = connect(storage, announce);
  const id = (/^\/clip\/([A-Za-z0-9]{12})\/?$/.exec(location.pathname) || [])[1];

  /** Announce action outcomes through one persistent live region. */
  function announce(message, error = false) {
    feedback.textContent = message; feedback.classList.toggle('error', error);
  }

  /** Answer `{status, body}` for every request, including one that never reached the API. */
  async function call(method, path, body) {
    try { return await backend.request(method, path, body); }
    catch (_) { return { status: 0, body: { error: 'Cannot reach Cinnabar. Check your connection and retry.' } }; }
  }

  /** Copy this clip's address, or show it when the browser denies the clipboard. */
  async function copyLink() {
    try { await window.navigator.clipboard.writeText(location.origin + '/clip/' + id); announce('Link copied.'); }
    catch (_) { announce('Could not copy. The link is ' + location.origin + '/clip/' + id, true); }
  }

  /** Ask for a reason, signing in first when needed; reports need an account so they can't be sent in bulk. */
  async function report(panel) {
    const me = await call('GET', '/me');
    if (me.status !== 200) return announce(me.body?.error || 'Please retry.', true);
    showDashboardTab(storage, me.body.account);
    if (!me.body.account) {
      panel.replaceChildren(h('section', { class: 'sidebox gap' }, h('h2', {}, 'Report this clip'),
        h('p', { class: 'small' }, 'Sign in so staff can tell reports apart. The uploader never sees who reported a clip.'),
        backend.signIn ? button('Sign in with Google', () => backend.signIn(), 'btn primary', 'signin')
          : h('p', { class: 'small' }, h('a', { href: '/clips/' }, 'Choose a sample account'), ', then come back.')));
      return;
    }
    const reason = h('select', { id: 'report-reason' }, REPORT_REASONS.map(([value, label]) => h('option', { value }, label)));
    const details = h('textarea', { id: 'report-details', maxlength: 1000 });
    const error = h('p', { class: 'field-error', role: 'alert' });
    const send = h('button', { type: 'submit', class: 'btn primary' }, 'Send report');
    panel.replaceChildren(h('form', { class: 'sidebox gap', onsubmit: async event => {
      event.preventDefault();
      if (send.disabled) return;
      send.disabled = true; error.textContent = '';
      const result = await call('POST', '/clips/' + id + '/reports', { reason: reason.value, details: details.value.trim() });
      send.disabled = false;
      if (result.status !== 200) { error.textContent = result.body?.error || 'Please retry.'; return; }
      panel.replaceChildren(); announce('Report sent. Staff will review it.');
    } }, h('h2', {}, 'Report this clip'), h('label', { class: 'field gap', for: 'report-reason' }, 'Reason', reason),
    h('label', { class: 'field', for: 'report-details' }, 'Details (optional)', details), error,
    h('div', { class: 'row' }, send, button('Cancel', () => panel.replaceChildren(), 'btn quiet', 'cancel'))));
    reason.focus();
  }

  /** Show the clip, or why there is none. */
  async function render() {
    const result = id ? await call('GET', '/clips/' + id) : { status: 404 };
    if (result.status !== 200) {
      const missing = result.status === 404;
      app.replaceChildren(h('section', { class: 'empty', role: 'alert' }, h('h2', {}, missing ? 'This clip isn’t here.' : 'The clip could not load.'),
        h('p', {}, missing ? 'The link is wrong, or the clip was deleted.' : result.body?.error || 'Please retry.'),
        missing ? h('a', { class: 'btn', href: '/clips/' }, 'Your clips') : button('Try again', render, 'btn primary')));
      return;
    }
    const clip = result.body;
    const title = clip.title || 'Untitled clip';
    document.getElementById('title').textContent = title;
    document.getElementById('about').textContent = (clip.owner ? 'By ' + clip.owner + ' · ' : '')
      + new Date(clip.created_at).toLocaleDateString([], { dateStyle: 'medium' });
    document.title = title + ' · Cinnabar';
    const panel = h('div');
    const video = h('video', { class: 'clip-video', src: backend.clipVideo(id), controls: true, playsinline: true, preload: 'metadata',
      width: clip.width, height: clip.height, 'aria-label': title,
      onerror: () => announce('This browser could not play the clip.', true) });
    app.replaceChildren(video, h('div', { class: 'row gap clip-actions' }, button('Copy link', copyLink, 'btn primary', 'copy'),
      button('Report', () => report(panel), 'btn quiet', 'report')), panel);
  }

  document.getElementById('preview-note').hidden = backend.backend !== 'mock';
  render();
})();

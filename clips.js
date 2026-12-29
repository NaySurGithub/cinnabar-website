(function () {
  'use strict';
  const { safeStorage, connect, h, button, showDashboardTab, REPORT_REASONS } = window.CinnabarPage;
  const app = document.getElementById('app');
  const feedback = document.getElementById('feedback');
  const storage = safeStorage();
  const backend = connect(storage, announce);
  let account = null;
  let generation = 0;

  /** Announce action outcomes through one persistent live region. */
  function announce(message, error = false) {
    feedback.textContent = message; feedback.classList.toggle('error', error);
  }

  /** Answer `{status, body}` for every request, including one that never reached the API. */
  async function call(method, path, body) {
    try { return await backend.request(method, path, body); }
    catch (_) { return { status: 0, body: { error: 'Cannot reach Cinnabar. Check your connection and retry.' } }; }
  }

  /** Replace the page's content unless a newer render started, keeping keyboard focus inside it. */
  function mount(token, ...nodes) {
    if (token !== generation) return;
    const hadFocus = app.contains(document.activeElement);
    app.replaceChildren(...nodes);
    if (hadFocus) app.focus();
  }

  const megabytes = bytes => Math.max(1, Math.round(bytes / 1048576)) + ' MB';
  const address = id => location.origin + '/clip/' + id;

  /** Copy a clip's address, or show it when the browser denies the clipboard. */
  async function copyLink(id) {
    try { await window.navigator.clipboard.writeText(address(id)); announce('Link copied: ' + address(id)); }
    catch (_) { announce('Could not copy. The link is ' + address(id), true); }
  }

  /** Offer sign-in. The preview offers its sample accounts in place of Google. */
  async function signInScreen(token) {
    let choices = button('Sign in with Google', () => backend.signIn(), 'btn primary', 'signin');
    if (backend.backend === 'mock') {
      const personas = await call('GET', '/auth/personas');
      choices = h('div', { class: 'personas' }, personas.body.map(persona => button(h('span', {}, persona.username || 'New player',
        h('small', {}, persona.blurb)), async () => { await call('POST', '/auth/preview', { id: persona.id }); await render(); })));
    }
    mount(token, h('section', { class: 'sidebox' }, h('h2', {}, 'Sign in to publish'),
      h('p', { class: 'small' }, 'Your clips stay on your computer until you publish one here. You can delete it at any time.'), choices));
  }

  /** The form that publishes one file. Nothing is sent before the player confirms that the clip becomes public. */
  function publishForm(limits) {
    const file = h('input', { id: 'clip-file', type: 'file', accept: 'video/mp4', required: true });
    const title = h('input', { id: 'clip-title', maxlength: 80, autocomplete: 'off' });
    const named = h('input', { id: 'clip-named', type: 'checkbox', disabled: !account.username });
    const confirmed = h('input', { id: 'clip-confirmed', type: 'checkbox', required: true });
    const error = h('p', { class: 'field-error', role: 'alert' });
    const publish = h('button', { type: 'submit', class: 'btn primary' }, 'Publish clip');
    async function submit(event) {
      event.preventDefault();
      if (publish.disabled) return;
      const video = file.files && file.files[0];
      const problem = !video ? 'Choose a video first.' : video.size > limits.max_bytes ? 'Choose a video of at most ' + megabytes(limits.max_bytes) + '.'
        : !confirmed.checked ? 'Confirm that the clip will be public.' : '';
      error.textContent = problem;
      if (problem) return;
      publish.disabled = true; publish.textContent = 'Publishing…'; announce('Publishing. Keep this page open.');
      let result;
      try { result = await backend.publishClip(video, { title: title.value.trim(), named: named.checked }); }
      catch (_) { result = { status: 0, body: { error: 'The upload was interrupted. Check your connection and retry.' } }; }
      publish.disabled = false; publish.textContent = 'Publish clip';
      if (result.status !== 200) { announce(''); error.textContent = result.body?.error || 'Please retry.'; return; }
      await render();
      await copyLink(result.body.id);
    }
    return h('form', { class: 'sidebox', onsubmit: submit }, h('h2', {}, 'Publish a clip'),
      h('label', { class: 'field gap', for: 'clip-file' }, 'Video', file, h('span', { class: 'hint' },
        'An MP4 from “Vertical” or “Landscape” in Cinnabar’s replays, up to ' + limits.max_seconds + ' seconds and ' + megabytes(limits.max_bytes) + '.')),
      h('label', { class: 'field', for: 'clip-title' }, 'Title (optional)', title),
      h('label', { class: 'row', for: 'clip-named' }, named, account.username ? 'Show my username, ' + account.username : 'Show my username (choose one in the marketplace first)'),
      h('label', { class: 'row', for: 'clip-confirmed' }, confirmed, 'Make this clip public. Anyone with the link can watch and save it, and I checked that it shows nothing private.'),
      error, publish);
  }

  /** One of the player's clips with its link and a delete that asks once more. */
  function clipRow(clip) {
    const actions = h('div', { class: 'row clip-actions' });
    const shown = () => actions.replaceChildren(button('Copy link', () => copyLink(clip.id), 'btn quiet', 'copy:' + clip.id),
      button('Delete', asked, 'btn quiet', 'delete:' + clip.id));
    function asked() {
      const confirm = button('Delete for good', async () => {
        confirm.disabled = true;
        const result = await call('POST', '/clips/' + clip.id + '/delete');
        if (result.status !== 200) { confirm.disabled = false; return announce(result.body?.error || 'Please retry.', true); }
        await render(); announce('Clip deleted. The link stops working within a minute or so.');
      }, 'btn primary', 'confirm:' + clip.id);
      actions.replaceChildren(confirm, button('Keep', shown, 'btn quiet', 'keep:' + clip.id));
      confirm.focus();
    }
    shown();
    return h('li', { class: 'clip-row' }, h('div', {}, h('a', { href: '/clip/' + clip.id }, clip.title || 'Untitled clip'),
      h('div', { class: 'small muted' }, new Date(clip.created_at).toLocaleDateString([], { dateStyle: 'medium' }) + ' · '
        + Math.round(clip.seconds) + ' seconds · ' + (clip.owner ? 'shows ' + clip.owner : 'no name shown'))), actions);
  }

  /** Reported clips with a removal that needs a reason, for staff. */
  async function reports() {
    const result = await call('GET', '/clips/reports');
    if (result.status !== 200) return h('p', { class: 'notice' }, 'Reports could not load. ' + (result.body?.error || ''));
    const labels = Object.fromEntries(REPORT_REASONS);
    return h('section', { class: 'gap' }, h('h2', {}, 'Reported clips'), result.body.reports.length
      ? h('ul', { class: 'clip-list' }, result.body.reports.map(report => {
        const reason = h('input', { 'aria-label': 'Reason for removing ' + (report.title || report.clip_id), minlength: 5, maxlength: 500, required: true, placeholder: 'Reason for removal' });
        return h('li', { class: 'clip-row' }, h('div', {}, h('a', { href: '/clip/' + report.clip_id }, report.title || 'Untitled clip'),
          h('div', { class: 'small muted' }, 'By ' + report.uploader + ' · ' + (labels[report.reason] || report.reason)),
          report.details ? h('p', { class: 'small' }, report.details) : null),
        h('form', { class: 'row clip-actions', onsubmit: async event => {
          event.preventDefault();
          const removed = await call('POST', '/clips/' + report.clip_id + '/remove', { reason: reason.value.trim() });
          if (removed.status !== 200) return announce(removed.body?.error || 'Please retry.', true);
          await render(); announce('Clip removed.');
        } }, reason, h('button', { type: 'submit', class: 'btn quiet' }, 'Remove clip')));
      })) : h('p', { class: 'empty' }, 'No reports.'));
  }

  /** End the session everywhere on this site. */
  async function signOut() {
    const result = await call('POST', '/auth/signout');
    if (result.status !== 200 && result.status !== 204) return announce(result.body.error, true);
    await render();
  }

  /** Draw the page for whoever is signed in. */
  async function render() {
    const token = ++generation;
    const me = await call('GET', '/me');
    if (token !== generation) return;
    account = me.status === 200 ? me.body.account : null;
    showDashboardTab(storage, account);
    document.getElementById('account').replaceChildren(...(account ? [h('div', { class: 'account-details' },
      h('span', { class: 'who small' }, account.username || account.email), h('div', { class: 'account-actions' }, button('Sign out', signOut, 'btn quiet', 'account')))] : []));
    const failed = message => mount(token, h('section', { class: 'empty', role: 'alert' }, h('h2', {}, 'Your clips could not load.'),
      h('p', {}, message || 'Please retry.'), button('Try again', render, 'btn primary')));
    if (me.status !== 200) return failed(me.body?.error);
    if (!account) return signInScreen(token);
    const mine = await call('GET', '/clips/mine');
    if (token !== generation) return;
    if (mine.status !== 200) return failed(mine.body?.error);
    const staff = window.CinnabarMarket.atLeast(account, 'moderator') && !account.suspended ? await reports() : null;
    const { clips } = mine.body;
    mount(token, publishForm(mine.body), h('section', { class: 'gap' }, h('h2', {}, 'Your clips (' + clips.length + ' of ' + mine.body.limit + ')'),
      clips.length ? h('ul', { class: 'clip-list' }, clips.map(clipRow)) : h('p', { class: 'empty' }, 'Nothing published yet.')), staff || '');
  }

  document.getElementById('preview-note').hidden = backend.backend !== 'mock';
  render();
})();

/* Cinnabar book: the phone drawer closes like a drawer, long names in tables can break, and a table or code block
   that scrolls sideways can be reached and scrolled from the keyboard. Chapter text is never changed. */
(() => {
  'use strict';
  const anchor = document.getElementById('mdbook-sidebar-toggle-anchor');
  const wrapper = document.getElementById('mdbook-page-wrapper');
  const drawer = matchMedia('(max-width: 1079px)');

  /** Closes the sidebar through mdBook's own checkbox, so its saved state and ARIA stay in step. */
  function closeDrawer() {
    anchor.checked = false;
    anchor.dispatchEvent(new Event('change'));
  }
  if (anchor && wrapper) {
    // The dim layer over the page is the wrapper's own pseudo-element, so a tap on it targets the wrapper itself.
    wrapper.addEventListener('click', event => {
      if (drawer.matches && anchor.checked && event.target === wrapper) closeDrawer();
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !drawer.matches || !anchor.checked) return;
      closeDrawer();
      anchor.focus();
    });
  }

  // mdBook writes the drawer's state on the label, where ARIA does not allow it. The checkbox the label controls takes it.
  const toggle = document.getElementById('mdbook-sidebar-toggle');
  if (anchor && toggle) {
    const move = () => {
      if (!toggle.hasAttribute('aria-expanded')) return;
      anchor.setAttribute('aria-expanded', toggle.getAttribute('aria-expanded'));
      toggle.removeAttribute('aria-expanded');
    };
    new MutationObserver(move).observe(toggle, { attributes: true, attributeFilter: ['aria-expanded'] });
    move();
  }

  // Names such as mod_api::ACTION_FILTER_FUEL may break after "::" and "_", so a table need not be wider than a phone.
  document.querySelectorAll('.content td code').forEach(code => {
    if (code.children.length) return;
    const pieces = code.textContent.split(/(::|_)/);
    if (pieces.length < 3) return;
    const nodes = [];
    pieces.forEach((piece, index) => {
      if (!piece) return;
      nodes.push(piece);
      if (index % 2 && index < pieces.length - 1) nodes.push(document.createElement('wbr'));
    });
    code.replaceChildren(...nodes);
  });

  /** Names a table or code block after the heading above it. */
  function nameOf(box) {
    const code = box.matches('code'), kind = code ? 'Code' : 'Table';
    for (let node = (code ? box.parentElement : box).previousElementSibling; node; node = node.previousElementSibling) {
      if (/^H[1-6]$/.test(node.tagName)) return `${kind}: ${node.textContent.trim()}`;
    }
    return kind;
  }
  /** Makes a box focusable only while it scrolls sideways, so it never adds an empty Tab stop. */
  function reach(box) {
    if (box.scrollWidth > box.clientWidth + 1) {
      box.tabIndex = 0;
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', nameOf(box));
    } else {
      box.removeAttribute('tabindex');
      box.removeAttribute('role');
      box.removeAttribute('aria-label');
    }
  }
  const boxes = Array.from(document.querySelectorAll('.table-wrapper, .content pre > code'));
  boxes.forEach(reach);
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(entries => entries.forEach(entry => reach(entry.target)));
    boxes.forEach(box => observer.observe(box));
  }
})();

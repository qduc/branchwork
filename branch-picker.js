(() => {
  const pageSize = 50;

  window.openBranchPicker = function ({title, context = '', source, prepare, onChoose, onCreate, localOnly = false,
    focusFrom = document.activeElement}) {
    if (document.querySelector('.branch-picker[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form branch-picker';
    dialog.setAttribute('aria-labelledby', 'branch-picker-title');
    dialog.innerHTML = `
      <header><h2 id="branch-picker-title"></h2><p class="sub" data-context></p></header>
      <div class="branch-picker-filters">
        <input type="search" aria-label="Search branches" placeholder="Search branches…" autocomplete="off" spellcheck="false">
        <select aria-label="Branch type">
          <option value="">All branches</option>
          <option value="local">Local branches</option>
          <option value="remote">Remote branches</option>
        </select>
      </div>
      <p class="sub branch-picker-count" role="status">Loading branches…</p>
      <p class="form-error" role="alert" hidden></p>
      <div class="branch-picker-results" aria-label="Matching branches" role="group"></div>
      <nav class="branch-picker-pages" aria-label="Branch pages" hidden>
        <div class="iconbtn-group"><button type="button" class="iconbtn" data-step="-1" aria-label="Previous" title="Previous">${window.branchworkIcons ? window.branchworkIcons.icon('left') : '‹'}<span class="sr-only">Previous</span></button>
        <button type="button" class="iconbtn" data-step="1" aria-label="Next" title="Next">${window.branchworkIcons ? window.branchworkIcons.icon('right') : '›'}<span class="sr-only">Next</span></button></div>
      </nav>
      <nav><button type="button" class="action branch-picker-close">Close</button></nav>`;
    const heading = dialog.querySelector('h2');
    const description = dialog.querySelector('[data-context]');
    const search = dialog.querySelector('input');
    const kind = dialog.querySelector('select');
    const count = dialog.querySelector('[role="status"]');
    const errorMessage = dialog.querySelector('[role="alert"]');
    const results = dialog.querySelector('.branch-picker-results');
    const pages = dialog.querySelector('.branch-picker-pages');
    const previous = pages.querySelector('[data-step="-1"]');
    const next = pages.querySelector('[data-step="1"]');
    const closeButton = dialog.querySelector('.branch-picker-close');
    kind.hidden = localOnly;
    if (onCreate) {
      const createButton = document.createElement('button');
      createButton.type = 'button';
      createButton.className = 'action branch-picker-create';
      createButton.textContent = 'New branch from HEAD…';
      createButton.onclick = () => { close(); onCreate(); };
      dialog.querySelector('header').after(createButton);
    }
    heading.textContent = title;
    description.textContent = context;
    description.hidden = !context;
    if (context) {
      description.id = 'branch-picker-context';
      dialog.setAttribute('aria-describedby', description.id);
    }

    let branches;
    let page;
    let rows = [];
    let closed = false, choosing = false;

    function render(index = 0) {
      if (!branches) return;
      const matchingKind = kind.value ? branches.filter(branch => branch.kind === kind.value) : branches;
      page = filePage(matchingKind, search.value, index, branch => [branch.name, branch.ref], pageSize);
      count.textContent = `${page.total} of ${branches.length} branches` +
        (page.total ? ` · ${page.start + 1}–${page.end} · Page ${page.page + 1} of ${page.pages}` : ' · No matches');
      pages.hidden = page.pages === 1;
      previous.disabled = page.page === 0;
      next.disabled = page.page === page.pages - 1;
      rows = page.items.map(({value: branch}, position) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'branch-picker-result';
        button.tabIndex = position === 0 ? 0 : -1;
        const name = document.createElement('strong');
        name.textContent = branch.name;
        const detail = document.createElement('small');
        detail.textContent = `${branch.kind === 'local' ? 'Local' : 'Remote'} · ${branch.ref}`;
        button.append(name, detail);
        button.addEventListener('click', () => choose(branch));
        return button;
      });
      results.replaceChildren(...rows);
      results.scrollTop = 0;
    }

    function restoreFocus() {
      if (closed) return;
      closed = true;
      dialog.remove();
      if (focusFrom?.isConnected) focusFrom.focus({preventScroll: true});
    }

    function close() {
      dialog.close();
      restoreFocus();
    }

    async function choose(branch) {
      if (!dialog.open || choosing) return;
      let prepared;
      if (prepare) {
        choosing = true;
        errorMessage.hidden = true;
        count.textContent = 'Reviewing '+branch.name+'…';
        results.setAttribute('aria-busy','true');
        try {
          prepared = await prepare(branch);
        } catch (error) {
          if (dialog.open) {
            count.textContent = 'Choose another branch or try again.';
            errorMessage.textContent = error.message;
            errorMessage.hidden = false;
          }
          return;
        } finally {
          choosing = false;
          results.removeAttribute('aria-busy');
        }
      }
      if (!dialog.open) return;
      close();
      try {
        await onChoose(branch, prepared);
      } catch (error) {
        fail(error);
      }
    }

    function focusRow(position) {
      rows.find(row => row.tabIndex === 0).tabIndex = -1;
      rows[position].tabIndex = 0;
      rows[position].focus();
    }

    function stepPage(step, moveFocus) {
      const destination = page.page + step;
      if (destination < 0 || destination >= page.pages) return;
      render(destination);
      if (moveFocus) focusRow(0);
      else if (document.activeElement !== search && !pages.contains(document.activeElement)) {
        (step > 0 ? previous : next).focus();
      }
    }

    async function load() {
      try {
        branches = typeof source === 'function' ? await source() : source;
        if (dialog.open) render();
      } catch (error) {
        if (!dialog.open) return;
        count.textContent = '';
        errorMessage.textContent = `Could not load branches. ${error?.message || String(error)}`;
        errorMessage.hidden = false;
      }
    }

    search.addEventListener('input', () => render());
    kind.addEventListener('change', () => render());
    previous.addEventListener('click', () => stepPage(-1, false));
    next.addEventListener('click', () => stepPage(1, false));
    closeButton.addEventListener('click', close);
    dialog.addEventListener('close', restoreFocus, {once: true});
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      close();
    });
    dialog.addEventListener('keydown', event => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close();
        return;
      }
      if (!rows.length) return;
      const fromSearch = event.target === search;
      const position = rows.indexOf(event.target);
      if (!fromSearch && position === -1) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        (fromSearch ? rows.find(row => row.tabIndex === 0) : rows[position]).click();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        if (fromSearch) focusRow(step > 0 ? 0 : rows.length - 1);
        else if (position + step < 0) search.focus();
        else if (position + step < rows.length) focusRow(position + step);
      } else if (event.key === 'PageDown' || event.key === 'PageUp') {
        event.preventDefault();
        stepPage(event.key === 'PageDown' ? 1 : -1, !fromSearch);
      }
    });
    document.body.append(dialog);
    dialog.showModal();
    search.focus();
    load();
  };
})();

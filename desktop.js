(() => {
  const nativeApi = window.__TAURI__;
  const native = typeof nativeApi?.core?.invoke === 'function';
  const invoke = (command, args) => nativeApi.core.invoke(command, args);
  const lastCheckoutKey = 'branchwork.last-checkout';
  const repoListKey = 'branchwork.saved-repositories';
  const repoUrl = (id, view) => {
    const parameters = new URLSearchParams();
    if (native) parameters.set('repo',id);
    if (view) parameters.set('view',view);
    const path = native ? '/index.html' : '/r/' + encodeURIComponent(id) + '/';
    const query=parameters.toString();
    return query ? path+'?'+query : path;
  };
  const overviewUrl = native ? '/workspace.html?overview=1' : '/';
  const checkoutId = native
    ? new URLSearchParams(location.search).get('repo')
    : location.pathname.split('/')[2];

  function read(key, fallback, tabScoped = false) {
    try {
      const storage = tabScoped ? sessionStorage : localStorage;
      return JSON.parse(storage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  }

  function write(key, value, tabScoped = false) {
    try {
      const storage = tabScoped ? sessionStorage : localStorage;
      storage.setItem(key, JSON.stringify(value));
    } catch {}
  }

  function bindRowSpacing(select, rows) {
    const key = 'branchwork.row-spacing';
    const buttons = [...document.querySelectorAll('[data-row-spacing-option]')];
    function apply(value) {
      select.value = value;
      if (!select.value) select.value = 'standard';
      rows.dataset.rowSpacing = select.value;
      for (const btn of buttons) {
        btn.setAttribute('aria-pressed', String(btn.dataset.rowSpacingOption === select.value));
      }
    }
    const restore = () => apply(read(key, 'standard'));
    restore();
    select.addEventListener('change', () => {
      apply(select.value);
      write(key, select.value);
    });
    for (const btn of buttons) {
      btn.addEventListener('click', () => {
        const next = btn.dataset.rowSpacingOption;
        if (next && select.value !== next) {
          select.value = next;
          select.dispatchEvent(new Event('change', {bubbles: true}));
        }
      });
    }
    window.addEventListener('storage', event => {
      if (event.key === key || event.key === null) restore();
    });
    window.addEventListener('pageshow', restore);
  }

  window.branchworkTransport = {
    async fetch(path, options = {}) {
      if (!native) return window.fetch(path, options);
      const {status,mime,body} = await invoke('desktop_request', {
        method: options.method || 'GET',
        path,
        body: options.body ?? null
      }).catch(error => { throw new Error(String(error)); });
      return new Response([204, 205, 304].includes(status) ? null : body, {
        status,
        headers: {'Content-Type': mime}
      });
    }
  };

  function cacheRepositories(repos) {
    const saved = repos.filter(repo => !repo.error)
      .map(({id,name,path,progress}) => ({id,name,path,progress}));
    write(repoListKey, saved);
    return saved;
  }

  let repoRequest;
  function loadRepositories() {
    if (!repoRequest) {
      repoRequest = window.branchworkTransport.fetch('/api/workspace?summary=0')
        .then(async response => {
          if (!response.ok) throw Error(await response.text());
          return cacheRepositories((await response.json()).repos);
        }).finally(() => {repoRequest = null;});
    }
    return repoRequest;
  }

  function savedRepositories() {
    return read(repoListKey, []);
  }

  async function verifyRepository(id) {
    const query = new URLSearchParams({check:id});
    const response = await window.branchworkTransport.fetch('/api/workspace?' + query);
    if (!response.ok) throw Error(await response.text());
  }

  let folderPickerOpen = false;
  function bindFolderPicker(button, input, {purpose, initialPath, onError, onPick}) {
    if (!native) return;
    button.hidden = false;
    input.addEventListener('input', () => input.setCustomValidity(''));
    button.addEventListener('click', async () => {
      if (folderPickerOpen || button.disabled) return;
      const dialog = input.closest('dialog');
      folderPickerOpen = button.disabled = true;
      let selected = false;
      try {
        const preferred = typeof initialPath === 'function' ? initialPath() : initialPath;
        const folder = await invoke('choose_directory', {
          purpose, initialPath:input.value || preferred || null
        });
        if (!folder || !input.isConnected || (dialog && !dialog.open)) return;
        const {path,separator} = folder;
        const parentMode = purpose.endsWith('-parent');
        let value = path;
        let needsName = false;
        if (parentMode) {
          const previous = input.value;
          const windows = separator === '\\';
          const split = windows ? Math.max(previous.lastIndexOf('/'),previous.lastIndexOf('\\')) :
            previous.lastIndexOf('/');
          const leaf = previous.slice(split+1);
          const name = leaf !== '.' && leaf !== '..' && !(windows && /^[A-Za-z]:$/.test(leaf)) ? leaf : '';
          const trailingSeparator = path.endsWith(separator) || (windows && path.endsWith('/'));
          value += (trailingSeparator ? '' : separator)+name;
          needsName = !name;
        }
        if (/[\r\n]/.test(value)) {
          throw Error('This folder path contains a line break that the path field cannot display.');
        }
        input.value = value;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        input.setCustomValidity(needsName ? 'Enter a name for the new folder.' : '');
        input.focus({preventScroll:true});
        input.setSelectionRange(value.length,value.length);
        selected = true;
        onPick?.({...folder,needsName});
      } catch (error) {
        onError?.(error.message || String(error));
      } finally {
        folderPickerOpen = button.disabled = false;
        if (!selected && button.isConnected && (!dialog || dialog.open)) button.focus({preventScroll:true});
      }
    });
  }

  function progressMessage(progress) {
    if (!progress) return '';
    const target = [progress.remote, progress.branch].filter(Boolean).join('/');
    if (progress.state !== 'active') return target + ' · ' + progress.message;
    const verbs = {push:'Pushing', pull:'Pulling', fetch:'Fetching', delete:'Deleting'};
    return (verbs[progress.operation] || 'Working on') + ' ' + target + ' · ' + progress.message;
  }

  function openSwitcher({trigger, canNavigate = () => true, onError}) {
    const dialog = document.createElement('dialog');
    dialog.className = 'desktop-switcher';
    dialog.setAttribute('aria-labelledby', 'desktop-switcher-title');
    dialog.innerHTML = '<div class="desktop-switcher-head"><h2 id="desktop-switcher-title">Switch repository</h2><button type="button" class="action">Close <kbd>Esc</kbd></button></div><input aria-label="Search saved repositories" placeholder="Search saved repositories…" autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-controls="desktop-switcher-results" aria-expanded="true"><ul id="desktop-switcher-results" role="listbox" aria-label="Saved repositories"></ul><p role="status"></p><div class="desktop-switcher-footer"><a>Workspace overview</a><button type="button" data-open-folder class="action">Open repository…</button></div>';
    const closeButton = dialog.querySelector('button');
    const input = dialog.querySelector('input');
    const results = dialog.querySelector('ul');
    const status = dialog.querySelector('[role="status"]');
    const overview = dialog.querySelector('a');
    const openFolder = dialog.querySelector('[data-open-folder]');
    openFolder.hidden = !native;
    openFolder.addEventListener('click', async () => {
      if (!canNavigate()) return;
      openFolder.disabled = true;
      try {
        pick(await invoke('open_repository'));
      } catch (error) {
        status.textContent = String(error);
      } finally {
        openFolder.disabled = false;
      }
    });
    overview.href = overviewUrl;
    overview.addEventListener('click', event => {
      if (!canNavigate()) event.preventDefault();
    });
    document.body.append(dialog);
    let previousFocus, repos, matches, active, generation, opening;

    function highlight() {
      for (const [index, item] of Array.from(results.children).entries()) {
        item.setAttribute('aria-selected', String(index === active));
      }
      const current = results.children[active];
      if (current) {
        input.setAttribute('aria-activedescendant', current.id);
        current.scrollIntoView({block:'nearest'});
      } else {
        input.removeAttribute('aria-activedescendant');
      }
    }

    function render(preferredId) {
      const terms = input.value.toLocaleLowerCase().trim().split(/\s+/);
      matches = repos.filter(repo => terms.every(term =>
        (repo.name + ' ' + repo.path).toLocaleLowerCase().includes(term)));
      active = Math.max(0, matches.findIndex(repo => repo.id === preferredId));
      results.replaceChildren(...matches.map((repo, index) => {
        const item = document.createElement('li');
        item.id = 'desktop-switcher-option-' + index;
        item.setAttribute('role', 'option');
        const name = document.createElement('strong');
        name.textContent = repo.name;
        const path = document.createElement('small');
        path.textContent = repo.path;
        item.append(name,path);
        if (repo.progress) {
          const progress = document.createElement('small');
          progress.textContent = progressMessage(repo.progress);
          item.append(progress);
        }
        if (repo.id === checkoutId) {
          const current = document.createElement('span');
          current.textContent = 'Current';
          item.append(current);
        }
        item.addEventListener('click', () => pick(repo.id));
        return item;
      }));
      status.textContent = opening ? 'Checking repository…' : matches.length ? '' : 'No matching repositories.';
      highlight();
    }

    async function pick(id) {
      if (!id || opening || !canNavigate()) return;
      if (id === checkoutId) {
        if (dialog.open) dialog.close();
        return;
      }
      const fromDialog = dialog.open;
      const request = opening = Symbol();
      status.textContent = 'Checking repository…';
      try {
        await verifyRepository(id);
        if (opening === request && (!fromDialog || dialog.open) && canNavigate()) location.assign(repoUrl(id));
      } catch (error) {
        if (opening === request) {
          if (dialog.open) status.textContent = error.message;
          else onError?.(error);
        }
      } finally {
        if (opening === request) opening = null;
      }
    }

    async function open() {
      if (dialog.open) return;
      previousFocus = document.activeElement;
      repos = savedRepositories();
      input.value = '';
      const request = generation = Symbol();
      dialog.showModal();
      render();
      if (!repos.length) status.textContent = 'Loading repositories…';
      input.focus();
      try {
        const updated = await loadRepositories();
        if (request !== generation || !dialog.open) return;
        repos = updated;
        render(matches[active]?.id);
      } catch (error) {
        if (request !== generation || !dialog.open) return;
        status.textContent = 'Could not refresh saved repositories. ' + error.message;
      }
    }

    closeButton.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      opening = null;
      if (previousFocus?.isConnected && previousFocus !== document.body) {
        previousFocus.focus({preventScroll:true});
      } else {
        (document.querySelector('#closeDiff') || trigger)?.focus({preventScroll:true});
      }
    });
    input.addEventListener('input', () => render());
    input.addEventListener('keydown', event => {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        active = Math.max(0, Math.min(matches.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)));
        highlight();
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        pick(matches[active]?.id);
      }
    });
    if (trigger) {
      const shortcut = document.createElement('kbd');
      shortcut.textContent = navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl K';
      shortcut.setAttribute('aria-hidden', 'true');
      trigger.append(' ', shortcut);
      trigger.addEventListener('click', open);
    }
    if (native) {
      document.addEventListener('keydown', event => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey || event.key.toLowerCase() !== 'k') return;
        if (document.querySelector('dialog[open]:not(.desktop-switcher)')) return;
        event.preventDefault();
        event.stopPropagation();
        open();
      }, true);
      const listen = (name, handler) => nativeApi.event.listen('branchwork://' + name, handler)
        .catch(error => onError?.(String(error)));
      listen('switch-repository', () => {
        if (!document.querySelector('dialog[open]:not(.desktop-switcher)')) open();
      });
      listen('open-repository', ({payload}) => pick(payload));
    }
    return open;
  }

  function splitter(pane, name, label, edge) {
    const grip = document.createElement('div');
    const key = 'branchwork.pane-width.' + name;
    const variable = '--' + name + '-width';
    const direction = edge === 'before' ? -1 : 1;
    const min = 145;
    const max = () => Math.max(min, Math.min(520, Math.floor(innerWidth * .38)));
    const width = () => Math.round(pane.getBoundingClientRect().width);
    grip.className = 'desktop-splitter';
    grip.tabIndex = 0;
    grip.setAttribute('role', 'separator');
    grip.setAttribute('aria-orientation', 'vertical');
    grip.setAttribute('aria-label', 'Resize ' + label);
    pane.id ||= name + '-pane';
    grip.setAttribute('aria-controls', pane.id);
    pane[edge](grip);

    function update(requested, save = false) {
      const adjusted = Math.max(min, Math.min(save ? max() : 520, requested));
      document.documentElement.style.setProperty(variable, adjusted + 'px');
      grip.setAttribute('aria-valuemin', min);
      grip.setAttribute('aria-valuemax', max());
      grip.setAttribute('aria-valuenow', width() || Math.min(adjusted,max()));
      if (save) write(key, adjusted);
    }
    const stored = read(key, null);
    const defaults = {sidebar:220,inspector:300,files:300};
    update(Number.isFinite(stored) ? stored : defaults[name]);
    grip.addEventListener('keydown', event => {
      const step = event.shiftKey ? 40 : 12;
      const targetWidth = {
        ArrowLeft: width() - step * direction,
        ArrowRight: width() + step * direction,
        Home: min,
        End: max()
      }[event.key];
      if (targetWidth === undefined) return;
      event.preventDefault();
      event.stopPropagation();
      update(targetWidth, true);
    });
    let drag;
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      event.preventDefault();
      grip.focus({preventScroll:true});
      grip.setPointerCapture(event.pointerId);
      drag = {x:event.clientX,width:width()};
    });
    grip.addEventListener('pointermove', event => {
      if (drag) update(drag.width + (event.clientX - drag.x) * direction, true);
    });
    grip.addEventListener('lostpointercapture', () => { drag = null; });
  }

  if (native) document.documentElement.classList.add('desktop');
  window.branchworkDesktop = {
    native, checkoutId, repoUrl, overviewUrl, read, write, openSwitcher, splitter, bindRowSpacing,
    savePatchSeries: commits => invoke('save_patch',{checkout:checkoutId,commits})
      .catch(error=>{throw new Error(String(error));}),
    saveFilePatch: (area, paths, token) => invoke('save_file_patch',{checkout:checkoutId,area,paths,token})
      .catch(error=>{throw new Error(String(error));}),
    cacheRepositories, progressMessage, loadRepositories, savedRepositories, verifyRepository, bindFolderPicker,
    lastCheckout: () => read(lastCheckoutKey, null),
    async rememberCheckout(id) {
      if (!native) return;
      await invoke('remember_checkout', {id});
      if (id) write(lastCheckoutKey, id);
    },
    openRepository: () => invoke('open_repository')
  };
})();

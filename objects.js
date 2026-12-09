(() => {
  function fileHistory(path, source) {
    const dialog = source.closest('dialog[open]');
    if (dialog) dialog.close();
    if (s.diff !== -1) closeDiff();
    s.view = 'history';
    s.preview++;
    s.fileToken++;
    historyFilters.reset();
    historyFilters.elements.until.setCustomValidity('');
    historyFilters.elements.path.value = path;
    $('query').value = '';
    return applyFilters();
  }

  function pathActions(path, source) {
    const items = [
      ['Copy file path', () => window.branchworkRevisionActions.copy(path)],
      ['Show file history', () => fileHistory(path, source)]
    ];
    const slash = path.lastIndexOf('/');
    if (slash >= 0) {
      items.push(['Show directory history', () => fileHistory(path.slice(0, slash), source)]);
    }
    return items;
  }

  async function changeIndex(file, area, tree, patch, index) {
    if (s.busy) return;
    s.busy = true;
    try {
      const preview = patch ?? await req('patch', {file, area});
      const staged = area === 'staged';
      if (index !== undefined && !staged) {
        await req('stage', {file, hunk:index}, preview);
      } else {
        const op = index !== undefined ? 'unstage-hunk' : staged ? 'unstage-file' : 'stage-file';
        const parameters = {op, file, tree};
        if (index !== undefined) parameters.hunk = index;
        await req('index', parameters, preview);
      }
      notify((index === undefined ? 'File ' : 'Hunk ') + (staged ? 'unstaged' : 'staged'));
    } finally {
      s.busy = false;
      await refresh();
    }
  }

  // Snapshot the path and index revision belonging to the actual menu target.
  function fileMenu(button) {
    const file = button.title;
    const items = pathActions(file, button);
    if (button.hasAttribute('data-diff')) {
      const id = s.id;
      items.push(['View file at this revision', () =>
        window.branchworkInspection.inspect({ref:id, label:id.slice(0,8)}, 'tree', file)]);
      items.unshift(['Show diff', () => {
        if (s.id !== id || !s.files.includes(file)) throw Error('This commit selection has changed.');
        return showDiff(s.files.indexOf(file));
      }]);
    } else {
      const area = button.hasAttribute('data-staged') ? 'staged' : 'unstaged';
      const tree = s.status.tree;
      const patch = s.active?.file === file && s.active.area === area && $('workPatch')?.dataset.loaded === 'true'
        ? s.patch : null;
      items.unshift(['Show diff', async () => {
        s.active = {file, area};
        await changes();
        $('workPatch')?.querySelector('[data-hunk-index]')?.focus({preventScroll:true});
      }]);
      items.push([area === 'staged' ? 'Unstage file' : 'Stage file',
        () => changeIndex(file, area, tree, patch)]);
    }
    return {label:file, items, anchor:button};
  }

  function pathFromPatch(patch) {
    // Prefer the new name for renames and the old name for deletions.
    const lines = patch.split('\n');
    for (const prefix of ['+++ ', '--- ']) {
      const header = lines.find(line => line.startsWith(prefix));
      if (!header) continue;
      let name = header.slice(4).split('\t')[0];
      if (name.startsWith('"')) {
        const bytes = [], encoder = new TextEncoder();
        const escaped = {n:10, t:9, r:13, b:8, f:12, v:11, a:7, '"':34, '\\':92};
        for (const token of name.slice(1,-1).match(/\\[0-7]{1,3}|\\.|[^\\]+/g) || []) {
          if (token[0] !== '\\') bytes.push(...encoder.encode(token));
          else if (/^[0-7]/.test(token[1])) bytes.push(parseInt(token.slice(1),8));
          else bytes.push(escaped[token[1]] ?? token.charCodeAt(1));
        }
        name = new TextDecoder().decode(Uint8Array.from(bytes));
      }
      if (/^[ab]\//.test(name)) return name.slice(2);
    }
    return null;
  }

  function hunkMenu(block) {
    const index = Number(block.dataset.hunkIndex);
    const local = !!block.closest('#workPatch');
    const committed = !!block.closest('#diffBody');
    const file = local ? s.active?.file : committed ? s.files[s.diff] : pathFromPatch(decodeURIComponent(block.dataset.hunkPatch));
    const items = [['Copy hunk patch', () => window.branchworkRevisionActions.copy(
      decodeURIComponent(block.dataset.hunkPatch))]];
    if (local && file) {
      const area = s.active.area, tree = s.status.tree, patch = s.patch;
      items.unshift([area === 'staged' ? 'Unstage hunk' : 'Stage hunk',
        () => changeIndex(file, area, tree, patch, index)]);
    }
    if (file) items.push(...pathActions(file, block));
    return {label:(file ? file+' · ' : '')+'Hunk '+(index+1), items, anchor:block};
  }

  window.getFileObjectMenu = element => {
    const block = element.closest('[data-hunk-index]');
    if (block) return hunkMenu(block);
    const button = element.closest('button.file[data-diff],button.file[data-staged],button.file[data-unstaged]');
    return button ? fileMenu(button) : null;
  };
})();

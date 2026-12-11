(() => {
  let entries = [], generation = 0;
  const savedStashes = $('savedStashes');
  const sectionKey = 'branchwork.stashes.open.' + (desktop.checkoutId || location.pathname);
  const labels = {
    save: 'Save stash',
    apply: 'Apply and keep stash',
    pop: 'Apply and remove on success',
    drop: 'Drop stash'
  };
  function focusStashControl() {
    if (s.view==='changes') {
      (savedStashes.hidden?$('changedFileSearch'):savedStashes)?.focus({preventScroll:true});
    }
  }
  function section() {
    let section = document.getElementById('stashSection');
    if (section) return section;
    section = document.createElement('details');
    section.id = 'stashSection';
    section.className = 'side-disclosure';
    section.innerHTML = '<summary>Stashes</summary><div></div>';
    section.open = desktop.read(sectionKey, false);
    section.addEventListener('toggle', () => desktop.write(sectionKey, section.open));
    document.querySelector('.side').append(section);
    return section;
  }

  window.refreshStashes = async () => {
    const token = ++generation;
    const rows = await req('stashes');
    if (token !== generation) return;
    entries = rows;
    const hadFocus = document.activeElement===savedStashes;
    savedStashes.hidden = s.view!=='changes' || !rows.length;
    savedStashes.textContent = 'Stashes ('+rows.length.toLocaleString()+')';
    if (hadFocus && savedStashes.hidden) focusStashControl();
    const panel = section();
    panel.querySelector('summary').textContent = 'Stashes ('+rows.length+')';
    const container = panel.querySelector('div');
    container.replaceChildren();
    for (const entry of entries) {
      const button = document.createElement('button');
      button.className = 'branch';
      button.dataset.stash = entry.id;
      button.dataset.stashSlot = entry.slot;
      button.title = entry.slot+' · '+entry.title;
      button.innerHTML = ic('layers')+'<span class="truncate">'+esc(entry.title || entry.slot)+'</span>';
      button.onclick = () => show(entry).catch(fail);
      container.append(button);
    }
    if (!rows.length) {
      const empty = document.createElement('span');
      empty.className = 'sub'; empty.textContent = 'No stashes'; container.append(empty);
    }
  };
  function dialog(cls,title,body) {
    const dlg = document.createElement('dialog');
    dlg.className = cls;
    dlg.setAttribute('aria-label',title);
    dlg.innerHTML = body;
    document.body.append(dlg);
    dlg.onclose = () => dlg.remove();
    dlg.showModal();
    return dlg;
  }
  savedStashes.onclick = async () => {
    if (s.busy || document.querySelector('dialog[open]')) return;
    const picker = dialog('branch-form branch-picker', 'Stashes',
      '<h2>Stashes</h2><input type="search" aria-label="Find stashes" placeholder="Find stashes…" autofocus>'+
      '<p class="sub" role="status">Loading stashes…</p><div class="branch-picker-results"></div>'+
      '<div data-stash-pages></div><nav><button type="button" class="action" data-close>Close</button></nav>');
    const search = picker.querySelector('input');
    const status = picker.querySelector('[role=status]');
    const results = picker.querySelector('.branch-picker-results');
    const pages = picker.querySelector('[data-stash-pages]');
    let page = 0;
    let rows;
    function render(nextPage) {
      const listing = filePage(rows,search.value,nextPage,entry=>[entry.title,entry.slot,entry.id]);
      page = listing.page;
      status.textContent = listing.total ? listing.total.toLocaleString()+
        (listing.total===1?' stash':' stashes') : search.value?'No matching stashes':'No saved stashes';
      results.innerHTML = listing.items.map(({value:entry,index})=>
        '<button type="button" class="branch-picker-result" data-stash-choice="'+index+'"><strong>'+
        esc(entry.title||entry.slot)+'</strong><small>'+esc(entry.slot+' · '+entry.id.slice(0,8))+'</small></button>'
      ).join('');
      pages.innerHTML = filePagerMarkup(listing,'Stash pages','stashes');
      results.scrollTop = 0;
    }
    search.oninput = () => { if (rows) render(0); };
    search.onkeydown = event => {
      if (!['ArrowDown','Enter'].includes(event.key)) return;
      const first = results.querySelector('button');
      if (!first) return;
      event.preventDefault();
      if (event.key==='Enter') first.click();
      else first.focus();
    };
    results.onkeydown = event => {
      if (!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const row = event.target.closest('[data-stash-choice]');
      const next = event.key==='ArrowDown'?row?.nextElementSibling:row?.previousElementSibling||search;
      next?.focus();
    };
    results.onclick = event => {
      const button = event.target.closest('[data-stash-choice]');
      if (!button) return;
      const entry = rows[Number(button.dataset.stashChoice)];
      picker.close();
      show(entry,focusStashControl).catch(fail);
    };
    pages.onclick = event => {
      const button = event.target.closest('[data-file-step]');
      if (!button) return;
      render(page+Number(button.dataset.fileStep));
      (pages.querySelector('[data-file-step="'+button.dataset.fileStep+'"]:enabled')||search).focus();
    };
    picker.querySelector('[data-close]').onclick = () => picker.close();
    picker.addEventListener('close',()=>{
      if (!document.querySelector('dialog[open]')) focusStashControl();
    },{once:true});
    try {
      await window.refreshStashes();
      rows = entries;
      if (picker.open) render(0);
    } catch (error) {
      if (picker.open) status.textContent = error.message;
    }
  };

  async function show(entry, returnFocus) {
    const dlg = dialog('compare-panel','Stash preview',
      '<header class="diffnav">'+ic('layers')+'<strong>Stash preview</strong><span class="truncate">'+
      esc(entry.slot+' · '+entry.title)+'</span><span class="grow"></span>'+
      '<button class="action" data-stash-action="apply">Apply and keep…</button>'+
      '<button class="action" data-stash-action="pop">Apply and remove on success…</button>'+
      '<button class="action" data-stash-action="drop">Drop…</button>'+
      '<button class="iconbtn" data-copy aria-label="Copy stash ID" title="Copy stash ID">'+(window.branchworkIcons?window.branchworkIcons.icon('copy'):'Copy')+'<span class="sr-only">Copy stash ID</span></button>'+
      '<button class="iconbtn" data-close aria-label="Close" title="Close (Esc)" autofocus>'+(window.branchworkIcons?window.branchworkIcons.icon('close'):'×')+'<span class="sr-only">Close</span></button></header>'+
      '<div role="alert" class="stash-error" hidden></div>'+
      '<div class="diffbody"><div class="empty">Loading changes…</div></div>');
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
    if (returnFocus) dlg.addEventListener('close',()=>{
      if (!document.querySelector('dialog[open]')) returnFocus();
    },{once:true});
    dlg.querySelector('[data-copy]').onclick = () => window.branchworkRevisionActions.copy(entry.id).catch(fail);
    const buttons = [...dlg.querySelectorAll('[data-stash-action]')];
    const errorBox = dlg.querySelector('[role=alert]');
    for (const button of buttons) {
      button.onclick = async () => {
        for (const action of buttons) action.disabled = true;
        errorBox.hidden = true;
        try {
          await mutate(button.dataset.stashAction, entry, dlg);
        } catch (error) {
          if (dlg.open) {
            errorBox.hidden = false;
            errorBox.textContent = error.message;
          }
        } finally {
          for (const action of buttons) action.disabled = false;
        }
      };
    }
    const body = dlg.querySelector('.diffbody');
    await reviewPatchFiles(body,{
      endpoint:'stashes',params:{op:'show',id:entry.id},
      patchParams:(_result,file)=>({file:file.path,source:file.source}),
      empty:'No changes in this stash.'
    });
  }
  async function mutate(op,entry,preview,{expectedBranch,focusFrom}={}) {
    const save = op === 'save', drop = op === 'drop';
    const fileSummary = files => {
      // A save preview can list a staged deletion and an untracked file at the same path.
      const count = save ? new Set(files.map(record=>record.slice(3))).size : files.length;
      return count+(count===1?' changed file':' changed files');
    };
    async function readReview(params) {
      const result=await req('stashes',params);
      if (expectedBranch && result.branch!==expectedBranch) {
        throw Error('The checkout changed. Review the current branch before stashing.');
      }
      return result;
    }
    const params = {op, id:entry?.id || '', slot:entry?.slot || ''};
    let review = await readReview(params);
    if (save && !review.files.length) {
      const newFiles = await readReview({...params,includeUntracked:'1'});
      if (newFiles.files.length) {
        params.includeUntracked = '1';
        review = newFiles;
      }
    }
    if (preview && !preview.open) return;
    const title = labels[op];
    let detail;
    if (save) {
      detail = 'Save staged and unstaged changes on '+review.branch+'.';
    } else if (drop) {
      detail = 'Remove '+entry.slot+' ('+entry.id.slice(0,8)+') from the stash list.';
    } else {
      detail = 'Restore '+entry.slot+' ('+entry.id.slice(0,8)+') on '+review.branch+
        ', including its staged changes. '+(op==='pop'
          ? 'Git removes the stash after a successful apply and keeps it if applying fails.'
          : 'The stash stays in your list.');
    }
    const dlg = dialog('branch-form',title,'<form><h2>'+title+'</h2><p>'+esc(detail)+'</p>'+
      '<details><summary>'+fileSummary(review.files)+'</summary><pre style="max-height:22vh;overflow:auto">'+
      esc(review.files.join('\n'))+'</pre></details>'+
      (save?'<label>Stash message (optional)<input name="message" autocomplete="off"></label>'+
        '<label class="check"><input type="checkbox" name="includeUntracked"'+(params.includeUntracked?' checked':'')+'> Include untracked files</label>':'')+
      '<div role="alert" class="form-error"></div><nav><button type="button" class="action">Cancel</button>'+
      '<button type="submit" class="action primary">'+labels[op]+'</button></nav></form>');
    const form = dlg.querySelector('form'), cancel = form.querySelector('[type=button]'), submit = form.querySelector('[type=submit]');
    if (focusFrom) dlg.addEventListener('close',()=>{
      if (!document.querySelector('dialog[open]')) focusFrom.focus({preventScroll:true});
    },{once:true});
    const errorBox = form.querySelector('[role=alert]');
    const include = form.elements.includeUntracked;
    if (include) {
      submit.disabled = !review.files.length;
      include.onchange = async () => {
        submit.disabled = include.disabled = true;
        review = null;
        errorBox.textContent = '';
        params.includeUntracked = include.checked ? '1' : '0';
        try {
          review = await readReview(params);
          form.querySelector('summary').textContent = fileSummary(review.files);
          form.querySelector('pre').textContent = review.files.join('\n');
        } catch (error) {
          errorBox.textContent = error.message;
        } finally {
          include.disabled = false;
          submit.disabled = !review?.files.length;
        }
      };
    }
    cancel.onclick = () => dlg.close();
    dlg.oncancel = e => { if (cancel.disabled) e.preventDefault(); };
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled || s.busy) return;
      s.busy = cancel.disabled = submit.disabled = true;
      if (include) include.disabled = true;
      commitState();
      try {
        await req('stashes',{...params,token:review.token},form.elements.message?.value || '');
        dlg.close();
        if (preview?.open) preview.close();
        if (save) section().open = true;
        if (!save && !drop) {
          await switchView('changes');
          if (document.activeElement===document.body) $('changedFileSearch')?.focus();
        }
        else await refresh();
        const messages = {
          save: 'Saved changes to a stash',
          apply: 'Applied '+entry?.slot+' and kept the stash',
          pop: 'Applied '+entry?.slot+' and removed the stash',
          drop: 'Dropped '+entry?.slot
        };
        notify(messages[op]);
      } catch (error) {
        if (dlg.open) errorBox.textContent = error.message;
        else notify(error.message);
        await refresh().catch(fail);
      } finally {
        s.busy = cancel.disabled = submit.disabled = false;
        if (include) include.disabled = false;
        commitState();
      }
    };
    (form.elements.message || cancel).focus();
  }

  window.saveWorkStash = options => mutate('save',undefined,undefined,options).catch(fail);
  window.openSavedStash = async id => {
    await window.refreshStashes();
    const entry=entries.find(item=>item.id===id);
    if (!entry) throw Error('The saved edits are no longer in Stashes.');
    await show(entry);
  };
  window.getStashObjectMenu = el => {
    const row = el?.closest?.('[data-stash]');
    const entry = row && entries.find(stash=>stash.id===row.dataset.stash && stash.slot===row.dataset.stashSlot);
    if (!entry) return null;
    return {label:entry.slot+' · '+entry.title,items:[
      ['Show stash changes',()=>show(entry)],
      ['Apply and keep stash…',()=>mutate('apply',entry)],
      ['Apply and remove on success…',()=>mutate('pop',entry)],
      ['Drop stash…',()=>mutate('drop',entry)],
      ['Copy stash ID',()=>window.branchworkRevisionActions.copy(entry.id)]
    ]};
  };
  window.refreshStashes().catch(fail);
})();

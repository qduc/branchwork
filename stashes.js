(() => {
  let entries = [], generation = 0;
  const sectionKey = 'branchwork.stashes.open.' + (desktop.checkoutId || location.pathname);
  const labels = {
    save: 'Save stash',
    apply: 'Apply and keep stash',
    pop: 'Apply and remove on success',
    drop: 'Drop stash'
  };
  function section() {
    let section = document.getElementById('stashSection');
    if (section) return section;
    section = document.createElement('details');
    section.id = 'stashSection';
    section.innerHTML = '<summary class="eyebrow" style="cursor:pointer;margin-top:16px">Stashes</summary><div></div>';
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
  async function show(entry) {
    const dlg = dialog('compare-panel','Stash preview',
      '<header class="diffnav">'+ic('layers')+'<strong>Stash preview</strong><span class="truncate">'+
      esc(entry.slot+' · '+entry.title)+'</span><span class="grow"></span>'+
      '<button class="action" data-stash-action="apply">Apply and keep…</button>'+
      '<button class="action" data-stash-action="pop">Apply and remove on success…</button>'+
      '<button class="action" data-stash-action="drop">Drop…</button>'+
      '<button class="action" data-copy>Copy stash ID</button>'+
      '<button class="action" data-close autofocus>Close</button></header>'+
      '<div role="alert" class="stash-error" hidden></div>'+
      '<div class="diffbody"><div class="empty">Loading changes…</div></div>');
    dlg.querySelector('[data-close]').onclick = () => dlg.close();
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
  async function mutate(op,entry,preview) {
    const save = op === 'save', drop = op === 'drop';
    const params = {op, id:entry?.id || '', slot:entry?.slot || ''};
    let review = await req('stashes',params);
    if (save && !review.files.length) {
      const newFiles = await req('stashes',{...params,includeUntracked:'1'});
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
      '<details><summary>'+review.files.length+' changed files</summary><pre style="max-height:22vh;overflow:auto">'+
      esc(review.files.join('\n'))+'</pre></details>'+
      (save?'<label>Stash message (optional)<input name="message" autocomplete="off"></label>'+
        '<label class="check"><input type="checkbox" name="includeUntracked"'+(params.includeUntracked?' checked':'')+'> Include untracked files</label>':'')+
      '<div role="alert" class="form-error"></div><nav><button type="button" class="action">Cancel</button>'+
      '<button type="submit" class="action primary">'+labels[op]+'</button></nav></form>');
    const form = dlg.querySelector('form'), cancel = form.querySelector('[type=button]'), submit = form.querySelector('[type=submit]');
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
          review = await req('stashes',params);
          form.querySelector('summary').textContent = review.files.length+' changed files';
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
        if (!save && !drop) await switchView('changes');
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

  window.saveWorkStash = () => mutate('save').catch(fail);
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

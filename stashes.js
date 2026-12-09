(() => {
  let entries = [], generation = 0;
  function section() {
    let section = document.getElementById('stashSection');
    if (section) return section;
    section = document.createElement('details');
    section.id = 'stashSection';
    section.innerHTML = '<summary class="eyebrow" style="cursor:pointer;margin-top:16px">Stashes</summary><div></div>';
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
    const dlg = dialog('compare-panel','Stash changes',
      '<header class="diffnav">'+ic('layers')+'<strong>Stash changes</strong><span class="truncate">'+
      esc(entry.slot+' · '+entry.title)+'</span><span class="grow"></span><button class="action">Close</button></header>'+
      '<div class="diffbody"><div class="empty">Loading changes…</div></div>');
    dlg.querySelector('button').onclick = () => dlg.close();
    const body = dlg.querySelector('.diffbody');
    try {
      const patch = await req('stashes',{op:'show',id:entry.id});
      if (!dlg.open) return;
      const files = patch.split(/^(?=diff --git )/m).filter(text=>text.trim());
      body.innerHTML = files.map(file=>{
        const paths = [...file.matchAll(/^(?:\+\+\+ |--- )([^\n]+)/gm)].map(m=>m[1]).filter(path=>path!=='/dev/null');
        return '<details open><summary>'+esc((paths.at(-1)||file.split('\n')[0]).replace(/^[ab]\//,''))+
          '</summary>'+renderPatch(file)+'</details>';
      }).join('') || '<div class="empty">No changes in this stash.</div>';
    } catch (e) { body.textContent = e.message; }
  }
  async function mutate(op,entry) {
    const save = op === 'save', id = entry?.id || '';
    const review = await req('stashes',{op,id});
    const title = save ? 'Stash tracked changes' : 'Apply stash';
    const detail = save ? 'Save staged and unstaged tracked changes on '+review.branch+
      '. Untracked files stay in your working tree.' : 'Restore '+entry.slot+' ('+id.slice(0,8)+') on '+review.branch+
      ', including its staged changes. The stash stays in your list.';
    const dlg = dialog('branch-form',title,'<form><h2>'+title+'</h2><p>'+esc(detail)+'</p>'+
      '<details><summary>'+review.files.length+' changed files</summary><pre style="max-height:22vh;overflow:auto">'+
      esc(review.files.join('\n'))+'</pre></details>'+
      (save?'<label>Stash message (optional)<input name="message" autocomplete="off"></label>':'')+
      '<div role="alert" class="form-error"></div><nav><button type="button" class="action">Cancel</button>'+
      '<button type="submit" class="action primary">'+(save?'Save stash':'Apply stash')+'</button></nav></form>');
    const form = dlg.querySelector('form'), cancel = form.querySelector('[type=button]'), submit = form.querySelector('[type=submit]');
    cancel.onclick = () => dlg.close();
    dlg.oncancel = e => { if (submit.disabled) e.preventDefault(); };
    form.onsubmit = async e => {
      e.preventDefault();
      if (submit.disabled) return;
      cancel.disabled = submit.disabled = true;
      try {
        await req('stashes',{op,id,token:review.token},form.elements.message?.value || '');
        dlg.close();
        await refresh();
        notify(save?'Saved tracked changes to a stash':'Applied '+entry.slot+' and kept the stash');
      } catch (error) {
        if (dlg.open) form.querySelector('[role=alert]').textContent = error.message;
        else notify(error.message);
        await refresh().catch(fail);
      } finally { cancel.disabled = submit.disabled = false; }
    };
    (form.elements.message || cancel).focus();
  }

  window.saveWorkStash = () => mutate('save').catch(fail);
  window.getStashObjectMenu = el => {
    const row = el?.closest?.('[data-stash]');
    const entry = row && entries.find(stash=>stash.id===row.dataset.stash);
    if (!entry) return null;
    return {label:entry.slot+' · '+entry.title,items:[
      ['Show stash changes',()=>show(entry)],
      ['Apply stash and keep it…',()=>mutate('apply',entry)],
      ['Copy stash ID',()=>window.branchworkRevisionActions.copy(entry.id)]
    ]};
  };
  window.refreshStashes().catch(fail);
})();

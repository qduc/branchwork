(() => {
  async function rewriteForm(target) {
    const info = await req('rewrite', {ref: target.ref});
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form';
    dialog.setAttribute('aria-label', 'Rewrite local history');
    dialog.innerHTML = '<form><h2>Rewrite local history</h2><p class="sub"></p>' +
      '<label for="rewriteOp">Action</label><select id="rewriteOp"></select>' +
      '<label for="rewriteMessage">Commit message</label><textarea id="rewriteMessage" rows="5" style="width:100%"></textarea>' +
      '<p class="sub" data-description></p><div role="alert" class="form-error"></div>' +
      '<nav><button class="action" type="button">Cancel</button><button class="action primary" type="submit">Apply</button></nav></form>';
    const form = dialog.querySelector('form');
    const op = form.querySelector('select');
    const message = form.querySelector('textarea');
    const description = form.querySelector('[data-description]');
    const error = form.querySelector('[role=alert]');
    const submit = form.querySelector('[type=submit]');
    const close = form.querySelector('[type=button]');
    if (info.eligible) {
      form.querySelector('p').textContent = info.branch.slice(11) + ' · ' + target.label;
      op.add(new Option('Edit commit message', 'reword'));
      if (info.count > 1) op.add(new Option('Squash through HEAD', 'squash'));
      if (info.canDrop) op.add(new Option('Drop commit', 'drop'));
      message.value = info.message;
      const update = () => {
        const drop = op.value === 'drop';
        message.hidden = form.querySelector('[for=rewriteMessage]').hidden = drop;
        message.required = !drop;
        description.textContent = {
          reword: 'Update the selected message and rewrite its descendants on this branch.',
          squash: 'Combine the ' + info.count + ' commits from the selected commit through HEAD.',
          drop: 'Remove this commit and replay its ' + (info.count - 1) + ' later commits. This can change files in your checkout.'
        }[op.value] + ' The previous branch tip is saved under refs/branchwork/backups/.';
        submit.textContent = {reword: 'Save message', squash: 'Squash commits', drop: 'Drop commit'}[op.value];
      };
      op.onchange = update;
      update();
    } else {
      form.querySelector('p').textContent = info.reason;
      form.querySelectorAll('label, select, textarea, [type=submit]').forEach(el => el.hidden = true);
      close.textContent = 'Close';
    }
    close.onclick = () => dialog.close();
    form.onsubmit = async e => {
      e.preventDefault();
      if (!info.eligible || submit.disabled) return;
      const choice = op.value;
      submit.disabled = close.disabled = op.disabled = true;
      dialog.oncancel = e => e.preventDefault();
      error.textContent = '';
      try {
        await req('rewrite', {ref: target.ref, head: info.head, branch: info.branch, op: choice}, message.value);
        dialog.close();
        await refresh();
        notify('Rewrote local history. Backup tip ' + info.head.slice(0, 10));
      } catch (err) {
        if (dialog.open) error.textContent = err.message;
        else fail(err);
        await refresh().catch(fail);
      } finally {
        submit.disabled = close.disabled = op.disabled = false;
        dialog.oncancel = null;
      }
    };
    document.body.append(dialog);
    dialog.addEventListener('close', () => {dialog.remove(); document.querySelector('.row.sel')?.focus();}, {once:true});
    dialog.showModal();
    (info.eligible ? op : close).focus();
  }

  async function autosquashForm(target) {
    if (s.busy || document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form autosquash-dialog';
    dialog.setAttribute('aria-label','Review autosquash');
    dialog.innerHTML='<form><h2>Review autosquash</h2><p class="sub" data-scope></p>'+
      '<p data-summary role="status">Checking the selected commit range…</p>'+
      '<div data-plan hidden><p>Git folds the marked commits into their targets and saves the previous branch tip.</p>'+
      '<button type="button" class="action" data-autosquash-backups>History backups…</button>'+
      '<label for="autosquash-search">Find commits in this plan</label>'+
      '<input id="autosquash-search" type="search" autocomplete="off">'+
      '<div data-rows class="autosquash-rows"></div></div>'+
      '<p class="form-error" role="alert" tabindex="-1"></p>'+
      '<nav><button type="button" class="action" data-target-search hidden>Find target in history</button>'+
      '<button type="button" class="action" data-autosquash-close autofocus>Close</button>'+
      '<button type="submit" class="action primary" disabled hidden>Apply autosquash</button></nav></form>';
    document.body.append(dialog);
    const form=dialog.querySelector('form'), search=dialog.querySelector('input');
    const close=form.querySelector('[data-autosquash-close]'), submit=form.querySelector('[type=submit]');
    const findTarget=form.querySelector('[data-target-search]');
    const scope=dialog.querySelector('[data-scope]'), summary=dialog.querySelector('[data-summary]');
    const list=dialog.querySelector('[data-rows]'), error=dialog.querySelector('[role=alert]');
    const originalFocus=document.activeElement;
    const labels={pick:'Keep commit',fixup:'Fold fixup',squash:'Squash',amend:'Fold and amend message'};
    const marker=/^(?:(?:fixup|squash|amend)!\s+)+/;
    const targetQuery=marker.test(target.subject||'')?target.subject.replace(marker,'').trim():'';
    let plan;
    let page=0;
    let applying=false;
    close.onclick=()=>dialog.close();
    const backups=form.querySelector('[data-autosquash-backups]');
    backups.onclick=()=>{
      if (applying) return;
      dialog.close();
      openBackups();
    };
    findTarget.onclick=()=>{
      dialog.close();
      window.openHistoryContext({branch:s.branch,query:targetQuery}).then(()=>$('query').focus()).catch(fail);
    };
    dialog.addEventListener('close',()=>{
      dialog.remove();
      if (originalFocus?.isConnected && originalFocus!==document.body) originalFocus.focus({preventScroll:true});
      else document.querySelector('.row.sel')?.focus({preventScroll:true});
    },{once:true});
    dialog.addEventListener('cancel',event=>{if(applying) event.preventDefault();});
    scope.textContent=s.status.repo+' · Starting at '+target.label;
    dialog.showModal();

    function render() {
      const byId=new Map(plan.rows.map(row=>[row.id,row.subject]));
      const destination=row=>byId.get(row.target)||row.target||'';
      const result=filePage(plan.rows,search.value,page,
        row=>[row.subject,row.id,labels[row.action]||row.action,destination(row)]);
      page=result.page;
      list.innerHTML=filePagerMarkup(result,'Autosquash commit pages','commits')+
        (result.items.length?'<ol start="'+(result.start+1)+'">'+result.items.map(({value:row,index})=>
          '<li value="'+(index+1)+'"><strong>'+esc(labels[row.action]||row.action)+'</strong> '+
          '<code>'+esc(row.id.slice(0,10))+'</code> '+esc(row.subject)+
          (row.target?'<small>Into '+esc(destination(row))+'</small>':'')+'</li>').join('')+'</ol>'
          :'<p class="empty">No commits match this search.</p>');
    }
    search.oninput=()=>{page=0;render();};
    list.onclick=event=>{
      const button=event.target.closest('[data-file-step]');
      if (!button) return;
      page+=Number(button.dataset.fileStep);
      render();
      (list.querySelector('[data-file-step="'+button.dataset.fileStep+'"]:enabled')||
        list.querySelector('[data-file-step]:enabled')||search).focus({preventScroll:true});
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!plan?.eligible||applying||s.busy) return;
      applying=s.busy=submit.disabled=close.disabled=search.disabled=backups.disabled=true;
      error.textContent='';
      summary.textContent='Git is applying the reviewed sequence…';
      commitState();
      try {
        const result=await req('rewrite',{
          op:'autosquash',ref:target.ref,head:plan.head,branch:plan.branch,token:plan.token
        },'');
        dialog.close();
        if (result.paused) {
          await switchView('changes');
          notify('Autosquash paused. Review the rebase before continuing.');
        } else {
          await refresh();
          notify('Autosquash complete. Previous tip saved in History backups.');
        }
      } catch (failure) {
        if (dialog.open) {
          summary.textContent='';
          error.textContent=failure.message;
          error.focus();
        } else fail(failure);
      } finally {
        applying=s.busy=submit.disabled=close.disabled=search.disabled=backups.disabled=false;
        commitState();
      }
    };
    try {
      plan=await req('rewrite',{op:'autosquash',ref:target.ref});
      if (!dialog.open) return;
      if (!plan.eligible) {
        summary.textContent=plan.reason;
        findTarget.hidden=!targetQuery;
        return;
      }
      const folded=plan.rows.filter(row=>row.action!=='pick').length;
      scope.textContent=s.status.repo+' · '+plan.branch.replace(/^refs\/heads\//,'')+' · Starting at '+target.label;
      summary.textContent=folded+' of '+plan.rows.length+
        (plan.rows.length===1?' commit will be folded.':' commits will be folded.');
      dialog.querySelector('[data-plan]').hidden=false;
      submit.hidden=false;
      submit.disabled=false;
      render();
    } catch (failure) {
      if (!dialog.open) return;
      summary.textContent='';
      error.textContent=failure.message;
    }
  }

  async function sequenceForm(scope,onApply) {
    if (s.busy || document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form sequence-dialog';
    dialog.setAttribute('aria-labelledby','sequence-title');
    dialog.innerHTML='<form novalidate><h2 id="sequence-title">Plan interactive rebase</h2><p class="sub" data-scope></p>'+
      '<p data-status role="status">Checking the selected commit range…</p>'+
      '<div data-editor hidden><p>Commits are listed in replay order, oldest first to start. Use Up and Down to change the order.</p>'+
      '<p>Applying rewrites commits on this branch and can change files in your checkout. The previous tip is saved in History backups.</p>'+
      '<button class="action" type="button" data-expand-range>Include one earlier commit</button>'+
      '<details><summary>Jump to or move a commit</summary><div class="sequence-controls sequence-position">'+
      '<label>Commit <select data-position-commit></select></label>'+
      '<button class="action" type="button" data-jump>Go to commit</button>'+
      '<label>Replay position <input type="number" data-position min="1" required></label>'+
      '<button class="action" type="button" data-move-to>Move to position</button></div></details>'+
      '<ol class="sequence-rows" aria-label="Commits in replay order"></ol></div>'+
      '<p class="form-error" role="alert" tabindex="-1"></p>'+
      '<nav><button class="action" type="button" autofocus>Close</button>'+
      '<button class="action primary" type="submit" disabled hidden>Apply rebase</button></nav></form>';
    const form=dialog.querySelector('form'), list=form.querySelector('ol');
    const status=form.querySelector('[data-status]'), error=form.querySelector('[role=alert]');
    const close=form.querySelector('button[autofocus]'), submit=form.querySelector('[type=submit]');
    const picker=form.querySelector('[data-position-commit]'), position=form.querySelector('[data-position]');
    const jump=form.querySelector('[data-jump]'), move=form.querySelector('[data-move-to]');
    const expand=form.querySelector('[data-expand-range]');
    const originalFocus=document.activeElement;
    let plan;
    let applying=false;
    let expanding=false;
    let changed=false;
    let valid=false;
    const labels={pick:'Keep',reword:'Edit message',fixup:'Fold into previous',squash:'Combine messages',drop:'Drop'};

    function update(announcement='') {
      const rows=[...list.children];
      const actions=rows.map(row=>row.querySelector('select').value);
      const firstRetained=actions.find(action=>action!=='drop');
      const dropped=actions.filter(action=>action==='drop').length;
      const folded=actions.filter(action=>action==='fixup'||action==='squash').length;
      const reworded=rows.filter((row,index)=>actions[index]==='reword').map(row=>row.querySelector('textarea'));
      const kept=actions.length-dropped-folded-reworded.length;
      const unfinished=reworded.some(field=>field.disabled||!field.value.trim()||field.value===field.defaultValue);
      const reordered=rows.some((row,index)=>row.dataset.id!==plan.rows[index].id);
      changed=reordered||dropped>0||folded>0||reworded.length>0;
      valid=(firstRetained==='pick'||firstRetained==='reword')&&!unfinished;
      const message=!firstRetained?'Keep at least one commit.':
        firstRetained!=='pick'&&firstRetained!=='reword'?'Keep or edit the message of the first retained commit.':
        unfinished?'Enter a new message for each commit marked Edit message.':
        !changed?'Change the order or a commit action to enable Apply rebase.':
        `${kept} kept as written, ${folded} folded, ${dropped} dropped${reworded.length?', '+reworded.length+(reworded.length===1?' message edited':' messages edited'):''}${reordered?', order changed':''}.`;
      status.textContent=announcement+message;
      submit.disabled=applying||expanding||!valid||!changed;
      expand.disabled=applying||expanding;
      expand.hidden=!plan.previous;
      let previous;
      rows.forEach((row,index)=>{
        row.querySelector('[data-move="up"]').setAttribute('aria-disabled',String(index===0));
        row.querySelector('[data-move="down"]').setAttribute('aria-disabled',String(index===rows.length-1));
        const action=actions[index];
        const impact=row.querySelector('small');
        impact.textContent='';
        if (action==='pick'||action==='reword') previous=row;
        if (action==='reword') {
          const field=row.querySelector('textarea');
          if (field.value!==field.defaultValue) {
            const subject=field.value.trim().split('\n',1)[0];
            if (subject) impact.textContent='New subject: '+subject;
          }
        }
        if (action==='fixup'||action==='squash') {
          impact.textContent=previous
            ? `${action==='fixup'?'Discard this message and fold into':'Combine this message and changes with'} ${previous.querySelector('span').textContent} (${previous.dataset.id.slice(0,10)}).`
            : 'No earlier kept commit in this order.';
        }
      });
      syncPosition();
    }

    const pickedRow=()=>[...list.children].find(row=>row.dataset.id===picker.value);
    function syncPosition() {
      position.value=[...list.children].indexOf(pickedRow())+1;
    }
    function focusRow(row) {
      row.scrollIntoView({block:'nearest'});
      row.querySelector('select').focus({preventScroll:true});
    }
    picker.onchange=syncPosition;
    jump.onclick=()=>focusRow(pickedRow());
    move.onclick=()=>{
      if (!position.reportValidity()) return;
      const row=pickedRow(), next=position.valueAsNumber;
      const others=[...list.children].filter(candidate=>candidate!==row);
      list.insertBefore(row,others[next-1]||null);
      update(`Moved ${row.dataset.id.slice(0,10)} to position ${next} of ${list.children.length}. `);
      focusRow(row);
    };
    position.onkeydown=event=>{
      if (event.key!=='Enter') return;
      event.preventDefault();
      move.click();
    };

    function createRow(commit) {
      const row=document.createElement('li');
      row.dataset.id=commit.id;
      row.innerHTML='<div class="sequence-row"><div><code></code> <span></span><small></small></div>'+
        '<div class="sequence-controls"><select></select><div class="iconbtn-group"><button class="iconbtn" type="button" data-move="up" aria-label="Move up" title="Move up">'+(window.branchworkIcons?window.branchworkIcons.icon('arrowUp'):'↑')+'<span class="sr-only">Up</span></button>'+
        '<button class="iconbtn" type="button" data-move="down" aria-label="Move down" title="Move down">'+(window.branchworkIcons?window.branchworkIcons.icon('arrowDown'):'↓')+'<span class="sr-only">Down</span></button></div></div></div>'+
        '<label class="sequence-message" hidden>Commit message<textarea rows="4"></textarea><span class="sub" aria-live="polite"></span></label>';
      const shortId=commit.id.slice(0,10);
      row.querySelector('code').textContent=shortId;
      row.querySelector('code').title=commit.id;
      row.querySelector('span').textContent=commit.subject;
      const select=row.querySelector('select');
      const editor=row.querySelector('.sequence-message');
      const message=editor.querySelector('textarea');
      const loadStatus=editor.querySelector('span');
      select.setAttribute('aria-label',`Action for ${commit.subject} (${shortId})`);
      message.setAttribute('aria-label',`Commit message for ${commit.subject} (${shortId})`);
      for (const [action,label] of Object.entries(labels)) select.add(new Option(label,action));
      select.value=commit.action;
      let requested=false;
      select.onchange=async()=>{
        editor.hidden=select.value!=='reword';
        if (editor.hidden||requested) return update();
        requested=true;
        message.disabled=true;
        loadStatus.textContent='Loading commit message…';
        update();
        try {
          const original=await req('action',{op:'resolve',ref:commit.id});
          message.value=message.defaultValue=original.message;
          loadStatus.textContent='';
        } catch {
          loadStatus.textContent='The original message could not be loaded. You can enter a replacement.';
        } finally {
          message.disabled=false;
          if (dialog.open) update();
        }
      };
      message.oninput=()=>update();
      row.querySelector('[data-move="up"]').setAttribute('aria-label',`Move ${shortId} up`);
      row.querySelector('[data-move="down"]').setAttribute('aria-label',`Move ${shortId} down`);
      return row;
    }

    function updateScope() {
      const first=plan.rows[0];
      position.max=plan.rows.length;
      form.querySelector('[data-scope]').textContent=
        `${s.status.repo} · ${plan.branch.replace(/^refs\/heads\//,'')} · From ${first.subject} to the branch tip`;
    }
    expand.onclick=async()=>{
      if (!plan.previous||expanding||applying) return;
      expanding=true;
      expand.disabled=submit.disabled=true;
      error.textContent='';
      try {
        const extended=await req('rewrite',{op:'sequence',ref:plan.previous});
        if (!dialog.open) return;
        if (!extended.eligible) throw Error(extended.reason);
        if (extended.head!==plan.head||extended.branch!==plan.branch||extended.rows.length!==plan.rows.length+1||
          extended.rows[0].id!==plan.previous||plan.rows.some((row,index)=>row.id!==extended.rows[index+1].id)) {
          throw Error('The checked-out branch changed. Reopen the rebase plan.');
        }
        plan=extended;
        const first=plan.rows[0];
        const row=createRow(first);
        list.prepend(row);
        picker.add(new Option(`${first.subject} (${first.id.slice(0,10)})`,first.id),0);
        updateScope();
        focusRow(row);
      } catch (failure) {
        if (!dialog.open) return;
        error.textContent=failure.message;
        error.focus();
      } finally {
        expanding=false;
        if (dialog.open) update();
      }
    };

    close.onclick=()=>dialog.close();
    dialog.oncancel=event=>{if (applying) event.preventDefault();};
    dialog.addEventListener('close',()=>{
      dialog.remove();
      if (originalFocus?.isConnected && originalFocus!==document.body) originalFocus.focus();
      else document.querySelector('.row.sel')?.focus();
    },{once:true});
    list.onclick=event=>{
      const button=event.target.closest('[data-move]');
      if (!button||applying||button.getAttribute('aria-disabled')==='true') return;
      const row=button.closest('li');
      if (button.dataset.move==='up') list.insertBefore(row,row.previousElementSibling);
      else list.insertBefore(row.nextElementSibling,row);
      const position=[...list.children].indexOf(row)+1;
      update(`Moved ${row.dataset.id.slice(0,10)} to position ${position} of ${list.children.length}. `);
      button.focus();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if (!plan?.eligible||!valid||!changed||applying||expanding||s.busy) return;
      const body=[...list.children].map(row=>{
        const action=row.querySelector('select').value;
        const message=action==='reword'?' '+encodeURIComponent(row.querySelector('textarea').value):'';
        return `${action} ${row.dataset.id}${message}`;
      }).join('\n');
      applying=s.busy=submit.disabled=close.disabled=true;
      form.querySelectorAll('[data-editor] :is(select,button,input,textarea)').forEach(control=>control.disabled=true);
      error.textContent='';
      status.textContent='Git is applying the reviewed sequence…';
      commitState();
      try {
        const result=await req('rewrite',{op:'sequence',ref:plan.rows[0].id,head:plan.head,branch:plan.branch},body);
        onApply?.();
        dialog.close();
        if (result.paused) {
          await switchView('changes');
          notify('Rebase paused. Review Local Changes before continuing.');
        } else {
          await refresh();
          notify('Rebase complete. Previous tip saved in History backups.');
        }
      } catch (failure) {
        if (dialog.open) {
          error.textContent=failure.message;
          error.focus();
        } else fail(failure);
      } finally {
        applying=s.busy=close.disabled=false;
        if (dialog.open) {
          form.querySelectorAll('[data-editor] :is(select,button,input,textarea)').forEach(control=>control.disabled=false);
          update();
        }
        commitState();
      }
    };

    document.body.append(dialog);
    dialog.showModal();
    try {
      plan=await req('rewrite',{op:'sequence',...scope});
      if (!dialog.open) return;
      if (!plan.eligible) {
        status.textContent=plan.reason;
        return;
      }
      updateScope();
      for (const commit of plan.rows) {
        list.append(createRow(commit));
        picker.add(new Option(`${commit.subject} (${commit.id.slice(0,10)})`,commit.id));
      }
      form.querySelector('[data-editor]').hidden=false;
      submit.hidden=false;
      close.textContent='Cancel';
      update();
    } catch (failure) {
      if (!dialog.open) return;
      status.textContent='';
      error.textContent=failure.message;
    }
  }

  window.planCommitSequence=sequenceForm;
  async function resetForm(target, initialMode='soft') {
    if(s.busy||document.querySelector('dialog[open]')) return;
    const descriptions={
      soft:'Move HEAD. Keep the staging area and working files exactly as they are.',
      mixed:'Move HEAD and reset the staging area. Keep working files. The staging area must be clean first.',
      keep:'Move HEAD and reset the staging area. Git stops if the reset would overwrite local edits. Staged edits that can be kept may become unstaged.',
      hard:'Move HEAD and replace tracked files with the target version. Branchwork saves existing tracked edits in Stashes before resetting.'
    };
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form';
    dialog.setAttribute('aria-label','Reset to this commit');
    dialog.innerHTML='<form><h2>Reset to this commit</h2><p class="sub" data-scope></p>'+
      '<label>Reset mode<select name="mode">'+
      '<option value="soft">Soft · keep staging and working files</option>'+
      '<option value="mixed">Mixed · keep working files</option>'+
      '<option value="keep">Keep · stop if local edits overlap</option>'+
      '<option value="hard">Hard · replace tracked files after saving edits</option></select></label>'+
      '<p data-description></p><p class="sub" role="status"></p>'+
      '<details data-paths hidden><summary>Paths that differ between commits</summary>'+
      '<ul class="file-patch-selection"></ul></details>'+
      '<details data-local hidden><summary>Tracked local changes</summary><ul class="file-patch-selection"></ul></details>'+
      '<p class="sub">A moved tip is saved in History backups.</p>'+
      '<p class="form-error" role="alert"></p><nav><button class="action" type="button" data-close autofocus>Cancel</button>'+
      '<button class="action" type="button" data-review hidden>Review again</button>'+
      '<button class="action primary" type="submit" disabled>Reset checkout</button></nav></form>';
    const form=dialog.querySelector('form'), mode=form.elements.mode;
    mode.value=initialMode;
    const scope=form.querySelector('[data-scope]'), description=form.querySelector('[data-description]');
    const paths=form.querySelector('[data-paths]'), local=form.querySelector('[data-local]');
    const status=form.querySelector('[role=status]'), error=form.querySelector('[role=alert]');
    const close=form.querySelector('[data-close]'), retry=form.querySelector('[data-review]');
    const submit=form.querySelector('[type=submit]'), opener=document.activeElement;
    let generation=0, plan, applying=false;
    function showPaths(section,visible,total) {
      const items=visible.map(path=>{
        const item=document.createElement('li');
        item.textContent=path;
        return item;
      });
      if(total>visible.length){
        const item=document.createElement('li');
        item.textContent=(total-visible.length)+' more paths';
        items.push(item);
      }
      section.querySelector('ul').replaceChildren(...items);
      section.hidden=!total;
    }
    const review=async()=>{
      const current=++generation;
      const selected=mode.value;
      plan=null;
      paths.hidden=local.hidden=retry.hidden=submit.disabled=true;
      submit.textContent={
        soft:'Reset HEAD only',mixed:'Reset HEAD and staging',keep:'Reset and keep local edits',hard:'Save edits and reset'
      }[selected];
      scope.textContent=s.status.repo+' · '+s.status.branch+' → '+(target.subject||target.label);
      description.textContent=descriptions[selected];
      status.textContent='Reviewing checkout…';
      error.textContent='';
      try {
        const result=await req('reset',{mode:selected,ref:target.ref});
        if(!dialog.open||current!==generation) return;
        if(target.expectedOid&&target.expectedOid!==result.target) throw Error('The selected revision moved. Open this action again.');
        if(target.receipt&&(result.head!==target.receipt.head||result.branch!==target.receipt.branch)) {
          throw Error('The checkout moved since this reset. Use History backups to review the previous tip.');
        }
        plan=result;
        scope.textContent=s.status.repo+' · '+(result.branch.replace(/^refs\/heads\//,'')||'Detached HEAD')+
          ' ('+result.head.slice(0,10)+') → '+(target.subject||target.label)+' ('+result.target.slice(0,10)+')';
        status.textContent=result.count+' '+(result.count===1?'path differs':'paths differ')+' between commits. '+
          'Before reset: '+result.staged+' staged, '+result.unstaged+' unstaged tracked changes.'+
          (selected==='soft'?' After reset: '+result.stagedAfter+' staged, '+result.unstaged+' unstaged.':'');
        showPaths(paths,result.changed,result.count);
        showPaths(local,result.local,result.localCount);
        submit.disabled=false;
      } catch(failure) {
        if(!dialog.open||current!==generation) return;
        status.textContent='';
        error.textContent=failure.message;
        retry.hidden=false;
      }
    };
    mode.onchange=retry.onclick=review;
    close.onclick=()=>dialog.close();
    dialog.addEventListener('cancel',event=>{if(applying) event.preventDefault();});
    dialog.addEventListener('close',()=>{
      dialog.remove();
      if(opener?.isConnected) opener.focus({preventScroll:true});
    },{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(applying||!plan||s.busy) return;
      const selected=mode.value;
      applying=s.busy=mode.disabled=submit.disabled=close.disabled=true;
      error.textContent='';
      try {
        const result=await req('reset',{mode:selected,ref:target.ref,token:plan.token},'');
        dialog.close();
        if(selected==='hard') await refresh();
        else await switchView('changes');
        showResetReceipt(result,plan);
        notify('Reset complete.'+(result.backedUp?' Previous tip saved in History backups.':'')+
          (result.stashed?' Local edits saved in Stashes.':''));
      } catch(failure) {
        if(dialog.open) {
          plan=null;
          error.textContent=failure.message;
          retry.hidden=false;
        } else fail(failure);
      } finally {
        applying=s.busy=mode.disabled=close.disabled=false;
        submit.disabled=!plan;
        if(dialog.open&&!retry.hidden) retry.focus({preventScroll:true});
        commitState();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    await review();
  }
  const resetReceiptKey='branchwork.reset-receipt.'+(desktop.checkoutId||location.pathname);
  const savedReceipt=desktop.read(resetReceiptKey,null);
  let resetRecovery=savedReceipt?.recovery||null;
  function showResetReceipt(result,plan) {
    document.querySelector('.operation-receipt')?.remove();
    resetRecovery=result.stash?{stash:result.stash,head:plan.head,branch:plan.branch}:
      resetRecovery?.head===plan.target&&resetRecovery.branch===plan.branch?resetRecovery:null;
    if(!result.backedUp&&!resetRecovery) {
      desktop.write(resetReceiptKey,null);
      return;
    }
    desktop.write(resetReceiptKey,{result,plan:{head:plan.head,branch:plan.branch,target:plan.target},recovery:resetRecovery});
    const receipt=document.createElement('div');
    receipt.className='operation-receipt';
    const explanation=document.createElement('span');
    explanation.textContent=resetRecovery
      ? result.stash&&result.backedUp?'To recover the checkout, restore the previous tip, then apply the saved edits.':
        'The saved edits are ready to review in Stashes.'
      : 'The previous tip is in History backups.';
    receipt.append(explanation);
    function button(label,action) {
      const control=document.createElement('button');
      control.type='button';
      control.className='action';
      control.textContent=label;
      control.onclick=action;
      receipt.append(control);
    }
    if(result.backedUp&&(!resetRecovery||result.stash)) button('Restore previous tip…',()=>
      resetForm({ref:plan.head,label:'Previous tip',receipt:{head:plan.target,branch:plan.branch}},'keep').catch(fail));
    if(resetRecovery) {
      const id=resetRecovery.stash;
      button('View saved edits…',()=>window.openSavedStash(id).catch(fail));
    }
    button('Dismiss',()=>{
      resetRecovery=null;
      desktop.write(resetReceiptKey,null);
      receipt.remove();
    });
    document.querySelector('.mainhead')?.after(receipt);
  }
  if(savedReceipt?.result&&savedReceipt.plan) showResetReceipt(savedReceipt.result,savedReceipt.plan);
  window.openResetReview=resetForm;
  window.addRewriteActions = (target, action) => {
    if (target.author) {
      action('Reorder, fold, drop, or edit messages…', () => sequenceForm({ref:target.ref}));
      action('Quick rewrite (message, squash, drop)…', () => rewriteForm(target));
      action('Autosquash from this commit…', () => autosquashForm(target));
      action('History backups…',openBackups);
    }
  };
  function openBackups(opener=document.activeElement) {
    if (document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form branch-picker history-backups';
    dialog.setAttribute('aria-label','History backups');
    dialog.innerHTML='<h2>History backups</h2><p class="sub">Previous branch tips saved during history rewrites.</p>'+
      '<input type="search" aria-label="Find history backups" placeholder="Find by commit subject or ID…" autofocus>'+
      '<p class="sub" role="status"></p><div class="branch-picker-results"></div><div data-backup-pages></div>'+
      '<nav><button type="button" class="action" data-close>Close</button></nav>';
    const search=dialog.querySelector('input');
    const list=dialog.querySelector('.branch-picker-results');
    const status=dialog.querySelector('[role=status]');
    const pages=dialog.querySelector('[data-backup-pages]');
    let request,timer,listing,openingBackup=false;
    function row(backup) {
      const entry=document.createElement('section');
      const heading=document.createElement('h3');
      const short=backup.id.slice(0,12);
      heading.id='backup-'+backup.id;
      heading.textContent=(backup.subject||'(no commit message)')+' · '+short;
      entry.append(heading);
      const actions=document.createElement('div');
      actions.className='backup-actions';
      function action(label,go) {
        const button=document.createElement('button');
        button.type='button';
        button.className='action';
        button.textContent=label;
        button.setAttribute('aria-describedby',heading.id);
        button.onclick=()=>{
          openingBackup=true;
          dialog.close();
          go();
        };
        actions.append(button);
      }
      action('View backup commit',()=>window.openBackupCommit(backup.id).catch(fail));
      action('Create recovery branch…',()=>window.branchworkRevisionActions.branchForm({ref:backup.id,label:backup.subject||short}));
      action('Reset to this backup…',()=>resetForm({ref:backup.id,label:backup.subject||short},'keep').catch(fail));
      entry.append(actions);
      return entry;
    }
    async function load(page,step) {
      request?.abort();
      const controller=request=new AbortController();
      const query=search.value;
      const fromPage=step===document.activeElement;
      status.textContent='Loading history backups…';
      list.inert=pages.inert=true;
      try {
        const result=await req('rewrite',{op:'backups',page,q:query},undefined,controller.signal);
        if (controller.signal.aborted||!dialog.open) return;
        listing=result;
        status.textContent=result.total?result.total.toLocaleString()+(result.total===1?' backup':' backups'):
          query.trim()?'No matching history backups.':'No history backups yet.';
        list.replaceChildren(...result.backups.map(row));
        list.scrollTop=0;
        pages.innerHTML=filePagerMarkup(result,'History backup pages','backups');
        list.inert=pages.inert=false;
        if (fromPage&&[step,dialog,document.body].includes(document.activeElement)) {
          (pages.querySelector('[data-file-step="'+step.dataset.fileStep+'"]:enabled')||search).focus();
        }
      } catch(error) {
        if (controller.signal.aborted||!dialog.open) return;
        status.textContent=error.message;
        list.replaceChildren();
        pages.replaceChildren();
        if (step) search.focus();
      }
    }
    search.oninput=()=>{
      request?.abort();
      clearTimeout(timer);
      list.inert=pages.inert=true;
      timer=setTimeout(()=>load(0),150);
    };
    search.onkeydown=event=>{
      if (event.key!=='ArrowDown'||list.inert) return;
      event.preventDefault();
      list.querySelector('button')?.focus();
    };
    pages.onclick=event=>{
      const step=event.target.closest('[data-file-step]');
      if (step) void load(listing.page+Number(step.dataset.fileStep),step);
    };
    dialog.querySelector('[data-close]').onclick=()=>dialog.close();
    dialog.onclose=()=>{
      clearTimeout(timer);
      request?.abort();
      dialog.remove();
      if (!openingBackup&&opener?.isConnected) opener.focus({preventScroll:true});
    };
    document.body.append(dialog);
    dialog.showModal();
    void load(0);
  }
  window.openBackupCommit=id=>window.openHistoryContext({id,branch:id});
  window.openHistoryBackups=openBackups;
})();

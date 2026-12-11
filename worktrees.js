(() => {
  async function register(path) {
    const response=await window.branchworkTransport.fetch('/api/workspace?op=add',{
      method:'POST',headers:{'X-Client':'workbench','Content-Type':'text/plain;charset=UTF-8'},body:path
    });
    if(!response.ok) throw Error(await response.text());
    const {id}=await response.json();
    location.assign(desktop.repoUrl(id));
  }

  async function open(initialBranch='') {
    if(s.busy||document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form worktree-dialog';
    dialog.setAttribute('aria-label','Worktrees');
    dialog.innerHTML='<h2>Worktrees</h2><p class="sub">'+esc(s.status.repo)+'</p>'+
      '<div class="worktree-tools"><input type="search" aria-label="Find worktrees" placeholder="Find branch, path, or commit…" autocomplete="off">'+
      '<select aria-label="Worktree status"><option value="">All worktrees</option><option value="openable">Can open</option>'+
      '<option value="locked">Locked</option><option value="missing">Missing</option></select>'+
      '<button type="button" class="iconbtn" data-refresh aria-label="Refresh worktrees" title="Refresh worktrees">'+(window.branchworkIcons?window.branchworkIcons.icon('refresh'):'↻')+'<span class="sr-only">Refresh</span></button></div>'+
      '<p class="sub" data-worktree-count role="status">Loading worktrees…</p><div data-worktree-pages></div>'+
      '<div class="worktree-list" aria-label="Matching worktrees"></div><p role="alert" class="form-error"></p>'+
      '<form><label for="worktree-new-path">New worktree path</label><div class="folder-picker-row">'+
      '<input id="worktree-new-path" name="path" required placeholder="/path/to/new-worktree">'+
      '<button type="button" class="action" data-browse-parent hidden>Choose parent folder…</button></div>'+
      '<p class="sub" data-path-hint role="status" hidden></p>'+
      '<label for="worktree-mode">Checkout mode</label><select id="worktree-mode" name="mode">'+
      '<option value="existing">Existing branch</option><option value="new">Create a branch</option>'+
      '<option value="detached">Detached revision</option></select>'+
      '<label for="worktree-start">Starting branch or revision</label><div class="folder-picker-row">'+
      '<input id="worktree-start" name="ref" required placeholder="feature/name">'+
      '<button type="button" class="action" data-find-branch>Find branch…</button></div>'+
      '<label data-new-branch hidden>New branch name <input name="newBranch" autocomplete="off"></label>'+
      '<nav><button class="action" type="button" data-close autofocus>Close</button>'+
      '<button class="action primary" type="submit">Add worktree</button></nav></form>';
    document.body.append(dialog);
    const form=dialog.querySelector('form');
    form.elements.ref.value=initialBranch;
    const list=dialog.querySelector('.worktree-list');
    const query=dialog.querySelector('input[type=search]');
    const filter=dialog.querySelector('[aria-label="Worktree status"]');
    const count=dialog.querySelector('[data-worktree-count]');
    const pager=dialog.querySelector('[data-worktree-pages]');
    const reload=dialog.querySelector('[data-refresh]');
    const chooseBranch=form.querySelector('[data-find-branch]');
    const alert=dialog.querySelector('[role=alert]');
    const submit=form.querySelector('[type=submit]');
    const close=form.querySelector('[data-close]');
    const browse=form.querySelector('[data-browse-parent]');
    const pathHint=form.querySelector('[data-path-hint]');
    desktop.bindFolderPicker(browse,form.elements.path,{
      purpose:'worktree-parent',initialPath:s.status.root,
      onError:message=>{alert.textContent=message;},
      onPick:({needsName})=>{
        alert.textContent='';
        pathHint.textContent=needsName?'Enter the new folder name after the selected path.':'';
        pathHint.hidden=!needsName;
      }
    });
    form.elements.path.addEventListener('input',()=>{pathHint.hidden=true;});
    let pending=false, worktrees=[], page=0;
    close.onclick=()=>dialog.close();
    form.elements.mode.onchange=()=>{
      const mode=form.elements.mode.value;
      form.querySelector('[data-new-branch]').hidden=mode!=='new';
      form.elements.newBranch.required=mode==='new';
      if(mode!=='existing'&&!form.elements.ref.value) form.elements.ref.value='HEAD';
    };
    dialog.addEventListener('cancel',event=>{if(pending) event.preventDefault();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    dialog.showModal();
    (initialBranch?form.elements.path:query).focus();

    async function perform(request) {
      if(pending) return;
      pending=submit.disabled=close.disabled=browse.disabled=chooseBranch.disabled=reload.disabled=list.inert=true;
      alert.textContent='';
      try { await request(); }
      catch(error) { alert.textContent=error.message; }
      finally { pending=submit.disabled=close.disabled=browse.disabled=chooseBranch.disabled=reload.disabled=list.inert=false; }
    }

    async function refreshWorktrees() {
      const entries=await req('worktrees');
      if(!dialog.open) return;
      worktrees=entries.sort((a,b)=>Number(b.current)-Number(a.current)||Number(b.main)-Number(a.main)||a.path.localeCompare(b.path));
      renderWorktrees();
    }

    let visible=[];
    function renderWorktrees() {
      const candidates=filter.value?worktrees.filter(entry=>entry[filter.value]):worktrees;
      const result=filePage(candidates,query.value,page,entry=>[entry.path,entry.branch,entry.head],25);
      page=result.page;
      visible=result.items.map(item=>item.value);
      count.textContent=result.total+' of '+worktrees.length+(worktrees.length===1?' worktree':' worktrees');
      pager.innerHTML=filePagerMarkup(result,'Worktree pages','worktrees');
      list.innerHTML=visible.map((entry,index)=>{
        const status=[entry.branch||(entry.bare?'Bare repository':'Detached HEAD'),entry.current?'Current checkout':'',
          entry.main?'Main worktree':'',entry.locked?'Locked':'',entry.missing?'Missing':'',
          !entry.openable&&!entry.current&&!entry.bare&&!entry.missing?'Unavailable':''].filter(Boolean);
        const description=' aria-describedby="worktree-path-'+index+'"';
        return '<section data-worktree="'+index+'"><strong id="worktree-path-'+index+'">'+esc(entry.path)+'</strong><small>'+esc(status.join(' · '))+'</small><div>'+
          (entry.openable?'<button class="action" data-action="open" type="button"'+description+'>Open</button>':'')+
          (entry.removable?'<button class="action" data-action="remove" type="button"'+description+'>Remove…</button>':'')+
          '</div></section>';
      }).join('')||'<p class="empty">No worktrees match these filters.</p>';
      list.scrollTop=0;
    }

    function filterWorktrees() { page=0; renderWorktrees(); }
    query.oninput=filterWorktrees;
    filter.onchange=filterWorktrees;
    reload.onclick=()=>perform(refreshWorktrees);
    pager.onclick=event=>{
      const button=event.target.closest('[data-file-step]');
      if(!button) return;
      const step=Number(button.dataset.fileStep);
      page+=step;
      renderWorktrees();
      (pager.querySelector('[data-file-step="'+step+'"]:enabled')||
        pager.querySelector('[data-file-step]:enabled')||query).focus();
    };
    query.onkeydown=event=>{
      if(event.key!=='ArrowDown')return;
      event.preventDefault();
      list.querySelector('button')?.focus();
    };
    list.onkeydown=event=>{
      const current=event.target.closest('[data-action]');
      if(!current||!['ArrowDown','ArrowUp'].includes(event.key)) return;
      event.preventDefault();
      const buttons=[...list.querySelectorAll('[data-action="'+current.dataset.action+'"]')];
      const next=buttons[buttons.indexOf(current)+(event.key==='ArrowDown'?1:-1)];
      (next||(event.key==='ArrowUp'?query:null))?.focus();
    };
    list.onclick=event=>{
      const button=event.target.closest('[data-action]');
      if(!button||pending) return;
      const entry=visible[Number(button.closest('[data-worktree]').dataset.worktree)];
      if(button.dataset.action==='open') {
        perform(()=>register(entry.path));
      } else if(window.confirm('Remove the clean worktree at '+entry.path+'?')) {
        perform(async()=>{
          const result=await req('worktrees',{op:'remove',confirm:entry.path},entry.path);
          window.dispatchEvent(new Event('branchwork-network-progress'));
          await refreshWorktrees();
          if(result.workspaceWarning) alert.textContent='Worktree removed. '+result.workspaceWarning;
          notify('Worktree removed');
        }).then(()=>{if(dialog.open) query.focus();});
      }
    };

    chooseBranch.onclick=()=>window.openBranchPicker({
      title:'Choose a branch for the worktree',
      context:s.status.repo,
      source:async()=>{
        const catalog=await req('action',{op:'state',branchVersion,recovery:'availability'});
        const branches=catalog.branches||branchCatalog;
        if(form.elements.mode.value!=='existing') return branches;
        const occupied=new Set(worktrees.map(entry=>entry.branch));
        return branches.filter(branch=>branch.kind==='local'&&!occupied.has(branch.name));
      },
      onChoose:branch=>{form.elements.ref.value=branch.ref; form.elements.ref.focus();}
    });

    form.onsubmit=event=>{
      event.preventDefault();
      perform(async()=>{
        const {path,ref,mode,newBranch}=form.elements;
        const options={op:'add',ref:ref.value,detached:mode.value==='detached'?'1':'0'};
        if(mode.value==='new') options.newBranch=newBranch.value.trim();
        await req('worktrees',options,path.value);
        path.value='';
        await refreshWorktrees();
        notify('Worktree added');
      });
    };
    await perform(refreshWorktrees);
  }

  window.openWorktreeManager=open;
  window.openLinkedWorktree=register;
})();

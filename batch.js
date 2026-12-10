(() => {
  const commits = new Set();
  const files = {staged:new Set(),unstaged:new Set()};
  let choosingCommits=false;
  let choosingFiles=false;
  const fileAreas=['conflicts','unstaged','staged'];
  const fileAreaLabels={conflicts:'Conflicted',unstaged:'Unstaged',staged:'Staged'};
  const regularFiles={query:'',area:'',pages:{unstaged:0,staged:0}};
  const recoveryFiles={query:'',area:'',pages:{conflicts:0,unstaged:0,staged:0}};
  const filePageSize=100;
  function restoreFileView(saved) {
    for (const [view,state] of [[regularFiles,saved],[recoveryFiles,saved?.recovery]]) {
      if (typeof state?.query==='string') view.query=state.query;
      if (Object.hasOwn(view.pages,state?.area)) view.area=state.area;
      for (const area of Object.keys(view.pages)) {
        const page=state?.pages?.[area];
        if (Number.isSafeInteger(page)&&page>=0) view.pages[area]=page;
      }
    }
  }
  function fileView() { return {...regularFiles,recovery:recoveryFiles}; }
  function resetConflictFiles() {
    recoveryFiles.query='';
    recoveryFiles.area='';
    for (const area of fileAreas) recoveryFiles.pages[area]=0;
  }
  const seriesActions={
    'cherry-pick-series':{
      id:'batchCherryPick',label:'Cherry-pick to current checkout',title:'Cherry-pick selected commits',
      submit:'Cherry-pick commits',order:'Usually oldest first, so earlier changes are applied before later ones.',
      done:'Cherry-picked',paused:'Cherry-pick paused.'
    },
    'cherry-pick-to-branch':{
      id:'batchPickBranch',label:'Cherry-pick to another branch…',title:'Cherry-pick to another branch',
      submit:'Cherry-pick to branch',order:'Earlier commits usually go first.'
    },
    'revert-series':{
      id:'batchRevert',label:'Revert selected',title:'Revert selected commits',
      submit:'Revert commits',order:'Usually newest first, so later changes are undone before earlier ones.',
      done:'Reverted',paused:'Revert paused.'
    },
    'export-series':{
      id:'batchExport',label:'Export patch series',title:'Export patch series',
      submit:'Download mbox',order:'Usually oldest first, so earlier patches can be applied before later ones.',
      done:'Exported'
    }
  };

  function commitAttributes(id) {
    return choosingCommits?' aria-pressed="'+commits.has(id)+'"':'';
  }

  function updateCommitControls() {
    $('toggleCommitSelection').textContent=choosingCommits?'Done selecting':'Select commits';
    $('toggleCommitSelection').disabled=s.busy;
    for(const action of Object.values(seriesActions)) {
      const button=$(action.id);
      button.hidden=!choosingCommits;
      button.disabled=s.busy||commits.size<2;
      button.textContent=action.label+' ('+commits.size+')';
    }
    const plan=$('batchPlanHistory');
    plan.hidden=!choosingCommits;
    plan.disabled=s.busy||commits.size<2;
    plan.textContent='Plan history edits ('+commits.size+')…';
  }

  function planHistory() {
    if(s.busy||commits.size<2||document.querySelector('dialog[open]')) return;
    return window.planCommitSequence({commits:[...commits].join(',')},()=>{
      if(choosingCommits) beginCommitToggle();
    });
  }

  function beginCommitToggle() {
    choosingCommits=!choosingCommits;
    if(!choosingCommits) commits.clear();
    updateCommitControls();
    for(const row of $('log')?.querySelectorAll('.row')||[]) {
      if(choosingCommits) row.setAttribute('aria-pressed','false');
      else row.removeAttribute('aria-pressed');
    }
  }

  function selectCommit(row) {
    if(!choosingCommits) return false;
    const id=row.dataset.id;
    if(!commits.delete(id)) {
      if(commits.size>=50) {
        notify('Choose at most 50 commits.');
        return true;
      }
      commits.add(id);
    }
    row.setAttribute('aria-pressed',String(commits.has(id)));
    updateCommitControls();
    return true;
  }

  async function downloadSeries(params) {
    if(desktop.native) return desktop.savePatchSeries(params.commits);
    return downloadPatch('action',{...params,mode:'download'},'patch-series.mbox');
  }

  async function downloadPatch(endpoint,params,filename,body) {
    const options=body===undefined?{}:{
      method:'POST',headers:{'X-Client':'workbench','Content-Type':'text/plain;charset=UTF-8'},body
    };
    const response=await window.branchworkTransport.fetch(url(endpoint,params),options);
    if(!response.ok) throw Error(await response.text()||response.statusText);
    const link=document.createElement('a');
    link.href=URL.createObjectURL(await response.blob());
    link.download=filename;
    link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),10000);
    return true;
  }

  function pickBranch(selection=[...commits], fromSelection=true) {
    if(s.busy||!selection.length||document.querySelector('dialog[open]')) return;
    const opener=document.activeElement;
    return window.openBranchPicker({
      title:'Choose a destination branch',
      context:'Pick a local branch to receive the selected '+(selection.length===1?'commit.':'commits.'),
      source:branchCatalog.filter(branch=>branch.kind==='local'&&branch.name!==s.status.branch),
      focusFrom:opener,
      prepare:async destination=>{
        const preview=await req('action',{op:'cherry-pick-to-branch',commits:selection.join(','),
          order:'dependency',destination:destination.ref});
        if(destination.oid!==preview.destinationOid) throw Error('The destination branch moved. Refresh before reviewing it again.');
        return preview;
      },
      onChoose:(destination,preview)=>reviewSeries('cherry-pick-to-branch',{selection,destination,preview,opener,fromSelection})
    });
  }

  async function reviewSeries(op, scope={}) {
    if(s.busy||document.querySelector('dialog[open]')) return;
    const action=seriesActions[op];
    const exporting=op==='export-series';
    const destinationBranch=scope.destination;
    const opener=scope.opener||$(action.id);
    let preview;
    const selection=scope.selection||[...commits];
    s.busy=true;
    updateCommitControls();
    try {
      preview=scope.preview||await req('action',{op,commits:selection.join(','),order:'dependency'});
    } finally {
      s.busy=false;
      updateCommitControls();
      opener?.focus();
    }
    if(s.view!=='history'||document.querySelector('dialog[open]')) return;
    const suggested=preview.commits;
    const byId=new Map(suggested.map(commit=>[commit.oid,commit]));
    const selected=selection.map(oid=>byId.get(oid));
    const ordered=[...suggested];
    const hasOrder=ordered.length>1;
    const matchesOrder=order=>ordered.every((commit,index)=>commit===order[index]);
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form batch-series';
    dialog.setAttribute('aria-labelledby','batchSeriesTitle');
    const destination=exporting?'':' on <strong>'+
      esc(preview.currentRef.replace(/^refs\/heads\//,'')||'detached HEAD')+
      '</strong> in <strong>'+esc(s.status.repo)+'</strong>';
    const orderLabel=exporting?'Patch order':op==='revert-series'?'Revert order':'Cherry-pick order';
    const submitLabel=exporting&&desktop.native?'Save mbox…':action.submit;
    dialog.innerHTML='<form><h2 id="batchSeriesTitle">'+action.title+'</h2><p>Git will '+
      (destinationBranch?'apply the selection to <strong>'+esc(destinationBranch.name)+'</strong> ('+
        esc(preview.destinationOid.slice(0,10))+') in <strong>'+esc(s.status.repo)+'</strong>. '+
        'Your current checkout stays on <strong>'+esc(preview.currentRef.replace(/^refs\/heads\//,'')||'detached HEAD')+'</strong>. '+
        'The destination moves only if every commit applies.':
        (exporting?'write these patches to one mbox file':'run this operation'+destination)+
        ' from top to bottom.')+(hasOrder?' '+action.order:'')+'</p>'+
      '<button type="button" class="action" data-series-order hidden>Use selection order</button>'+
      '<p data-order-description></p><ol aria-label="'+orderLabel+'"></ol>'+
      '<div role="status"></div><p class="form-error" role="alert"></p>'+
      '<nav><button type="button" class="action" autofocus>Cancel</button>'+
      (destinationBranch?'<button type="button" class="action" data-conflict-worktree hidden>Open worktree setup…</button>':'')+
      '<button type="submit" class="action primary">'+submitLabel+'</button></nav></form>';
    document.body.append(dialog);
    const form=dialog.querySelector('form');
    const list=form.querySelector('ol');
    const cancel=form.querySelector('nav button');
    const submit=form.querySelector('[type=submit]');
    const alert=form.querySelector('[role=alert]');
    const orderButton=form.querySelector('[data-series-order]');
    const orderDescription=form.querySelector('[data-order-description]');
    const worktree=form.querySelector('[data-conflict-worktree]');
    if(worktree) worktree.onclick=()=>{
      dialog.close();
      window.openWorktreeManager(destinationBranch.name).catch(fail);
    };
    let paused=false;
    let completed=false;
    let warning;
    function renderOrder() {
      const usingSuggestion=preview.suggested&&matchesOrder(suggested);
      orderDescription.textContent=usingSuggestion?'Suggested order follows commit ancestry.':
        matchesOrder(selected)?'Showing selection order.':'Showing your reordered sequence.';
      orderDescription.hidden=!hasOrder;
      orderButton.hidden=!hasOrder||!preview.suggested||usingSuggestion&&matchesOrder(selected);
      orderButton.textContent=usingSuggestion?'Use selection order':'Use suggested order';
      list.innerHTML=ordered.map((commit,index)=>{
        const hash=esc(commit.oid.slice(0,10));
        const moveButton=(direction,offset)=>'<button type="button" class="action" data-step="'+offset+
          '" aria-label="Move '+hash+' '+direction+'"'+
          (index+offset<0||index+offset>=ordered.length?' disabled':'')+'>'+direction+'</button>';
        return '<li><div><span>'+esc(commit.subject)+'</span> <code>'+hash+'</code></div>'+
          (hasOrder?'<div>'+moveButton('Up',-1)+moveButton('Down',1)+'</div>':'')+'</li>';
      }).join('');
    }
    renderOrder();
    orderButton.onclick=()=>{
      ordered.splice(0,ordered.length,...(matchesOrder(suggested)?selected:suggested));
      renderOrder();
      if(orderButton.hidden) list.querySelector('button:enabled')?.focus();
    };
    function move(row,step) {
      const index=Array.from(list.children).indexOf(row);
      const next=index+step;
      if(s.busy||next<0||next>=ordered.length) return;
      [ordered[index],ordered[next]]=[ordered[next],ordered[index]];
      renderOrder();
      const moved=list.children[next];
      (moved.querySelector('[data-step="'+step+'"]:enabled')||moved.querySelector('button:enabled')).focus();
      form.querySelector('[role=status]').textContent=
        'Moved '+ordered[next].oid.slice(0,10)+' to position '+(next+1)+' of '+ordered.length+'.';
    }
    list.onclick=event=>{
      const button=event.target.closest('button[data-step]');
      if(button&&!button.disabled) move(button.closest('li'),Number(button.dataset.step));
    };
    list.onkeydown=event=>{
      const button=event.target.closest('button[data-step]');
      if(!button||!['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      move(button.closest('li'),event.key==='ArrowUp'?-1:1);
    };
    cancel.onclick=()=>dialog.close();
    dialog.addEventListener('close',()=>{
      dialog.remove();
      if(!paused&&s.view==='history') (completed&&scope.fromSelection!==false?$('toggleCommitSelection'):opener)?.focus();
    },{once:true});
    dialog.addEventListener('cancel',event=>{if(submit.disabled) event.preventDefault();});
    async function submitReview() {
      if(s.busy) return;
      s.busy=submit.disabled=cancel.disabled=true;
      orderButton.disabled=true;
      const moveButtons=Array.from(list.querySelectorAll('button:enabled'));
      for(const button of moveButtons) button.disabled=true;
      updateCommitControls();
      alert.textContent='';
      if(worktree) worktree.hidden=true;
      const progress=form.querySelector('[role=status]');
      if(destinationBranch) progress.textContent='Applying commits in a temporary checkout…';
      const params={op,commits:ordered.map(commit=>commit.oid).join(',')};
      try {
        if(exporting) {
          completed=await downloadSeries(params);
        } else {
          const result=await req('action',{...params,head:preview.head,currentRef:preview.currentRef,
            ...(destinationBranch?{destination:destinationBranch.ref,destinationOid:preview.destinationOid}:{})},'');
          paused=Boolean(result?.paused);
          warning=result?.warning;
          completed=true;
        }
      } catch(error) {
        alert.textContent=error.message;
        if(worktree&&error.message.startsWith('Cherry-pick conflicted on ')) {
          worktree.hidden=false;
          worktree.focus({preventScroll:true});
        }
      } finally {
        if(destinationBranch) progress.textContent='';
        s.busy=submit.disabled=cancel.disabled=false;
        orderButton.disabled=false;
        for(const button of moveButtons) button.disabled=false;
        updateCommitControls();
      }
      if(completed||paused) {
        if(scope.fromSelection!==false) beginCommitToggle();
        dialog.close();
      }
      if(paused) {
        notify(action.paused+' Review Local Changes to continue.');
        await switchView('changes');
        focusConflictFiles();
      } else {
        if(completed) notify(destinationBranch?
          'Cherry-picked '+ordered.length+(ordered.length===1?' commit':' commits')+' to '+destinationBranch.name+(warning?' · '+warning:''):
          action.done+' '+ordered.length+' commits');
        if(!exporting) await refresh();
      }
    }
    form.onsubmit=event=>{
      event.preventDefault();
      submitReview().catch(fail);
    };
    dialog.showModal();
  }

  function fileRow(path,area,button) {
    if(!choosingFiles) return button;
    return '<div class="selectable-file"><input type="checkbox" data-file-batch="'+area+'" value="'+esc(path)+
      '" aria-label="Select '+esc(area+' '+path)+'" '+(files[area].has(path)?'checked':'')+'>'+button+'</div>';
  }

  function updateFileControls() {
    for(const [area,verb,id] of [['unstaged','Stage','batchStage'],['staged','Unstage','batchUnstage']]) {
      const button=$(id);
      if(!button) continue;
      button.disabled=s.busy||!files[area].size;
      button.textContent=verb+' selected ('+files[area].size+')';
    }
    const exportButton=$('batchFilePatch');
    if(exportButton) exportButton.disabled=s.busy||!(files.staged.size||files.unstaged.size);
  }

  function fileControls(status,conflicts) {
    for(const area of ['staged','unstaged']) {
      if(!files[area].size) continue;
      const available=new Set(status[area]);
      for(const file of files[area]) {
        if(!available.has(file)) files[area].delete(file);
      }
    }
    const recovering=Boolean(conflicts?.size);
    const view=recovering?recoveryFiles:regularFiles;
    return '<div class="file-tools'+(choosingFiles&&!conflicts?' selecting':'')+'">'+
      '<input id="changedFileSearch" type="search" class="changed-file-search" aria-label="Find changed files" aria-keyshortcuts="/" placeholder="Find files…" value="'+esc(view.query)+'">'+
      (conflicts?'':'<div class="file-batch"><button id="toggleFileSelection" class="action">'+
      (choosingFiles?'Done selecting':'Select files')+'</button>'+
      (choosingFiles?'<button id="batchStage" class="action">Stage selected</button>'+
        '<button id="batchUnstage" class="action">Unstage selected</button>'+
        '<button id="batchFilePatch" class="action">Export selected patch…</button>':'')+'</div>')+
      '<select id="changedFileArea" class="changed-file-search" aria-label="'+(recovering?'Change type':'Staging area')+'" hidden>'+
      '<option value="">All changes</option></select></div><div data-file-groups></div>';
  }

  function focusConflictFiles(openSingle=false) {
    const scope=$('changedFileArea');
    if (scope?.querySelector('[value="conflicts"]')&&scope.value&&scope.value!=='conflicts') {
      scope.value='conflicts';
      scope.dispatchEvent(new Event('change'));
    }
    const search=$('changedFileSearch');
    const single=openSingle&&s.conflicts?.length===1;
    let first=$('changesFiles')?.querySelector('[data-conflict-file]');
    if(single&&!first&&search) {
      search.value='';
      search.dispatchEvent(new Event('input'));
      first=$('changesFiles')?.querySelector('[data-conflict-file]');
    }
    (first||search||$('changesNav')).focus();
    if(single) first?.click();
  }

  function mountFiles(panel,status,conflicts) {
    const input=panel.querySelector('#changedFileSearch');
    const areaFilter=panel.querySelector('#changedFileArea');
    const groups=panel.querySelector('[data-file-groups]');
    const recovering=Boolean(conflicts?.size);
    const view=recovering?recoveryFiles:regularFiles;
    const areas=recovering?fileAreas:fileAreas.slice(1);
    const entries=Object.fromEntries(areas.map(area=>{
      const paths=area==='conflicts'?[...conflicts]:status[area];
      const rows=paths.map((path,index)=>({path,index,searchable:path.toLowerCase()}));
      return [area,area==='conflicts'?rows:rows.filter(({path})=>!conflicts?.has(path))];
    }));
    const available=areas.filter(area=>entries[area].length);
    for (const area of available) areaFilter.add(new Option(fileAreaLabels[area],area));
    areaFilter.hidden=available.length<2;
    if (areaFilter.hidden||!available.includes(view.area)) view.area='';
    areaFilter.value=view.area;
    let matchedQuery, matching;
    function render() {
      const query=view.query.trim().toLowerCase();
      if (query!==matchedQuery) {
        matching=query?Object.fromEntries(areas.map(area=>[area,entries[area].filter(entry=>entry.searchable.includes(query))])):entries;
        matchedQuery=query;
      }
      groups.innerHTML=(view.area?[view.area]:areas).map(area=>{
        const result=sliceFilePage(matching[area],view.pages[area],filePageSize);
        view.pages[area]=result.page;
        const rows=result.items.map(({path,index})=>{
          if (area==='conflicts') return window.branchworkRecovery.fileRow(path);
          const button=fileButton(path,index,area,s.active?.area===area&&s.active.file===path);
          return conflicts?button:fileRow(path,area,button);
        }).join('');
        const staged=area==='staged';
        const title=area==='conflicts'?'Conflicted files':fileAreaLabels[area];
        return '<div data-file-area="'+area+'"><div class="fileshead">'+ic(staged?'check':'layers')+title+
          '<span class="count">'+(query?result.total+' of ':'')+entries[area].length+'</span></div>'+
          filePagerMarkup(result,title+' pages',area==='conflicts'?'conflicted files':'files')+
          (rows||'<div class="empty">'+(query?'No matching files':'No '+area+' files')+'</div>')+'</div>';
      }).join('');
    }
    input.addEventListener('input',()=>{
      view.query=input.value;
      for (const area of areas) view.pages[area]=0;
      render();
      saveCheckoutView();
    });
    input.addEventListener('keydown',event=>{
      if (event.key!=='ArrowDown'||event.altKey||event.ctrlKey||event.metaKey) return;
      event.preventDefault();
      groups.querySelector('button.file')?.focus();
    });
    areaFilter.addEventListener('change',()=>{
      view.area=areaFilter.value;
      const current=s.active;
      const sameFile=!recovering&&current&&view.area&&view.area!==current.area
        ?matching[view.area].findIndex(entry=>entry.path===current.file):-1;
      if(sameFile>=0) view.pages[view.area]=Math.floor(sameFile/filePageSize);
      render();
      if(sameFile>=0) {
        const index=matching[view.area][sameFile].index;
        const row=groups.querySelector('[data-'+view.area+'="'+index+'"]');
        void openChangedFile(row,view.area,current.file).catch(fail);
      }
      saveCheckoutView();
    });
    groups.addEventListener('click',event=>{
      const button=event.target.closest('[data-file-step]');
      if(!button) return;
      const area=button.closest('[data-file-area]').dataset.fileArea;
      const step=Number(button.dataset.fileStep);
      view.pages[area]+=step;
      render();
      const group=groups.querySelector('[data-file-area="'+area+'"]');
      (group.querySelector('[data-file-step="'+step+'"]:enabled')||
        group.querySelector('[data-file-step="'+(-step)+'"]:enabled')||input).focus();
      saveCheckoutView();
    });
    groups.addEventListener('keydown',event=>{
      if (!event.target.matches('button.file')||!['ArrowUp','ArrowDown'].includes(event.key)||
          event.altKey||event.ctrlKey||event.metaKey) return;
      event.preventDefault();
      const step=event.key==='ArrowDown'?1:-1;
      const group=event.target.closest('[data-file-area]');
      const buttons=[...group.querySelectorAll('button.file')];
      const position=buttons.indexOf(event.target)+step;
      if (buttons[position]) {
        buttons[position].focus();
      } else if (group.querySelector('[data-file-step="'+step+'"]:enabled')) {
        const area=group.dataset.fileArea;
        view.pages[area]+=step;
        render();
        const rows=groups.querySelector('[data-file-area="'+area+'"]').querySelectorAll('button.file');
        rows[step===1?0:rows.length-1]?.focus();
        saveCheckoutView();
      } else {
        const rows=[...groups.querySelectorAll('button.file')];
        const adjacent=rows[rows.indexOf(event.target)+step];
        (adjacent||(step===-1?input:null))?.focus();
      }
    });
    render();
  }

  async function beginFileToggle() {
    choosingFiles=!choosingFiles;
    if(!choosingFiles) Object.values(files).forEach(selection=>selection.clear());
    renderChangedFiles();
    $('toggleFileSelection')?.focus({preventScroll:true});
  }

  async function applyFiles(area) {
    const paths=[...files[area]];
    if(!paths.length||s.busy) return;
    const stage=area==='unstaged';
    s.busy=true;
    commitState();
    updateFileControls();
    try {
      await req('index',{op:stage?'stage-batch':'unstage-batch',tree:s.status.tree},paths.join('\0'));
      files[area].clear();
      await refresh();
      notify((stage?'Staged ':'Unstaged ')+paths.length+(paths.length===1?' file':' files'));
    } finally {
      s.busy=false;
      commitState();
      updateFileControls();
    }
  }

  function exportFilePatch(selection={staged:[...files.staged],unstaged:[...files.unstaged]}, opener=$('batchFilePatch'), fromFile=false) {
    const areas=Object.keys(selection).filter(area=>selection[area].length);
    if(!areas.length||s.busy||document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form';
    dialog.setAttribute('aria-labelledby','filePatchTitle');
    dialog.innerHTML='<form><h2 id="filePatchTitle">'+(fromFile?'Export file patch':'Export selected patch')+'</h2>'+
      '<p class="sub" data-repo></p><label>Changes to export<select name="area"></select></label>'+
      '<p data-base></p><ul class="file-patch-selection" aria-label="Files in patch" tabindex="0"></ul>'+
      '<p class="sub" role="status"></p><p class="form-error" role="alert"></p>'+
      '<nav><button type="button" class="action" data-cancel autofocus>Cancel</button>'+
      '<button type="button" class="action" data-review hidden>Review current changes</button>'+
      '<button type="submit" class="action primary" disabled>'+
      (desktop.native?'Save patch…':'Download patch')+'</button></nav></form>';
    const form=dialog.querySelector('form'), area=form.elements.area;
    const list=form.querySelector('ul'), base=form.querySelector('[data-base]');
    const status=form.querySelector('[role=status]'), error=form.querySelector('[role=alert]');
    const submit=form.querySelector('[type=submit]'), cancel=form.querySelector('[data-cancel]');
    const retry=form.querySelector('[data-review]');
    form.querySelector('[data-repo]').textContent=s.status.repo+' · '+s.status.branch;
    const hasPartial=!fromFile&&selection.unstaged.some(path=>s.status.staged.includes(path));
    const chooseBase=areas.length===2||hasPartial;
    selection.working=[...new Set([...selection.staged,...selection.unstaged])];
    const labels={staged:'Staged',unstaged:'Unstaged',working:'Combined since last commit'};
    if(chooseBase) {
      const placeholder=new Option('Choose changes to export','');
      placeholder.disabled=true;
      area.add(placeholder);
    }
    areas.push('working');
    for(const name of areas) {
      area.add(new Option(labels[name]+' ('+selection[name].length+')',name));
    }
    if(chooseBase) area.value='';
    let generation=0, preview, saving=false;
    const review=async()=>{
      const own=++generation;
      const name=area.value, paths=selection[name];
      preview=null;
      submit.disabled=true;
      retry.hidden=true;
      error.textContent='';
      if(!name) {
        list.replaceChildren();
        status.textContent='';
        base.textContent=hasPartial?'Some selected files already have staged changes. Choose whether to include them in the patch.':
          'Choose one staging area, or combine changes into one patch against the last commit.';
        return;
      }
      status.textContent='Preparing patch…';
      base.textContent={
        staged:'Changes staged for the next commit.',
        unstaged:'Changes from the staging area to the working tree. If you export both separately, apply the staged patch first.',
        working:'Changes from the last commit to the working tree for all selected paths, including untracked files.'
      }[name];
      list.replaceChildren(...paths.map(path=>{
        const row=document.createElement('li');
        row.textContent=path;
        return row;
      }));
      try {
        const result=await req('file-patch',{area:name,mode:'review'},paths.join('\0'));
        if(!dialog.open||own!==generation) return;
        preview=result;
        status.textContent=paths.length+(paths.length===1?' file':' files')+' · '+result.bytes.toLocaleString()+' bytes';
        submit.disabled=false;
      } catch(failure) {
        if(!dialog.open||own!==generation) return;
        status.textContent='';
        error.textContent=failure.message;
        retry.hidden=false;
      }
    };
    cancel.onclick=()=>dialog.close();
    area.onchange=retry.onclick=review;
    dialog.addEventListener('close',()=>{
      dialog.remove();
      opener?.focus({preventScroll:true});
    },{once:true});
    dialog.addEventListener('cancel',event=>{if(saving) event.preventDefault();});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(saving||!preview) return;
      const name=area.value, paths=selection[name], token=preview.token;
      saving=area.disabled=cancel.disabled=submit.disabled=true;
      error.textContent='';
      try {
        const done=desktop.native?await desktop.saveFilePatch(name,paths,token):
          await downloadPatch('file-patch',{area:name,mode:'download',token},name+'-changes.patch',paths.join('\0'));
        if(done){
          dialog.close();
          notify(desktop.native?'Saved patch.':'Downloaded patch.');
        }
      } catch(failure) {
        preview=null;
        status.textContent='';
        error.textContent=failure.message;
        retry.hidden=false;
        retry.focus({preventScroll:true});
      } finally {
        saving=area.disabled=cancel.disabled=false;
        submit.disabled=!preview;
        if(dialog.open&&preview) submit.focus({preventScroll:true});
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    review();
  }

  document.addEventListener('change',event=>{
    const field=event.target;
    if(!field.dataset.fileBatch) return;
    const selection=files[field.dataset.fileBatch];
    if(field.checked) {
      if(selection.size>=200) {
        field.checked=false;
        notify('Choose at most 200 files.');
      } else selection.add(field.value);
    } else selection.delete(field.value);
    updateFileControls();
  });

  window.branchworkBatch={commitAttributes,updateCommitControls,beginCommitToggle,selectCommit,
    reviewSeries,pickBranch,planHistory,fileControls,mountFiles,updateFileControls,beginFileToggle,applyFiles,exportFilePatch,
    fileView,restoreFileView,focusConflictFiles,resetConflictFiles};
})();

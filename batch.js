(() => {
  const commits = new Set();
  const files = {staged:new Set(),unstaged:new Set()};
  let choosingCommits=false;
  let commitRangeStart;
  const commitSelectionLimit=50;
  let choosingFiles=false;
  const fileAreas=['conflicts','unstaged','staged'];
  const fileAreaLabels={conflicts:'Conflicted',unstaged:'Unstaged',staged:'Staged'};
  const regularFiles={query:'',area:'',code:'',partiallyStaged:false,layout:'list',pages:{unstaged:0,staged:0}};
  const recoveryFiles={query:'',area:'',pages:{conflicts:0,unstaged:0,staged:0}};
  const collapsedAreas=new Set();
  const collapsedFolders=new Set();
  const filePageSize=100;
  const fileSelectionLimit=200;
  function restoreFileView(saved) {
    if (saved?.layout==='tree') regularFiles.layout='tree';
    if (Object.hasOwn(fileStatuses,saved?.code)) regularFiles.code=saved.code;
    regularFiles.partiallyStaged=saved?.partiallyStaged===true;
    if (Array.isArray(saved?.collapsedAreas)) {
      for (const area of saved.collapsedAreas.filter(value=>Object.hasOwn(regularFiles.pages,value))) collapsedAreas.add(area);
    }
    if (Array.isArray(saved?.collapsedFolders)) {
      for (const key of saved.collapsedFolders.filter(value=>typeof value==='string')) collapsedFolders.add(key);
    }
    for (const [view,state] of [[regularFiles,saved],[recoveryFiles,saved?.recovery]]) {
      if (typeof state?.query==='string') view.query=state.query;
      if (Object.hasOwn(view.pages,state?.area)) view.area=state.area;
      for (const area of Object.keys(view.pages)) {
        const page=state?.pages?.[area];
        if (Number.isSafeInteger(page)&&page>=0) view.pages[area]=page;
      }
    }
  }
  function fileView() {
    return {...regularFiles,recovery:recoveryFiles,collapsedAreas:[...collapsedAreas],collapsedFolders:[...collapsedFolders]};
  }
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

  function commitPageRows() {
    return [...document.querySelectorAll('#log .row[data-id]')];
  }

  function updateCommitControls() {
    const toggleBtn=$('toggleCommitSelection');
    toggleBtn.innerHTML=ic(choosingCommits?'check':'select')+'<span class="sr-only">'+(choosingCommits?'Done selecting':'Select commits')+'</span>';
    toggleBtn.setAttribute('aria-pressed',String(choosingCommits));
    toggleBtn.title=choosingCommits?'Done selecting commits':'Select commits';
    toggleBtn.disabled=s.busy;
    const page=$('selectCommitPage'), clear=$('clearCommitSelection'), status=$('commitSelectionStatus');
    const deselectOutside=$('deselectOffPageCommits');
    page.hidden=clear.hidden=status.hidden=!choosingCommits;
    if(choosingCommits) {
      const rows=commitPageRows();
      const selectedOnPage=rows.filter(row=>commits.has(row.dataset.id)).length;
      const outside=commits.size-selectedOnPage;
      const overLimit=commits.size+rows.length-selectedOnPage>commitSelectionLimit;
      const pending=$('content').getAttribute('aria-busy')==='true';
      if(pending) commitRangeStart=undefined;
      page.textContent='Select page'+(rows.length?' ('+rows.length+')':'');
      page.disabled=s.busy||pending||overLimit||selectedOnPage===rows.length;
      clear.disabled=s.busy||commits.size===0;
      deselectOutside.hidden=outside===0||pending;
      deselectOutside.disabled=s.busy;
      deselectOutside.textContent='Deselect off-page ('+outside+')';
      status.textContent=commits.size+' selected'+(outside?' · '+outside+' outside this page':'')+
        (overLimit&&!pending?' · Select up to '+commitSelectionLimit+' commits. Filter the Log or select a smaller range.':'');
    } else deselectOutside.hidden=true;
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
    commitRangeStart=undefined;
    if(!choosingCommits) commits.clear();
    refreshCommitSelection();
  }

  function refreshCommitSelection() {
    for(const row of commitPageRows()) {
      if(choosingCommits) row.setAttribute('aria-pressed',String(commits.has(row.dataset.id)));
      else row.removeAttribute('aria-pressed');
    }
    updateCommitControls();
  }

  function selectCommitPage(focusClear=true) {
    if(s.busy||$('content').getAttribute('aria-busy')==='true') return;
    if(!choosingCommits) beginCommitToggle();
    if($('selectCommitPage').disabled) return;
    commitRangeStart=undefined;
    for(const row of commitPageRows()) commits.add(row.dataset.id);
    refreshCommitSelection();
    if(focusClear) $('clearCommitSelection').focus();
  }

  function clearCommitSelection() {
    if(!choosingCommits||s.busy) return;
    commits.clear();
    commitRangeStart=undefined;
    refreshCommitSelection();
    ($('selectCommitPage').disabled?$('toggleCommitSelection'):$('selectCommitPage')).focus();
  }

  function deselectOffPageCommits() {
    const button=$('deselectOffPageCommits');
    if(button.hidden||button.disabled) return;
    const pageIds=new Set(commitPageRows().map(row=>row.dataset.id));
    for(const id of commits) {
      if(!pageIds.has(id)) commits.delete(id);
    }
    if(!commits.has(commitRangeStart)) commitRangeStart=undefined;
    refreshCommitSelection();
    ($('clearCommitSelection').disabled?$('toggleCommitSelection'):$('clearCommitSelection')).focus();
  }

  function selectCommit(row,extend=false) {
    if(!choosingCommits) return false;
    if(s.busy||$('content').getAttribute('aria-busy')==='true') return true;
    const id=row.dataset.id;
    if(extend&&commitRangeStart&&commitRangeStart!==id) {
      const ids=commitPageRows().map(row=>row.dataset.id);
      const start=ids.indexOf(commitRangeStart), end=ids.indexOf(id);
      if(start>=0&&end>=0) {
        const range=ids.slice(Math.min(start,end),Math.max(start,end)+1);
        if(new Set([...commits,...range]).size>commitSelectionLimit) {
          notify('This range would exceed the '+commitSelectionLimit+'-commit limit.');
          return true;
        }
        if(start>end) range.reverse();
        for(const commit of range) commits.add(commit);
        refreshCommitSelection();
        return true;
      }
    }
    if(!commits.delete(id)) {
      if(commits.size>=commitSelectionLimit) {
        notify('Choose at most '+commitSelectionLimit+' commits.');
        return true;
      }
      commits.add(id);
      commitRangeStart=id;
    } else commitRangeStart=undefined;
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

  function fileRow(path,area,index,button) {
    if(!choosingFiles) {
      const staged=area==='staged';
      const verb=staged?'Unstage':'Stage';
      const label=verb+' file: '+path;
      return '<div class="file-row">'+button+
        '<button type="button" class="iconbtn sm file-index-action'+(staged?'':' positive')+'" data-file-index-action="'+index+
        '" aria-label="'+esc(label)+'" title="'+esc(label)+'"'+(s.busy?' disabled':'')+
        '>'+ic(staged?'minus':'plus')+'<span class="sr-only">'+verb+'</span></button></div>';
    }
    return '<div class="selectable-file"><input type="checkbox" data-file-batch="'+area+'" value="'+esc(path).replace(/\r/g,'&#13;')+
      '" aria-label="Select '+esc(area+' '+path)+'" '+(s.busy?'disabled ':'')+(files[area].has(path)?'checked':'')+'>'+button+'</div>';
  }

  function selectedDiscardableFiles() {
    const untracked=new Set(s.status.untracked||[]);
    const discardable=[], skippedUntracked=[];
    for(const path of files.unstaged) {
      if(untracked.has(path)) skippedUntracked.push(path);
      else discardable.push(path);
    }
    const skippedStaged=[...files.staged].filter(path=>!files.unstaged.has(path));
    return {discardable,skippedUntracked,skippedStaged};
  }

  function updateFileControls() {
    for(const [area,verb,id] of [['unstaged','Stage','batchStage'],['staged','Unstage','batchUnstage']]) {
      const button=$(id);
      if(!button) continue;
      button.disabled=s.busy||!files[area].size;
      button.textContent=verb+' selected ('+files[area].size+')';
    }
    const discardButton=$('batchDiscard');
    if(discardButton) {
      const {discardable}=selectedDiscardableFiles();
      discardButton.disabled=s.busy||!discardable.length;
      discardButton.textContent='Discard unstaged ('+discardable.length+')…';
    }
    const deleteButton=$('batchDeleteUntracked');
    if(deleteButton) {
      const {skippedUntracked}=selectedDiscardableFiles();
      const hasAnyUntracked=Boolean(s.status.untracked?.length);
      deleteButton.hidden=!hasAnyUntracked&&!skippedUntracked.length;
      deleteButton.disabled=s.busy||!skippedUntracked.length;
      deleteButton.textContent='Delete untracked ('+skippedUntracked.length+')…';
    }
    const exportButton=$('batchFilePatch');
    if(exportButton) exportButton.disabled=s.busy||!(files.staged.size||files.unstaged.size);
    const clearButton=$('clearFileSelection');
    if(clearButton) clearButton.disabled=s.busy||!(files.staged.size||files.unstaged.size);
    const outside=$('fileSelectionOutsideFilter');
    if(outside) {
      const count=$('changesFiles').fileView.selectionsOutsideFilter().reduce((total,[,paths])=>total+paths.length,0);
      outside.hidden=count===0;
      outside.textContent=count?count+' selected outside this filter':'';
      const deselect=$('deselectOutsideFileFilter');
      deselect.hidden=count===0;
      deselect.disabled=s.busy;
    }
    for(const control of document.querySelectorAll('[data-select-matching], [data-apply-matching], [data-apply-folder], [data-select-folder], [data-file-batch]')) {
      control.disabled=s.busy;
    }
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
      '<div class="file-tools-bar">'+
      '<input id="changedFileSearch" type="search" class="changed-file-search" aria-label="Find changed files" aria-keyshortcuts="/" placeholder="Find files…" value="'+esc(view.query)+'">'+
      (recovering?'':'<div class="iconbtn-group file-view-group" role="group" aria-label="File view mode">'+
        '<button type="button" class="iconbtn" data-file-layout-option="list" aria-label="List view" title="List view" aria-pressed="'+(view.layout!=='tree')+'">'+ic('list')+'</button>'+
        '<button type="button" class="iconbtn" data-file-layout-option="tree" aria-label="Tree view" title="Tree view" aria-pressed="'+(view.layout==='tree')+'">'+ic('tree')+'</button>'+
        '</div><select class="sr-only" aria-label="File view" tabindex="-1"><option value="list">List</option><option value="tree">Tree</option></select>'+
        '<button type="button" class="iconbtn sm" data-file-folders title="Expand/collapse folders" hidden></button>')+
      (conflicts?'':'<button id="toggleFileSelection" type="button" class="iconbtn'+(choosingFiles?' active':'')+'" aria-pressed="'+Boolean(choosingFiles)+'" aria-label="'+(choosingFiles?'Done selecting':'Select files')+'" title="'+(choosingFiles?'Done selecting':'Select files')+'">'+
        ic(choosingFiles?'check':'select')+'<span class="sr-only">'+(choosingFiles?'Done selecting':'Select files')+'</span></button>')+
      '</div>'+
      (conflicts||!choosingFiles?'':'<div class="file-batch">'+
        '<button id="batchStage" class="action">'+ic('plus')+'<span>Stage</span><span class="sr-only"> selected</span></button>'+
        '<button id="batchUnstage" class="action">'+ic('minus')+'<span>Unstage</span><span class="sr-only"> selected</span></button>'+
        '<button id="batchDiscard" class="action" aria-haspopup="dialog">Discard unstaged (0)…</button>'+
        '<button id="batchDeleteUntracked" class="action" aria-haspopup="dialog" hidden>Delete untracked (0)…</button>'+
        '<button id="clearFileSelection" class="iconbtn sm" aria-label="Clear selection" title="Clear selection">'+ic('close')+'<span class="sr-only">Clear selection</span></button>'+
        '<button id="batchFilePatch" class="iconbtn sm" aria-label="Export selected patch…" title="Export selected patch…">'+ic('exportPatch')+'<span class="sr-only">Export selected patch…</span></button>'+
        '<span id="fileSelectionOutsideFilter" class="sub" role="status" hidden></span>'+
        '<button type="button" id="deselectOutsideFileFilter" class="action" hidden>Deselect hidden</button></div>')+
      '<div class="file-filter-tools"><select id="changedFileArea" class="changed-file-search" aria-label="'+(recovering?'Change type':'Staging area')+'" hidden>'+
      '<option value="">All changes</option></select>'+
      (recovering?'':'<select id="changedFileStatus" class="changed-file-search" aria-label="File status" hidden>'+
        '<option value="">All file statuses</option></select>')+'</div>'+
      (conflicts?'':'<label class="partial-file-filter" hidden><input type="checkbox" id="partiallyStagedOnly"> Partially staged only</label>')+
      '</div><div data-file-groups></div>';
  }

  function focusConflictFiles(openSingle=false) {
    if(s.view==='changes') compactDetail(false);
    const scope=$('changedFileArea');
    if (scope?.querySelector('[value="conflicts"]')&&scope.value!=='conflicts') {
      scope.value='conflicts';
      scope.dispatchEvent(new Event('change'));
    }
    const search=$('changedFileSearch');
    const single=openSingle&&s.conflicts?.length===1;
    let first=$('changesFiles')?.querySelector('[data-conflict-file]');
    if(!first&&search?.value) {
      search.value='';
      search.dispatchEvent(new Event('input'));
      first=$('changesFiles')?.querySelector('[data-conflict-file]');
    }
    (first||search||$('changesNav')).focus();
    if(single) first?.click();
  }

  function fileTree(entries, area) {
    const root={folders:new Map(),files:[]};
    const folders=[];
    for(const entry of entries) {
      const parts=entry.path.split('/');
      parts.pop();
      let node=root, path='';
      for(const name of parts) {
        path+= '/'+name;
        if(!node.folders.has(name)) {
          const folder={name,path:path.slice(1),key:area+path,folders:new Map(),files:[],count:0};
          node.folders.set(name,folder);
          folders.push(folder);
        }
        node=node.folders.get(name);
        node.count++;
      }
      node.files.push(entry);
    }
    return {root,folders};
  }

  function treeRows(node, depth, searching, rows, parent=null) {
    for(const folder of node.folders.values()) {
      const expanded=searching||!collapsedFolders.has(folder.key);
      rows.push({folder,expanded,depth,parent});
      if(expanded) treeRows(folder,depth+1,searching,rows,folder);
    }
    for(const entry of node.files) rows.push({...entry,depth,parent});
    return rows;
  }

  function folderRow(folder,area,expanded,indent,filtering) {
    const path=esc(folder.path).replace(/\r/g,'&#13;');
    const quantity=folder.count.toLocaleString()+(folder.count===1?' file':' files');
    const scope=(filtering?'matching ':'')+area+' files in '+esc(folder.path)+' ('+quantity+')';
    const selection=choosingFiles?'<input type="checkbox" data-select-folder data-folder-count="'+folder.count+
      '" aria-label="Select '+scope+'" '+(s.busy?'disabled':'')+'>':'';
    const staged=area==='staged';
    const verb=staged?'Unstage':'Stage';
    const action=choosingFiles||s.operation?'':'<button type="button" class="iconbtn sm file-index-action'+(staged?'':' positive')+'" data-apply-folder'+
      ' aria-label="'+verb+' '+scope+'" title="'+verb+' '+scope+'" '+(s.busy?'disabled':'')+'>'+ic(staged?'minus':'plus')+'<span class="sr-only">'+verb+'</span></button>';
    return '<div class="change-tree-folder" data-folder-path="'+path+'"'+indent+'>'+selection+
      '<button type="button" class="change-folder" data-change-folder="'+esc(folder.key).replace(/\r/g,'&#13;')+'"'+
      ' aria-expanded="'+expanded+'"'+(filtering?' disabled':'')+'>'+
      '<span class="folder-chevron" aria-hidden="true">'+(expanded?'▾':'▸')+'</span>'+ic('folder')+
      '<span class="truncate">'+esc(folder.name)+'</span><span class="count">'+folder.count.toLocaleString()+'</span></button>'+
      action+'</div>';
  }

  function mountFiles(panel,status,conflicts) {
    const input=panel.querySelector('#changedFileSearch');
    const areaFilter=panel.querySelector('#changedFileArea');
    const statusFilter=panel.querySelector('#changedFileStatus');
    const partialOnly=panel.querySelector('#partiallyStagedOnly');
    const groups=panel.querySelector('[data-file-groups]');
    const recovering=Boolean(conflicts?.size);
    const view=recovering?recoveryFiles:regularFiles;
    const areas=recovering?fileAreas:fileAreas.slice(1);
    const entries=Object.fromEntries(areas.map(area=>{
      const paths=area==='conflicts'?[...conflicts]:status[area];
      const codes=status[area+'Codes'];
      const rows=paths.map((path,index)=>({path,index,searchable:path.toLowerCase(),code:codes?.[index]}));
      return [area,area==='conflicts'?rows:rows.filter(({path})=>!conflicts?.has(path))];
    }));
    const stagedPaths=new Set(entries.staged.map(entry=>entry.path));
    const partialPaths=new Set(entries.unstaged.filter(entry=>stagedPaths.has(entry.path)).map(entry=>entry.path));
    if(partialOnly) {
      partialOnly.closest('label').hidden=!partialPaths.size;
      if(!partialPaths.size) view.partiallyStaged=false;
      partialOnly.checked=view.partiallyStaged;
    }
    const available=areas.filter(area=>entries[area].length);
    for (const area of available) areaFilter.add(new Option(fileAreaLabels[area],area));
    areaFilter.hidden=available.length<2;
    if (areaFilter.hidden||!available.includes(view.area)) view.area='';
    areaFilter.value=view.area;
    if(statusFilter) {
      const codes=new Set((status.stagedCodes||'')+(status.unstagedCodes||''));
      for(const [code,label] of Object.entries(fileStatuses)) {
        if(codes.has(code)||view.code===code) statusFilter.add(new Option(label,code));
      }
      statusFilter.hidden=statusFilter.options.length===1;
      statusFilter.value=view.code;
    }
    const layout=panel.querySelector('[aria-label="File view"]');
    const folderToggle=panel.querySelector('[data-file-folders]');
    const clear=panel.querySelector('#clearFileSelection');
    if(layout) layout.value=view.layout;
    let matchedQuery, matchedCode, matchedPartial, filtering, matching, matchingFiles, trees;
    const treeMode=()=>view.layout==='tree';
    const scopes=()=>view.area?[view.area]:areas;
    function presented(area) {
      if(!treeMode()) return matching[area];
      return treeRows(trees[area].root,0,filtering,[]);
    }
    function matchingPaths(area,folder) {
      return matching[area].filter(row=>!folder||row.path.startsWith(folder+'/')).map(row=>row.path);
    }
    function selectionsOutsideFilter() {
      return Object.entries(files).map(([area,selection])=>[area,[...selection].filter(path=>
        (view.area&&view.area!==area)||(filtering&&!matchingFiles[area].has(path)))]);
    }
    function updateFolderSelection() {
      if (!choosingFiles||!treeMode()) return;
      for (const area of scopes()) {
        const totals=new Map();
        for (const path of files[area]) {
          if (filtering&&!matchingFiles[area].has(path)) continue;
          for (let end=path.indexOf('/');end!==-1;end=path.indexOf('/',end+1)) {
            const folder=path.slice(0,end);
            totals.set(folder,(totals.get(folder)||0)+1);
          }
        }
        for (const control of groups.querySelectorAll('[data-file-area="'+area+'"] [data-select-folder]')) {
          const total=totals.get(control.closest('[data-folder-path]').dataset.folderPath)||0;
          control.checked=total===Number(control.dataset.folderCount);
          control.indeterminate=total>0&&!control.checked;
        }
      }
    }
    function render(reveal) {
      const query=view.query.trim().toLowerCase();
      const code=view.code;
      const partial=Boolean(partialOnly&&view.partiallyStaged);
      if (matching===undefined||query!==matchedQuery||code!==matchedCode||partial!==matchedPartial) {
        filtering=Boolean(query||code||partial);
        matching=filtering?Object.fromEntries(areas.map(area=>[area,entries[area]
          .filter(entry=>(!code||entry.code===code)&&entry.searchable.includes(query)&&(!partial||partialPaths.has(entry.path)))])):entries;
        matchingFiles=filtering?Object.fromEntries(areas.map(area=>[area,new Set(matchingPaths(area))])):null;
        matchedQuery=query;
        matchedCode=code;
        matchedPartial=partial;
        trees=null;
      }
      if(treeMode()&&!trees) trees=Object.fromEntries(areas.map(area=>[area,fileTree(matching[area],area)]));
      if(reveal) locateFile(reveal.area,reveal.path);
      if(folderToggle) {
        const visibleFolders=treeMode()?scopes().flatMap(area=>trees[area].folders):[];
        folderToggle.hidden=!visibleFolders.length||filtering;
        const someCollapsed=visibleFolders.some(folder=>collapsedFolders.has(folder.key));
        const label=someCollapsed?'Expand folders':'Collapse folders';
        folderToggle.innerHTML=ic(someCollapsed?'folderOpen':'folder')+'<span class="sr-only">'+label+'</span>';
        folderToggle.title=label;
        folderToggle.setAttribute('aria-label',label);
        folderToggle.dataset.expand=String(someCollapsed);
      }
      groups.innerHTML=scopes().map(area=>{
        const result=sliceFilePage(presented(area),view.pages[area],filePageSize);
        view.pages[area]=result.page;
        const rows=result.items.map(({path,index,folder,expanded,depth,code})=>{
          const indent=' style="--file-depth:'+Math.min(depth||0,6)+'"';
          if(folder) return folderRow(folder,area,expanded,indent,filtering);
          if (area==='conflicts') return window.branchworkRecovery.fileRow(path);
          const other=partialPaths.has(path)?area==='staged'?'unstaged':'staged':'';
          const button=fileButton(path,index,area,s.active?.area===area&&s.active.file===path,
            undefined,code,other);
          const row=conflicts?button:fileRow(path,area,index,button);
          return treeMode()?'<div class="change-tree-row"'+indent+'>'+row+'</div>':row;
        }).join('');
        const staged=area==='staged';
        const title=area==='conflicts'?'Conflicted files':fileAreaLabels[area];
        const count='<span class="count">'+(filtering?matching[area].length+' of ':'')+entries[area].length+'</span>';
        const expanded=recovering||filtering||!collapsedAreas.has(area);
        const label=ic(staged?'check':'layers')+title+count;
        const heading=recovering||filtering||!entries[area].length?label:
          '<button type="button" class="change-group" data-change-group aria-expanded="'+expanded+'">'+
          '<span class="folder-chevron" aria-hidden="true">'+(expanded?'▾':'▸')+'</span>'+label+'</button>';
        let action='';
        if(choosingFiles&&!recovering&&matching[area].length) {
          const {onPage,rows:targets}=selectionScope(area,result);
          const size=targets.length;
          if(size) action='<button type="button" class="action" data-select-matching'+
            (s.busy?' disabled':'')+' aria-keyshortcuts="Control+A Meta+A" aria-label="Select '+size+' '+(filtering?'matching ':'')+area+
            (size===1?' file':' files')+(onPage?' on this page':'')+'">'+
            (onPage?'Select page':'Select all')+' ('+size+')</button>';
        } else if(!recovering&&!s.operation&&matching[area].length) {
          const batchLabel=(staged?'Unstage ':'Stage ')+(filtering?'matching':'all')+' ('+matching[area].length.toLocaleString()+')';
          action='<button type="button" class="iconbtn sm'+(staged?'':' positive')+'" data-apply-matching'+(s.busy?' disabled':'')+
            ' aria-label="'+esc(batchLabel)+'" title="'+esc(batchLabel)+'">'+ic(staged?'minus':'plus')+
            '<span class="sr-only">'+esc(batchLabel)+'</span></button>';
        }
        const noun=treeMode()?'entries':area==='conflicts'?'conflicted files':'files';
        return '<div data-file-area="'+area+'"><div class="fileshead">'+heading+'<span class="grow"></span>'+action+'</div>'+
          (expanded?filePagerMarkup(result,title+' pages',noun)+
          (rows||'<div class="empty">'+(filtering?'No matching files':'No '+area+' files')+'</div>'):'')+'</div>';
      }).join('');
      updateFolderSelection();
    }
    function resetPages() {
      for(const area of areas) view.pages[area]=0;
    }
    function locateFile(area,path) {
      collapsedAreas.delete(area);
      if(treeMode()) {
        const directories=path.split('/').slice(0,-1);
        let key=area;
        for(const directory of directories) {
          key+='/'+directory;
          collapsedFolders.delete(key);
        }
      }
      view.pages[area]=Math.floor(presented(area).findIndex(entry=>entry.path===path)/filePageSize);
    }
    const syncLayoutButtons=()=>{
      for(const btn of panel.querySelectorAll('[data-file-layout-option]')) {
        btn.setAttribute('aria-pressed',String(btn.dataset.fileLayoutOption===view.layout));
      }
    };
    layout?.addEventListener('change',()=>{
      view.layout=layout.value;
      syncLayoutButtons();
      resetPages();
      render();
      updateFileControls();
      saveCheckoutView();
    });
    for(const btn of panel.querySelectorAll('[data-file-layout-option]')) {
      btn.addEventListener('click',()=>{
        const next=btn.dataset.fileLayoutOption;
        if(layout&&next&&layout.value!==next) {
          layout.value=next;
          layout.dispatchEvent(new Event('change',{bubbles:true}));
        }
      });
    }
    folderToggle?.addEventListener('click',()=>{
      for(const area of scopes()) {
        for(const {key} of trees[area].folders) {
          if(folderToggle.dataset.expand==='true') collapsedFolders.delete(key);
          else collapsedFolders.add(key);
        }
      }
      resetPages();
      render();
      saveCheckoutView();
    });
    clear?.addEventListener('click',()=>{
      for(const selection of Object.values(files)) selection.clear();
      render();
      updateFileControls();
      $('toggleFileSelection').focus();
    });
    panel.querySelector('#deselectOutsideFileFilter')?.addEventListener('click',()=>{
      if(s.busy) return;
      for(const [area,paths] of selectionsOutsideFilter()) {
        for(const path of paths) files[area].delete(path);
      }
      updateFileControls();
      input.focus();
    });
    const navigationRows='button.file, button[data-change-folder]:enabled';
    function selectionScope(area,page) {
      const onPage=matching[area].length>fileSelectionLimit;
      return {onPage, rows:onPage?page.items.filter(row=>!row.folder):matching[area]};
    }
    function selectFilesInArea(group,focusRow) {
      if(s.busy||recovering) return;
      const area=group.dataset.fileArea;
      const page=sliceFilePage(presented(area),view.pages[area],filePageSize);
      const {rows}=selectionScope(area,page);
      if(!rows.length) return;
      const selection=new Set([...files[area],...rows.map(row=>row.path)]);
      if(selection.size>fileSelectionLimit) {
        notify('Choose at most '+fileSelectionLimit+' files per staging area. Clear selection to start again.');
        return;
      }
      files[area]=selection;
      if(!choosingFiles) {
        choosingFiles=true;
        renderChangedFiles();
        const replacement=panel.querySelector('[data-file-area="'+area+'"]');
        replacement?.querySelectorAll(navigationRows)[focusRow]?.focus({preventScroll:true});
        return;
      }
      for(const checkbox of group.querySelectorAll('[data-file-batch]')) {
        checkbox.checked=selection.has(checkbox.value);
      }
      updateFolderSelection();
      updateFileControls();
    }
    function updateFilters() {
      resetPages();
      render();
      updateFileControls();
      saveCheckoutView();
    }
    input.addEventListener('input',()=>{
      view.query=input.value;
      updateFilters();
    });
    statusFilter?.addEventListener('change',()=>{
      view.code=statusFilter.value;
      updateFilters();
    });
    partialOnly?.addEventListener('change',()=>{
      view.partiallyStaged=partialOnly.checked;
      updateFilters();
    });
    input.addEventListener('keydown',event=>{
      if (event.key!=='ArrowDown'||event.altKey||event.ctrlKey||event.metaKey) return;
      event.preventDefault();
      groups.querySelector(navigationRows)?.focus();
    });
    areaFilter.addEventListener('change',()=>{
      view.area=areaFilter.value;
      const current=s.active;
      const sameFile=!recovering&&current&&view.area&&view.area!==current.area
        ?matching[view.area].find(entry=>entry.path===current.file):null;
      if(sameFile) locateFile(view.area,current.file);
      render();
      updateFileControls();
      if(sameFile) {
        const row=groups.querySelector('[data-'+view.area+'="'+sameFile.index+'"]');
        if(row) void openChangedFile(row,view.area,current.file).catch(fail);
      }
      saveCheckoutView();
    });
    groups.addEventListener('click',event=>{
      const area=event.target.closest('[data-file-area]')?.dataset.fileArea;
      if(!area) return;
      const groupSelector='[data-file-area="'+area+'"]';
      const bulkAction=event.target.closest('[data-apply-matching],[data-apply-folder]');
      if(bulkAction) {
        const folder=bulkAction.closest('[data-folder-path]')?.dataset.folderPath;
        const paths=matchingPaths(area,folder);
        void applyFiles(area,paths).catch(fail).finally(()=>{
          if(s.view!=='changes'||document.activeElement!==document.body) return;
          ((!folder&&document.querySelector(groupSelector+' [data-apply-matching]:enabled'))||$('changedFileSearch'))?.focus();
        });
        return;
      }
      const indexAction=event.target.closest('[data-file-index-action]');
      if(indexAction) {
        if(s.busy||s.operation) return;
        const path=status[area][Number(indexAction.dataset.fileIndexAction)];
        const position=[...groups.querySelectorAll(groupSelector+' .file-row')]
          .indexOf(indexAction.parentElement);
        void window.changeWorktreeIndex(path,area,status.tree).catch(fail).finally(()=>{
          if(s.view!=='changes'||document.activeElement!==document.body) return;
          const rows=$(panel.id)?.querySelectorAll(groupSelector+' .file-row .file');
          (rows?.[Math.min(position,rows.length-1)]||$('changedFileSearch'))?.focus();
        });
        return;
      }
      const groupToggle=event.target.closest('[data-change-group]');
      if(groupToggle) {
        if(!collapsedAreas.delete(area)) collapsedAreas.add(area);
        render();
        groups.querySelector(groupSelector+' [data-change-group]')?.focus();
        saveCheckoutView();
        return;
      }
      const folder=event.target.closest('[data-change-folder]');
      if(folder) {
        const key=folder.dataset.changeFolder;
        if(!collapsedFolders.delete(key)) collapsedFolders.add(key);
        render();
        const replacement=[...groups.querySelectorAll(groupSelector+' [data-change-folder]')]
          .find(row=>row.dataset.changeFolder===key);
        (replacement||folderToggle||input).focus();
        saveCheckoutView();
        return;
      }
      const select=event.target.closest('[data-select-matching]');
      if(select) {
        selectFilesInArea(select.closest(groupSelector));
        return;
      }
      const button=event.target.closest('[data-file-step]');
      if(!button) return;
      const step=Number(button.dataset.fileStep);
      view.pages[area]+=step;
      render();
      const group=groups.querySelector('[data-file-area="'+area+'"]');
      (group.querySelector('[data-file-step="'+step+'"]:enabled')||
        group.querySelector('[data-file-step="'+(-step)+'"]:enabled')||input).focus();
      saveCheckoutView();
    });
    groups.addEventListener('change',event=>{
      const field=event.target;
      if (!field.matches('[data-select-folder],[data-file-batch]')) return;
      const area=field.closest('[data-file-area]').dataset.fileArea;
      const folder=field.closest('[data-folder-path]')?.dataset.folderPath;
      const paths=folder?matchingPaths(area,folder):[field.value];
      const selection=new Set(files[area]);
      for (const path of paths) {
        if (field.checked) selection.add(path);
        else selection.delete(path);
      }
      if (selection.size>fileSelectionLimit) {
        if (!folder) field.checked=false;
        notify('Choose at most '+fileSelectionLimit+' files per staging area.');
      } else {
        files[area]=selection;
        if (folder) {
          for (const checkbox of groups.querySelectorAll('[data-file-batch="'+area+'"]')) {
            checkbox.checked=selection.has(checkbox.value);
          }
        }
      }
      updateFolderSelection();
      updateFileControls();
    });
    function moveWithinTree(target, key) {
      const group=target.closest('[data-file-area]');
      const area=group.dataset.fileArea;
      const rows=presented(area);
      const folderKey=target.dataset.changeFolder;
      const current=rows.findIndex(row=>row.folder?row.folder.key===folderKey:row.index===Number(target.dataset[area]));
      if (current<0) return;
      const row=rows[current];
      if (row.folder && row.expanded===(key==='ArrowLeft')) {
        target.click();
        return;
      }
      const next=key==='ArrowRight'
        ? row.folder&&rows[current+1]?.parent===row.folder?current+1:-1
        : rows.findIndex(candidate=>candidate.folder&&candidate.folder===row.parent);
      if (next<0) return;
      const page=Math.floor(next/filePageSize);
      if (page!==view.pages[area]) {
        view.pages[area]=page;
        render();
        saveCheckoutView();
      }
      groups.querySelectorAll('[data-file-area="'+area+'"] :is('+navigationRows+')')[next%filePageSize]?.focus();
    }
    groups.addEventListener('keydown',event=>{
      const isSelectAll=!event.isComposing&&!event.altKey&&!event.shiftKey&&
        (event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='a';
      if(isSelectAll&&!recovering&&event.target.matches(navigationRows+', [data-file-batch], [data-select-folder], [data-select-matching]')) {
        event.preventDefault();
        const group=event.target.closest('[data-file-area]');
        selectFilesInArea(group,[...group.querySelectorAll(navigationRows)].indexOf(event.target));
        return;
      }
      if (!event.target.matches(navigationRows)||event.altKey||event.ctrlKey||event.metaKey) return;
      if (treeMode()&&!filtering&&['ArrowLeft','ArrowRight'].includes(event.key)) {
        event.preventDefault();
        moveWithinTree(event.target,event.key);
        return;
      }
      if (!['ArrowUp','ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const step=event.key==='ArrowDown'?1:-1;
      const group=event.target.closest('[data-file-area]');
      const buttons=[...group.querySelectorAll(navigationRows)];
      const position=buttons.indexOf(event.target)+step;
      if (buttons[position]) {
        buttons[position].focus();
      } else if (group.querySelector('[data-file-step="'+step+'"]:enabled')) {
        const area=group.dataset.fileArea;
        view.pages[area]+=step;
        render();
        const rows=groups.querySelector('[data-file-area="'+area+'"]').querySelectorAll(navigationRows);
        rows[step===1?0:rows.length-1]?.focus();
        saveCheckoutView();
      } else {
        const rows=[...groups.querySelectorAll(navigationRows)];
        const adjacent=rows[rows.indexOf(event.target)+step];
        (adjacent||(step===-1?input:null))?.focus();
      }
    });
    function revealFile(area,path) {
      const entry=entries[area].find(item=>item.path===path);
      if(!entry) return null;
      // A path can have different statuses in the index and working tree.
      // Keep compatible filters when revealing its counterpart.
      if(view.code&&view.code!==entry.code) {
        statusFilter.value=fileStatuses[entry.code]?entry.code:'';
        view.code=statusFilter.value;
      }
      if(!entry.searchable.includes(view.query.trim().toLowerCase())) input.value=view.query='';
      if(view.area) areaFilter.value=view.area=area;
      render({area,path});
      updateFileControls();
      const button=groups.querySelector('[data-'+area+'="'+entry.index+'"]');
      if(!compactWindow.matches) button?.scrollIntoView({block:'nearest'});
      return button;
    }
    function resetFileFilters() {
      input.value=view.query='';
      if(statusFilter) statusFilter.value=view.code='';
      if(partialOnly) partialOnly.checked=view.partiallyStaged=false;
    }
    function reviewPartiallyStaged() {
      if(!partialPaths.size||!partialOnly) return;
      const active=entries.staged.find(entry=>entry.path===s.active?.file&&partialPaths.has(entry.path));
      const entry=active||entries.staged.find(entry=>partialPaths.has(entry.path));
      resetFileFilters();
      areaFilter.value=view.area='';
      partialOnly.checked=view.partiallyStaged=true;
      resetPages();
      return reviewStagedEntry(entry);
    }
    function reviewStaged() {
      const active=s.active?.area==='staged'?entries.staged.find(entry=>entry.path===s.active.file):null;
      const entry=active||entries.staged[0];
      if(!entry) return;
      resetFileFilters();
      areaFilter.value=view.area=areaFilter.hidden?'':'staged';
      return reviewStagedEntry(entry);
    }
    function reviewStagedEntry(entry) {
      render({area:'staged',path:entry.path});
      updateFileControls();
      compactDetail(false);
      const button=groups.querySelector('[data-staged="'+entry.index+'"]');
      button.focus({preventScroll:true});
      button.scrollIntoView({block:'nearest'});
      saveCheckoutView();
      return openChangedFile(button,'staged',entry.path);
    }
    render();
    return {revealFile,reviewStaged,reviewPartiallyStaged,selectionsOutsideFilter};
  }

  async function beginFileToggle() {
    choosingFiles=!choosingFiles;
    if(!choosingFiles) Object.values(files).forEach(selection=>selection.clear());
    renderChangedFiles();
    $('toggleFileSelection')?.focus({preventScroll:true});
  }

  async function applyFiles(area, paths=[...files[area]]) {
    if(!paths.length||s.busy||s.operation) return;
    const stage=area==='unstaged';
    s.busy=true;
    commitState();
    updateFileControls();
    try {
      const {tree,head,currentRef}=s.status;
      await req('index',{op:stage?'stage-batch':'unstage-batch',tree,head,currentRef},paths.join('\0'));
      files[area].clear();
      await refresh();
      notify((stage?'Staged ':'Unstaged ')+paths.length+(paths.length===1?' file':' files'));
    } catch(error) {
      await refresh().catch(fail);
      throw error;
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

  function discardSelected(opener=$('batchDiscard')) {
    const {discardable,skippedUntracked,skippedStaged}=selectedDiscardableFiles();
    if(!discardable.length||s.busy||s.operation) return;
    return window.branchworkDiscard?.review({
      files:discardable,
      skippedUntracked:skippedUntracked.length,
      skippedStaged:skippedStaged.length,
      onApplied(applied) {
        for(const path of applied) files.unstaged.delete(path);
      }
    },opener);
  }

  function deleteSelectedUntracked(opener=$('batchDeleteUntracked')) {
    const {discardable,skippedUntracked,skippedStaged}=selectedDiscardableFiles();
    if(!skippedUntracked.length||s.busy||s.operation) return;
    return window.branchworkDiscard?.reviewDeleteUntracked({
      files:skippedUntracked,
      skippedTracked:discardable.length,
      skippedStaged:skippedStaged.length,
      onApplied(applied) {
        for(const path of applied) files.unstaged.delete(path);
      }
    },opener);
  }

  window.branchworkBatch={commitAttributes,updateCommitControls,beginCommitToggle,selectCommit,selectCommitPage,clearCommitSelection,deselectOffPageCommits,
    reviewSeries,pickBranch,planHistory,fileControls,mountFiles,updateFileControls,beginFileToggle,applyFiles,discardSelected,deleteSelectedUntracked,exportFilePatch,
    fileView,restoreFileView,focusConflictFiles,resetConflictFiles};
})();

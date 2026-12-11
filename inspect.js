(() => {
  function dialog(title) {
    const box=document.createElement('dialog');
    box.className='compare-panel';
    box.setAttribute('aria-label',title);
    box.innerHTML='<header class="diffnav"><strong></strong><span class="grow"></span><button class="iconbtn" aria-label="Close" title="Close (Esc)">'+(window.branchworkIcons?window.branchworkIcons.icon('close'):'×')+'<span class="sr-only">Close</span></button></header><div class="diffbody"></div>';
    box.querySelector('strong').textContent=title;
    box.querySelector('button').onclick=()=>box.close();
    box.onclose=()=>box.remove();
    document.body.append(box);
    box.showModal();
    return box.querySelector('.diffbody');
  }
  function message(body,text) {
    const block=document.createElement('pre');
    block.style.cssText='padding:0 16px;white-space:pre-wrap;overflow-wrap:anywhere';
    block.textContent=text;
    body.replaceChildren(block);
  }

  async function openComparisonCommit(body, results, row, opener) {
    const box=body.closest('dialog');
    const reads=fileListRequests();
    box.addEventListener('close',reads.cancel,{once:true});
    const scroll=body.scrollTop;
    const details=document.createElement('section');
    details.className='divergence-commit';
    details.innerHTML='<header class="diffnav"><button type="button" class="action" data-back>'+(window.branchworkIcons?window.branchworkIcons.icon('left'):'←')+'<span>Back</span><span class="sr-only"> to comparison</span></button>'+
      '<strong class="truncate"></strong><label class="commit-parent" hidden>Compare with parent <select></select></label>'+
      '<span class="grow"></span><button type="button" class="action" data-log>Open in Log</button></header>'+
      '<div class="divergence-files"></div>';
    details.querySelector('strong').textContent=row.id.slice(0,12)+' · '+row.subject;
    const back=details.querySelector('[data-back]');
    const parentLabel=details.querySelector('label');
    const parent=parentLabel.querySelector('select');
    let files=details.querySelector('.divergence-files');
    message(files,'Loading changed files…');
    function returnToComparison(event) {
      event?.preventDefault();
      reads.cancel();
      box.removeEventListener('close',reads.cancel);
      box.removeEventListener('cancel',returnToComparison);
      box.removeEventListener('keydown',handleDetailsEscape);
      details.remove();
      results.hidden=false;
      body.scrollTop=scroll;
      opener.focus({preventScroll:true});
    }
    function handleDetailsEscape(event) {
      if (event.key==='Escape'&&!event.defaultPrevented&&!event.isComposing) {
        returnToComparison(event);
      }
    }
    back.onclick=returnToComparison;
    box.addEventListener('cancel',returnToComparison);
    box.addEventListener('keydown',handleDetailsEscape);
    details.querySelector('[data-log]').onclick=()=>{
      box.close();
      window.openHistoryContext({id:row.id}).catch(fail);
    };
    results.hidden=true;
    body.append(details);
    back.focus();
    try {
      const {parents,subjects}=await req('files',{id:row.id,mode:'parents',details:1});
      if(!box.open||!details.isConnected)return;
      if(parents.length>1){
        parentLabel.hidden=false;
        for(const [index,id] of parents.entries()){
          const subject=subjects[id]?' · '+subjects[id]:'';
          parent.add(new Option((index+1)+' · '+id.slice(0,10)+subject,id));
        }
      }
      function loadFiles() {
        reads.cancel();
        const next=files.cloneNode();
        files.replaceWith(next);
        files=next;
        const params={id:row.id,...(parent.value?{parent:parent.value}:{})};
        return reviewPatchFiles(files,{
          endpoint:'diff',params,
          listFiles:({id,parent},page,query)=>readCommitFilePage(reads,id,parent,page,query),
          cancelFiles:reads.cancel,
          patchParams:(_result,file)=>({file:file.path,...(file.oldPath&&{oldPath:file.oldPath})}),
          empty:'This commit has no changed files against the selected parent.'
        });
      }
      parent.onchange=loadFiles;
      await loadFiles();
    } catch(error) {
      if(details.isConnected) message(files,error.message);
    }
  }

  async function reviewHistory(body,target,op,preferredSide) {
    const summary=await req('inspect',{op,mode:'summary',...(op==='unique'?{ref:target.ref}:{})});
    if(!body.isConnected)return;
    body.replaceChildren();
    const results=document.createElement('section');
    const controls=document.createElement('div');
    controls.className='inline';
    controls.style.cssText='flex-wrap:wrap;padding:12px 16px';
    const list=document.createElement('div');
    const status=document.createElement('p');
    status.className='sub';
    status.style.padding='0 16px';
    status.setAttribute('role','status');
    function button(label,fn){
      const control=document.createElement('button');
      control.type='button';control.className='action';control.textContent=label;control.onclick=fn;
      controls.append(control);
      return control;
    }
    const labels={left:summary.fromLabel,right:op==='tracking'?summary.toLabel:target.label};
    const counts={left:summary.leftCount,right:summary.rightCount};
    const size=summary.pageSize;
    const pages=direction=>Math.ceil(counts[direction]/size);
    const showTarget=counts.right&&(op==='unique'||!counts.left);
    let side=preferredSide||(showTarget?'right':'left'), offset=0, next=null, active=0;
    const positions={left:0,right:0};
    const visited=new Map();
    const choices=Object.fromEntries(['left','right'].map(direction=>[direction,button(
      `Only on ${labels[direction]} (${counts[direction].toLocaleString()})`,()=>load(direction,positions[direction])
    )]));
    const previous=button('Previous',()=>load(side,Math.max(0,offset-size)));
    const more=button('Next',()=>load(side,next));
    const oldest=button('Oldest commits',()=>load(side,(pages(side)-1)*size));
    const jump=document.createElement('form');
    jump.className='inline';
    jump.innerHTML='<label>Page <input type="number" aria-label="Comparison page" min="1" step="1" required style="width:6em"></label>'+
      '<button type="submit" class="action">Go</button>';
    const pageNumber=jump.querySelector('input');
    jump.onsubmit=event=>{
      event.preventDefault();
      load(side,(pageNumber.valueAsNumber-1)*size);
    };
    controls.append(jump);
    results.append(controls,status,list);
    body.append(results);
    list.addEventListener('keydown',event=>{
      const row=event.target.closest('button.file');
      if(!row||event.altKey||event.ctrlKey||event.metaKey)return;
      const nextRow={ArrowDown:row.nextElementSibling,ArrowUp:row.previousElementSibling,
        Home:list.firstElementChild,End:list.lastElementChild}[event.key];
      if(nextRow){
        event.preventDefault();
        nextRow.focus();
      }
    });
    async function load(direction,start){
      const token=++active;
      side=direction;offset=start;next=null;
      for(const [key,control] of Object.entries(choices)){
        control.setAttribute('aria-pressed',String(key===side));
        control.style.backgroundColor=key===side?'var(--selection)':'';
      }
      previous.disabled=more.disabled=oldest.disabled=true;
      jump.hidden=pages(side)<2;
      pageNumber.max=pages(side);
      pageNumber.value=offset/size+1;
      jump.querySelector('button').disabled=true;
      list.textContent='';
      if(!counts[side]){
        status.textContent='No unique commits.';
        return;
      }
      status.textContent='Loading commits…';
      try {
        const key=direction+':'+start;
        const page=visited.get(key)||await req('inspect',{op,mode:'commits',ref:summary.to,from:summary.from,side:direction,offset:start});
        if(token!==active||!body.isConnected)return;
        // Keep a few pinned pages per dialog without retaining unusually large subjects.
        if(page.rows.reduce((length,row)=>length+row.id.length+row.subject.length,0)<=128*1024) {
          visited.delete(key);
          visited.set(key,page);
          if(visited.size>8) visited.delete(visited.keys().next().value);
        }
        positions[direction]=start;
        list.replaceChildren(...page.rows.map(row=>{
          const button=document.createElement('button');
          button.type='button';button.className='file';
          button.textContent=row.id.slice(0,12)+'  '+row.subject;
          button.onclick=()=>openComparisonCommit(body,results,row,button).catch(fail);
          return button;
        }));
        const first=(offset+1).toLocaleString();
        const range=page.rows.length===1?first:`${first}–${(offset+page.rows.length).toLocaleString()}`;
        status.textContent=`Page ${(offset/size+1).toLocaleString()} of ${pages(side).toLocaleString()} · ${range} of ${counts[side].toLocaleString()} commits`;
        next=page.nextOffset;
        body.scrollTop=0;
      } catch(e){
        if(token!==active||!body.isConnected)return;
        status.textContent=e.message;
      }
      previous.disabled=offset===0;
      more.disabled=next===null;
      oldest.disabled=offset/size+1>=pages(side);
      jump.querySelector('button').disabled=false;
    }
    await load(side,0);
  }
  async function browseRevision(body,target,initialPath){
    const box=body.closest('dialog');
    const toolbar=document.createElement('div');
    toolbar.className='revision-toolbar';
    const crumbs=document.createElement('nav');
    crumbs.setAttribute('aria-label','Repository path');
    const searchControls=document.createElement('div');
    searchControls.className='inline revision-search';
    const searchLabel=document.createElement('label');
    const search=document.createElement('input');
    search.type='search';
    search.className='branch-search';
    search.placeholder='Name or path';
    searchLabel.append('Find files and folders',search);
    const status=document.createElement('p');
    status.className='sub revision-status';
    status.setAttribute('role','status');
    const list=document.createElement('div');
    list.className='revision-results';
    const pagination=document.createElement('div');
    pagination.className='inline revision-pagination';
    const preview=document.createElement('section');
    preview.hidden=true;

    let revision=target.ref, scope='', query='', timer, version=0, browsing=true;
    let cursors=[null], page=0, next=null;
    const parentOf=path=>path.split('/').slice(0,-1).join('/');
    const focus=element=>element?.focus({preventScroll:true});
    const active=token=>token===version&&box.open;
    function button(container,label,action,className='action'){
      const element=document.createElement('button');
      element.type='button';
      element.className=className;
      element.textContent=label;
      element.onclick=action;
      container.append(element);
      return element;
    }
    const clear=button(searchControls,'Clear search',()=>{
      search.value='';
      focus(search);
      void navigate(scope);
    });
    searchControls.prepend(searchLabel);
    const previous=button(pagination,'Previous page',()=>load(page-1,true));
    const more=button(pagination,'Next page',()=>{
      cursors[page+1]=next;
      return load(page+1,true);
    });
    const retry=button(pagination,'Retry',()=>load(page,true));
    toolbar.append(crumbs,searchControls);
    body.replaceChildren(toolbar,status,list,pagination,preview);

    function breadcrumbs(path){
      crumbs.replaceChildren();
      if(path) button(crumbs,'↑ Up',()=>navigate(parentOf(path))).title='Parent folder';
      let prefix='';
      const locations=path?['Repository root',...path.split('/')]:['Repository root'];
      for(const [index,name] of locations.entries()){
        if(index) prefix+=(prefix?'/':'')+name;
        const destination=prefix;
        if(index===locations.length-1){
          const current=document.createElement('span');
          current.setAttribute('aria-current','location');
          current.textContent=name;
          crumbs.append(current);
        } else {
          button(crumbs,name,()=>navigate(destination));
        }
        if(index<locations.length-1) crumbs.append(' / ');
      }
    }
    function showBrowser(){
      browsing=true;
      body.scrollTop=0;
      searchControls.hidden=status.hidden=list.hidden=pagination.hidden=false;
      preview.hidden=true;
      preview.replaceChildren();
      breadcrumbs(scope);
      searchLabel.title=scope? 'Search recursively within '+scope : 'Search recursively from the repository root';
      search.placeholder=scope?'Search this folder and its subfolders':'Search the entire repository';
    }
    function showLoading(text){
      status.textContent=text;
      status.setAttribute('aria-busy','true');
      list.replaceChildren();
      previous.disabled=more.disabled=true;
      retry.hidden=true;
    }
    function resetPages(){
      cursors=[null];
      page=0;
      next=null;
    }
    async function navigate(path){
      clearTimeout(timer);
      scope=path;
      query=search.value='';
      clear.disabled=true;
      resetPages();
      showBrowser();
      focus(search);
      await load(0);
    }
    async function load(index,moveFocus=false){
      const token=++version;
      page=index;
      const cursor=cursors[page];
      showLoading(query?'Searching…':'Loading folder…');
      try {
        const data=await req('inspect',{op:'tree',mode:'page',ref:revision,path:scope,q:query,...(cursor?{cursor}:{})});
        if(!active(token))return;
        revision=data.revision;
        next=data.nextCursor;
        for(const entry of data.entries){
          const label=query?entry.path:entry.path.split('/').at(-1);
          const suffix=entry.kind==='tree'?'/':entry.kind==='commit'?' (submodule)':'';
          const row=button(list,label+suffix,()=>{
            if(entry.kind==='commit') {
              status.textContent='Submodule contents belong to another repository.';
            } else if(entry.kind==='tree') {
              void navigate(entry.path);
            } else {
              void openFile(entry.path,row);
            }
          },'file');
          Object.assign(row.dataset,{treePath:entry.path,treeKind:entry.kind,treeRevision:revision});
        }
        const count=data.entries.length;
        status.textContent=count
          ? `Page ${page+1} · ${count} ${query?(count===1?'match':'matches'):(count===1?'entry':'entries')}`
          : query?'No matching files or folders.':'This folder is empty.';
        if(moveFocus) {
          body.scrollTop=0;
          focus(list.firstElementChild||search);
        }
        more.disabled=!next;
      } catch(e){
        if(!active(token))return;
        status.textContent=e.message;
        retry.hidden=false;
        if(moveFocus)focus(retry);
      } finally {
        if(active(token)){
          status.removeAttribute('aria-busy');
          previous.disabled=page===0;
        }
      }
    }
    async function openFile(path,fromRow){
      clearTimeout(timer);
      const token=++version;
      browsing=false;
      body.scrollTop=0;
      breadcrumbs(path);
      searchControls.hidden=status.hidden=list.hidden=pagination.hidden=true;
      preview.hidden=false;
      preview.replaceChildren();
      const back=button(preview,fromRow?'Back to results':'Browse containing folder',()=>{
        if(!fromRow)return navigate(parentOf(path));
        version++;
        showBrowser();
        fromRow.focus();
      });
      const history=button(preview,'Show file history through this revision',()=>
        window.openRevisionPathHistory(path,revision,box).catch(fail));
      history.disabled=true;
      const heading=document.createElement('h3');
      heading.textContent=path;
      const contents=document.createElement('div');
      preview.append(heading,contents);
      message(contents,'Loading file…');
      focus(back);
      try {
        if(!fromRow){
          const {oid}=await req('action',{op:'resolve',ref:revision});
          if(!active(token))return;
          revision=oid;
        }
        Object.assign(heading.dataset,{treePath:path,treeKind:'blob',treeRevision:revision});
        heading.tabIndex=0;
        history.disabled=false;
        const text=await req('inspect',{op:'blob',ref:revision,path});
        if(active(token))message(contents,text);
      } catch(e){
        if(active(token))message(contents,'File unavailable at this revision. '+e.message);
      }
    }
    search.oninput=()=>{
      clear.disabled=!search.value;
      const value=search.value.trim();
      if(value===query)return;
      query=value;
      clearTimeout(timer);
      version++;
      resetPages();
      showLoading(query?'Searching…':'Loading folder…');
      timer=setTimeout(()=>{if(browsing&&box.open)void load(0);},query?180:0);
    };
    function pageKey(event){
      const control=event.key==='PageUp'?previous:event.key==='PageDown'?more:null;
      if(!control||control.disabled)return false;
      event.preventDefault();
      control.click();
      return true;
    }
    search.onkeydown=event=>{
      if(pageKey(event))return;
      if(event.key==='ArrowDown'&&list.firstElementChild){
        event.preventDefault();
        focus(list.firstElementChild);
      }
    };
    list.onkeydown=event=>{
      if(pageKey(event))return;
      const row=event.target.closest('button[data-tree-path]');
      if(!row)return;
      const destination={
        ArrowDown:row.nextElementSibling,ArrowUp:row.previousElementSibling||search,
        Home:list.firstElementChild,End:list.lastElementChild
      }[event.key];
      if(destination){
        event.preventDefault();
        destination.focus();
      }
    };
    if(initialPath)await openFile(initialPath);
    else await navigate('');
  }
  async function inspect(target,op,initialPath=''){
    if(op==='containing') return window.openBranchPicker({
      title:'Branches containing commit',
      context:target.subject||target.label,
      source:async()=>(await req('action',{op:'branch-members',ref:target.ref})).branches,
      onChoose:async branch=>{
        await window.openHistoryContext({branch:branch.name});
        $('branchActions')?.focus({preventScroll:true});
      }
    });
    const titles={working:'Diff with working tree',unique:'Compare branch history',tracking:'Review tracking branch',tree:'Repository at revision'};
    const label=op==='tracking'?'':target.label;
    const subject=['tree','working'].includes(op)&&target.subject?target.subject+' · ':'';
    const body=dialog(titles[op]+(label?' · '+subject+label:''));
    message(body,'Loading…');
    if(op==='unique'||op==='tracking'){
      try {await reviewHistory(body,target,op,initialPath?.side);} catch(e){message(body,e.message);}
      return;
    }
    if(op==='tree') return browseRevision(body,target,initialPath);
    if(op==='working')return reviewPatchFiles(body,{
      endpoint:'inspect',params:{op,ref:target.ref},
      patchParams:({revision},file)=>({ref:revision,file:file.path}),
      refreshable:true,
      empty:'No tracked differences.'
    });
  }
  async function exportPatch(target){
    if (desktop.native) {
      const {oid}=await req('action',{op:'resolve',ref:target.ref});
      if (await desktop.savePatchSeries(oid)) notify('Saved patch.');
      return;
    }
    const res=await window.branchworkTransport.fetch(url('inspect',{op:'patch',ref:target.ref}));
    if(!res.ok)throw Error(await res.text());
    const link=document.createElement('a');
    link.href=URL.createObjectURL(await res.blob());link.download=target.label+'.patch';
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }
  async function inspectLines({ref,path,start,end},kind){
    const blame=kind==='blame';
    const body=dialog(blame?'Blame':'Line history');
    const context=document.createElement('p');
    context.className='sub';
    context.style.cssText='padding:0 16px;white-space:pre-wrap;overflow-wrap:anywhere';
    const range=start===end?`line ${start}`:`lines ${start}–${end}`;
    context.textContent=`${path} · ${range} · ${ref.slice(0,12)}`;
    context.title=ref;
    const list=document.createElement('section');
    body.append(context,list);
    message(list,'Loading…');
    try {
      const result=await req('inspect',{op:kind,ref,path,start,end});
      if(!body.isConnected)return;
      if(!result.rows.length){message(list,'No commits found for this line range.');return;}
      const entries=document.createDocumentFragment();
      for(const row of result.rows){
        const entry=document.createElement('article');
        entry.style.cssText='padding:8px 16px;border-top:1px solid var(--line);overflow-wrap:anywhere';
        const info=document.createElement('div');
        info.className='sub';
        info.title=row.id;
        info.textContent=[blame?`Line ${row.line}`:'',row.id.slice(0,12),row.author,row.subject].filter(Boolean).join(' · ');
        entry.append(info);
        const open=document.createElement('button');
        open.type='button';
        open.className='action';
        open.textContent='Show commit in history';
        open.onclick=()=>{
          body.closest('dialog').close();
          window.openHistoryContext({id:row.id,branch:s.branch}).catch(fail);
        };
        entry.append(open);
        if(blame){
          const text=document.createElement('pre');
          text.style.cssText='margin:4px 0;white-space:pre-wrap;tab-size:4';
          text.textContent=row.text||' ';
          entry.append(text);
        }
        entries.append(entry);
      }
      list.replaceChildren(entries);
      if(result.truncated){
        const limit=document.createElement('div');
        limit.className='empty';
        limit.textContent='Showing the 50 most recent commits for this range.';
        list.append(limit);
      }
    } catch(e){message(list,e.message);}
  }
  window.branchworkInspection={inspect,exportPatch,inspectLines};
  window.addInspectionActions=(target,action)=>{
    action('Show repository at revision',()=>inspect(target,'tree'));
    action('Create patch…',()=>exportPatch(target));
    if(target.author){
      action('Show branches containing commit',()=>inspect(target,'containing'));
      action('Find tags at this commit',()=>window.showTagsAtCommit(target.ref));
      const row=s.list.find(row=>row.id===target.ref);
      const children=s.list.filter(item=>item.parents.includes(target.ref));
      const jump=async id=>{
        const existing=s.list.some(item=>item.id===id);
        if (existing) await select(id);
        else await window.openHistoryContext({id,branch:s.branch});
        const button=document.querySelector('.row.sel');
        button?.focus();button?.scrollIntoView({block:'nearest'});
      };
      const parents=target.ref===s.id&&commitParents.length?commitParents:row?.parents||[];
      for (const parent of parents) action('Go to parent · '+parent.slice(0,8),()=>jump(parent));
      for (const child of children) action('Go to child · '+child.id.slice(0,8),()=>jump(child.id));
    }
  };
})();

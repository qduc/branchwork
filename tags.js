(() => {
  const section=document.createElement('section');
  section.setAttribute('aria-label','Tags');
  section.innerHTML='<hr class="rule"><button type="button" class="branch" aria-expanded="false" aria-controls="tagList">'+
    ic('right')+'<strong>Tags</strong><span class="count"></span></button><div id="tagList" hidden>'+
    '<button type="button" class="action" data-clear-tag-commit hidden>Show all tags</button>'+
    '<input type="search" class="branch-search" aria-label="Find tags" placeholder="Find tags…" autocomplete="off">'+
    '<select class="branch-search" aria-label="Tag order"><option value="recent">Recently created</option>'+
    '<option value="version">Version, newest first</option><option value="name">Tag name</option></select>'+
    '<button type="button" class="action tag-exact" data-exact-tag hidden></button>'+
    '<p class="sub tag-page-status" data-tag-status role="status"></p><div data-tags></div>'+
    '<nav class="branch-pages" aria-label="Tag pages" hidden><div class="iconbtn-group"><button type="button" class="iconbtn" data-tag-step="-1" aria-label="Previous tags" title="Previous tags">'+ic('left')+'<span class="sr-only">Previous</span></button>'+
    '<button type="button" class="iconbtn" data-tag-step="1" aria-label="Next tags" title="Next tags">'+ic('right')+'<span class="sr-only">Next</span></button></div></nav></div>';
  ($('branchPages')||$('branches')).after(section);

  const toggle=section.querySelector('button'), list=section.querySelector('#tagList');
  const count=toggle.querySelector('.count'), search=list.querySelector('input');
  const order=list.querySelector('select'), rows=list.querySelector('[data-tags]');
  const status=list.querySelector('[data-tag-status]'), pager=list.querySelector('nav');
  const exactButton=list.querySelector('[data-exact-tag]');
  const clearCommit=list.querySelector('[data-clear-tag-commit]');
  const previous=pager.querySelector('[data-tag-step="-1"]'), next=pager.querySelector('[data-tag-step="1"]');
  const tagIcon='<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h7l7 7-7 7-7-7z M6 6h1"/></svg>';
  const size=50;
  const viewKey='branchwork.tags.view.'+(desktop.checkoutId||location.pathname);
  const saved=desktop.read(viewKey,{})||{};
  const positions=new Map(Array.isArray(saved.positions)?saved.positions:[]);
  let tags=new Map(), version='', at=typeof saved.at==='string'?saved.at:'', offset=0, matches=0;
  let exactTag=null, generation=0, countGeneration=0, searchTimer;
  search.value=typeof saved.query==='string'?saved.query:'';
  if(['recent','version','name'].includes(saved.sort)) order.value=saved.sort;

  function tagParameters() {
    return {mode:'page',q:search.value.trim(),sort:order.value,...(at?{at}:{})};
  }
  function tagScopeKey() {
    return JSON.stringify(tagParameters());
  }
  function remember() {
    desktop.write(viewKey,{
      open:!list.hidden, query:search.value, sort:order.value, at, positions:[...positions]
    });
  }

  function render(data) {
    if(!at) count.textContent=data.total.toLocaleString();
    version=data.version;
    offset=data.offset;
    matches=data.matches;
    tags=new Map(data.items.map(tag=>[tag.name,tag]));
    const key=tagScopeKey();
    positions.delete(key);
    positions.set(key,{version,offset});
    if(positions.size>12) positions.delete(positions.keys().next().value);
    remember();
    exactTag=data.exact;
    exactButton.hidden=!exactTag?.id||data.items[0]?.name===exactTag.name;
    if(!exactButton.hidden) exactButton.textContent='Open exact tag: '+exactTag.name;
    rows.replaceChildren(...data.items.map(tag=>{
      const button=document.createElement('button');
      button.type='button';
      button.className='branch child';
      button.dataset.tag=tag.name;
      button.title=tag.name+' · '+(tag.id?tag.id.slice(0,12):'No commit');
      button.innerHTML=tagIcon+'<span class="truncate"></span>';
      button.querySelector('span').textContent=tag.name;
      return button;
    }));
    const countText=matches?`${(offset+1).toLocaleString()}–${Math.min(offset+size,matches).toLocaleString()} of ${matches.toLocaleString()}`:
      search.value.trim()?'No matching tags':'No tags';
    status.textContent=countText+(at?' at '+at.slice(0,10):'');
    pager.hidden=matches<=size;
    previous.disabled=offset===0;
    next.disabled=offset+size>=matches;
  }

  async function loadPage(start=offset, focus='', moved=false) {
    clearTimeout(searchTimer);
    if(list.hidden) return;
    const token=++generation;
    const parameters={...tagParameters(),offset:start,...(version?{version}:{})};
    previous.disabled=next.disabled=true;
    rows.setAttribute('aria-busy','true');
    status.textContent='Loading tags…';
    try {
      const data=await req('tags',parameters);
      if(token!==generation||list.hidden) return;
      if(data.changed){
        version='';
        await loadPage(0,focus,true);
        return;
      }
      render(data);
      if(moved) status.textContent='Tags changed. '+status.textContent;
      if(focus==='first'||focus==='last'){
        const row=focus==='first'?rows.firstElementChild:rows.lastElementChild;
        (row||search).focus();
      } else if(focus==='previous'||focus==='next'){
        ((focus==='previous'&&!previous.disabled?previous:!next.disabled?next:!previous.disabled?previous:null)||search).focus();
      }
    } catch(error) {
      if(token===generation&&!list.hidden) status.textContent=error.message;
    } finally {
      if(token===generation) rows.removeAttribute('aria-busy');
    }
  }

  function newScope(defer=false) {
    ++generation;
    clearTimeout(searchTimer);
    tags.clear();
    rows.replaceChildren();
    exactTag=null;
    exactButton.hidden=true;
    const position=positions.get(tagScopeKey());
    version=position?.version||'';
    offset=position?.offset||0;
    matches=0;
    pager.hidden=true;
    if(defer) {
      status.textContent='Searching tags…';
      searchTimer=setTimeout(()=>loadPage(),180);
    } else loadPage();
  }

  function setOpen(open) {
    list.hidden=!open;
    toggle.setAttribute('aria-expanded',String(open));
    toggle.querySelector('svg').style.transform=open?'rotate(90deg)':'';
    if(!open) {
      ++generation;
      clearTimeout(searchTimer);
    }
    remember();
  }

  const showCommit=tag=>tag.id?window.openHistoryContext({id:tag.id}):notify('This tag does not point to a commit.');
  toggle.onclick=()=>{
    setOpen(list.hidden);
    if(!list.hidden) loadPage();
  };
  search.oninput=()=>newScope(true);
  order.onchange=()=>newScope();
  exactButton.onclick=()=>Promise.resolve(showCommit(exactTag)).catch(fail);
  previous.onclick=()=>loadPage(offset-size,'previous');
  next.onclick=()=>loadPage(offset+size,'next');
  clearCommit.onclick=()=>{
    at='';
    search.value='';
    clearCommit.hidden=true;
    newScope();
    search.focus();
  };
  rows.onclick=event=>{
    const tag=tags.get(event.target.closest('[data-tag]')?.dataset.tag);
    if(tag) Promise.resolve().then(()=>showCommit(tag)).catch(fail);
  };
  rows.onkeydown=event=>{
    if(!['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const down=event.key==='ArrowDown';
    const row=down?event.target.nextElementSibling:event.target.previousElementSibling;
    if(row) row.focus();
    else if(down&&!next.disabled) loadPage(offset+size,'first');
    else if(!down&&!previous.disabled) loadPage(offset-size,'last');
    else if(!down) search.focus();
  };
  search.onkeydown=async event=>{
    if(event.key==='ArrowDown') {
      event.preventDefault();
      rows.firstElementChild?.focus();
    } else if(event.key==='Enter'&&search.value.trim()) {
      event.preventDefault();
      const parameters=tagParameters();
      const visible=exactTag||tags.get(parameters.q)||(matches===1?[...tags.values()][0]:null);
      try {
        if(visible) await showCommit(visible);
        else {
          const token=generation;
          const exact=await req('tags',{...parameters,sort:'name',match:'exact'});
          if(token!==generation||list.hidden) return;
          const tag=exact.items.find(item=>item.name===parameters.q)||(exact.matches===1?exact.items[0]:null);
          if(tag) await showCommit(tag);
        }
      } catch(error){ fail(error); }
    }
  };

  window.showTagsAtCommit=id=>{
    at=id;
    search.value='';
    clearCommit.hidden=false;
    setOpen(true);
    newScope();
    section.scrollIntoView({block:'nearest'});
    search.focus();
  };

  window.refreshTags=async()=>{
    const token=++countGeneration;
    const opened=!list.hidden;
    if(opened) loadPage();
    if(opened&&!at) return;
    const data=await req('tags',{mode:'count'});
    if(token===countGeneration) count.textContent=data.total.toLocaleString();
  };

  window.getTagObjectMenu=element=>{
    const button=element?.closest('[data-tag]');
    const badge=element?.closest('.row .chip');
    const badgeName=badge?.textContent.startsWith('tag: ')?badge.textContent.slice(5):'';
    const tag=button?tags.get(button.dataset.tag):badgeName?{name:badgeName,id:badge.closest('.row')?.dataset.id}:null;
    if(!tag) return null;
    const copy=['Copy tag name',()=>window.branchworkRevisionActions.copy(tag.name)];
    if(!tag.id) return {label:tag.name,items:[copy]};
    const target={ref:tag.id,kind:'commit',label:tag.name};
    const revisions=window.branchworkRevisionActions;
    return {
      label:tag.name,
      items:[
        ['Show commit details',()=>showCommit(tag)],
        ...revisions.comparisonItems(target),
        ...revisions.commitApplicationItems(target),
        ['Create patch…',()=>window.branchworkInspection.exportPatch(target)],
        ['Create branch here…',()=>revisions.branchForm(target)],
        copy,
        ['Show repository at revision',()=>window.branchworkInspection.inspect(target,'tree')],
        ['Compare files with working tree',()=>window.branchworkInspection.inspect(target,'working')],
      ],
    };
  };

  window.addEventListener('DOMContentLoaded',()=>{
    if(!countGeneration) window.refreshTags().catch(fail);
  },{once:true});
  if(saved.open){
    clearCommit.hidden=!at;
    setOpen(true);
    const position=positions.get(tagScopeKey());
    version=position?.version||'';
    offset=position?.offset||0;
  }
})();

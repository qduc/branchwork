(() => {
  function dialog(title) {
    const box=document.createElement('dialog');
    box.className='compare-panel';
    box.setAttribute('aria-label',title);
    box.innerHTML='<header class="diffnav"><strong></strong><span class="grow"></span><button class="action">Close <kbd>Esc</kbd></button></header><div class="diffbody"></div>';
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
  async function inspect(target,op,initialPath=''){
    const titles={working:'Diff with working tree',containing:'Branches containing commit',unique:'Compare branch history',tree:'Repository at revision'};
    const body=dialog(titles[op]+' · '+target.label);
    message(body,'Loading…');
    const read=(op,path='')=>req('inspect',{ref:target.ref,op,path});
    let sequence=0;
    async function browse(path,kind='tree'){
      const token=++sequence;
      try {
        const data=await read(kind,path);
        if(token!==sequence)return;
        const parent=path.split('/').slice(0,-1).join('/');
        body.replaceChildren();
        function button(label,fn){
          const b=document.createElement('button');
          b.className='file';b.textContent=label;b.onclick=fn;body.append(b);
        }
        if(path)button('↑  '+(parent||'Repository root'),()=>browse(parent));
        const title=document.createElement('h3');
        title.textContent=path||'Repository root';title.style.padding='0 16px';body.append(title);
        if(kind==='blob'){const content=document.createElement('section');body.append(content);message(content,data);return;}
        for(const entry of data){
          const next=path?path+'/'+entry.name:entry.name;
          button(entry.name+(entry.kind==='tree'?'/':entry.kind==='commit'?' (submodule)':''),()=>entry.kind==='commit'?notify('Submodule contents belong to another repository.'):browse(next,entry.kind));
        }
      } catch(e){
        if(token!==sequence)return;
        message(body,kind==='blob'?'File unavailable at this revision. '+e.message:e.message);
        const back=document.createElement('button');back.className='action';back.textContent='Browse repository root';
        back.onclick=()=>browse('');body.append(back);
      }
    }
    if(op==='tree'){await browse(initialPath,initialPath?'blob':'tree');return;}
    try {
      const data=await read(op);
      if(op==='working') {
        const parts=data.split(/^(?=diff --git )/m).filter(Boolean);
        body.innerHTML=parts.length?parts.map(part=>'<details open><summary>'+esc(part.split('\n')[0])+'</summary>'+renderPatch(part)+'</details>').join(''):'<div class="empty">No tracked differences.</div>';
      } else if(op==='unique') {
        const commits=data.split('\n').filter(Boolean);
        message(body,['Only on the current branch',...commits.filter(v=>v[0]==='<').map(v=>v.slice(2)),'','Only on '+target.label,...commits.filter(v=>v[0]==='>').map(v=>v.slice(2))].join('\n'));
      } else message(body,data.join('\n')||'No branches contain this commit.');
    } catch(e){message(body,e.message);}
  }
  async function exportPatch(target){
    const res=await fetch(url('inspect',{op:'patch',ref:target.ref}));
    if(!res.ok)throw Error(await res.text());
    const link=document.createElement('a');
    link.href=URL.createObjectURL(await res.blob());link.download=target.label+'.patch';
    link.click();setTimeout(()=>URL.revokeObjectURL(link.href),10000);
  }
  window.branchworkInspection={inspect,exportPatch};
  window.addInspectionActions=(target,action)=>{
    action('Show diff with working tree',()=>inspect(target,'working'));
    action('Show repository at revision',()=>inspect(target,'tree'));
    if(target.author){
      action('Show branches containing commit',()=>inspect(target,'containing'));
      action('Create patch…',()=>exportPatch(target));
      const row=s.list.find(row=>row.id===target.ref);
      const parents=s.list.filter(item=>row?.parents.includes(item.id));
      const children=s.list.filter(item=>item.parents.includes(target.ref));
      const jump=async row=>{
        await select(row.id);
        const button=document.querySelector('.row.sel');
        button?.focus();button?.scrollIntoView({block:'nearest'});
      };
      for(const [relationship,items] of [['parent',parents],['child',children]]){
        for(const item of items)action('Go to '+relationship+' · '+item.id.slice(0,8),()=>jump(item));
      }
    }
  };
})();

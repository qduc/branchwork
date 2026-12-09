(() => {
  async function copy(value) {
    try { await navigator.clipboard.writeText(value); }
    catch {
      const field=document.createElement('textarea');
      field.value=value;document.body.append(field);field.select();
      const ok=document.execCommand('copy');field.remove();
      if(!ok)throw Error('Clipboard unavailable.');
    }
    notify('Copied to clipboard');
  }
  window.openHistoryContext=async ({id='',branch='',author='',path=''}={})=>{
    if(s.diff!==-1)closeDiff();
    historyFilters.reset();historyFilters.elements.until.setCustomValidity('');
    historyFilters.elements.author.value=author;historyFilters.elements.path.value=path;
    filters=Object.fromEntries(Object.entries({author,path}).filter(([,v])=>v));
    s.view='history';s.branch=branch;s.cacheScroll=0;
    $('query').value='';
    if(id)s.id=id;
    await refresh();
    if(id && !s.rows.some(row=>row.id===id)){
      s.branch=id;s.id=id;await refresh();
    }
    if(id)document.querySelector('.row.sel')?.scrollIntoView({block:'nearest'});
  };
  window.getExtraObjectMenu=element=>{
    const tag=window.getTagObjectMenu?.(element);
    if(tag)return tag;
    const stash=window.getStashObjectMenu?.(element);
    if(stash)return stash;
    if(element.closest('#repo')){
      const items=[['Show local changes',()=>switchView('changes')],['Show all history',()=>window.openHistoryContext()],['Refresh repository',refresh],['Copy repository path',()=>copy(s.status.root)]];
      if(window.saveWorkStash)items.splice(1,0,['Stash tracked changes…',window.saveWorkStash]);
      return {label:s.status.repo,items};
    }
    const node=element.closest('[data-author-name]');
    if(node){
      const author=node.dataset.authorName;
      return {label:author,items:[['Show commits by this author',()=>window.openHistoryContext({author})],['Copy author name',()=>copy(author)]]};
    }
    const badge=element.closest('.row .chip, #current, #footBranch');
    if(badge){
      const text=badge.matches('.chip')?badge.textContent:s.status.branch;
      if(text.startsWith('tag: ')){
        const button=Array.from(document.querySelectorAll('[data-tag]')).find(el=>el.dataset.tag===text.slice(5));
        const menu=button&&window.getTagObjectMenu?.(button);
        if(menu)return menu;
        const id=badge.closest('.row').dataset.id;
        return {label:text,items:[['Show tagged commit',()=>window.openHistoryContext({id})],['Copy tag name',()=>copy(text.slice(5))]]};
      }
      if(s.branches.includes(text)){
        const target={ref:text,label:text};
        return {label:text,items:[['Show branch history',()=>window.openHistoryContext({branch:text})],['Compare branch history with current',()=>window.branchworkInspection.inspect(target,'unique')],['Show diff with working tree',()=>window.branchworkInspection.inspect(target,'working')],['Copy branch name',()=>copy(text)]]};
      }
    }
    return null;
  };
})();

(() => {
  const trigger = $('branchCleanup');
  const maxSelection = 25;
  const title = 'Clean up merged branches';
  const short = ref => ref.replace(/^refs\/heads\//,'');

  function open() {
    if (s.busy || document.querySelector('dialog[open]')) return;
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form cleanup-dialog';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML =
      '<header><h2>'+title+'</h2><p data-checkout class="sub"></p></header>'+
      '<p data-report class="sub" role="status"></p>'+
      '<details data-deleted hidden><summary>Deleted branch names</summary><ul></ul></details>'+
      '<ul data-failures hidden></ul>'+
      '<section data-choose>'+
      '<p class="sub">Branches checked out in any worktree are excluded.</p>'+
      '<input type="search" data-query aria-label="Find branches to clean up" placeholder="Find branches to clean up…">'+
      '<p class="sub" data-count></p><div class="cleanup-results" data-results></div>'+
      '<nav><button type="button" class="iconbtn" data-refresh aria-label="Refresh list" title="Refresh list">'+(window.branchworkIcons?window.branchworkIcons.icon('refresh'):'↻')+'<span class="sr-only">Refresh list</span></button>'+
      '<button type="button" class="action" data-close>Close</button>'+
      '<button type="button" class="action primary" data-review disabled>Review deletion</button></nav></section>'+
      '<section data-confirm hidden><h3>Delete these local branches?</h3>'+
      '<p>The selected branches are merged into the checkout shown above. Git may keep a branch if its upstream is missing its commits.</p>'+
      '<ul class="cleanup-results" data-selection></ul>'+
      '<p data-error class="form-error" role="alert" tabindex="-1" hidden></p>'+
      '<nav><button type="button" class="action" data-back>Back</button>'+
      '<button type="button" class="action primary" data-delete>Delete branches</button></nav></section>';
    document.body.append(dialog);

    const find = name => dialog.querySelector('[data-'+name+']');
    const search = find('query'), results = find('results'), review = find('review');
    const selected = new Map();
    let snapshot;
    let page = 0;
    let loading = false;
    let applying = false;

    function updateSelection() {
      review.disabled = loading || !selected.size;
      review.textContent = selected.size ? 'Review deletion ('+selected.size+')' : 'Review deletion';
    }

    function render() {
      if (!snapshot) return;
      const branches = filePage(snapshot.branches,search.value,page,branch=>[
        short(branch.ref),branch.upstream,branch.subject
      ]);
      page = branches.page;
      const count = snapshot.branches.length;
      find('count').textContent = branches.total === count
        ? count + (count === 1 ? ' merged branch' : ' merged branches')
        : branches.total + ' of ' + count + ' merged branches';
      results.innerHTML = filePagerMarkup(branches,'Merged branch pages','branches')+
        (branches.items.length ? branches.items.map(({value:branch,index})=>{
          const name = short(branch.ref);
          const detail = [branch.date,branch.subject,branch.upstream&&'Tracks '+branch.upstream].filter(Boolean).join(' · ');
          return '<label class="cleanup-branch"><input type="checkbox" data-branch-index="'+index+'" '+
            (selected.has(branch.ref)?'checked ':'')+'aria-label="Select '+esc(name)+'">'+
            '<span><strong>'+esc(name)+'</strong><small>'+esc(detail)+'</small></span></label>';
        }).join('') : '<p class="empty">'+(count ? 'No matching branches.' : 'No merged branches to clean up.')+'</p>');
      updateSelection();
    }

    async function load() {
      if (loading || applying) return;
      const refresh = find('refresh');
      const restore = document.activeElement === refresh;
      loading = find('refresh').disabled = true;
      selected.clear();
      snapshot = null;
      updateSelection();
      results.textContent = 'Checking merged branches…';
      find('count').textContent = '';
      find('checkout').textContent = '';
      try {
        snapshot = await req('action',{op:'cleanup-branches'});
        if (!dialog.open) return;
        const checkout = short(snapshot.currentRef) || 'Detached HEAD';
        find('checkout').textContent = s.status.repo+' · '+checkout+' · '+snapshot.head.slice(0,10);
        render();
      } catch (error) {
        if (dialog.open) results.textContent = error.message;
      } finally {
        loading = find('refresh').disabled = false;
        updateSelection();
        if (restore && dialog.open && (document.activeElement === document.body ||
            document.activeElement === dialog)) refresh.focus();
      }
    }

    function choose() {
      find('choose').hidden = false;
      find('confirm').hidden = true;
      review.focus();
    }

    search.addEventListener('input',()=>{
      page = 0;
      render();
    });
    results.addEventListener('change',event=>{
      const box = event.target.closest('[data-branch-index]');
      if (!box) return;
      const branch = snapshot.branches[Number(box.dataset.branchIndex)];
      if (!box.checked) selected.delete(branch.ref);
      else if (selected.size < maxSelection) selected.set(branch.ref,branch.oid);
      else {
        box.checked = false;
        find('report').textContent = 'Choose at most '+maxSelection+' branches at a time.';
      }
      updateSelection();
    });
    results.addEventListener('click',event=>{
      const button = event.target.closest('[data-file-step]');
      if (!button) return;
      page += Number(button.dataset.fileStep);
      render();
      (results.querySelector('[data-file-step="'+button.dataset.fileStep+'"]:enabled') ||
        results.querySelector('[data-file-step]:enabled') || search).focus({preventScroll:true});
    });
    find('refresh').onclick = ()=>{
      find('report').textContent = '';
      find('failures').hidden = true;
      find('deleted').hidden = true;
      load();
    };
    find('close').onclick = ()=>dialog.close();
    find('back').onclick = choose;
    review.onclick = ()=>{
      if (!selected.size || loading || applying) return;
      find('selection').innerHTML = [...selected].map(([ref,oid])=>
        '<li><strong>'+esc(short(ref))+'</strong> <code>'+esc(oid.slice(0,10))+'</code></li>').join('');
      find('error').hidden = true;
      find('choose').hidden = true;
      find('confirm').hidden = false;
      find('delete').textContent = 'Delete '+selected.size+(selected.size===1?' branch':' branches');
      find('back').focus();
    };
    find('delete').onclick = async ()=>{
      if (!selected.size || !snapshot || s.busy) return;
      applying = s.busy = find('back').disabled = find('delete').disabled = true;
      find('error').hidden = true;
      commitState();
      try {
        const body = Array.from(selected).flat().join('\0');
        const {deleted,failed} = await req('action',{
          op:'cleanup-branches',head:snapshot.head,currentRef:snapshot.currentRef
        },body);
        if (snapshot.branches.some(branch=>deleted.includes(branch.ref)&&
            (branch.name===s.branch||branch.ref===s.branch))) s.branch = '';
        const message = 'Deleted '+deleted.length+(deleted.length===1?' branch.':' branches.')+
          (failed.length ? ' '+failed.length+' could not be deleted.' : '');
        find('report').textContent = message;
        const receipt = find('deleted');
        receipt.querySelector('ul').innerHTML = deleted.map(ref=>'<li>'+esc(short(ref))+'</li>').join('');
        receipt.hidden = !deleted.length;
        receipt.open = Boolean(deleted.length);
        find('failures').innerHTML = failed.map(({ref,error})=>
          '<li><strong>'+esc(short(ref))+'</strong><p>'+esc(error)+'</p></li>').join('');
        find('failures').hidden = !failed.length;
        choose();
        if (deleted.length) refresh().catch(fail);
      } catch (error) {
        find('error').textContent = error.message;
        find('error').hidden = false;
        find('error').focus();
      } finally {
        applying = s.busy = find('back').disabled = find('delete').disabled = false;
        commitState();
        if (find('confirm').hidden) {
          search.focus();
          load();
        }
      }
    };
    dialog.addEventListener('cancel',event=>{
      if (applying || !find('confirm').hidden) {
        event.preventDefault();
        if (!applying) choose();
      }
    });
    dialog.addEventListener('close',()=>{
      dialog.remove();
      trigger.focus({preventScroll:true});
    },{once:true});
    dialog.showModal();
    search.focus();
    load();
  }

  trigger.addEventListener('click',open);
})();

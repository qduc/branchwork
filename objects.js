(() => {
  window.openRevisionPathHistory=async (path, revision, dialog)=>{
    dialog?.close();
    await window.openHistoryContext({branch:revision,path});
    historyFilters.elements.path.focus({preventScroll:true});
  };

  function fileHistory(path, source, revision='') {
    const dialog = source.closest('dialog[open]');
    if (revision) return window.openRevisionPathHistory(path,revision,dialog);
    if (dialog) dialog.close();
    if (s.diff !== -1) closeDiff();
    s.view = 'history';
    s.preview++;
    s.fileToken++;
    historyFilters.reset();
    historyFilters.elements.until.setCustomValidity('');
    historyFilters.elements.path.value = path;
    $('query').value = '';
    return applyFilters();
  }

  function pathActions(path, source, id) {
    const items = [
      ['Copy file path', () => window.branchworkRevisionActions.copy(path)],
      ['Show file history', () => fileHistory(path, source)]
    ];
    const slash = path.lastIndexOf('/');
    if (slash >= 0) {
      items.push(['Show directory history', () => fileHistory(path.slice(0, slash), source)]);
    }
    if (id) items.push(['View file at this revision', () =>
      window.branchworkInspection.inspect({ref:id, label:id.slice(0,8)}, 'tree', path)]);
    return items;
  }

  async function changeIndex(file, area, tree, token, index, lines) {
    if (s.busy) return;
    s.busy = true;
    commitState();
    try {
      const snapshot=token ?? (await req('patch',{file,area,mode:'snapshot',patchPage:0})).token;
      const staged = area === 'staged';
      if (lines) {
        const op = staged ? 'unstage-lines' : 'stage-lines';
        await req('index', {op,file,tree,hunk:index,lines:lines.join(','),snapshot}, '');
      } else if (index !== undefined && !staged) {
        await req('stage', {file,hunk:index,snapshot}, '');
      } else {
        const op = index !== undefined ? 'unstage-hunk' : staged ? 'unstage-file' : 'stage-file';
        const parameters = {op,file,tree,snapshot};
        if (index !== undefined) parameters.hunk = index;
        await req('index',parameters,'');
      }
      const subject = lines ? lines.length+(lines.length===1?' line ':' lines ') : index === undefined ? 'File ' : 'Hunk ';
      notify(subject + (staged ? 'unstaged' : 'staged'));
    } finally {
      try {
        await refresh();
      } finally {
        s.busy = false;
        commitState();
      }
    }
  }
  window.changeWorktreeIndex = changeIndex;

  function fileExportAction(file,area,button) {
    return ['Export file patch…',()=>window.branchworkBatch.exportFilePatch({
      staged:area==='staged'?[file]:[],unstaged:area==='unstaged'?[file]:[]
    },button,true)];
  }

  function discardAction(file,area,opener) {
    if (area!=='unstaged') return [];
    if (s.status.untracked?.includes(file)) {
      return [['Delete untracked file…',()=>reviewDeleteUntracked({files:[file]},opener)]];
    }
    const shown=s.active?.file===file&&s.active.area===area&&$('workPatch')?.dataset.loaded==='true';
    return [['Discard unstaged changes…',()=>reviewDiscard({
      files:[file],
      snapshot:shown&&s.patchToken?s.patchToken:''
    },opener)]];
  }

  function discardSummary(reviewed,head) {
    const partial=reviewed.filter(item=>item.restoreFrom==='staged').length;
    const fromHead=reviewed.length-partial;
    const commitLabel=head?'last commit ('+head+')':'last commit';
    const noun=count=>count===1?'file':'files';
    if (partial&&fromHead) {
      return 'Restore the staged version for '+partial+' partially staged '+noun(partial)+
        ' (keeping staged changes) and the '+commitLabel+' for '+fromHead+' unstaged '+noun(fromHead)+'.';
    }
    if (partial) {
      return 'Restore the staged version to your working copy. Your staged changes stay staged, and only the unstaged edits '+
        (reviewed.length===1?'in this file are removed.':'in these files are removed.');
    }
    return 'Restore the '+commitLabel+' version to your working copy. All working-tree edits '+
      (reviewed.length===1?'in this file are removed.':'in these files are removed.');
  }

  function skippedSummary(skippedUntracked,skippedStaged,skippedTracked=0) {
    const parts=[];
    if (skippedTracked) parts.push(skippedTracked+(skippedTracked===1?' tracked file':' tracked files'));
    if (skippedUntracked) parts.push(skippedUntracked+(skippedUntracked===1?' untracked file':' untracked files'));
    if (skippedStaged) parts.push(skippedStaged+(skippedStaged===1?' staged-only file':' staged-only files'));
    return parts.length?'Left untouched from your selection: '+parts.join(' and ')+'.':'';
  }

  async function reviewDiscard(options,opener) {
    const paths=[...(options?.files||[])];
    if (!paths.length||s.busy||s.operation||document.querySelector('dialog[open]')) return;
    const single=paths.length===1;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form discard-dialog';
    dialog.setAttribute('aria-labelledby','discardTitle');
    dialog.innerHTML='<h2 id="discardTitle">Discard unstaged changes</h2><p class="sub" data-checkout></p>'+
      '<p data-effect role="status">'+(single?'Reviewing the file…':'Reviewing selected files…')+'</p>'+
      '<ul class="file-patch-selection discard-list" aria-label="Files to discard" tabindex="0" hidden></ul>'+
      '<p class="sub" data-skipped hidden></p>'+
      '<p class="sub" data-recovery hidden>Discarded unstaged changes cannot be undone by Git. Use Stash changes if you want to keep a copy.</p>'+
      '<p class="form-error" role="alert" hidden></p><nav><button type="button" class="action" data-cancel autofocus>Cancel</button>'+
      '<button type="button" class="action" data-review hidden>Review current changes</button>'+
      '<button type="button" class="action" data-discard disabled>'+(single?'Discard unstaged changes':'Discard '+paths.length+' files')+'</button></nav>';
    const checkoutNote=dialog.querySelector('[data-checkout]');
    const effect=dialog.querySelector('[data-effect]');
    const list=dialog.querySelector('.discard-list');
    const skipped=dialog.querySelector('[data-skipped]');
    const recovery=dialog.querySelector('[data-recovery]');
    const error=dialog.querySelector('[role=alert]');
    const cancel=dialog.querySelector('[data-cancel]');
    const retry=dialog.querySelector('[data-review]');
    const discard=dialog.querySelector('[data-discard]');
    const skippedText=skippedSummary(options.skippedUntracked||0,options.skippedStaged||0);
    if (skippedText) {
      skipped.textContent=skippedText;
      skipped.hidden=false;
    }
    let saving=false, generation=0, current=null;
    function showError(failure) {
      current=null;
      discard.disabled=true;
      effect.hidden=true;
      recovery.hidden=true;
      error.hidden=false;
      error.textContent=failure.message;
      retry.hidden=false;
    }
    async function loadReview(refreshStatus=false) {
      const own=++generation;
      current=null;
      discard.disabled=true;
      retry.hidden=true;
      error.hidden=true;
      error.textContent='';
      effect.hidden=false;
      effect.textContent=single?'Reviewing the file…':'Reviewing selected files…';
      recovery.hidden=true;
      try {
        if (refreshStatus) await refresh();
        if (!dialog.open||own!==generation) return;
        const {tree,head,currentRef,repo,branch}=s.status;
        checkoutNote.textContent=repo+' · '+branch;
        const base={tree,head,currentRef};
        const snapshot=!refreshStatus&&single&&options.snapshot?options.snapshot:'';
        const result=single
          ?await req('discard-unstaged',{file:paths[0],...base,...(snapshot&&{snapshot})})
          :await req('discard-unstaged',{mode:'review',...base},paths.join('\0'));
        if (!dialog.open||own!==generation) return;
        const reviewed=Array.isArray(result.files)&&result.files.length
          ?result.files
          :paths.map(path=>({path,restoreFrom:result.staged?'staged':'head',status:'M'}));
        list.replaceChildren(...reviewed.map(item=>{
          const row=document.createElement('li');
          row.className='discard-item';
          const pathEl=document.createElement('code');
          pathEl.className='discard-path';
          pathEl.textContent=item.path;
          const meta=document.createElement('span');
          meta.className='discard-meta';
          const statusLabel=fileStatuses[item.status]||'Modified';
          const restoreLabel=item.restoreFrom==='staged'
            ?'Restore staged version'
            :'Restore last commit'+(result.head?' ('+result.head+')':'');
          meta.textContent=statusLabel+' · '+restoreLabel;
          row.append(pathEl,meta);
          return row;
        }));
        list.hidden=false;
        effect.textContent=discardSummary(reviewed,result.head||'');
        recovery.hidden=false;
        current={base,snapshot,token:result.token};
        discard.disabled=false;
      } catch(failure) {
        if (dialog.open&&own===generation) showError(failure);
      }
    }
    cancel.onclick=()=>dialog.close();
    retry.onclick=()=>{ void loadReview(true); };
    dialog.oncancel=event=>{ if (saving) event.preventDefault(); };
    dialog.onclose=()=>{
      dialog.remove();
      if (opener?.isConnected) opener.focus({preventScroll:true});
    };
    discard.onclick=async()=>{
      if (s.busy||saving||!current) return;
      const review=current;
      saving=s.busy=cancel.disabled=discard.disabled=retry.disabled=true;
      commitState();
      try {
        if (single) {
          await req('discard-unstaged',{file:paths[0],...review.base,...(review.snapshot&&{snapshot:review.snapshot}),token:review.token},'');
        } else {
          await req('discard-unstaged',{mode:'apply',...review.base,token:review.token},paths.join('\0'));
        }
        options.onApplied?.(paths);
        dialog.close();
        notify(single?'Discarded unstaged changes in '+paths[0]:'Discarded unstaged changes in '+paths.length+' files');
        await refresh();
      } catch(failure) {
        if (dialog.open) showError(failure);
        else fail(failure);
      } finally {
        saving=s.busy=cancel.disabled=retry.disabled=false;
        commitState();
        window.branchworkBatch?.updateFileControls();
        if (dialog.open) (retry.hidden?cancel:retry).focus();
        else if (document.activeElement===document.body) $('changedFileSearch')?.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    void loadReview(false);
  }

  async function reviewDiscardHunk(options,opener) {
    const file=options?.file;
    const hunk=options?.hunk;
    if (!file||hunk===undefined||s.busy||s.operation||document.querySelector('dialog[open]')) return;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form discard-dialog';
    dialog.setAttribute('aria-labelledby','discardHunkTitle');
    dialog.innerHTML='<h2 id="discardHunkTitle">Discard hunk</h2><p class="sub" data-checkout></p>'+
      '<code class="discard-path" data-path></code><code class="discard-meta" data-header hidden></code>'+
      '<p data-effect role="status">Reviewing hunk…</p>'+
      '<p class="sub" data-recovery hidden>Discarded hunk changes cannot be undone by Git. Use Stash changes if you want to keep a copy.</p>'+
      '<p class="form-error" role="alert" hidden></p><nav><button type="button" class="action" data-cancel autofocus>Cancel</button>'+
      '<button type="button" class="action" data-discard disabled>Discard hunk</button></nav>';
    const checkoutNote=dialog.querySelector('[data-checkout]');
    const pathNote=dialog.querySelector('[data-path]');
    const headerNote=dialog.querySelector('[data-header]');
    const effect=dialog.querySelector('[data-effect]');
    const recovery=dialog.querySelector('[data-recovery]');
    const error=dialog.querySelector('[role=alert]');
    const cancel=dialog.querySelector('[data-cancel]');
    const discard=dialog.querySelector('[data-discard]');
    const {tree,head,currentRef,repo,branch}=s.status;
    checkoutNote.textContent=repo+' · '+branch;
    pathNote.textContent=file+' · Hunk '+(hunk+1);
    const params={file,hunk,tree,head,currentRef,snapshot:options.snapshot||''};
    let saving=false;
    function showError(failure) {
      discard.disabled=true;
      effect.hidden=true;
      recovery.hidden=true;
      error.hidden=false;
      error.textContent=failure.message;
    }
    cancel.onclick=()=>dialog.close();
    dialog.oncancel=event=>{ if (saving) event.preventDefault(); };
    dialog.onclose=()=>{
      dialog.remove();
      if (opener?.isConnected) opener.focus({preventScroll:true});
    };
    document.body.append(dialog);
    dialog.showModal();
    try {
      const result=await req('discard-hunk',params);
      if (!dialog.open) return;
      if (result.header) {
        headerNote.textContent=result.header;
        headerNote.hidden=false;
      }
      effect.textContent=result.staged
        ?'Revert only this hunk in your working copy to match the staged version. Your staged changes and other hunks stay intact.'
        :'Revert only this hunk in your working copy to match the last commit'+(result.head?' ('+result.head+')':'')+'. Other hunks stay intact.';
      recovery.hidden=false;
      discard.disabled=false;
      discard.onclick=async()=>{
        if (s.busy||saving) return;
        saving=s.busy=cancel.disabled=discard.disabled=true;
        commitState();
        window.branchworkBatch?.updateFileControls();
        try {
          await req('discard-hunk',{...params,token:result.token},'');
          dialog.close();
          notify('Discarded hunk in '+file);
          await refresh();
        } catch(failure) {
          if (dialog.open) showError(failure);
          else fail(failure);
        } finally {
          saving=s.busy=cancel.disabled=false;
          commitState();
        window.branchworkBatch?.updateFileControls();
          if (dialog.open) cancel.focus();
          else if (document.activeElement===document.body) $('changedFileSearch')?.focus();
        }
      };
    } catch(failure) {
      if (dialog.open) showError(failure);
    }
  }

  async function reviewDeleteUntracked(options,opener) {
    const paths=[...(options?.files||[])];
    if (!paths.length||s.busy||s.operation||document.querySelector('dialog[open]')) return;
    const single=paths.length===1;
    const dialog=document.createElement('dialog');
    dialog.className='branch-form operation-form discard-dialog';
    dialog.setAttribute('aria-labelledby','deleteUntrackedTitle');
    dialog.innerHTML='<h2 id="deleteUntrackedTitle">'+(single?'Delete untracked file':'Delete untracked files')+'</h2>'+
      '<p class="sub" data-checkout></p>'+
      '<p data-effect role="status">'+(single?'Reviewing untracked file…':'Reviewing untracked files…')+'</p>'+
      '<ul class="file-patch-selection discard-list" aria-label="Untracked files to delete" tabindex="0" hidden></ul>'+
      '<p class="sub" data-skipped hidden></p>'+
      '<p class="sub" data-recovery hidden>Deleted untracked files are permanently removed from disk and cannot be recovered by Git. Use Stash changes with untracked files if you want to keep a copy.</p>'+
      '<p class="form-error" role="alert" hidden></p><nav><button type="button" class="action" data-cancel autofocus>Cancel</button>'+
      '<button type="button" class="action" data-review hidden>Review current changes</button>'+
      '<button type="button" class="action" data-delete disabled>'+(single?'Delete file':'Delete '+paths.length+' files')+'</button></nav>';
    const checkoutNote=dialog.querySelector('[data-checkout]');
    const effect=dialog.querySelector('[data-effect]');
    const list=dialog.querySelector('.discard-list');
    const skipped=dialog.querySelector('[data-skipped]');
    const recovery=dialog.querySelector('[data-recovery]');
    const error=dialog.querySelector('[role=alert]');
    const cancel=dialog.querySelector('[data-cancel]');
    const retry=dialog.querySelector('[data-review]');
    const del=dialog.querySelector('[data-delete]');
    const skippedText=skippedSummary(0,options.skippedStaged||0,options.skippedTracked||0);
    if (skippedText) {
      skipped.textContent=skippedText;
      skipped.hidden=false;
    }
    let saving=false, generation=0, current=null;
    function showError(failure) {
      current=null;
      del.disabled=true;
      effect.hidden=true;
      recovery.hidden=true;
      error.hidden=false;
      error.textContent=failure.message;
      retry.hidden=false;
    }
    async function loadReview(refreshStatus=false) {
      const own=++generation;
      current=null;
      del.disabled=true;
      retry.hidden=true;
      error.hidden=true;
      error.textContent='';
      effect.hidden=false;
      effect.textContent=single?'Reviewing untracked file…':'Reviewing untracked files…';
      recovery.hidden=true;
      try {
        if (refreshStatus) await refresh();
        if (!dialog.open||own!==generation) return;
        const {tree,head,currentRef,repo,branch}=s.status;
        checkoutNote.textContent=repo+' · '+branch;
        const base={tree,head,currentRef};
        const result=single
          ?await req('delete-untracked',{file:paths[0],...base})
          :await req('delete-untracked',{mode:'review',...base},paths.join('\0'));
        if (!dialog.open||own!==generation) return;
        const reviewed=Array.isArray(result.files)&&result.files.length
          ?result.files
          :paths.map(path=>({path,bytes:0,symlink:false}));
        list.replaceChildren(...reviewed.map(item=>{
          const row=document.createElement('li');
          row.className='discard-item';
          const pathEl=document.createElement('code');
          pathEl.className='discard-path';
          pathEl.textContent=item.path;
          const meta=document.createElement('span');
          meta.className='discard-meta';
          meta.textContent=(item.symlink?'Symbolic link':item.bytes.toLocaleString()+(item.bytes===1?' byte':' bytes'))+' · Delete from disk';
          row.append(pathEl,meta);
          return row;
        }));
        list.hidden=false;
        effect.textContent=single
          ?'Remove this untracked file from your working copy.'
          :'Remove '+reviewed.length+' untracked files from your working copy.';
        recovery.hidden=false;
        current={base,token:result.token};
        del.disabled=false;
      } catch(failure) {
        if (dialog.open&&own===generation) showError(failure);
      }
    }
    cancel.onclick=()=>dialog.close();
    retry.onclick=()=>{ void loadReview(true); };
    dialog.oncancel=event=>{ if (saving) event.preventDefault(); };
    dialog.onclose=()=>{
      dialog.remove();
      if (opener?.isConnected) opener.focus({preventScroll:true});
    };
    del.onclick=async()=>{
      if (s.busy||saving||!current) return;
      const review=current;
      saving=s.busy=cancel.disabled=del.disabled=retry.disabled=true;
      commitState();
      try {
        if (single) {
          await req('delete-untracked',{file:paths[0],...review.base,token:review.token},'');
        } else {
          await req('delete-untracked',{mode:'apply',...review.base,token:review.token},paths.join('\0'));
        }
        options.onApplied?.(paths);
        dialog.close();
        notify(single?'Deleted untracked file '+paths[0]:'Deleted '+paths.length+' untracked files');
        await refresh();
      } catch(failure) {
        if (dialog.open) showError(failure);
        else fail(failure);
      } finally {
        saving=s.busy=cancel.disabled=retry.disabled=false;
        commitState();
        window.branchworkBatch?.updateFileControls();
        if (dialog.open) (retry.hidden?cancel:retry).focus();
        else if (document.activeElement===document.body) $('changedFileSearch')?.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    void loadReview(false);
  }
  window.branchworkDiscard={review:reviewDiscard,reviewHunk:reviewDiscardHunk,reviewDeleteUntracked};

  // Snapshot the path and index revision belonging to the actual menu target.
  function fileMenu(button) {
    const file = button.title;
    const id = button.hasAttribute('data-diff') ? s.id : '';
    const items = pathActions(file, button, id);
    if (id) {
      const parent = commitParent;
      if (button.dataset.previousPath) items.push(['Show previous path history',()=>fileHistory(button.dataset.previousPath,button)]);
      items.unshift(['Show diff', () => {
        if (s.id !== id || commitParent !== parent) throw Error('This commit selection has changed.');
        return showCommitFile(file);
      }]);
    } else {
      const area = button.hasAttribute('data-staged') ? 'staged' : 'unstaged';
      const tree = s.status.tree;
      const patch = s.active?.file === file && s.active.area === area && $('workPatch')?.dataset.loaded === 'true'
        ? s.patchToken : null;
      items.unshift(['Show diff', async () => {
        s.active = {file, area};
        await changes();
        $('workPatch')?.querySelector('[data-hunk-index]')?.focus({preventScroll:true});
      }]);
      if (!s.operation) {
        items.push(fileExportAction(file,area,button));
        items.push([area === 'staged' ? 'Unstage file' : 'Stage file',
          () => changeIndex(file, area, tree, patch)]);
        items.push(...discardAction(file,area,button));
      }
    }
    return {label:file, items, anchor:button};
  }

  function pathFromPatch(patch) {
    // Prefer the new name for renames and the old name for deletions.
    const lines = patch.split('\n');
    for (const prefix of ['+++ ', '--- ']) {
      const header = lines.find(line => line.startsWith(prefix));
      if (!header) continue;
      let name = header.slice(4).split('\t')[0];
      if (name.startsWith('"')) {
        const bytes = [], encoder = new TextEncoder();
        const escaped = {n:10, t:9, r:13, b:8, f:12, v:11, a:7, '"':34, '\\':92};
        for (const token of name.slice(1,-1).match(/\\[0-7]{1,3}|\\.|[^\\]+/g) || []) {
          if (token[0] !== '\\') bytes.push(...encoder.encode(token));
          else if (/^[0-7]/.test(token[1])) bytes.push(parseInt(token.slice(1),8));
          else bytes.push(escaped[token[1]] ?? token.charCodeAt(1));
        }
        name = new TextDecoder().decode(Uint8Array.from(bytes));
      }
      if (/^[ab]\//.test(name)) return name.slice(2);
    }
    return null;
  }

  function hunkMenu(block) {
    const index = Number(block.dataset.hunkIndex);
    const local = !!block.closest('#workPatch');
    const committed = !!block.closest('#diffBody');
    const file = local ? s.active?.file : committed ? openCommitDiff?.file : pathFromPatch(patchText);
    const items = [['Copy hunk patch', async () => window.branchworkRevisionActions.copy(await patchHunkText(block))]];
    if (local && file && !s.operation) {
      const area = s.active.area, tree = s.status.tree, patch = s.patchToken;
      if (area === 'unstaged' && !s.status.untracked?.includes(file) && block.querySelector('[data-discard-hunk]')) {
        items.unshift(['Discard hunk…', () => reviewDiscardHunk({file, hunk: index, snapshot: patch}, block)]);
      }
      items.unshift([area === 'staged' ? 'Unstage hunk' : 'Stage hunk',
        () => changeIndex(file, area, tree, patch, index)]);
    }
    if (file) items.push(...pathActions(file, block, committed ? openCommitDiff?.id : ''));
    return {label:(file ? file+' · ' : '')+'Hunk '+(index+1), items, anchor:block};
  }

  window.bindIndexLineSelection = (patchBody, {file,area}, tree, token) => {
    let activeHunk;
    const verb = area === 'staged' ? 'Unstage' : 'Stage';
    for (const hunk of patchBody.querySelectorAll('[data-hunk-index]')) {
      const action = hunk.querySelector('[data-index-lines]');
      if (!action) continue;
      const buttons = Array.from(hunk.querySelectorAll('[data-index-line]'));
      if (!buttons.length) continue;
      const marked = new Set();
      let focusable = buttons[0];
      focusable.tabIndex = 0;

      function update() {
        action.disabled = !marked.size;
        action.textContent = verb+' selected lines'+(marked.size?' ('+marked.size+')':'');
      }
      function clear() {
        for (const button of marked) button.setAttribute('aria-pressed','false');
        marked.clear();
        update();
      }
      function focusLine(button) {
        focusable.tabIndex = -1;
        focusable = button;
        button.tabIndex = 0;
        button.focus();
      }

      hunk.addEventListener('click', event => {
        const button = event.target.closest('[data-index-line]');
        if (!button || s.busy) return;
        focusLine(button);
        if (activeHunk?.element !== hunk) {
          activeHunk?.clear();
          activeHunk = {element:hunk,clear};
        }
        if (!marked.delete(button)) marked.add(button);
        button.setAttribute('aria-pressed',String(marked.has(button)));
        update();
      });

      hunk.addEventListener('keydown', event => {
        const button = event.target.closest('[data-index-line]');
        if (!button || !['ArrowUp','ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        const next = buttons[buttons.indexOf(button)+(event.key==='ArrowDown'?1:-1)];
        if (next) focusLine(next);
      });

      action.addEventListener('click', async () => {
        if (!marked.size || s.busy || s.active?.file!==file || s.active?.area!==area) return;
        const index = Number(hunk.dataset.hunkIndex);
        const lines = Array.from(marked,button => Number(button.dataset.indexLine)).sort((a,b)=>a-b);
        action.disabled = true;
        try {
          await changeIndex(file,area,tree,token,index,lines);
        } catch (error) {
          fail(error);
        } finally {
          if (document.activeElement===document.body && s.active?.file===file) {
            const replacement = $('workPatch')?.querySelector('[data-index-hunk="'+index+'"]');
            (replacement || $('indexFile'))?.focus({preventScroll:true});
          }
        }
      });
    }
  };

  window.bindCommittedLineReview = (body, revisions, toolbar, {restored,onSelection}={}) => {
    const status = toolbar.querySelector('[data-line-review-status]');
    const actions = Array.from(toolbar.querySelectorAll('[data-line-review-action]'));
    const buttons = Array.from(body.querySelectorAll('[data-review-line]'));
    const bySide = {
      before: buttons.filter(button => button.dataset.reviewSide === 'before'),
      after: buttons.filter(button => button.dataset.reviewSide === 'after')
    };
    toolbar.hidden = !buttons.length;
    for (const action of actions) {
      action.disabled = true;
      action.onclick = null;
    }
    if (!buttons.length) {
      if(restored) onSelection?.(null);
      return;
    }

    const maxLines = 200;
    let anchor, selected, marked = [], focusable = buttons[0];
    status.textContent = 'Select a line number. Hold Shift to select a range.';
    focusable.tabIndex = 0;

    function focusLine(button) {
      focusable.tabIndex = -1;
      focusable = button;
      button.tabIndex = 0;
      button.focus();
    }

    function selectLine(button, extend) {
      const side = button.dataset.reviewSide;
      const line = Number(button.dataset.reviewLine);
      if (!extend || anchor?.side !== side) anchor = {side,line};
      const start = Math.min(anchor.line,line);
      const end = Math.max(anchor.line,line);
      if (end-start+1 > maxLines) {
        status.textContent = 'Select up to '+maxLines+' lines.';
        return;
      }
      selected = {ref:revisions[side],path:(side==='before'&&revisions.beforePath)||revisions.path,start,end};
      for (const item of marked) item.setAttribute('aria-pressed','false');
      marked = bySide[side].filter(item => {
        const number = Number(item.dataset.reviewLine);
        return number >= start && number <= end;
      });
      for (const item of marked) item.setAttribute('aria-pressed','true');
      const label = side === 'before' ? 'Before' : 'After';
      status.textContent = start===end?label+' line '+start:label+' lines '+start+'–'+end;
      for (const action of actions) action.disabled = false;
      onSelection?.({side,anchor:anchor.line,caret:line});
    }

    if(restored) {
      const {side,anchor:anchorLine,caret}=restored;
      const lines=Object.hasOwn(bySide,side)?bySide[side]:[];
      const start=lines.find(button=>Number(button.dataset.reviewLine)===anchorLine);
      const end=lines.find(button=>Number(button.dataset.reviewLine)===caret);
      if(start&&end&&Math.abs(anchorLine-caret)<maxLines) {
        anchor={side,line:anchorLine};
        focusable.tabIndex=-1;
        focusable=end;
        focusable.tabIndex=0;
        selectLine(end,true);
      } else onSelection?.(null);
    }

    body.addEventListener('click', event => {
      const button = event.target.closest('[data-review-line]');
      if (!button) return;
      focusLine(button);
      selectLine(button,event.shiftKey);
    });

    body.addEventListener('keydown', event => {
      const button = event.target.closest('[data-review-line]');
      if (!button || event.metaKey || event.ctrlKey || event.altKey) return;
      let next;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        const lines = bySide[button.dataset.reviewSide];
        next = lines[lines.indexOf(button) + (event.key==='ArrowDown'?1:-1)];
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        const side = event.key==='ArrowLeft'?'before':'after';
        next = button.closest('.pair').querySelector('[data-review-side="'+side+'"]');
      } else if (event.shiftKey && ['Enter',' '].includes(event.key)) {
        next = button;
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (!next) return;
      focusLine(next);
      if (event.shiftKey) {
        anchor ||= {side:button.dataset.reviewSide,line:Number(button.dataset.reviewLine)};
        selectLine(next,true);
      }
    });

    for (const action of actions) {
      action.onclick = () => {
        if (selected) {
          Promise.resolve(window.branchworkInspection.inspectLines(selected,action.dataset.lineReviewAction)).catch(fail);
        }
      };
    }
  };

  function headerMenu(button) {
    const commit = button.dataset.fileContext === 'commit' ? openCommitDiff : null;
    const file = commit?.file || s.active?.file;
    if (!file) return null;
    const items=pathActions(file,button,commit?.id);
    if (commit?.oldPath) items.push(['Show previous path history',()=>fileHistory(commit.oldPath,button)]);
    if (!commit&&!s.operation) items.push(fileExportAction(file,s.active.area,button),...discardAction(file,s.active.area,button));
    return {label:file,items,anchor:button};
  }

  window.getFileObjectMenu = element => {
    const treeEntry=element.closest('[data-tree-path]');
    if(treeEntry) {
      const {treePath,treeKind,treeRevision}=treeEntry.dataset;
      const name=treeKind==='tree'?'directory':'file';
      const items=[
        ['Copy path',()=>window.branchworkRevisionActions.copy(treePath)],
        ['Show '+name+' history',()=>fileHistory(treePath,treeEntry)]
      ];
      if(treeRevision) items.push(['Show '+name+' history through this revision',()=>fileHistory(treePath,treeEntry,treeRevision)]);
      return {label:treePath,anchor:treeEntry,items};
    }
    const header = element.closest('[data-file-context]');
    if (header) return headerMenu(header);
    const block = element.closest('[data-hunk-index]');
    if (block) return hunkMenu(block);
    const button = element.closest('button.file[data-diff],button.file[data-staged],button.file[data-unstaged]');
    return button ? fileMenu(button) : null;
  };
})();

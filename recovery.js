(() => {
  const operationName = operation => operation[0].toUpperCase()+operation.slice(1);
  const decisionName = {abort:'Abort',continue:'Continue',skip:'Skip current commit in'};
  const decisionHelp = {
    abort:'Return to the state before the operation started. Git can discard conflict-resolution edits. Saved stashes stay available.',
    continue:'Continue Git using the resolutions saved in the index.',
    skip:'Skip the commit that Git stopped on and continue the operation. Edits for that commit can be discarded.'
  };

  function fileRow(path) {
    const escaped=esc(path).replace(/\r/g,'&#13;');
    return '<button type="button" class="file" data-conflict-file="'+escaped+'" title="'+escaped+'">'+
      ic('file')+'<span class="name"><span>'+esc(path)+'</span><small>Resolve…</small></span></button>';
  }

  function dialog(title, body, submitLabel, onSubmit, afterRefresh, canCancel) {
    const box=document.createElement('dialog');
    box.className='branch-form operation-form recovery-dialog';
    box.setAttribute('aria-label',title);
    box.innerHTML='<form><h2>'+esc(title)+'</h2>'+body+
      '<p role="alert" class="form-error" tabindex="-1"></p><nav><button type="button" class="action" data-close autofocus>Cancel</button>'+
      '<button type="submit" class="action primary">'+esc(submitLabel)+'</button></nav></form>';
    document.body.append(box);
    const form=box.querySelector('form');
    const cancel=form.querySelector('[data-close]');
    const submit=form.querySelector('[type=submit]');
    const mayCancel=()=>!cancel.disabled&&(canCancel?.()??true);
    cancel.onclick=()=>{if(mayCancel()) box.close();};
    box.addEventListener('cancel', event=>{if(!mayCancel()) event.preventDefault();});
    box.addEventListener('close',()=>box.remove(),{once:true});
    form.onsubmit=async event=>{
      event.preventDefault();
      if(s.busy||submit.disabled) return;
      const controls=[...form.querySelectorAll('button,select,textarea')].filter(control=>!control.disabled);
      controls.forEach(control=>{control.disabled=true;});
      s.busy=true;
      commitState();
      try {
        const message=await onSubmit(form);
        box.close();
        await refresh();
        await afterRefresh?.();
        notify(message);
      } catch(error) {
        if(box.open) {
          const alert=form.querySelector('[role=alert]');
          alert.textContent=error.message;
          alert.focus();
        }
        else fail(error);
      } finally {
        s.busy=false;
        controls.forEach(control=>{control.disabled=false;});
        commitState();
      }
    };
    box.showModal();
    return form;
  }

  async function review(state,decision) {
    if(s.busy||document.querySelector('dialog[open]')) return;
    const title=decisionName[decision]+' '+state.operation;
    const preparing=state.recovery&&!state.recovery.token;
    let paused=false;
    const form=dialog(title,
      '<p class="sub">'+esc(s.status.repo)+' · '+esc(state.rebasing||s.status.branch)+'</p><p>'+esc(decisionHelp[decision])+'</p>'+
      (preparing?'<p class="sub" role="status" data-prepare>Checking the current index…</p>':''),
      title, async()=>{
        const params=state.recovery
          ? {op:'recover',decision,token:state.recovery.token}
          : {op:'abort-cherry-pick',head:state.head,cherryPickHead:state.cherryPickHead};
        const result=await req('action',params,'');
        paused=Boolean(result.paused);
        window.branchworkBatch.resetConflictFiles();
        window.dispatchEvent(new Event('branchwork-network-progress'));
        if(paused) return operationName(state.operation)+' paused on another conflict.';
        const outcome={abort:' aborted',continue:' continued',skip:' skipped the current commit'};
        return operationName(state.operation)+outcome[decision];
      },async()=>{
        if(!paused) return;
        if(s.view!=='changes') await switchView('changes');
        window.announceRecoveryPause();
        window.branchworkBatch.focusConflictFiles();
      });
    if(!preparing) return;
    const box=form.closest('dialog');
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      const latest=await req('action',{op:'state',scope:'operation'});
      if(!box.open) return;
      if(latest.recovery?.stamp!==state.recovery.stamp||!latest.recovery?.token||!latest.recovery[decision]) {
        await refresh();
        throw Error('The operation changed. Close this review to see the current state.');
      }
      state=latest;
      submit.disabled=false;
    } catch(error) {
      if(box.open) form.querySelector('[role=alert]').textContent=error.message;
    } finally {
      form.querySelector('[data-prepare]').hidden=true;
    }
  }

  const sideLabels={1:'Common base',2:'Ours',3:'Theirs'};
  const normalizeLineEndings=text=>text.replace(/\r\n?/g,'\n');

  function versionMarkup(details) {
    const textStages=new Set(details.sides.filter(side=>typeof side.text==='string').map(side=>side.stage));
    const pairs=[[1,2],[1,3],[2,3]].filter(pair=>pair.every(stage=>textStages.has(stage)));
    const versions=[1,2,3].map(stage=>{
      const side=details.sides.find(item=>item.stage===stage);
      const text=side?.text ?? (side?'Preview unavailable for this version.':'File absent from this version.');
      const name=details.sideNames?.[stage===2?'ours':stage===3?'theirs':'base'];
      return '<section aria-label="'+sideLabels[stage]+'"><h3>'+sideLabels[stage]+'</h3>'+
        (name?'<span class="sub">'+esc(name)+'</span>':'')+
        '<pre tabindex="0">'+esc(text)+'</pre></section>';
    }).join('');
    return '<details open><summary>Compare file versions</summary>'+
      (pairs.length?'<label for="conflict-view">Version view</label><select id="conflict-view">'+
        '<option value="">Full versions</option>'+pairs.map(([from,to])=>
          '<option value="'+from+','+to+'">'+sideLabels[from]+' → '+sideLabels[to]+'</option>').join('')+
        '</select>':'')+
      '<div class="conflict-versions" data-versions>'+versions+'</div>'+
      '<div class="conflict-comparison" data-comparison hidden></div></details>';
  }

  function bindVersionComparison(box,details) {
    const picker=box.querySelector('#conflict-view');
    if (!picker) return;
    const versions=box.querySelector('[data-versions]'), comparison=box.querySelector('[data-comparison]');
    let generation=0;
    picker.onchange=async()=>{
      const request=++generation;
      const selected=picker.value;
      versions.hidden=Boolean(selected);
      comparison.hidden=!selected;
      if (!selected) return;
      comparison.innerHTML='<p class="empty" role="status">Loading comparison…</p>';
      const [from,to]=selected.split(',');
      try {
        const result=await req('action',{op:'conflict-diff',file:details.file,token:details.token,from,to});
        if (!box.open || request!==generation) return;
        comparison.innerHTML=result.abbreviated
          ? '<p class="empty">Showing the start of a large comparison. Switch to Full versions to read the original text.</p>'+
            '<pre class="patch-raw mono">'+esc(result.text)+'</pre>'
          : renderPatch(result.text);
      } catch(error) {
        if (box.open && request===generation) comparison.innerHTML='<p class="empty">'+esc(error.message)+'</p>';
      }
    };
  }

  function bindResolutionSubmit(form,details) {
    const {choice,keepMarkers}=form.elements;
    const submit=form.querySelector('[type=submit]');
    const consent=keepMarkers.closest('label');
    const diskBlocks=typeof details.worktree.text==='string'
      ?window.branchworkConflictBlocks.parse(details.worktree.text,details.markerSize):[];
    let blocks=[];
    function update(next=blocks,reset=false) {
      blocks=next;
      if(reset) keepMarkers.checked=false;
      const unresolved=choice.value==='edit'&&Boolean(blocks?.length);
      const acknowledge=choice.value==='edit'&&blocks===null||
        choice.value==='worktree'&&(diskBlocks===null||diskBlocks.length>0);
      consent.hidden=!acknowledge;
      submit.disabled=!choice.value||unresolved||(acknowledge&&!keepMarkers.checked);
      submit.textContent=choice.value==='delete'?'Stage file deletion':'Stage resolution';
      form.querySelector('[data-resolution-warning]').textContent=unresolved
        ?'Resolve the remaining conflict blocks before staging.':'';
    }
    keepMarkers.onchange=()=>update();
    return update;
  }

  function bindConflictEditor(form,details,preservedDraft,updateSubmit) {
    const {choice,text}=form.elements;
    const editor=form.querySelector('[data-resolution-editor]');
    const tools=editor.querySelector('[data-conflict-blocks]');
    const status=editor.querySelector('[data-conflict-status]');
    const previous=tools.querySelector('[data-conflict-prev]');
    const next=tools.querySelector('[data-conflict-next]');
    let draft=preservedDraft??details.worktree.text??'';
    let position=0;
    let blocks;
    text.value=draft;

    function reveal() {
      const block=blocks?.[position];
      if (!block) return;
      const prefix=normalizeLineEndings(draft.slice(0,block.start));
      text.setSelectionRange(prefix.length,normalizeLineEndings(draft.slice(0,block.end)).length);
      const lines=prefix.split('\n').length-1;
      text.scrollTop=lines*parseFloat(getComputedStyle(text).lineHeight);
    }

    function updateBlocks() {
      blocks=window.branchworkConflictBlocks.parse(draft,details.markerSize);
      const count=blocks?.length||0;
      position=Math.max(0,Math.min(position,count-1));
      tools.hidden=!count;
      previous.disabled=position===0;
      next.disabled=position+1>=count;
      status.textContent=count ? 'Conflict '+(position+1)+' of '+count
        : blocks===null ? 'The text has unmatched or mixed conflict markers. Review it before staging.' : 'No conflict blocks detected.';
      updateSubmit(blocks,true);
    }

    function syncChoice() {
      editor.hidden=choice.value!=='edit';
      form.querySelector('[data-delete-note]').hidden=choice.value!=='delete';
      updateSubmit(blocks,true);
      if (choice.value==='edit') reveal();
    }

    choice.onchange=syncChoice;
    text.addEventListener('input',()=>{
      draft=window.branchworkConflictBlocks.applyTextEdit(draft,text.value);
      updateBlocks();
    });
    tools.addEventListener('click',event=>{
      const button=event.target.closest('button');
      const block=blocks?.[position];
      if (!button || !block) return;
      if (button.dataset.takeConflict) {
        const atEnd=position===blocks.length-1;
        const choice=button.dataset.takeConflict;
        const replacement=choice==='both'?block.ours+block.theirs:block[choice];
        draft=draft.slice(0,block.start)+replacement+draft.slice(block.end);
        text.value=draft;
        updateBlocks();
        if (tools.hidden) text.focus();
        else status.textContent=(atEnd?'Previous remaining block. ':'Next remaining block. ')+status.textContent;
      } else {
        position+=button===next?1:-1;
        updateBlocks();
        if (button.disabled) (button===next?previous:next).focus();
      }
      reveal();
    });
    updateBlocks();
    if (blocks?.length || preservedDraft!==undefined) choice.value='edit';
    syncChoice();
    return {
      edited:()=>draft===(details.worktree.text??'')?undefined:draft,
      body:()=>{
        if (choice.value!=='edit') return '';
        if (blocks?.length) throw Error('Resolve the remaining conflict blocks before staging the edited text.');
        return draft;
      }
    };
  }

  async function openConflict(file,source,reviewed,preservedDraft) {
    if(s.busy||document.querySelector('dialog[open]')) return;
    const originalRows=source?.closest('[data-file-area]')?.querySelectorAll('[data-conflict-file]')||[];
    const position=Math.max(0,[...originalRows].indexOf(source));
    const details=reviewed??await req('action',{op:'conflict',file});
    if(document.querySelector('dialog[open]')) return;
    const current='<p class="sub">'+esc(s.status.repo)+' · '+esc(details.operation||'Conflict resolution')+'</p>'+
      '<p><code>'+esc(file)+'</code></p>'+
      (preservedDraft!==undefined?'<p class="sub" role="status">Review reloaded. Your edited text is still in the editor.</p>':'')+
      (details.operation==='rebase'
        ? '<p class="sub">During a rebase, Ours includes the branch you’re rebasing onto. Theirs is the commit Git is replaying.</p>'
        : details.operation==='revert'
          ? '<p class="sub">During a revert, Ours is the current checkout. Theirs is the version before the commit you’re undoing.</p>':'');
    const previews=versionMarkup(details);
    function focusHeading(box) {
      const title=box.querySelector('h2');
      title.tabIndex=-1;
      title.focus({preventScroll:true});
      box.scrollTop=0;
    }
    if(!details.choices.length) {
      const box=document.createElement('dialog');
      box.className='branch-form operation-form recovery-dialog conflict-editor';
      box.setAttribute('aria-label','Review conflict');
      box.innerHTML='<h2>Review conflict</h2>'+current+previews+
        '<p>Resolve this file in your editor, then refresh Branchwork.</p><nav><button class="action">Close</button></nav>';
      box.querySelector('button').onclick=()=>box.close();
      box.addEventListener('close',()=>{box.remove();source?.focus();},{once:true});
      document.body.append(box);
      box.showModal();
      bindVersionComparison(box,details);
      focusHeading(box);
      return;
    }
    const suffix=side=>details.sideNames?.[side]?' · '+details.sideNames[side]:'';
    const deletingSide=details.sides.some(side=>side.stage===2)?'theirs':'ours';
    const choices={worktree:'Stage file as it is on disk',edit:'Save and stage edited contents',
      ours:'Use Ours'+suffix('ours'),theirs:'Use Theirs'+suffix('theirs'),delete:'Accept file deletion'};
    const form=dialog('Resolve conflict',current+previews+
      '<label for="conflict-resolution">Resolution</label><select id="conflict-resolution" required name="choice"><option value="">Choose a resolution</option>'+
      details.choices.map(choice=>'<option value="'+esc(choice)+'">'+esc(choices[choice])+'</option>').join('')+
      '</select><p data-delete-note hidden>'+ (deletingSide==='theirs'?'Theirs':'Ours')+esc(suffix(deletingSide))+
      ' deleted this file. Git will remove this file from the working tree and stage the deletion.</p>'+
      (details.choices.includes('edit')?
        '<div data-resolution-editor hidden><label for="conflict-text">Resolved text</label>'+
        '<p data-conflict-status class="sub" role="status"></p><div class="conflict-block-tools" data-conflict-blocks hidden>'+
        '<div class="iconbtn-group"><button class="iconbtn" type="button" data-conflict-prev aria-label="Previous conflict" title="Previous conflict">'+(window.branchworkIcons?window.branchworkIcons.icon('arrowUp'):'↑')+'<span class="sr-only">Previous conflict</span></button>'+
        '<button class="iconbtn" type="button" data-conflict-next aria-label="Next conflict" title="Next conflict">'+(window.branchworkIcons?window.branchworkIcons.icon('arrowDown'):'↓')+'<span class="sr-only">Next conflict</span></button></div>'+
        '<button class="action" type="button" data-take-conflict="ours">Keep Ours in conflict</button>'+
        '<button class="action" type="button" data-take-conflict="theirs">Keep Theirs in conflict</button>'+
        '<button class="action" type="button" data-take-conflict="both">Keep both in conflict</button></div>'+
        '<textarea id="conflict-text" name="text" wrap="off" rows="12"></textarea></div>':'')+
      '<p data-resolution-warning class="sub" role="status"></p>'+
      '<label data-marker-consent hidden><input type="checkbox" name="keepMarkers"> Stage with remaining conflict markers</label>'+
      '<button type="button" class="action" data-reload-conflict hidden>Reload conflict review</button>',
      'Stage resolution',async ()=>{
        const {choice}=form.elements;
        const body=editor?.body()??'';
        try {
          await req('action',{op:'resolve-conflict',file,token:details.token,choice:choice.value},body);
        } catch(error) {
          form.querySelector('[data-reload-conflict]').hidden=false;
          throw error;
        }
        if (s.view==='changes') s.active={file,area:'staged'};
        return 'Resolved '+file;
      },()=>{
        if (document.activeElement!==document.body || document.querySelector('dialog[open]')) return;
        const visible=$('changesFiles')?.querySelectorAll('[data-conflict-file]')||[];
        const next=visible[Math.min(position,visible.length-1)];
        const fallback=s.conflicts?.length?$('changedFileSearch'):
          $('reviewRecoveryStaged')||document.querySelector('[data-recovery-decision="continue"]');
        (next||fallback)?.focus();
      },()=>editor?.edited()===undefined||window.confirm('Discard your edited conflict draft?'));
    const box=form.closest('dialog');
    box.classList.add('conflict-editor');
    box.addEventListener('close',()=>source?.focus(),{once:true});
    bindVersionComparison(box,details);
    const updateSubmit=bindResolutionSubmit(form,details);
    const editor=form.elements.text ? bindConflictEditor(form,details,preservedDraft,updateSubmit) : null;
    if (!editor) {
      form.elements.choice.onchange=()=>{
        form.querySelector('[data-delete-note]').hidden=form.elements.choice.value!=='delete';
        updateSubmit([],true);
      };
      updateSubmit();
    }
    focusHeading(box);
    const reload=form.querySelector('[data-reload-conflict]');
    const submit=form.querySelector('[type=submit]');
    reload.onclick=async()=>{
      if (s.busy) return;
      reload.disabled=submit.disabled=true;
      try {
        const latest=await req('action',{op:'conflict',file});
        if (!box.open) return;
        const draft=editor?.edited();
        if (draft!==undefined && !latest.choices.includes('edit')) {
          throw Error('The current file no longer supports editing in Branchwork. Copy your draft before closing.');
        }
        box.close();
        await openConflict(file,source,latest,draft);
      } catch(error) {
        if (box.open) form.querySelector('[role=alert]').textContent=error.message;
      } finally {
        reload.disabled=submit.disabled=false;
      }
    };
  }

  document.addEventListener('click',event=>{
    const button=event.target.closest('[data-conflict-file]');
    if(button) openConflict(button.dataset.conflictFile,button).catch(fail);
  });
  window.branchworkRecovery={fileRow,review};
})();

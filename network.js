(() => {
  const labels = {
    checkout: 'Check out tracking branch…',
    fetch: 'Fetch upstream branch…',
    update: 'Update from upstream…',
    'pull-rebase': 'Pull with rebase…',
    'pull-merge': 'Pull with merge…',
    'switch-update': 'Switch and update…',
    'switch-rebase': 'Switch and pull with rebase…',
    push: 'Push to upstream…',
    'push-lease': 'Force push with lease…'
  };
  const buttons = {checkout:'Check out', fetch:'Fetch branch', update:'Update branch',
    'pull-rebase':'Pull with rebase', 'pull-merge':'Pull with merge', 'switch-update':'Switch and update',
    'switch-rebase':'Switch and pull with rebase', push:'Push branch',
    'push-lease':'Force push with lease'};
  const verbs = {fetch:'Fetching', pull:'Pulling', push:'Pushing', delete:'Deleting'};
  const indicator = document.createElement('span');
  indicator.className = 'reponame network-progress';
  indicator.setAttribute('role', 'status');
  indicator.hidden = true;
  document.getElementById('repo').after(indicator);
  const dismiss=document.createElement('button');
  dismiss.type='button';
  dismiss.className='action';
  dismiss.setAttribute('aria-label','Dismiss transfer result');
  dismiss.textContent='Dismiss';
  dismiss.hidden=true;
  indicator.after(dismiss);
  dismiss.onclick=async()=>{
    try {
      await req('network-progress',{},'');
      progressChanged();
    } catch(error) {
      fail(error);
    }
  };
  const pending = new Map();
  let progressRequest = 0;
  let syncRequest = 0;
  let syncRef = '';
  let syncSnapshot = '';
  let syncTarget = null;
  const syncGroup = document.createElement('div');
  syncGroup.className = 'current-branch-network';
  const syncReview = document.createElement('button');
  syncReview.type = 'button';
  syncReview.className = 'action';
  syncReview.hidden = true;
  const syncPrimary = document.createElement('button');
  syncPrimary.type = 'button';
  syncPrimary.className = 'action';
  syncPrimary.hidden = true;
  syncPrimary.setAttribute('aria-haspopup','dialog');
  const sync = document.createElement('details');
  sync.className = 'current-branch-sync';
  const syncToggle = document.createElement('summary');
  syncToggle.className = 'action sync-trigger';
  syncToggle.innerHTML = (window.branchworkIcons ? window.branchworkIcons.icon('syncArrows') : '') + '<span>Sync</span><span class="sr-only"> branch</span>';
  syncToggle.title = 'Sync branch';
  const syncActions = document.createElement('div');
  syncActions.className = 'branch-sync-actions';
  const syncStatus = document.createElement('p');
  syncStatus.className = 'sub branch-sync-status';
  sync.append(syncToggle, syncActions);
  syncGroup.append(syncReview, syncPrimary, sync);
  syncGroup.hidden = true;
  (document.querySelector('.top-utilities') || $('keyboardHelp'))?.before(syncGroup);
  document.addEventListener('pointerdown', event => {
    if (sync.open && !sync.contains(event.target)) sync.open = false;
  });
  sync.addEventListener('keydown', event => {
    if (sync.open && event.key === 'Escape') {
      event.preventDefault();
      sync.open = false;
      syncToggle.focus();
    }
  });

  function syncButton(label, action, operation = false) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'action';
    button.textContent = label;
    button.onclick = () => {
      sync.open = false;
      syncToggle.focus();
      action();
    };
    if (operation) {
      button.dataset.syncOperation = '';
      button.disabled = pending.has(checkoutId) || indicator.dataset.state === 'active';
    }
    return button;
  }

  function commitSyncTarget() {
    const last=s.lastCommit;
    const network=syncTarget?.network;
    return network?.current&&network.counts?.ahead&&last?.id===network.oid&&last.currentRef===syncTarget.ref
      ? syncTarget : null;
  }

  function quickSyncOperation() {
    const network=syncTarget?.network;
    if(network?.publish) return 'publish';
    if(!network?.current) return '';
    const {ahead,behind}=network.counts||{};
    if(ahead&&behind) return '';
    const op=behind?'update':ahead?'push':'fetch';
    return network[op]?op:'';
  }

  const quickSyncLabels={update:'Update…',push:'Push…',fetch:'Fetch…',publish:'Publish branch…'};
  const quickSyncIcons={update:'arrowDown',push:'arrowUp',fetch:'arrowDown',publish:'arrowUp'};
  syncPrimary.onclick=()=>{
    const op=quickSyncOperation();
    if(!op||syncPrimary.disabled) return;
    if(op==='publish') reviewPublishBranch(syncTarget).catch(fail);
    else review(syncTarget,op);
  };

  function refreshSyncActions() {
    const busy=s.busy||pending.has(checkoutId)||indicator.dataset.state==='active';
    const op=quickSyncOperation();
    syncPrimary.hidden=!op;
    syncPrimary.disabled=busy;
    if(op) syncPrimary.innerHTML=(window.branchworkIcons?window.branchworkIcons.icon(quickSyncIcons[op]):'')+'<span>'+quickSyncLabels[op]+'</span>';
    const outgoing=$('reviewOutgoing'), push=$('pushCommitted');
    if(!outgoing||!push) return;
    const target=commitSyncTarget();
    const counts=target?.network.counts;
    outgoing.hidden=!target;
    outgoing.disabled=s.busy;
    if(counts) outgoing.textContent='Review '+counts.ahead.toLocaleString()+
      (counts.ahead===1?' outgoing commit':' outgoing commits');
    push.hidden=!(target?.network.push&&!counts.behind);
    push.disabled=busy;
  }
  window.refreshSyncActions=refreshSyncActions;

  window.reviewCommitPush = () => {
    const target=commitSyncTarget();
    if(!target?.network.push||target.network.counts.behind||s.busy||
      pending.has(checkoutId)||indicator.dataset.state==='active') return;
    review(target,'push');
  };

  window.refreshCurrentBranchSync = async ref => {
    const token = ++syncRequest;
    const repo = checkoutId;
    syncTarget = null;
    refreshSyncActions();
    if (ref !== syncRef) {
      syncRef = ref;
      syncSnapshot = '';
      syncGroup.hidden = true;
      sync.open = false;
    }
    if (!ref?.startsWith('refs/heads/')) return;
    const label = ref.slice('refs/heads/'.length);
    const network = await req('network',{ref,counts:'1'}).catch(() => null);
    if (token !== syncRequest || repo !== checkoutId) return;
    if (!network?.head || network.head.slice(0, network.head.lastIndexOf('@')) !== ref) {
      syncGroup.hidden = true;
      return;
    }
    const {ahead,behind} = network.counts || {};
    const diverged = Boolean(ahead && behind);
    const snapshot = (network.ticket || network.head) + ':' + (ahead || 0) + ':' + (behind || 0);
    syncTarget = {ref,label,network};
    refreshSyncActions();
    const tracking = network.remote+'/'+network.branch;
    const counts = network.counts ? ahead.toLocaleString()+' ahead, '+behind.toLocaleString()+' behind'+(diverged?' (diverged)':'') : '';
    syncGroup.hidden = false;
    syncStatus.hidden = !network.current;
    syncStatus.textContent = counts ? counts+' against local '+tracking : 'Local upstream comparison unavailable. Fetch to update it.';
    syncReview.hidden = !(ahead||behind);
    if (!syncReview.hidden) {
      const indicators = [ahead?'↑'+ahead.toLocaleString():'',behind?'↓'+behind.toLocaleString():''].filter(Boolean);
      syncReview.textContent = 'Review '+indicators.join(' ');
      syncReview.title = syncStatus.textContent;
      syncReview.setAttribute('aria-label','Review upstream commits. '+syncStatus.textContent);
      syncReview.onclick = () => window.branchworkInspection.inspect(undefined,'tracking',{side:behind?'right':'left'}).catch(fail);
    }
    if (snapshot === syncSnapshot) return;
    syncSnapshot = snapshot;
    syncActions.replaceChildren(syncStatus);
    if (network.current) {
      const target = syncTarget;
      const items = diverged
        ? [['fetch','Fetch…'],['pull-rebase','Pull with rebase…'],['pull-merge','Pull with merge…'],['push','Push…'],['push-lease','Force push with lease…']]
        : [['fetch','Fetch…'],['update','Update…'],['pull-rebase','Pull with rebase…'],['pull-merge','Pull with merge…'],['push','Push…']];
      for (const [op, text] of items) {
        if (network[op]) syncActions.append(syncButton(text, () => review(target, op), true));
      }
    } else {
      syncActions.append(syncButton('Set upstream…', () => window.openNetworkSettings({setup:true})));
    }
  };

  function showProgress(progress) {
    const state = progress?.state || '';
    const verb = state === 'active' ? (verbs[progress.operation] || 'Working on') + ' ' : '';
    const target = progress?.branch ? progress.remote + '/' + progress.branch : progress?.remote;
    const message = progress ? verb + target + ' · ' + progress.message : '';
    indicator.hidden = !message;
    dismiss.hidden=!message||state==='active';
    indicator.dataset.state = state;
    indicator.title = message;
    if (indicator.textContent !== message) indicator.textContent = message;
    sync.querySelectorAll('[data-sync-operation]').forEach(button => {
      button.disabled = state === 'active';
    });
    refreshSyncActions();
  }

  async function pollProgress() {
    const token = ++progressRequest;
    const repo = checkoutId;
    const progress = await req('network-progress').catch(() => null);
    if (token === progressRequest && repo === checkoutId) {
      showProgress(progress?.state === 'active' ? progress : pending.get(repo) || progress);
    }
  }

  function progressChanged() {
    window.dispatchEvent(new Event('branchwork-network-progress'));
  }

  window.addEventListener('branchwork-network-progress', pollProgress);
  window.addEventListener('pageshow', pollProgress);
  window.setInterval(pollProgress, 1200);

  function repositoryContext() {
    const {repo, root, branch} = s.status;
    return '<p class="sub" style="overflow-wrap:anywhere">'+esc(repo)+' · Current checkout '+esc(branch)+'<br>'+esc(root)+'</p>';
  }

  async function reviewPublishBranch(target) {
    if(document.querySelector('dialog[open]')) return;
    const settings=await req('network',{op:'settings'});
    if(syncTarget?.ref!==target.ref||syncTarget.network.oid!==target.network.oid||
      !syncTarget.network.publish||document.querySelector('dialog[open]')) return;
    const remotes=settings.remotes.filter(remote=>remote.push.length===1);
    const dialog=document.createElement('dialog');
    dialog.className='branch-form';
    dialog.setAttribute('aria-label','Publish branch');
    dialog.innerHTML='<form><h2>Publish branch</h2>'+repositoryContext()+
      '<p>Create <strong data-branch></strong> on the selected remote and set it as this branch’s upstream.</p>'+
      '<label>Remote<select required><option value="">Choose a remote</option></select></label>'+
      '<p class="sub" data-destination></p><p class="form-error" role="alert"></p>'+
      '<nav><button type="button" class="action">Cancel</button>'+
      '<button type="button" class="action" data-existing hidden>Review existing upstream…</button>'+
      '<button type="submit" class="action primary" disabled>Publish branch</button></nav></form>';
    const form=dialog.querySelector('form'), remote=form.querySelector('select');
    const cancel=form.querySelector('[type=button]'), submit=form.querySelector('[type=submit]');
    const destination=form.querySelector('[data-destination]'), error=form.querySelector('[role=alert]');
    const reviewExisting=form.querySelector('[data-existing]');
    let existing=null;
    form.querySelector('[data-branch]').textContent=target.label+' · '+target.network.oid.slice(0,10);
    for(const option of remotes) remote.add(new Option(option.name,option.name));
    if(remotes.length===1) remote.value=remotes[0].name;
    function describeDestination() {
      const choice=remotes.find(option=>option.name===remote.value);
      destination.textContent=choice?'Push to '+choice.push[0]:
        remotes.length?'':'Publishing requires a remote with a single push destination.';
      reviewExisting.hidden=!existing;
      submit.disabled=!choice||Boolean(existing);
    }
    describeDestination();
    remote.onchange=()=>{
      existing=null;
      error.textContent='';
      describeDestination();
    };
    reviewExisting.onclick=()=>{
      dialog.close();
      window.openNetworkSettings(existing).catch(fail);
    };
    cancel.onclick=()=>dialog.close();
    dialog.oncancel=event=>{if(cancel.disabled) event.preventDefault();};
    dialog.onclose=()=>{
      dialog.remove();
      if(!syncPrimary.hidden&&!syncPrimary.disabled) syncPrimary.focus();
    };
    form.onsubmit=async event=>{
      event.preventDefault();
      if(submit.disabled||pending.has(checkoutId)) return;
      const name=remote.value;
      cancel.disabled=remote.disabled=submit.disabled=true;
      error.textContent='';
      pending.set(checkoutId,{operation:'push',branch:target.label,remote:name,message:'Starting…',state:'active'});
      showProgress(pending.get(checkoutId));
      try {
        const request=req('network',{op:'publish',ref:target.ref,name,ticket:settings.ticket,oid:target.network.oid},'');
        progressChanged();
        const result=await request;
        if(result.existing) {
          existing={remote:name,local:target.ref,upstream:result.trackingRef};
          error.textContent=name+'/'+target.label+' already exists at the push destination.';
          return;
        }
        dialog.close();
        await refresh().catch(fail);
        notify(result.tracked?'Published '+target.label+' to '+name:
          'Published '+target.label+' to '+name+'. Set its upstream in Remotes.');
      } catch(failure) {
        error.textContent=failure.message;
      } finally {
        pending.delete(checkoutId);
        progressChanged();
        cancel.disabled=remote.disabled=false;
        describeDestination();
        if(existing) reviewExisting.focus();
      }
    };
    document.body.append(dialog);
    dialog.showModal();
    (remotes.length>1?remote:cancel).focus();
  }

  function showSyncBlocked(target, op, failure) {
    if (document.querySelector('dialog[open]')) return;
    const active = syncTarget?.ref === target.ref ? syncTarget : target;
    const {network} = active;
    const destination = network.remote + '/' + network.branch;
    const title = op === 'push' ? 'Push rejected for ' + destination
      : op === 'push-lease' ? 'Force push stopped for ' + destination
      : 'Update stopped for ' + active.label;
    const canRebase = Boolean(network.current && network['pull-rebase']);
    const canMerge = Boolean(network.current && network['pull-merge']);
    const canLease = Boolean(op === 'push' && network['push-lease'] && network.upstreamOid);
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form operation-form';
    dialog.setAttribute('aria-label', title);
    dialog.innerHTML = '<form><h2>' + esc(title) + '</h2>' + repositoryContext() +
      '<p>' + esc(failure.message) + '</p>' +
      '<p class="sub">Fetch updates your local view of ' + esc(destination) + ' so you can inspect remote commits before integrating or force-pushing.</p>' +
      '<p class="form-error" role="alert"></p><nav>' +
      '<button type="button" class="action" data-close autofocus>Close</button>' +
      (canRebase ? '<button type="button" class="action" data-rebase>Pull with rebase…</button>' : '') +
      (canMerge ? '<button type="button" class="action" data-merge>Pull with merge…</button>' : '') +
      (canLease ? '<button type="button" class="action" data-lease>Force push with lease…</button>' : '') +
      (network.fetch ? '<button type="submit" class="action primary">Fetch & review changes</button>' : '') +
      '</nav></form>';
    const form = dialog.querySelector('form');
    const close = form.querySelector('[data-close]');
    const rebase = form.querySelector('[data-rebase]');
    const merge = form.querySelector('[data-merge]');
    const lease = form.querySelector('[data-lease]');
    const submit = form.querySelector('[type=submit]');
    const error = form.querySelector('[role=alert]');
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once: true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    close.onclick = () => dialog.close();
    if (rebase) rebase.onclick = () => { dialog.close(); review(active, 'pull-rebase'); };
    if (merge) merge.onclick = () => { dialog.close(); review(active, 'pull-merge'); };
    if (lease) lease.onclick = () => { dialog.close(); review(active, 'push-lease'); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (!submit || submit.disabled) return;
      submit.disabled = close.disabled = true;
      if (rebase) rebase.disabled = true;
      if (merge) merge.disabled = true;
      if (lease) lease.disabled = true;
      error.textContent = '';
      try {
        const latest = await req('network', {ref: active.ref, counts: '1'});
        await req('network', {op: 'fetch', ref: active.ref, head: latest.head, oid: latest.oid, ticket: latest.ticket}, '');
        dialog.close();
        await refresh();
        if (window.branchworkInspection) {
          await window.branchworkInspection.inspect(undefined, 'tracking', {side: 'right'});
        }
      } catch (err) {
        if (dialog.open) error.textContent = err.message;
        else fail(err);
      } finally {
        submit.disabled = close.disabled = false;
        if (rebase) rebase.disabled = false;
        if (merge) merge.disabled = false;
        if (lease) lease.disabled = false;
      }
    };
    dialog.showModal();
  }

  function review(target, op) {
    if (document.querySelector('dialog[open]')) return;
    const {network} = target;
    const destination = network.remote + '/' + network.branch;
    const {ahead, behind} = network.counts || {};
    const diverged = Boolean(ahead && behind);
    const pushDetail = diverged
      ? 'Local tracking shows ' + target.label + ' has diverged (' + ahead.toLocaleString() + ' ahead, ' +
        behind.toLocaleString() + ' behind ' + destination + '). A normal push will be rejected unless you pull first or force-push with lease.'
      : ahead
        ? 'Push ' + ahead.toLocaleString() + (ahead === 1 ? ' outgoing commit' : ' outgoing commits') +
          ' from ' + target.label + ' (' + network.oid.slice(0,8) + ') to ' + destination + '. Git will reject a non-fast-forward push.'
        : 'Push ' + target.label + ' at ' + network.oid.slice(0,8) + ' to branch ' +
          network.branch + ' on remote ' + network.remote + '. Git will reject a non-fast-forward push.';
    const expectedShort = network.upstreamOid ? network.upstreamOid.slice(0,8) : '';
    const details = {
      checkout: 'Create a local branch at ' + target.label + ' (' + network.oid.slice(0,8) +
        '), track ' + destination + ', and switch to it.',
      fetch: 'Fetch ' + destination + ' to update its remote-tracking branch.',
      update: 'Fetch ' + destination + ' and fast-forward the local branch ' + target.label +
        (network.current ? '. Git stops if the update would overwrite local edits.' : ' without switching branches or changing working files.') +
        ' If the branches have diverged, Git will stop.',
      'pull-rebase': 'Fetch ' + destination + ' and replay local commits from ' + target.label +
        ' onto it. Replayed commits get new IDs, and Git pauses if it finds conflicts.',
      'pull-merge': 'Fetch ' + destination + ' and merge it into ' + target.label +
        '. Existing local commits keep their IDs, and Git pauses if it finds conflicts.',
      'switch-update': 'Fetch ' + destination + ' first, then switch to ' + target.label +
        ' and update it by fast-forward only. The current branch stays checked out if the branches have diverged ' +
        'or Git cannot switch safely. Git stops if the update would overwrite local edits.',
      'switch-rebase': 'Fetch ' + destination + ' first, then switch to ' + target.label +
        ' and replay its local commits on the fetched upstream. The current branch stays checked out if Git cannot switch safely. ' +
        'Replayed commits get new IDs. If Git finds conflicts during rebase, it pauses so you can resolve them in Local Changes.',
      push: pushDetail,
      'push-lease': 'Replace ' + destination + (expectedShort ? ' (currently ' + expectedShort + ')' : '') +
        ' with ' + target.label + ' (' + network.oid.slice(0,8) + '). Git uses --force-with-lease so the push stops if anyone else pushed newer commits. The remote’s default branch is protected.'
    };
    const offerLease = op === 'push' && diverged && network['push-lease'] && network.upstreamOid;
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form';
    dialog.setAttribute('aria-label',buttons[op]);
    dialog.innerHTML = '<form><h2>'+esc(buttons[op])+'</h2>'+repositoryContext()+'<p>'+esc(details[op])+'</p>'+
      (op === 'checkout' ? '<label>Local branch name<input name="branch" required autocomplete="off"></label>' : '')+
      '<div class="form-error" role="alert"></div><nav><button type="button" class="action" data-cancel>Cancel</button>'+
      (offerLease ? '<button type="button" class="action" data-switch-lease>Force push with lease…</button>' : '')+
      '<button class="action primary" type="submit">'+esc(buttons[op])+'</button></nav></form>';
    const form = dialog.querySelector('form');
    const input = form.elements.branch;
    const submit = form.querySelector('[type=submit]');
    const cancel = form.querySelector('[data-cancel]');
    const switchLease = form.querySelector('[data-switch-lease]');
    if (input) input.value = network.branch;
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
    cancel.onclick = () => dialog.close();
    if (switchLease) switchLease.onclick = () => { dialog.close(); review(target, 'push-lease'); };
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const name = input?.value || '';
      if (input && !name.trim()) return input.focus();
      const repo = checkoutId;
      const background = op !== 'checkout';
      if (background && pending.has(repo)) return;
      cancel.disabled = submit.disabled = true;
      if (switchLease) switchLease.disabled = true;
      const error = form.querySelector('[role=alert]');
      if (background) {
        const operation = op === 'push' || op === 'push-lease' ? 'push' : ['pull-rebase', 'pull-merge', 'switch-rebase'].includes(op) ? 'pull' : 'fetch';
        pending.set(repo, {operation, branch:network.branch,
          remote:network.remote, message:'Starting…', state:'active'});
        showProgress(pending.get(repo));
        dialog.close();
      } else {
        error.textContent = 'Working…';
      }
      try {
        const params = {op, ref:target.ref, head:network.head, oid:network.oid, ticket:network.ticket};
        if (op === 'push-lease') params.expectedUpstream = network.upstreamOid || '';
        const request = req('network', params, name);
        if (background) progressChanged();
        const result = await request;
        if (dialog.open) dialog.close();
        if (result?.paused) {
          if (repo === checkoutId) {
            await switchView('changes').catch(fail);
            ($('changesFiles')?.querySelector('[data-conflict-file]') || $('changesNav'))?.focus();
          }
          notify((op === 'pull-merge' ? 'Merge paused on ' : 'Rebase paused on ')+(result.branch || target.label)+'. Review Local Changes to continue.');
          return;
        }
        if (result?.ok === false) {
          if (repo === checkoutId) await refresh().catch(fail);
          const message = result.message || 'Git could not integrate '+destination+'.';
          notify(result.switched ? 'Switched to '+(result.branch || target.label)+'. '+message : message);
          return;
        }
        if (repo === checkoutId) await refresh();
        notify(op === 'checkout' ? 'Switched to '+name : op === 'update' ?
          'Updated '+target.label+' from '+destination : op === 'fetch' ? 'Fetched '+destination :
          op === 'pull-rebase' ? 'Rebased '+target.label+' onto '+destination :
          op === 'pull-merge' ? 'Merged '+destination+' into '+target.label :
          op === 'switch-update' ? 'Switched to '+target.label+' and updated it from '+destination :
          op === 'switch-rebase' ? 'Switched to '+target.label+' and rebased it onto '+destination :
          op === 'push-lease' ? 'Force-pushed '+target.label+' to '+destination+' with lease' :
          'Pushed '+target.label+' to '+destination);
      } catch (failure) {
        if (dialog.open) error.textContent = failure.message;
        else notify(buttons[op]+' for '+destination+' failed. '+failure.message);
        if (['push', 'push-lease', 'update', 'pull-rebase', 'pull-merge'].includes(op) && repo === checkoutId) {
          await refresh().catch(() => {});
          const recoverable = (op === 'push' && (failure.message.includes('commits that are missing locally') || failure.message.includes('non-fast-forward')))
            || (op === 'push-lease' && failure.message.includes('remote branch moved'))
            || (op === 'update' && failure.message.includes('diverged'));
          if (recoverable && !dialog.open && repo === checkoutId) {
            showSyncBlocked(target, op, failure);
          }
        }
      } finally {
        if (background) {
          pending.delete(repo);
          progressChanged();
        }
        cancel.disabled = submit.disabled = false;
        if (switchLease) switchLease.disabled = false;
      }
    };
    dialog.showModal();
    (input || cancel).focus();
    input?.select();
  }

  async function reviewRemoteDeletion(target) {
    const repo = checkoutId;
    if (pending.has(repo)) return;
    const {network} = target;
    const params = {op:'delete-remote',ref:target.ref,head:network.head,oid:network.oid,ticket:network.ticket};
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form';
    dialog.setAttribute('aria-label','Delete branch on remote');
    dialog.innerHTML = '<h2>Delete branch on remote</h2>'+repositoryContext()+
      '<p>Remote branch <strong>'+esc(network.remote+'/'+network.branch)+'</strong></p>'+
      '<p role="status">Checking the branch on the remote…</p><p data-details hidden></p>'+
      '<div class="form-error" role="alert"></div><nav><button type="button" class="action">Cancel</button>'+
      '<button type="button" class="action primary" hidden disabled>Delete branch on remote</button></nav>';
    const [cancel, confirm] = dialog.querySelectorAll('button');
    const status = dialog.querySelector('[role=status]');
    const error = dialog.querySelector('[role=alert]');
    const details = dialog.querySelector('[data-details]');
    cancel.onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    document.body.append(dialog);
    dialog.showModal();
    cancel.focus();
    try {
      const {branch, remote, destination, remoteOid, token} = await req('network',params);
      if (!dialog.open) return;
      status.hidden = true;
      details.innerHTML = 'Push destination <span style="overflow-wrap:anywhere">'+esc(destination)+'</span><br>Reviewed tip <code>'+
        esc(remoteOid.slice(0,10))+'</code><br><br>Local branches stay in place.';
      details.hidden = false;
      confirm.hidden = confirm.disabled = false;
      confirm.onclick = async () => {
        if (pending.has(repo)) {
          error.textContent = 'Wait for the current remote operation to finish, then try again.';
          return;
        }
        confirm.disabled = true;
        pending.set(repo, {operation:'delete',remote,branch,message:'Starting…',state:'active'});
        showProgress(pending.get(repo));
        dialog.close();
        try {
          const request = req('network',{...params,token},'');
          progressChanged();
          const result=await request;
          notify('Deleted '+branch+' on '+remote+
            (result.trackingRemoved?'':'. The local tracking ref changed during deletion.'));
          if (repo === checkoutId) await refreshTrackingBranches(result.trackingRemoved?[target.ref]:[]);
        } catch (failure) {
          notify('Deletion on '+remote+' failed. '+failure.message);
        } finally {
          pending.delete(repo);
          progressChanged();
        }
      };
    } catch (failure) {
      if (!dialog.open) return;
      status.hidden = true;
      error.textContent = failure.message;
      cancel.textContent = 'Close';
    }
  }

  window.addNetworkActions = (target, action) => {
    if (!target.network) return;
    for (const op of Object.keys(labels)) {
      if (target.network[op] && (op === 'checkout' || !pending.has(checkoutId))) {
        const label=op==='fetch'&&target.network.kind==='remote'?'Fetch remote branch…':labels[op];
        action(label, () => review(target, op));
      }
    }
    if (target.network.worktree && !pending.has(checkoutId)) {
      action('Update from upstream…',null,'Open the checkout at '+target.network.worktree+' to update this branch.');
      for (const op of ['switch-update', 'switch-rebase']) {
        if (!target.network[op]) {
          action(labels[op],null,'This branch is already checked out at '+target.network.worktree+'.');
        }
      }
      action('Open linked checkout',()=>window.openLinkedWorktree(target.network.worktree));
    }
    if (target.network.kind === 'remote' && target.network.remote && !pending.has(checkoutId)) {
      if (target.network['delete-remote']) action('Delete branch on remote…',()=>reviewRemoteDeletion(target));
      action('Check if tracking branch is stale…',()=>{
        reviewStaleTracking(target.network.remote,()=>$('branchSearch')?.focus(),refreshTrackingBranches,
          target.ref.replace(/^refs\/remotes\//,''));
      });
    }
  };

  function refreshTrackingBranches(deleted) {
    if (branchKinds.get(s.branch)==='remote' && deleted.some(ref=>
      ref===s.branch || ref.slice('refs/'.length)===s.branch || ref.slice('refs/remotes/'.length)===s.branch
    )) s.branch = '';
    return refresh().catch(fail);
  }

  function reviewStaleTracking(remote, returnFocus, onRemoved, initialQuery='') {
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form cleanup-dialog';
    dialog.setAttribute('aria-label','Review stale tracking branches');
    dialog.innerHTML = '<h2>Review stale tracking branches</h2>'+repositoryContext()+
      '<p>Remote <strong>'+esc(remote)+'</strong></p>'+
      '<p data-status class="sub" role="status"></p><p data-error class="form-error" role="alert" tabindex="-1" hidden></p>'+
      '<section data-list><p class="sub">Review local tracking references for branches this remote no longer advertises.</p>'+
      '<div class="stale-toolbar"><input data-query type="search" aria-label="Find stale tracking branches" placeholder="Find stale branches…">'+
      '<button type="button" class="action" data-pick-page>Select page</button></div>'+
      '<p data-count class="sub" aria-live="polite"></p><div data-rows class="cleanup-results"></div>'+
      '<nav><button type="button" class="action" data-refresh>Check remote again</button>'+
      '<button type="button" class="action" data-close>Close</button>'+
      '<button type="button" class="action primary" data-review>Review removal</button></nav></section>'+
      '<section data-confirm hidden><h3>Remove these local tracking references?</h3>'+
      '<p>Branches on the server and local branches stay in place. A local branch using one of these as its upstream will show it as missing.</p>'+
      '<ul class="cleanup-results" data-selection tabindex="0" aria-label="Tracking references selected for removal"></ul><nav>'+
      '<button type="button" class="action" data-back>Back</button>'+
      '<button type="button" class="action primary" data-remove>Remove tracking references</button></nav></section>'+
      '<section data-receipt hidden><ul class="cleanup-results" data-removed tabindex="0" aria-label="Removed tracking references"></ul>'+
      '<nav><button type="button" class="action" data-done>Done</button></nav></section>';
    document.body.append(dialog);
    const find = key => dialog.querySelector('[data-'+key+']');
    const displayRef = ref => ref.slice('refs/remotes/'.length);
    const chosen = new Set();
    const limit = 100;
    let snapshot;
    let visible = [];
    let page = 0;
    let checking = false;
    let applying = false;

    function clearError() {
      find('error').hidden = true;
      find('error').textContent = '';
    }

    function showError(error, focus=false) {
      find('error').textContent = error.message;
      find('error').hidden = false;
      if (focus) find('error').focus();
    }

    function updateSelection() {
      find('review').disabled = !chosen.size || checking;
      find('review').textContent = chosen.size ? 'Review removal ('+chosen.size+')' : 'Review removal';
      find('pick-page').disabled = !visible.length || checking;
      find('pick-page').textContent = visible.length && visible.every(({value})=>chosen.has(value.ref))
        ? 'Clear page' : 'Select page';
    }

    function render() {
      if (!snapshot) return;
      const result = filePage(snapshot.refs,find('query').value,page,ref=>[displayRef(ref.ref),...ref.trackedBy]);
      page = result.page;
      visible = result.items;
      const count = snapshot.refs.length;
      find('count').textContent = (count===result.total ? count : result.total+' of '+count)+
        (count===1?' stale tracking branch':' stale tracking branches');
      find('rows').innerHTML = filePagerMarkup(result,'Stale tracking branch pages','branches')+
        result.items.map(({value:entry,index})=>{
          const name = displayRef(entry.ref);
          const impact = entry.trackedBy.length ? 'Upstream for '+entry.trackedBy.join(', ') : '';
          return '<label class="cleanup-branch"><input type="checkbox" data-ref-index="'+index+'" '+
            (chosen.has(entry.ref)?'checked ':'')+'aria-label="Select '+esc(name)+'">'+
            '<span><strong>'+esc(name)+'</strong><small>'+esc(impact)+'</small></span></label>';
        }).join('')+(count && !result.total?'<p class="empty">No stale tracking branches match this search.</p>':'');
      updateSelection();
    }

    async function load() {
      if (checking || applying) return;
      const restoreFocus = document.activeElement === find('refresh');
      checking = find('refresh').disabled = true;
      snapshot = null;
      visible = [];
      chosen.clear();
      clearError();
      updateSelection();
      find('rows').textContent = find('count').textContent = '';
      find('status').textContent = 'Checking branches on '+remote+'…';
      try {
        snapshot = await req('network',{op:'stale-tracking',name:remote});
        if (!dialog.open) return;
        find('status').textContent = snapshot.refs.length ? '' : 'No stale tracking branches found.';
      } catch (error) {
        if (dialog.open) {
          find('status').textContent = '';
          showError(error);
        }
      } finally {
        checking = find('refresh').disabled = false;
        if (dialog.open) {
          render();
          if (restoreFocus && (document.activeElement === document.body ||
              document.activeElement === dialog)) find('refresh').focus();
        }
      }
    }

    find('query').oninput = ()=>{
      page = 0;
      render();
    };
    find('pick-page').onclick = ()=>{
      const refs = visible.map(({value})=>value.ref);
      if (refs.every(ref=>chosen.has(ref))) refs.forEach(ref=>chosen.delete(ref));
      else if (new Set([...chosen,...refs]).size<=limit) refs.forEach(ref=>chosen.add(ref));
      else {
        showError(Error('Choose at most '+limit+' tracking references at a time.'));
        return;
      }
      clearError();
      render();
    };
    find('rows').onchange = event=>{
      const box = event.target.closest('[data-ref-index]');
      if (!box) return;
      const {ref} = snapshot.refs[Number(box.dataset.refIndex)];
      clearError();
      if (!box.checked) chosen.delete(ref);
      else if (chosen.size<limit) chosen.add(ref);
      else {
        box.checked = false;
        showError(Error('Choose at most '+limit+' tracking references at a time.'));
      }
      updateSelection();
    };
    find('rows').onclick = event=>{
      const button = event.target.closest('[data-file-step]');
      if (!button) return;
      page += Number(button.dataset.fileStep);
      render();
      (find('rows').querySelector('[data-file-step="'+button.dataset.fileStep+'"]:enabled') ||
        find('rows').querySelector('[data-file-step]:enabled') || find('query')).focus({preventScroll:true});
    };
    function showList() {
      clearError();
      find('list').hidden = false;
      find('confirm').hidden = true;
      find('review').focus();
    }
    find('review').onclick = ()=>{
      if (!chosen.size || !snapshot || checking) return;
      const selected = snapshot.refs.filter(entry=>chosen.has(entry.ref));
      find('selection').innerHTML = selected.map(({ref,oid,trackedBy})=>
        '<li><strong>'+esc(displayRef(ref))+'</strong> <code>'+esc(oid.slice(0,10))+'</code>'+
        (trackedBy.length?'<div class="sub">Upstream for '+esc(trackedBy.join(', '))+'</div>':'')+'</li>').join('');
      clearError();
      find('list').hidden = true;
      find('confirm').hidden = false;
      find('remove').textContent = 'Remove '+chosen.size+(chosen.size===1?' tracking reference':' tracking references');
      find('back').focus();
    };
    find('back').onclick = showList;
    find('refresh').onclick = load;
    find('close').onclick = find('done').onclick = ()=>dialog.close();
    find('remove').onclick = async ()=>{
      if (!snapshot || !chosen.size || applying || s.busy) return;
      applying = s.busy = find('back').disabled = find('remove').disabled = true;
      commitState();
      clearError();
      find('status').textContent = 'Checking the remote again before removing references…';
      try {
        const {deleted} = await req('network',{
          op:'stale-tracking',name:remote,ticket:snapshot.ticket
        },[...chosen].join('\0'));
        find('status').textContent = 'Removed '+deleted.length+
          (deleted.length===1?' tracking reference.':' tracking references.');
        const reviewed = new Map(snapshot.refs.map(entry=>[entry.ref,entry]));
        find('removed').innerHTML = deleted.map(ref=>{
          const branches = reviewed.get(ref).trackedBy;
          return '<li>'+esc(displayRef(ref))+
            (branches.length?'<small class="sub">Upstream unavailable for '+esc(branches.join(', '))+'</small>':'')+'</li>';
        }).join('');
        find('confirm').hidden = true;
        find('receipt').hidden = false;
        find('done').focus();
        onRemoved(deleted);
      } catch (error) {
        find('status').textContent = '';
        showError(error,true);
      } finally {
        applying = s.busy = find('back').disabled = find('remove').disabled = false;
        commitState();
      }
    };
    dialog.addEventListener('cancel',event=>{
      if (applying || !find('confirm').hidden) {
        event.preventDefault();
        if (!applying) showList();
      }
    });
    dialog.addEventListener('close',()=>{
      dialog.remove();
      returnFocus();
    },{once:true});
    dialog.showModal();
    find('query').value = initialQuery;
    find('query').focus();
    load();
  }

  window.openNetworkSettings = async (options = {}) => {
    if (document.querySelector('.remote-settings[open]')) return;
    const {setup} = options;
    const handoff = options.upstream ? options : null;
    const repo = checkoutId;
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form remote-settings';
    dialog.style.width = 'min(450px, 95vw)';
    dialog.setAttribute('aria-label','Remotes');
    dialog.innerHTML = '<h2>Remotes</h2>'+repositoryContext()+
      '<p class="sub">For actions on a specific branch, open its branch menu and choose Remote actions.</p>'+
      '<div role="status">Loading remotes…</div><div class="form-error" role="alert"></div>'+
      '<div class="remote-settings-content"></div><nav><button class="action" type="button">Close</button></nav>';
    const content = dialog.querySelector('.remote-settings-content');
    const status = dialog.querySelector('[role=status]');
    const error = dialog.querySelector('[role=alert]');
    const close = dialog.querySelector('nav button');
    let busy = false;
    let selectedRemote = handoff?.remote || '';
    let focusNext = Boolean(handoff || setup);
    let fetchedRemote = '';
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
    document.body.append(dialog);
    dialog.showModal();

    async function load() {
      try {
        const settings = await req('network',{op:'settings'});
        if (!dialog.open) return;
        status.textContent = '';
        render(settings);
      } catch (failure) {
        status.textContent = '';
        error.textContent = failure.message;
      }
    }

    function render(settings) {
      const option = (value, label) => '<option value="'+esc(value)+'">'+esc(label)+'</option>';
      content.innerHTML = '<form><label>Remote<select name="remote">'+option('', 'Add a remote…')+
        settings.remotes.map(remote => option(remote.name, remote.name)).join('')+'</select></label>'+
        '<label>New remote name<input name="remoteName" value="'+(settings.remotes.length ? '' : 'origin')+
        '" autocomplete="off"></label>'+
        '<div class="sub" data-addresses></div><label data-url-kind>URL to change<select name="kind">'+
        option('fetch','Fetch URL')+option('push','Push URL')+'</select></label>'+
        '<label>Git URL or local path<input name="address" required autocomplete="off" spellcheck="false"></label>'+
        '<nav><button type="button" class="action" data-fetch>Fetch branches</button>'+
        '<button type="button" class="action" data-stale>Review stale branches…</button>'+
        '<button type="submit" class="action primary" data-save>Save remote</button></nav></form>'+
        '<h3>Branch upstream</h3><form><label>Local branch<select name="local" aria-label="Local branch" aria-describedby="remote-upstream-status">'+
        option('','Choose a local branch')+settings.localBranches.map(branch => option(branch.ref, branch.name)).join('')+
        '</select></label><p id="remote-upstream-status" data-upstream-status class="sub" role="status" hidden></p>'+
        '<label>Remote-tracking branch<select name="upstream" aria-label="Remote-tracking branch">'+option('','Choose a fetched branch')+
        settings.remoteBranches.map(ref => option(ref, ref.slice('refs/remotes/'.length))).join('')+
        '</select></label><nav><button type="submit" class="action primary">Set upstream</button></nav></form>';
      const [remoteForm, upstreamForm] = content.querySelectorAll('form');
      const remotePicker = remoteForm.elements.remote;
      const name = remoteForm.elements.remoteName;
      const kind = remoteForm.elements.kind;
      const address = remoteForm.elements.address;
      const urls = remoteForm.querySelector('[data-addresses]');
      const fetchButton = remoteForm.querySelector('[data-fetch]');
      const staleButton = remoteForm.querySelector('[data-stale]');
      const save = remoteForm.querySelector('[data-save]');
      const local = upstreamForm.elements.local;
      const upstream = upstreamForm.elements.upstream;
      const upstreamStatus = upstreamForm.querySelector('[data-upstream-status]');
      const setUpstream = upstreamForm.querySelector('button');
      const preferredLocal = handoff?.local || settings.head;
      local.value = settings.localBranches.some(branch => branch.ref === preferredLocal) ? preferredLocal : '';
      const localBranch = () => settings.localBranches.find(branch => branch.ref === local.value);
      const initialBranch = localBranch();
      const missingRemote = setup && initialBranch?.missingUpstream ? settings.remotes.filter(remote =>
        initialBranch.upstream.startsWith('refs/remotes/'+remote.name+'/')) : [];
      const repairRemote = missingRemote.length === 1 ? missingRemote[0].name : '';
      remotePicker.value = settings.remotes.some(remote => remote.name === selectedRemote) ? selectedRemote :
        repairRemote || settings.remotes[0]?.name || '';

      function inHandoff() {
        return handoff && handoff.local === local.value && handoff.remote === remotePicker.value;
      }

      function syncRemote() {
        selectedRemote = remotePicker.value;
        const remote = settings.remotes.find(remote => remote.name === selectedRemote);
        name.closest('label').style.display = remote ? 'none' : '';
        name.required = !remote;
        kind.closest('label').style.display = remote ? '' : 'none';
        fetchButton.style.display = remote ? '' : 'none';
        fetchButton.disabled = pending.has(repo);
        staleButton.hidden = !remote;
        staleButton.disabled = pending.has(repo);
        save.textContent = remote ? 'Save URL' : 'Add remote';
        urls.textContent = remote ? ['Fetch · '+(remote.fetch.join(', ') || 'None'),
          'Push · '+(remote.push.join(', ') || 'None')].join(' | ') : '';
        address.value = '';
      }
      function syncUpstream() {
        const chosen = localBranch();
        const current = chosen?.upstream || '';
        const suggested = inHandoff() ? handoff.upstream : '';
        upstream.value = current || suggested;
        if (!upstream.value) upstream.value = '';
        let message = '';
        if (chosen?.missingUpstream) {
          message = 'Current upstream unavailable · '+current.replace(/^refs\/remotes\//,'');
        } else if (!current && suggested && !upstream.value) {
          message = fetchedRemote === remotePicker.value ?
            'The selected remote’s fetch URL did not return this branch.' :
            'Fetch branches from '+remotePicker.value+' to find this upstream.';
        } else if (!current && suggested) {
          message = 'This upstream uses the selected remote’s fetch URL.';
        } else if (setup && chosen && !current && !settings.remoteBranches.length && remotePicker.value) {
          message = 'Fetch branches before choosing an upstream.';
        }
        upstreamStatus.textContent = message;
        upstreamStatus.hidden = !message;
        setUpstream.disabled = !local.value || !upstream.value;
      }
      remotePicker.onchange = () => {
        syncRemote();
        if (handoff || setup) syncUpstream();
      };
      local.onchange = syncUpstream;
      upstream.onchange = () => { setUpstream.disabled = busy || !local.value || !upstream.value; };
      syncRemote();
      syncUpstream();
      if (focusNext && inHandoff()) {
        (setUpstream.disabled ? fetchButton : setUpstream).focus();
      } else if (focusNext && setup) {
        if (!remotePicker.value) address.focus();
        else if (repairRemote === remotePicker.value && fetchedRemote !== repairRemote && !fetchButton.disabled) fetchButton.focus();
        else if (settings.remoteBranches.length && local.value) upstream.focus();
        else if (settings.remotes.length === 1 && !fetchButton.disabled) fetchButton.focus();
        else remotePicker.focus();
      }
      focusNext = false;

      async function saveSetting(params, body, message) {
        if (busy) return;
        busy = close.disabled = true;
        const inputs = Array.from(content.querySelectorAll('button, input, select')).filter(control => !control.disabled);
        inputs.forEach(control => { control.disabled = true; });
        error.textContent = '';
        try {
          await req('network',{...params,ticket:settings.ticket},body);
          status.textContent = message;
          focusNext = Boolean(setup && params.op === 'save-remote');
          await load();
          if (repo === checkoutId) await refresh();
          notify(message);
        } catch (failure) {
          error.textContent = failure.message;
        } finally {
          busy = close.disabled = false;
          inputs.forEach(control => { control.disabled = false; });
        }
      }

      remoteForm.onsubmit = event => {
        event.preventDefault();
        const nameToSave = remotePicker.value || name.value;
        selectedRemote = nameToSave;
        saveSetting({op:'save-remote',name:nameToSave,kind:remotePicker.value ? kind.value : 'new'},
          address.value, 'Saved '+nameToSave);
      };
      upstreamForm.onsubmit = event => {
        event.preventDefault();
        saveSetting({op:'set-upstream',ref:local.value},upstream.value,'Updated branch upstream');
      };
      staleButton.onclick = ()=>{
        if (busy || pending.has(repo)) return;
        reviewStaleTracking(remotePicker.value,()=>content.querySelector('[data-stale]')?.focus(),deleted=>{
          load();
          if (repo === checkoutId) refreshTrackingBranches(deleted);
        });
      };
      fetchButton.onclick = async () => {
        if (busy || pending.has(repo)) return;
        const remote = remotePicker.value;
        const stayOpen = setup || inHandoff();
        const controls = stayOpen ? Array.from(content.querySelectorAll('button, input, select'))
          .filter(control => !control.disabled) : [];
        if (stayOpen) {
          busy = close.disabled = true;
          controls.forEach(control => { control.disabled = true; });
          status.textContent = 'Fetching branches from '+remote+'…';
          error.textContent = '';
        } else {
          dialog.close();
        }
        pending.set(repo, {operation:'fetch',remote,branch:'',message:'Starting…',state:'active'});
        showProgress(pending.get(repo));
        let fetched = false;
        try {
          const request = req('network',{op:'fetch-remote',name:remote,ticket:settings.ticket},'');
          progressChanged();
          await request;
          fetched = true;
          if (repo === checkoutId) await refresh().catch(fail);
          notify('Fetched branches from '+remote);
        } catch (failure) {
          const message = 'Fetch from '+remote+' failed. '+failure.message;
          if (stayOpen) error.textContent = message;
          else notify(message);
        } finally {
          pending.delete(repo);
          progressChanged();
          if (stayOpen) {
            busy = close.disabled = false;
            controls.forEach(control => { control.disabled = false; });
            status.textContent = '';
          }
        }
        if (stayOpen && fetched) {
          fetchedRemote = remote;
          focusNext = true;
          await load();
        }
      };
    }
    await load();
  };
})();

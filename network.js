(() => {
  const labels = {
    checkout: 'Check out tracking branch…',
    update: 'Update from upstream…',
    push: 'Push to upstream…'
  };
  const buttons = {checkout:'Check out', update:'Update branch', push:'Push branch'};

  function review(target, op) {
    const {network} = target;
    const destination = network.remote + '/' + network.branch;
    const details = {
      checkout: 'Create a local branch at ' + target.label + ' (' + network.oid.slice(0,8) +
        '), track ' + destination + ', and switch to it.',
      update: 'Fetch ' + destination + ' and fast-forward ' + target.label +
        '. If the branches have diverged, Git will stop.',
      push: 'Push ' + target.label + ' at ' + network.oid.slice(0,8) + ' to branch ' +
        network.branch + ' on remote ' + network.remote + '. Git will reject a non-fast-forward push.'
    };
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form';
    dialog.setAttribute('aria-label',buttons[op]);
    dialog.innerHTML = '<form><h2>'+esc(buttons[op])+'</h2><p>'+esc(details[op])+'</p>'+
      (op === 'checkout' ? '<label>Local branch name<input name="branch" required autocomplete="off"></label>' : '')+
      '<div class="form-error" role="alert"></div><nav><button type="button" class="action">Cancel</button>'+
      '<button class="action primary" type="submit">'+esc(buttons[op])+'</button></nav></form>';
    const form = dialog.querySelector('form');
    const input = form.elements.branch;
    const submit = form.querySelector('[type=submit]');
    const cancel = form.querySelector('[type=button]');
    if (input) input.value = network.branch;
    document.body.append(dialog);
    dialog.addEventListener('close', () => dialog.remove(), {once:true});
    dialog.addEventListener('keydown', event => event.stopPropagation());
    dialog.addEventListener('cancel', event => { if (submit.disabled) event.preventDefault(); });
    cancel.onclick = () => dialog.close();
    form.onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      const name = input?.value || '';
      if (input && !name.trim()) return input.focus();
      cancel.disabled = submit.disabled = true;
      const error = form.querySelector('[role=alert]');
      error.textContent = 'Working…';
      try {
        await req('network',{op, ref:target.ref, head:network.head, oid:network.oid, ticket:network.ticket},name);
        dialog.close();
        await refresh();
        notify(op === 'checkout' ? 'Switched to '+name : op === 'update' ?
          'Updated '+target.label+' from '+destination : 'Pushed '+target.label+' to '+destination);
      } catch (failure) {
        if (dialog.open) error.textContent = failure.message;
        else notify(failure.message);
      } finally {
        cancel.disabled = submit.disabled = false;
      }
    };
    dialog.showModal();
    (input || cancel).focus();
    input?.select();
  }

  window.addNetworkActions = (target, action) => {
    if (!target.network) return;
    for (const op of Object.keys(labels)) {
      if (target.network[op]) action(labels[op], () => review(target, op));
    }
  };
})();

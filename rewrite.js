(() => {
  async function rewriteForm(target) {
    const info = await req('rewrite', {ref: target.ref});
    const dialog = document.createElement('dialog');
    dialog.className = 'branch-form';
    dialog.setAttribute('aria-label', 'Rewrite local history');
    dialog.innerHTML = '<form><h2>Rewrite local history</h2><p class="sub"></p>' +
      '<label for="rewriteOp">Action</label><select id="rewriteOp"></select>' +
      '<label for="rewriteMessage">Commit message</label><textarea id="rewriteMessage" rows="5" style="width:100%"></textarea>' +
      '<p class="sub" data-description></p><div role="alert" class="form-error"></div>' +
      '<nav><button class="action" type="button">Cancel</button><button class="action primary" type="submit">Apply</button></nav></form>';
    const form = dialog.querySelector('form');
    const op = form.querySelector('select');
    const message = form.querySelector('textarea');
    const description = form.querySelector('[data-description]');
    const error = form.querySelector('[role=alert]');
    const submit = form.querySelector('[type=submit]');
    const close = form.querySelector('[type=button]');
    if (info.eligible) {
      form.querySelector('p').textContent = info.branch.slice(11) + ' · ' + target.label;
      op.add(new Option('Edit commit message', 'reword'));
      if (info.count > 1) op.add(new Option('Squash through HEAD', 'squash'));
      if (info.canDrop) op.add(new Option('Drop commit', 'drop'));
      message.value = info.message;
      const update = () => {
        const drop = op.value === 'drop';
        message.hidden = form.querySelector('[for=rewriteMessage]').hidden = drop;
        message.required = !drop;
        description.textContent = {
          reword: 'Update the selected message and rewrite its descendants on this branch.',
          squash: 'Combine the ' + info.count + ' commits from the selected commit through HEAD.',
          drop: 'Remove this commit and replay its ' + (info.count - 1) + ' later commits. This can change files in your checkout.'
        }[op.value] + ' The previous branch tip is saved under refs/branchwork/backups/.';
        submit.textContent = {reword: 'Save message', squash: 'Squash commits', drop: 'Drop commit'}[op.value];
      };
      op.onchange = update;
      update();
    } else {
      form.querySelector('p').textContent = info.reason;
      form.querySelectorAll('label, select, textarea, [type=submit]').forEach(el => el.hidden = true);
      close.textContent = 'Close';
    }
    close.onclick = () => dialog.close();
    form.onsubmit = async e => {
      e.preventDefault();
      if (!info.eligible || submit.disabled) return;
      const choice = op.value;
      submit.disabled = close.disabled = op.disabled = true;
      dialog.oncancel = e => e.preventDefault();
      error.textContent = '';
      try {
        await req('rewrite', {ref: target.ref, head: info.head, branch: info.branch, op: choice}, message.value);
        dialog.close();
        await refresh();
        notify('Rewrote local history. Backup tip ' + info.head.slice(0, 10));
      } catch (err) {
        if (dialog.open) error.textContent = err.message;
        else fail(err);
        await refresh().catch(fail);
      } finally {
        submit.disabled = close.disabled = op.disabled = false;
        dialog.oncancel = null;
      }
    };
    document.body.append(dialog);
    dialog.addEventListener('close', () => {dialog.remove(); document.querySelector('.row.sel')?.focus();}, {once:true});
    dialog.showModal();
    (info.eligible ? op : close).focus();
  }
  window.addRewriteActions = (target, action) => {
    if (target.author) action('Rewrite local history…', () => rewriteForm(target));
  };
})();

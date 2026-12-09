(() => {
  const section = document.createElement('section');
  section.setAttribute('aria-label', 'Tags');
  section.innerHTML = '<hr class="rule"><button type="button" class="branch" aria-expanded="false" aria-controls="tagList">' +
    ic('right') + '<strong>Tags</strong><span class="count"></span></button><div id="tagList" hidden></div>';
  $('branches').after(section);

  const toggle = section.querySelector('button');
  const list = section.querySelector('#tagList');
  const count = toggle.querySelector('.count');
  const tagIcon = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M3 3h7l7 7-7 7-7-7z M6 6h1"/></svg>';
  let tags = new Map();
  let previous = '';
  let requestNumber = 0;

  toggle.onclick = () => {
    list.hidden = !list.hidden;
    toggle.setAttribute('aria-expanded', String(!list.hidden));
    toggle.querySelector('svg').style.transform = list.hidden ? '' : 'rotate(90deg)';
  };

  const showCommit = tag => window.openHistoryContext({id: tag.id});
  list.onclick = event => {
    const button = event.target.closest('[data-tag]');
    const tag = button && tags.get(button.dataset.tag);
    if (tag) Promise.resolve().then(() => showCommit(tag)).catch(fail);
  };

  window.refreshTags = async () => {
    const number = ++requestNumber;
    const data = await req('tags');
    if (number !== requestNumber) return;
    const signature = JSON.stringify(data);
    if (signature === previous) return;
    previous = signature;
    tags = new Map(data.map(tag => [tag.name, tag]));
    count.textContent = String(tags.size);
    list.replaceChildren();
    for (const tag of tags.values()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'branch child';
      button.dataset.tag = tag.name;
      button.title = tag.name + ' · ' + tag.subject;
      button.innerHTML = tagIcon + '<span class="truncate"></span>';
      button.querySelector('span').textContent = tag.name;
      list.append(button);
    }
    if (!tags.size) {
      const empty = document.createElement('div');
      empty.className = 'sub';
      empty.style.padding = '6px 12px';
      empty.textContent = 'No tags';
      list.append(empty);
    }
  };

  window.getTagObjectMenu = element => {
    const button = element?.closest('[data-tag]');
    const tag = button && tags.get(button.dataset.tag);
    if (!tag) return null;
    const target = {ref: tag.id, label: tag.name};
    return {
      label: tag.name,
      items: [
        ['Show commit details', () => showCommit(tag)],
        ['Compare with HEAD', () => window.branchworkRevisionActions.compare(target, {ref:'HEAD', label:'HEAD'})],
        ['Create patch…', () => window.branchworkInspection.exportPatch(target)],
        ['Create branch here…', () => window.branchworkRevisionActions.branchForm(target)],
        ['Copy tag name', () => window.branchworkRevisionActions.copy(tag.name)],
        ['Show repository at revision', () => window.branchworkInspection.inspect(target, 'tree')],
      ],
    };
  };

  window.refreshTags().catch(fail);
})();

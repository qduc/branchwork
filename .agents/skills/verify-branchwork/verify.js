// Drives the real Branchwork UI in a browser and checks the flows the redesign touched.
// Usage: node verify.js <server-url> <shots-dir>
// The server must run against a disposable demo repo (python3 demo.py atlas), because this commits.
const { chromium } = require('playwright');
const url = process.argv[2] || 'http://127.0.0.1:8080';
const shots = process.argv[3] || '.';
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
};

(async () => {
  const browser = await chromium.launch();
  const errors = [];
  const open = async (scheme, width = 1280) => {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: scheme });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    return page;
  };

  // Workspace -> repository
  let p = await open('dark');
  await p.goto(url + '/');
  await p.waitForSelector('#repos a.repo-name');
  check('workspace lists the sample repository', (await p.textContent('#repos')).includes('atlas'));
  const href = await p.getAttribute('#repos a.repo-name', 'href');
  await p.goto(url + href);
  await p.waitForFunction(() => document.querySelector('#subtitle')?.textContent.includes('16 commits'));
  check('history loads 16 commits', true);
  check('header shows branch next to repo name',
    await p.evaluate(() => {
      const r = document.querySelector('#repo').getBoundingClientRect();
      const c = document.querySelector('#current').getBoundingClientRect();
      return c.left > r.right && c.left - r.right < 300 && document.querySelector('#current').textContent.includes('Checked out: main');
    }));
  check('pagination sits below the list',
    await p.evaluate(() => document.querySelector('#historyPages').getBoundingClientRect().top >
      document.querySelector('#content').getBoundingClientRect().bottom - 2));

  // Filters
  check('filters are collapsed by default', !(await p.isVisible('#historyFilters')));
  await p.click('#filterToggle');
  check('Filters toggle opens the form', await p.isVisible('#historyFilters') && (await p.getAttribute('#filterToggle', 'aria-expanded')) === 'true');
  await p.screenshot({ path: `${shots}/filters-open.png` });
  await p.fill('[name=author]', 'Maya');
  await p.click('#historyFilters button[type=submit]');
  await p.waitForFunction(() => !document.querySelector('#subtitle').textContent.includes('16 commits'));
  check('applying a filter narrows the log and shows a count badge',
    (await p.textContent('#filterCount')).trim() === '1');
  await p.keyboard.press('Escape');
  check('Escape closes the filter form', !(await p.isVisible('#historyFilters')));
  await p.click('#filterToggle');
  await p.click('#clearFilters');
  await p.waitForFunction(() => document.querySelector('#subtitle').textContent.includes('16 commits'));
  check('Clear all restores the full log', await p.isHidden('#filterCount'));

  // Local changes: diff, stage hunk, commit
  await p.goto(url + href + '?view=changes');
  await p.waitForSelector('#changesFiles button.file');
  check('commit box lives in the file column',
    await p.evaluate(() => !!document.querySelector('#changesStack #commit') && !!document.querySelector('#changesStack #changesFiles')));
  await p.click('#changesFiles button.file');
  await p.waitForSelector('#workPatch .pair');
  const unified = await p.evaluate(() => {
    const pair = document.querySelector('#workPatch .pair');
    return getComputedStyle(pair).gridTemplateColumns.split(' ').length === 1;
  });
  check('narrow diff pane renders unified', unified);
  check('diff text is not broken mid-word',
    await p.evaluate(() => [...document.querySelectorAll('#workPatch .code')].every(c => c.getBoundingClientRect().height < 30)));
  await p.screenshot({ path: `${shots}/changes-unified.png` });
  const before = await p.evaluate(() => document.querySelector('#changesNav .count')?.textContent);
  await p.click('[data-hunk-index] button:has-text("Stage hunk")');
  await p.waitForFunction(() => document.querySelector('[data-file-area=staged] .file'));
  check('staging a hunk moves the file to Staged', true, `(unstaged badge was ${before})`);
  await p.fill('#msg', 'Verify redesign');
  await p.click('#commit');
  await p.waitForSelector('.commit-result');
  check('commit succeeds from the new column', (await p.textContent('.commit-result')).includes('Committed to main'));

  // Select-files mode must not shift rows
  await p.reload();
  await p.waitForSelector('#changesFiles button.file');
  const left = () => p.evaluate(() => document.querySelector('#changesFiles button.file').getBoundingClientRect().left);
  const normalLeft = await left();
  await p.click('#toggleFileSelection');
  await p.waitForSelector('.selectable-file');
  const selecting = await p.evaluate(() => document.querySelector('.selectable-file').getBoundingClientRect().left);
  check('select mode keeps rows aligned to the column edge', selecting <= normalLeft + 1, `(rows at ${normalLeft} -> wrapper at ${selecting})`);
  await p.screenshot({ path: `${shots}/changes-select.png` });

  // Wide window -> split diff
  const wide = await open('light', 1900);
  await wide.goto(url + href + '?view=changes');
  await wide.waitForSelector('#changesFiles button.file');
  await wide.click('#changesFiles button.file');
  await wide.waitForSelector('#workPatch .pair');
  check('wide diff pane renders split',
    await wide.evaluate(() => getComputedStyle(document.querySelector('#workPatch .pair')).gridTemplateColumns.split(' ').length === 2));
  await wide.screenshot({ path: `${shots}/changes-split-light.png` });

  // Themes and narrow layout
  const bgDark = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const bgLight = await wide.evaluate(() => getComputedStyle(document.body).backgroundColor);
  check('light and dark themes differ', bgDark !== bgLight, `${bgDark} vs ${bgLight}`);
  const narrow = await open('dark', 640);
  await narrow.goto(url + href + '?view=changes');
  await narrow.waitForSelector('#changesFiles button.file');
  check('no horizontal page overflow at 640px',
    await narrow.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));

  // Smallest text in the app
  const tiny = await p.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(e => e.offsetWidth && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).length);
  check('no text smaller than 12px', tiny === 0, `(${tiny} elements)`);

  check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})();

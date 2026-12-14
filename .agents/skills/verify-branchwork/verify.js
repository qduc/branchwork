// Drives the real Branchwork UI in a browser and checks the flows the redesign touched.
// Usage: node verify.js <server-url> <shots-dir>
// The server must run against a disposable demo repo (python3 demo.py atlas), because this commits.
let chromium;
try {
  ({ chromium } = require('playwright'));
} catch {
  console.error('verify.js needs the playwright module. Set NODE_PATH to a node_modules that contains it,');
  console.error('e.g. NODE_PATH=$(npm root -g), or another checkout that has playwright installed.');
  process.exit(2);
}
const url = process.argv[2] || 'http://127.0.0.1:8080';
const shots = process.argv[3] || '.';
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
  if (!ok) failed++;
};

// The bundled browser may be absent on machines that drive the system Chrome instead.
const launch = async () => {
  try { return await chromium.launch(); }
  catch (error) {
    if (!/Executable doesn't exist/.test(String(error?.message ?? error))) throw error;
    return chromium.launch({ channel: 'chrome' });
  }
};

(async () => {
  const browser = await launch();
  const errors = [];
  const open = async (scheme, width = 1280) => {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, colorScheme: scheme });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(String(e)));
    page.on('console', m => m.type() === 'error' && errors.push(m.text()));
    page.on('response', r => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} ${r.url()}`); });
    return page;
  };
  const commits = p => p.evaluate(() => document.body.innerText.match(/(\d+) commits?/)?.[1] ?? '');

  // Workspace -> repository
  const p = await open('dark');
  await p.goto(url + '/');
  await p.waitForSelector('#repos .repository-open');
  check('workspace lists the sample repository', (await p.textContent('#repos')).includes('atlas'));
  await p.click('#repos .repository-open');
  await p.waitForFunction(() => /16 commits?/.test(document.body.innerText));
  check('history loads 16 commits', true);
  check('top bar shows the repository and its branch',
    await p.evaluate(() => {
      const top = document.querySelector('header.checkout-top')?.textContent ?? '';
      return top.includes('atlas') && top.includes('main');
    }));

  // Filters
  const author = p.getByPlaceholder('Name or email');
  check('filters are collapsed by default', !(await author.isVisible()));
  await p.getByRole('button', { name: 'Toggle history filters' }).click();
  check('Filters toggle opens the form', await author.isVisible());
  await p.screenshot({ path: `${shots}/filters-open.png` });
  await author.fill('Maya');
  await p.getByRole('button', { name: 'Apply' }).click();
  await p.waitForFunction(() => /5 commits?/.test(document.body.innerText));
  check('applying an author filter narrows the log and shows the filter chip',
    await p.getByText('Author · Maya').isVisible());
  await p.keyboard.press('Escape');
  check('Escape closes the filter form', !(await author.isVisible()));
  await p.getByRole('button', { name: 'Toggle history filters' }).click();
  await p.getByRole('button', { name: 'Clear' }).click(); // Clear applies the empty filter and closes the form
  await p.waitForFunction(() => /16 commits?/.test(document.body.innerText));
  check('Clear restores the full log', true);

  // Local changes: diff, word highlight, stage hunk, commit
  await p.getByRole('button', { name: /^Local changes/ }).click();
  await p.waitForSelector('.diff-viewer .patch-hunk, li button');
  await p.getByRole('button', { name: /filters\.js/ }).first().click();
  await p.waitForSelector('.diff-viewer .patch-hunk');
  check('commit box lives in the file column', await p.getByPlaceholder('Commit message').isVisible());
  check('wide diff pane renders split', await p.locator('.diff-viewer.split').isVisible());
  const marks = await p.evaluate(() => ({
    words: document.querySelectorAll('.diff-viewer .word-change').length,
    del: [...document.querySelectorAll('.diff-code.del code')].some(c => c.textContent.includes('maxDistanceKm: 20,')),
    add: [...document.querySelectorAll('.diff-code.add code')].some(c => c.textContent.includes('maxDistanceKm: 12,')),
  }));
  check('changed words are highlighted without altering the line text', marks.words > 0 && marks.del && marks.add, `(${marks.words} highlights)`);
  await p.screenshot({ path: `${shots}/changes-split.png` });

  // Select mode must not shift rows
  const firstRow = p.getByRole('button', { name: /filters\.js/ }).first();
  const left = async () => (await firstRow.boundingBox()).x;
  const normalLeft = await left();
  await p.getByRole('button', { name: 'Select files' }).click();
  await p.waitForTimeout(200);
  check('select mode keeps rows aligned to the column edge', (await left()) <= normalLeft + 1, `(rows at ${normalLeft} -> ${await left()})`);
  await p.screenshot({ path: `${shots}/changes-select.png` });
  await p.getByRole('button', { name: 'Select files' }).click();

  // Stage a hunk, then commit from the composer
  await p.getByRole('button', { name: 'Stage hunk' }).first().click();
  await p.waitForFunction(() => document.body.innerText.includes('Staged'));
  check('staging a hunk moves the file to Staged', true);
  await p.getByPlaceholder('Commit message').fill('Verify redesign');
  await p.locator('#commit').click();
  await p.waitForSelector('.commit-result');
  check('commit succeeds from the composer', (await p.textContent('.commit-result')).includes('Commit created.'));

  // Themes and narrow layout
  const light = await open('light');
  await light.goto(url + '/');
  await light.click('#repos .repository-open');
  await light.getByRole('button', { name: /^Local changes/ }).click();
  await light.waitForTimeout(800);
  // The theme paints :root, not body.
  const bgDark = await p.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  const bgLight = await light.evaluate(() => getComputedStyle(document.documentElement).backgroundColor);
  check('light and dark themes differ', bgDark !== bgLight, `${bgDark} vs ${bgLight}`);

  const narrow = await open('dark', 640);
  await narrow.goto(url + '/');
  await narrow.click('#repos .repository-open');
  await narrow.getByRole('button', { name: /^Local changes/ }).click();
  await narrow.waitForTimeout(800);
  await narrow.getByRole('button', { name: /trails\.md/ }).first().click();
  await narrow.waitForSelector('.diff-viewer .patch-hunk');
  check('narrow diff pane renders unified', !(await narrow.locator('.diff-viewer.split').isVisible()));
  check('no horizontal page overflow at 640px',
    await narrow.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth));
  await narrow.screenshot({ path: `${shots}/changes-unified.png` });

  // Smallest text in the app
  const tiny = await p.evaluate(() => [...document.querySelectorAll('body *')]
    .filter(e => e.offsetWidth && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).length);
  check('no text smaller than 12px', tiny === 0, `(${tiny} elements)`);

  check('no console or page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
  process.exit(failed ? 1 : 0);
})();
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import lockfile from 'proper-lockfile';

// Keep these paths in sync with Cargo's inputs in scripts/build_frontend.rs.
const inputs = [
  '.gitignore',
  'build.mjs',
  'index.html',
  'package.json',
  'pnpm-lock.yaml',
  'src',
  'tsconfig.json',
  'vite.config.ts'
];
const stamp = '.dist-fingerprint';

function fingerprint(paths) {
  const hash = createHash('sha256');
  for (const path of paths) visit(path, hash);
  return hash.digest('hex');
}

function visit(path, hash) {
  hash.update(JSON.stringify(path));
  if (statSync(path).isDirectory()) {
    hash.update('directory');
    for (const name of readdirSync(path).sort()) visit(join(path, name), hash);
  } else {
    hash.update('file').update(createHash('sha256').update(readFileSync(path)).digest());
  }
}

function bundleStamp(source) {
  statSync('dist/index.html');
  return source + '\n' + fingerprint(['dist']) + '\n';
}

function bundleIsCurrent(source) {
  try {
    return readFileSync(stamp, 'utf8') === bundleStamp(source);
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

// Cargo and the Tauri hook can reach this script from separate processes.
const release = await lockfile.lock('build.mjs', {
  lockfilePath: '.dist-build-lock',
  retries: { retries: 120, factor: 1, minTimeout: 500 }
});
try {
  const source = fingerprint(inputs);
  if (!bundleIsCurrent(source)) {
    rmSync(stamp, { force: true });
    const { build } = await import('vite');
    await build();
    if (source !== fingerprint(inputs)) {
      throw new Error('Frontend sources changed during the build. Run the build again.');
    }
    writeFileSync(stamp, bundleStamp(source));
  }
} finally {
  await release();
}

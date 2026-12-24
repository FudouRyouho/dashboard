import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** An empty changeset (`changeset --empty`) waives the check for the whole pull request. */
export function findUncoveredPackages(changedPackages, changesets) {
  if (changesets.some(({ releases }) => releases.length === 0)) return [];
  const covered = new Set(
    changesets.flatMap(({ releases }) => releases.map(({ name }) => name)),
  );
  return changedPackages.filter((name) => !covered.has(name));
}

/** Null for files that belong to the repository root or to a deleted package. */
function owningPackage(root, file) {
  let dir = path.posix.dirname(file);
  while (dir !== '.') {
    const manifest = path.join(root, dir, 'package.json');
    if (existsSync(manifest))
      return JSON.parse(readFileSync(manifest, 'utf8')).name;
    dir = path.posix.dirname(dir);
  }
  return null;
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

/** `changeset status` alone passes when any changeset exists, even for another package. */
function main(baseRef) {
  const root = git('rev-parse', '--show-toplevel');
  const files = git('diff', '--name-only', '-z', `${baseRef}...HEAD`)
    .split('\0')
    .filter(Boolean);
  const changedPackages = [
    ...new Set(files.map((file) => owningPackage(root, file)).filter(Boolean)),
  ].sort();
  if (changedPackages.length === 0) return 0;

  const scratch = mkdtempSync(path.join(tmpdir(), 'changesets-'));
  try {
    const output = path.relative(root, path.join(scratch, 'status.json'));
    const status = spawnSync(
      'pnpm',
      ['exec', 'changeset', 'status', '--since', baseRef, '--output', output],
      { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' },
    );
    if (status.status !== 0) return status.status ?? 1;

    const { changesets } = JSON.parse(
      readFileSync(path.join(scratch, 'status.json'), 'utf8'),
    );
    const uncovered = findUncoveredPackages(changedPackages, changesets);
    if (uncovered.length === 0) return 0;
    console.error(
      `Changed packages without a changeset: ${uncovered.join(', ')}\n` +
        'Run "pnpm changeset", or "pnpm changeset --empty" if nothing deserves a release.',
    );
    return 1;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  process.exitCode = main(process.argv[2] ?? 'master');
}

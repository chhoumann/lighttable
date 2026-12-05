#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIXTURE_DIR = path.dirname(fileURLToPath(import.meta.url));
const MANIFEST_PATH = path.join(FIXTURE_DIR, 'commits.json');
const PINS_PATH = path.join(FIXTURE_DIR, 'pins.json');

function git(repoDir, args, options = {}) {
  const env = {
    ...process.env,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    TZ: 'UTC',
    LC_ALL: 'C',
    ...options.env,
  };
  const baseArgs = [
    '-c', 'init.defaultBranch=main',
    '-c', 'commit.gpgsign=false',
    '-c', 'tag.gpgsign=false',
    '-c', 'core.hooksPath=/dev/null',
    '-c', 'core.autocrlf=false',
    '-c', 'core.filemode=true',
    '-c', 'gc.auto=0',
    ...args,
  ];
  return execFileSync('git', baseArgs, {
    cwd: repoDir,
    env,
    input: options.input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function listFilesSorted(dir, root = dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const files = [];
  for (const entry of entries) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...listFilesSorted(abs, root));
    } else if (entry.isFile()) {
      files.push(path.relative(root, abs));
    }
  }
  return files;
}

function pruneEmptyDirs(dir, stopAt) {
  let current = dir;
  while (current !== stopAt && current.startsWith(stopAt + path.sep)) {
    if (!fs.existsSync(current)) break;
    if (fs.readdirSync(current).length > 0) break;
    fs.rmdirSync(current);
    current = path.dirname(current);
  }
}

function copyOverlay(overlayDir, destDir) {
  const relFiles = listFilesSorted(overlayDir);
  for (const rel of relFiles) {
    const src = path.join(overlayDir, rel);
    const dst = path.join(destDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    const content = fs.readFileSync(src);
    fs.writeFileSync(dst, content, { mode: 0o644 });
  }
}

function ensureCleanEmptyTarget(destDir) {
  if (fs.existsSync(destDir)) {
    const stat = fs.statSync(destDir);
    if (!stat.isDirectory()) {
      throw new Error(`Destination exists and is not a directory: ${destDir}`);
    }
    if (fs.readdirSync(destDir).length > 0) {
      throw new Error(`Destination directory is not empty: ${destDir}`);
    }
  } else {
    fs.mkdirSync(destDir, { recursive: true });
  }
}

export function buildRepo(destDir) {
  const resolvedDest = path.resolve(destDir);
  ensureCleanEmptyTarget(resolvedDest);

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  const defaultBranch = manifest.defaultBranch || 'main';
  const authorName = manifest.author.name;
  const authorEmail = manifest.author.email;

  git(resolvedDest, ['init', '--initial-branch', defaultBranch]);
  git(resolvedDest, ['config', 'user.name', authorName]);
  git(resolvedDest, ['config', 'user.email', authorEmail]);
  git(resolvedDest, ['config', 'commit.gpgsign', 'false']);
  git(resolvedDest, ['config', 'core.autocrlf', 'false']);

  const shaById = new Map();
  const createdBranches = new Set();

  for (const spec of manifest.commits) {
    const branch = spec.branch;
    if (spec.parent === null) {
      createdBranches.add(branch);
    } else {
      const parentSha = shaById.get(spec.parent);
      if (!parentSha) {
        throw new Error(`Unknown parent commit id "${spec.parent}" for "${spec.id}"`);
      }
      if (!createdBranches.has(branch)) {
        git(resolvedDest, ['checkout', '-b', branch, parentSha]);
        createdBranches.add(branch);
      } else {
        git(resolvedDest, ['checkout', branch]);
        const currentHead = git(resolvedDest, ['rev-parse', 'HEAD']).trim();
        if (currentHead !== parentSha) {
          throw new Error(
            `Branch "${branch}" is at ${currentHead}, expected parent ${parentSha} (${spec.parent})`
          );
        }
      }
    }

    for (const rename of spec.renames || []) {
      const [fromRel, toRel] = rename;
      const fromAbs = path.join(resolvedDest, fromRel);
      const toAbs = path.join(resolvedDest, toRel);
      if (!fs.existsSync(fromAbs)) {
        throw new Error(`Cannot rename missing path "${fromRel}" in commit "${spec.id}"`);
      }
      fs.mkdirSync(path.dirname(toAbs), { recursive: true });
      fs.renameSync(fromAbs, toAbs);
      pruneEmptyDirs(path.dirname(fromAbs), resolvedDest);
    }

    for (const delRel of spec.deletes || []) {
      const delAbs = path.join(resolvedDest, delRel);
      fs.rmSync(delAbs, { recursive: true, force: true });
      pruneEmptyDirs(path.dirname(delAbs), resolvedDest);
    }

    if (spec.overlay) {
      const overlayAbs = path.join(FIXTURE_DIR, spec.overlay);
      if (!fs.existsSync(overlayAbs)) {
        throw new Error(`Missing overlay directory "${spec.overlay}" for commit "${spec.id}"`);
      }
      copyOverlay(overlayAbs, resolvedDest);
    }

    git(resolvedDest, ['add', '-A']);
    git(resolvedDest, ['commit', '-F', '-'], {
      input: `${spec.message.trimEnd()}\n`,
      env: {
        GIT_AUTHOR_NAME: authorName,
        GIT_AUTHOR_EMAIL: authorEmail,
        GIT_COMMITTER_NAME: authorName,
        GIT_COMMITTER_EMAIL: authorEmail,
        GIT_AUTHOR_DATE: spec.date,
        GIT_COMMITTER_DATE: spec.date,
      },
    });

    const sha = git(resolvedDest, ['rev-parse', 'HEAD']).trim();
    shaById.set(spec.id, sha);
  }

  git(resolvedDest, ['checkout', defaultBranch]);
  return { destDir: resolvedDest, manifest, shaById };
}

function computeDiffStats(repoDir, baseSha, headSha) {
  const out = git(repoDir, [
    'diff',
    '--diff-algorithm=myers',
    '--find-renames=50%',
    '--numstat',
    `${baseSha}..${headSha}`,
  ]);
  const lines = out.split('\n').filter((line) => line.trim().length > 0);
  let additions = 0;
  let deletions = 0;
  for (const line of lines) {
    const [addStr, delStr] = line.split('\t');
    if (addStr === '-' || delStr === '-') {
      throw new Error(`Binary diff line encountered in numstat: ${line}`);
    }
    additions += Number(addStr);
    deletions += Number(delStr);
  }
  return { files: lines.length, additions, deletions };
}

function collectPins(repoDir, manifest) {
  const branches = {};
  const branchNames = [manifest.defaultBranch, ...manifest.prs.map((pr) => pr.branch)];
  for (const name of branchNames) {
    branches[name] = git(repoDir, ['rev-parse', name]).trim();
  }

  const prs = {};
  for (const pr of manifest.prs) {
    const base = git(repoDir, ['merge-base', pr.baseBranch, pr.branch]).trim();
    const head = branches[pr.branch];
    const diff = computeDiffStats(repoDir, base, head);
    prs[String(pr.number)] = {
      number: pr.number,
      title: pr.title,
      branch: pr.branch,
      base,
      head,
      diff,
    };
  }
  return { branches, prs };
}

function runFixtureTests(repoDir, refName) {
  git(repoDir, ['checkout', '--quiet', refName]);
  const output = execFileSync(process.execPath, ['--test', '--test-reporter=tap'], {
    cwd: repoDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const totalMatch = output.match(/# tests (\d+)/);
  const passMatch = output.match(/# pass (\d+)/);
  const failMatch = output.match(/# fail (\d+)/);
  const total = totalMatch ? Number(totalMatch[1]) : 0;
  const pass = passMatch ? Number(passMatch[1]) : 0;
  const fail = failMatch ? Number(failMatch[1]) : 0;
  if (fail > 0 || total === 0 || pass !== total) {
    throw new Error(`Tests failed at ${refName}: pass=${pass}, fail=${fail}, total=${total}\n${output}`);
  }
  return { total, pass, fail };
}

function failMismatch(label, expected, actual) {
  console.error(`MISMATCH in ${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  process.exit(1);
}

function checkFixture() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acme-ledger-check-'));
  try {
    const { manifest } = buildRepo(tmpDir);
    const actual = collectPins(tmpDir, manifest);
    if (!fs.existsSync(PINS_PATH)) {
      console.error(`Missing pins file: ${PINS_PATH}`);
      process.exit(1);
    }
    const expected = JSON.parse(fs.readFileSync(PINS_PATH, 'utf8'));

    for (const [branch, expSha] of Object.entries(expected.branches || {})) {
      const actSha = actual.branches[branch];
      if (actSha !== expSha) {
        failMismatch(`branches.${branch}`, expSha, actSha);
      }
    }
    for (const branch of Object.keys(actual.branches)) {
      if (!(branch in (expected.branches || {}))) {
        failMismatch(`branches.${branch}`, undefined, actual.branches[branch]);
      }
    }

    for (const [key, expPr] of Object.entries(expected.prs || {})) {
      const actPr = actual.prs[key];
      if (!actPr) {
        failMismatch(`prs.${key}`, expPr, undefined);
      }
      for (const field of ['number', 'title', 'branch', 'base', 'head']) {
        if (actPr[field] !== expPr[field]) {
          failMismatch(`prs.${key}.${field}`, expPr[field], actPr[field]);
        }
      }
      for (const stat of ['files', 'additions', 'deletions']) {
        if (actPr.diff[stat] !== expPr.diff[stat]) {
          failMismatch(`prs.${key}.diff.${stat}`, expPr.diff[stat], actPr.diff[stat]);
        }
      }
    }
    for (const key of Object.keys(actual.prs)) {
      if (!(key in (expected.prs || {}))) {
        failMismatch(`prs.${key}`, undefined, actual.prs[key]);
      }
    }

    const refsToTest = [
      manifest.defaultBranch,
      ...manifest.prs.map((pr) => pr.branch),
    ];
    const testResults = {};
    for (const ref of refsToTest) {
      testResults[ref] = runFixtureTests(tmpDir, ref);
    }

    console.log('Fixture verification passed.');
    for (const [branch, sha] of Object.entries(actual.branches)) {
      const res = testResults[branch];
      console.log(`  ${branch}: ${sha} (${res.pass}/${res.total} tests passed)`);
    }
    for (const pr of Object.values(actual.prs)) {
      console.log(
        `  PR #${pr.number} (${pr.branch}): ${pr.base.slice(0, 10)}..${pr.head.slice(0, 10)} ` +
        `[${pr.diff.files} files, +${pr.diff.additions} -${pr.diff.deletions}]`
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function writePins() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'acme-ledger-pins-'));
  try {
    const { manifest } = buildRepo(tmpDir);
    const pins = collectPins(tmpDir, manifest);
    fs.writeFileSync(PINS_PATH, `${JSON.stringify(pins, null, 2)}\n`, 'utf8');
    console.log(`Wrote ${PINS_PATH}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--check') {
    checkFixture();
    return;
  }
  if (args.length === 1 && args[0] === '--write-pins') {
    writePins();
    return;
  }
  if (args.length !== 1 || args[0].startsWith('-')) {
    console.error('Usage: node examples/fixture/build.mjs <destDir> | --check');
    process.exit(2);
  }
  const { destDir, manifest } = buildRepo(args[0]);
  const pins = collectPins(destDir, manifest);
  console.log(`Built acme/ledger fixture at ${destDir}`);
  for (const [branch, sha] of Object.entries(pins.branches)) {
    console.log(`  ${branch}: ${sha}`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

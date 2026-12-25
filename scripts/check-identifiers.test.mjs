// Tests of check-identifiers.sh and check-bundle.sh. Run: node --test scripts/check-identifiers.test.mjs
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPTS = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(SCRIPTS);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'check-identifiers-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** Writes the files in a new folder and gives its path. */
function folder(files) {
  const dir = fs.mkdtempSync(path.join(tmp, 'case-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

/** Runs a script. Its git must not see the repository or the hook that this test runs in. */
function run(script, args, cwd, env) {
  const r = spawnSync('bash', [path.join(SCRIPTS, script), ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
      GIT_CEILING_DIRECTORIES: tmp,
      IDENTIFIERS_DENYLIST_EXTRA: '',
      ...env,
    },
  });
  return { status: r.status, out: r.stdout + r.stderr };
}

/** Runs check-identifiers.sh over `files` with the deny-list `entries`. */
function check(entries, files, { args = ['--denylist-only'], env = {} } = {}) {
  const dir = folder({ ...files, 'list.txt': entries.join('\n') + '\n' });
  return run('check-identifiers.sh', ['--require-denylist', ...args, ...Object.keys(files)], dir, {
    IDENTIFIERS_DENYLIST: path.join(dir, 'list.txt'),
    ...env,
  });
}

/** Runs check-bundle.sh over `files`, with the deny-list content from the two CI secrets. */
const checkBundle = (list, extra, files) =>
  run('check-bundle.sh', [folder(files)], REPO, {
    IDENTIFIERS_DENYLIST: list,
    IDENTIFIERS_DENYLIST_EXTRA: extra,
  });

const LEAK = { 'a.txt': 'clean\nat secretorg\nat secretcorrrp\n' };
const CLEAN = { 'a.txt': 'clean\nsecret\n' };

for (const [entry, line] of [
  ['secretorg', 2],
  ['secret(corp|org)', 2],
  ['secretcor+p', 3],
  ['SECRET(corp|org)', 2],
]) {
  test(`the entry ${entry} finds line ${line} and passes a clean file`, () => {
    const leak = check([entry], LEAK);
    assert.equal(leak.status, 1);
    assert.match(leak.out, new RegExp(`^a\\.txt:${line}$`, 'm'));
    assert.deepEqual(check([entry], CLEAN), { status: 0, out: '' });
  });
}

test('an extended entry also covers file names', () => {
  const r = check(['secret(corp|org)'], { 'secretorg.txt': 'clean\n' });
  assert.equal(r.status, 1);
  assert.match(r.out, /in a file name\nsecretorg\.txt:0/);
});

for (const bad of ['[bad', 'bad(', 'bad\\']) {
  test(`the malformed entry ${bad} fails the check and does not disable the other entries`, () => {
    const r = check(['# comment', bad, 'secret(corp|org)'], LEAK);
    assert.equal(r.status, 1);
    assert.match(r.out, /deny-list line 2 is not a valid extended regular expression/);
    assert.match(r.out, /^a\.txt:2$/m);
    // The output goes to a public log, so it holds neither the entry nor the matched text.
    assert.ok(!r.out.includes(bad) && !r.out.includes('secret'), r.out);
    assert.equal(check([bad], CLEAN).status, 1);
  });
}

test('a deny-list with CRLF line ends still matches', () => {
  assert.match(check(['secretorg\r', 'other\r'], LEAK).out, /^a\.txt:2$/m);
});

test('a required deny-list without a pattern fails', () => {
  const r = check(['# comment', ''], CLEAN);
  assert.equal(r.status, 1);
  assert.match(r.out, /the deny-list has no valid pattern/);
});

test('a grep error fails the check, whichever grep call it is', () => {
  const grep = execFileSync('bash', ['-c', 'command -v grep'], { encoding: 'utf8' }).trim();
  // A grep that takes a number for each call and fails with status 2 for one number. The shell makes the file with
  // O_EXCL, so two calls at the same time never get the same number. Not every mkdir gives that guarantee.
  const bin = folder({
    grep: `#!/usr/bin/env bash
n=1
until (set -C; : >"$CALLS/$n") 2>/dev/null; do n=$((n + 1)); done
[ "$n" = "$FAIL_AT" ] && exit 2
exec ${grep} "$@"
`,
  });
  fs.chmodSync(path.join(bin, 'grep'), 0o755);
  const failAt = n => {
    const CALLS = folder({});
    const env = { PATH: `${bin}:${process.env.PATH}`, CALLS, FAIL_AT: String(n) };
    const { status } = check(['secretcorp'], CLEAN, { args: [], env });
    return { status, calls: fs.readdirSync(CALLS).length };
  };
  const { status, calls } = failAt(0);
  assert.equal(status, 0);
  assert.ok(calls >= 6, `one call for each scan and one for the entry, got ${calls}`);
  for (let n = 1; n <= calls; n++) assert.equal(failAt(n).status, 1, `grep call ${n} of ${calls}`);
});

test('check-bundle.sh reads extended entries from both secrets', () => {
  for (const [list, extra] of [
    ['secret(corp|org)', ''],
    ['other', 'none,secretcor+p'],
  ]) {
    const r = checkBundle(list, extra, { 'main.js': 'x="secretcorp"\n' });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /main\.js:1$/m);
  }
  assert.equal(checkBundle('secret(corp|org)', 'secretcor+p', { 'main.js': 'x=1\n' }).status, 0);
});

test('check-bundle.sh fails on a malformed entry in either secret', () => {
  for (const [list, extra] of [
    ['[bad\nother', ''],
    ['other', 'none,[bad'],
  ]) {
    const r = checkBundle(list, extra, { 'main.js': 'x=1\n' });
    assert.equal(r.status, 1, r.out);
    assert.match(r.out, /is not a valid extended regular expression/);
  }
});

test('integrity skip applies only to lockfiles and not to bundles or text files', () => {
  const bundle = check(['secretorg'], { 'main.js': '{"integrity":"sha512-abc","url":"secretorg"}\n' });
  assert.equal(bundle.status, 1, bundle.out);
  assert.match(bundle.out, /^main\.js:1$/m);

  const lock = check(['secretorg'], {
    'package-lock.json': '{\n  "integrity": "sha512-secretorg",\n  "name": "secretorg"\n}\n',
  });
  assert.equal(lock.status, 1, lock.out);
  assert.doesNotMatch(lock.out, /package-lock\.json:2/);
  assert.match(lock.out, /^package-lock\.json:3$/m);
});

test('text extensions are scanned even when they contain NUL bytes', () => {
  const dir = fs.mkdtempSync(path.join(tmp, 'nul-'));
  fs.writeFileSync(path.join(dir, 'main.js'), Buffer.from('a\0secretorg\n'));
  fs.writeFileSync(path.join(dir, 'list.txt'), 'secretorg\n');
  const r = run('check-identifiers.sh', ['--require-denylist', '--denylist-only', 'main.js'], dir, {
    IDENTIFIERS_DENYLIST: path.join(dir, 'list.txt'),
  });
  assert.equal(r.status, 1, r.out);
  assert.match(r.out, /^main\.js:1$/m);
});

test('check-bundle.sh preserves regex quantifiers with commas inside braces', () => {
  const leak = checkBundle('other', 'none,secretcor{2,3}p,last', { 'main.js': 'x="secretcorrrp"\n' });
  assert.equal(leak.status, 1, leak.out);
  assert.match(leak.out, /main\.js:1$/m);
  const clean = checkBundle('other', 'none,secretcor{2,3}p,last', { 'main.js': 'x="secretcorp"\n' });
  assert.equal(clean.status, 0, clean.out);

  for (const extra of ['foo[{],secretorg', 'foo{,secretorg', 'a{2,secretorg']) {
    const r = checkBundle('other', extra, { 'main.js': 'x="secretorg"\n' });
    assert.equal(r.status, 1, `${extra}: ${r.out}`);
    assert.match(r.out, /main\.js:1$/m);
  }
});

test('--all uses NUL-safe listing and --require-denylist fails on empty file list', () => {
  const listDir = folder({ 'list.txt': 'secretorg\n' });
  const listPath = path.join(listDir, 'list.txt');

  const emptyDir = folder({});
  execFileSync('git', ['init', '-q'], { cwd: emptyDir });
  const rEmpty = run('check-identifiers.sh', ['--all', '--require-denylist'], emptyDir, {
    IDENTIFIERS_DENYLIST: listPath,
  });
  assert.equal(rEmpty.status, 1, rEmpty.out);
  assert.match(rEmpty.out, /no files to scan/);

  const spaced = folder({ 'my file.txt': 'secretorg\n' });
  execFileSync('git', ['init', '-q'], { cwd: spaced });
  const rSpaced = run('check-identifiers.sh', ['--all', '--require-denylist', '--denylist-only'], spaced, {
    IDENTIFIERS_DENYLIST: listPath,
  });
  assert.equal(rSpaced.status, 1, rSpaced.out);
  assert.match(rSpaced.out, /^my file\.txt:1$/m);
});

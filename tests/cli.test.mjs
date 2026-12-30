// LockDiff CLI tests — runs the real built CLI (lib/cli/index.js) as a child process.
// Run: node --test tests/cli.test.mjs   (after `npm run build` / prepare)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'lib/cli/index.js');
const FIX = path.join(ROOT, 'tests/fixtures');
const NPM_BASE = path.join(FIX, 'npm/base/package-lock.json');
const NPM_HEAD = path.join(FIX, 'npm/head/package-lock.json');
const NPM_DIFF = path.join(FIX, 'npm/change.diff');
const PNPM_BASE = path.join(FIX, 'pnpm/base/pnpm-lock.yaml');
const PNPM_HEAD = path.join(FIX, 'pnpm/head/pnpm-lock.yaml');
const YARN_BASE = path.join(FIX, 'yarn/base/yarn.lock');
const YARN_HEAD = path.join(FIX, 'yarn/head/yarn.lock');
const YARN_PJ = path.join(FIX, 'yarn/head/package.json');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'lockdiff-cli-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function run(args, opts = {}) {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: opts.cwd || ROOT,
    encoding: 'utf8',
    input: opts.input,
    env: { ...process.env, NO_COLOR: '1', LOCKDIFF_LICENSE: '', LOCKDIFF_GUMROAD_PRODUCT_ID: '', LOCKDIFF_LOCAL_LICENSE_OK: '', ...(opts.env || {}) },
    timeout: 30000,
  });
  return { code: res.status, stdout: res.stdout || '', stderr: res.stderr || '' };
}

test('--help lists real npx commands and no unpublished bare npm name', () => {
  const r = run(['--help']);
  assert.equal(r.code, 0);
  assert.match(r.stdout, /npx --yes github:lovesm0631-glitch\/lockdiff <base-lockfile> <head-lockfile>/);
  assert.match(r.stdout, /--diff change\.diff/);
  assert.match(r.stdout, /--base-ref origin\/main/);
  assert.match(r.stdout, /not a vulnerability scanner/i);
  // "npx lockdiff" appears only in the clone-after-npm-install note, never as the install path
  const bare = r.stdout.split('\n').filter((l) => /npx lockdiff/.test(l));
  assert.equal(bare.length, 1);
  assert.match(bare[0], /inside a clone after npm install/);
  assert.equal(/npm install -g lockdiff|npm i lockdiff/.test(r.stdout), false);
});

test('--version and --template', () => {
  const v = run(['--version']);
  assert.equal(v.code, 0);
  assert.equal(v.stdout.trim(), '0.1.0');
  const t = run(['--template']);
  assert.equal(t.code, 0);
  const obj = JSON.parse(t.stdout);
  assert.equal(obj.version, 1);
  assert.equal(obj.failOn, 'high');
  assert.ok(obj.rules.installScript && obj.rules.licenseChange && obj.rules.registryChange && obj.rules.sizeSurge && obj.rules.nativeBuild);
});

test('two lockfiles: terminal report, gate exit code 1, --out writes md/json/html', () => {
  const out = path.join(TMP, 'out-npm');
  const r = run([NPM_BASE, NPM_HEAD, '--out', out]);
  assert.equal(r.code, 1, 'high flags fail the default gate');
  assert.match(r.stdout, /LockDiff v0\.1\.0 — package-lock\.json · npm v3 · diff/);
  assert.match(r.stdout, /Packages\s+38 → 75\s+\+37 \(\+97\.4%\)/);
  assert.match(r.stdout, /Install script: 4 package\(s\)/);
  assert.match(r.stdout, /License change: 3 package\(s\)/);
  assert.match(r.stdout, /Registry \/ source change: 3 package\(s\)/);
  assert.match(r.stdout, /Native build: 7 package\(s\)/);
  assert.match(r.stdout, /Size surge: 38 → 75 packages/);
  assert.match(r.stdout, /Gate: FAIL — 3 high, 2 medium, 1 low \(fail-on high\)/);
  assert.equal(/\x1b\[/.test(r.stdout), false, 'NO_COLOR keeps the terminal output plain');
  assert.match(r.stderr, /wrote .*lockdiff-report\.\{md,json,html\}/);

  for (const f of ['lockdiff-report.md', 'lockdiff-report.json', 'lockdiff-report.html']) {
    assert.equal(fs.existsSync(path.join(out, f)), true, `${f} written`);
  }
  const json = JSON.parse(fs.readFileSync(path.join(out, 'lockdiff-report.json'), 'utf8'));
  assert.equal(json.tool, 'lockdiff');
  assert.equal(json.summary.added, 44);
  assert.equal(json.flags.length, 6);
  assert.equal(json.sources.base, NPM_BASE);
  assert.equal(json.sources.head, NPM_HEAD);
  const md = fs.readFileSync(path.join(out, 'lockdiff-report.md'), 'utf8');
  assert.match(md, /## 🔒 LockDiff — lockfile change report/);
  assert.match(md, /qs.*MIT → GPL-3\.0-only/);
  const html = fs.readFileSync(path.join(out, 'lockdiff-report.html'), 'utf8');
  assert.match(html, /<title>LockDiff — Lockfile change report<\/title>/);
  assert.match(html, /@media print/);
  assert.equal(/<(script|link)[^>]+(src|href)=["']https?:/.test(html), false);
});

test('--fail-on never exits 0 on the same risky diff; --fail-on medium and low behave', () => {
  assert.equal(run([NPM_BASE, NPM_HEAD, '--fail-on', 'never']).code, 0);
  assert.equal(run([NPM_BASE, NPM_HEAD, '--fail-on', 'medium']).code, 1);
  // identical files → no flags, gate passes
  const same = run([NPM_BASE, NPM_BASE]);
  assert.equal(same.code, 0);
  assert.match(same.stdout, /No risk flags/);
  assert.match(same.stdout, /Gate: PASS/);
  // bad value
  assert.equal(run([NPM_BASE, NPM_HEAD, '--fail-on', 'sometimes']).code, 2);
});

test('--format markdown / json / html prints that format to stdout', () => {
  const md = run([NPM_BASE, NPM_HEAD, '--format', 'markdown']);
  assert.equal(md.code, 1);
  assert.match(md.stdout, /^## 🔒 LockDiff — lockfile change report/);

  const js = run([NPM_BASE, NPM_HEAD, '--format', 'json']);
  assert.equal(js.code, 1);
  const parsed = JSON.parse(js.stdout);
  assert.equal(parsed.summary.headCount, 75);

  const html = run([NPM_BASE, NPM_HEAD, '--format', 'html']);
  assert.equal(html.code, 1);
  assert.match(html.stdout, /^<!doctype html>/);

  const bad = run([NPM_BASE, NPM_HEAD, '--format', 'pdf']);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /Unknown --format/);
});

test('--diff and piped stdin run diff-only analysis', () => {
  const d = run(['--diff', NPM_DIFF, '--format', 'json', '--fail-on', 'never']);
  assert.equal(d.code, 0);
  const parsed = JSON.parse(d.stdout);
  assert.equal(parsed.mode, 'diff-only');
  assert.equal(parsed.summary.partial, true);
  assert.equal(parsed.summary.added, 44);
  assert.equal(parsed.flags.length, 6);
  assert.equal(parsed.sources.diff, NPM_DIFF);

  const diffText = fs.readFileSync(NPM_DIFF, 'utf8');
  const piped = run([], { input: diffText });
  assert.equal(piped.code, 1);
  assert.match(piped.stdout, /npm/);
  assert.match(piped.stdout, /diff \(partial\)/);
  assert.match(piped.stdout, /Install script: 4 package/);

  // a single positional file that is actually a diff is auto-detected
  const auto = run([NPM_DIFF, '--format', 'json', '--fail-on', 'never']);
  assert.equal(JSON.parse(auto.stdout).mode, 'diff-only');
});

test('single lockfile = inventory audit (never fails the gate)', () => {
  const r = run([NPM_HEAD, '--format', 'json']);
  assert.equal(r.code, 0);
  const parsed = JSON.parse(r.stdout);
  assert.equal(parsed.mode, 'inventory');
  assert.equal(parsed.summary.headCount, 75);
  assert.equal(parsed.summary.added, 0);
  assert.equal(parsed.gate.passed, true);
  const rules = parsed.flags.map((f) => f.rule);
  assert.deepEqual(rules, ['license-change', 'install-script']);
  assert.equal(parsed.flags.find((f) => f.rule === 'install-script').count, 4);
  const lic = parsed.flags.find((f) => f.rule === 'license-change');
  assert.deepEqual(lic.items.map((i) => i.name).sort(), ['chart-render', 'qs', 'side-channel']);

  const pnpm = run([PNPM_HEAD]);
  assert.equal(pnpm.code, 0);
  assert.match(pnpm.stdout, /inventory/);
  assert.match(pnpm.stdout, /Install scripts in this lockfile: 2 package/);
  assert.match(pnpm.stdout, /does not record licenses/);
});

test('pnpm pair and yarn pair (with package.json) through the CLI', () => {
  const p = run([PNPM_BASE, PNPM_HEAD, '--format', 'json']);
  assert.equal(p.code, 1);
  const pj = JSON.parse(p.stdout);
  assert.equal(pj.summary.lockType, 'pnpm');
  assert.equal(pj.summary.added, 6);
  assert.equal(pj.summary.updated, 2);
  const pRules = pj.flags.map((f) => f.rule).sort();
  assert.deepEqual(pRules, ['deprecated', 'install-script', 'native-build', 'registry-change']);

  const y = run([YARN_BASE, YARN_HEAD, '--package-json', YARN_PJ, '--format', 'json']);
  assert.equal(y.code, 1);
  const yj = JSON.parse(y.stdout);
  assert.equal(yj.summary.lockType, 'yarn');
  assert.equal(yj.summary.added, 4);
  assert.equal(yj.summary.addedDirect, 2);
  assert.equal(yj.flags.length, 1);
  assert.equal(yj.flags[0].rule, 'registry-change');
  assert.equal(yj.flags[0].items[0].name, 'git-pkg');

  const badType = run([NPM_HEAD, '--type', 'cargo']);
  assert.equal(badType.code, 2);
  assert.match(badType.stderr, /--type must be npm, pnpm or yarn/);
});

test('git refs mode: --base-ref reads lockfiles with git show; --head-ref optional', () => {
  const repo = path.join(TMP, 'repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q', '-b', 'main']);
  git(['config', 'user.email', 'test@example.com']);
  git(['config', 'user.name', 'LockDiff Test']);
  fs.copyFileSync(NPM_BASE, path.join(repo, 'package-lock.json'));
  git(['add', 'package-lock.json']);
  git(['commit', '-q', '-m', 'base']);
  fs.copyFileSync(NPM_HEAD, path.join(repo, 'package-lock.json'));
  git(['add', 'package-lock.json']);
  git(['commit', '-q', '-m', 'head']);

  const r = run(['--base-ref', 'HEAD~1', '--head-ref', 'HEAD', '--format', 'json'], { cwd: repo });
  assert.equal(r.code, 1);
  const j = JSON.parse(r.stdout);
  assert.equal(j.mode, 'diff');
  assert.equal(j.summary.added, 44);
  assert.equal(j.summary.removed, 7);
  assert.equal(j.sources.base, 'HEAD~1:package-lock.json');
  assert.equal(j.sources.head, 'HEAD:package-lock.json');

  // head defaults to the working tree
  const wt = run(['--base-ref', 'HEAD~1', '--format', 'json'], { cwd: repo });
  assert.equal(wt.code, 1);
  assert.equal(JSON.parse(wt.stdout).sources.head, 'working tree:package-lock.json');

  // no lockfile change between two identical commits resolves on main HEAD~1 vs HEAD~1
  const same = run(['--base-ref', 'HEAD', '--head-ref', 'HEAD'], { cwd: repo });
  assert.equal(same.code, 0);
  assert.match(same.stdout, /No lockfile changes between HEAD and HEAD/);

  // changed lockfile in the working tree only
  fs.copyFileSync(NPM_BASE, path.join(repo, 'package-lock.json'));
  git(['add', '-A']);
  git(['commit', '-q', '-m', 'revert to base']);
  const back = run(['--base-ref', 'HEAD~1', '--format', 'json'], { cwd: repo });
  assert.equal(back.code, 0, 'reverting to the old lockfile removes packages and trips no high gate');
  const bj = JSON.parse(back.stdout);
  assert.equal(bj.summary.removed, 44);
  assert.equal(bj.summary.added, 7);
});

test('Pro gating: --policy / --baseline / white-label need a license and fail closed', () => {
  const pol = path.join(TMP, 'policy.json');
  fs.writeFileSync(
    pol,
    JSON.stringify({
      version: 1,
      name: 'Acme policy',
      failOn: 'never',
      ignore: [{ rule: 'deprecated', package: 'request-lite', reason: 'accepted' }],
      rules: { sizeSurge: { maxAdded: 100, maxNetPercent: 1000 } },
      customRules: [{ id: 'no-analytics', title: 'No analytics packages', severity: 'high', match: { namePattern: '^analytics-' }, message: 'analytics package added' }],
    })
  );

  const noKey = run([NPM_BASE, NPM_HEAD, '--policy', pol]);
  assert.equal(noKey.code, 2);
  assert.match(noKey.stderr, /--policy, --baseline and the white-label report are LockDiff Pro features/);
  assert.match(noKey.stderr, /lockdiff\.vercel\.app\/pro/);
  assert.equal(noKey.stdout, '');

  const wrongKey = run([NPM_BASE, NPM_HEAD, '--policy', pol, '--license', 'NOT-A-KEY'], { env: { LOCKDIFF_LOCAL_LICENSE_OK: '1' } });
  assert.equal(wrongKey.code, 2);
  assert.match(wrongKey.stderr, /Pro features/);

  const env = { LOCKDIFF_LOCAL_LICENSE_OK: '1' };
  const withKey = run([NPM_BASE, NPM_HEAD, '--policy', pol, '--license', 'LD-TEST-KEY-1', '--format', 'json'], { env });
  assert.equal(withKey.code, 0, 'policy failOn never passes the gate');
  const j = JSON.parse(withKey.stdout);
  assert.equal(j.policyName, 'Acme policy');
  const rules = j.flags.map((f) => f.rule);
  assert.equal(rules.includes('size-surge'), false);
  assert.equal(rules.includes('deprecated'), false);
  assert.equal(rules.includes('custom:no-analytics'), true);
  assert.equal(j.gate.failOn, 'never');
  assert.equal(j.gate.passed, true);

  const baselinePath = path.join(TMP, 'baseline.json');
  fs.writeFileSync(baselinePath, JSON.stringify(j));
  const bl = run([NPM_BASE, NPM_HEAD, '--policy', pol, '--baseline', baselinePath, '--license', 'LD-TEST-KEY-1', '--format', 'json'], { env });
  assert.equal(bl.code, 0);
  const bj = JSON.parse(bl.stdout);
  assert.ok(bj.baseline.matched > 0);
  assert.equal(bj.flags.every((f) => f.newCount === 0), true);

  const wlOut = path.join(TMP, 'out-wl');
  const wl = run([NPM_BASE, NPM_HEAD, '--fail-on', 'never', '--license', 'LD-TEST-KEY-1', '--title', 'Northwind Q4 audit', '--for', 'Northwind Labs', '--by', 'Sangmin Security', '--accent', '#0A7496', '--confidential', '--lang', 'ko', '--out', wlOut], { env });
  assert.equal(wl.code, 0);
  const html = fs.readFileSync(path.join(wlOut, 'lockdiff-report.html'), 'utf8');
  assert.match(html, /Northwind Q4 audit/);
  assert.match(html, /Northwind Labs/);
  assert.match(html, /Sangmin Security/);
  assert.match(html, /대외비/);
  assert.match(html, /--accent: #0A7496/);
  assert.equal(html.includes('LockDiff'), false);

  const wlNoKey = run([NPM_BASE, NPM_HEAD, '--for', 'Northwind Labs']);
  assert.equal(wlNoKey.code, 2);
});

test('bad inputs fail with exit code 2 and a readable message', () => {
  const badPol = path.join(TMP, 'bad-policy.json');
  fs.writeFileSync(badPol, '{"rules":{"installScript":{"severity":"critical"}}}');
  const r1 = run([NPM_BASE, NPM_HEAD, '--policy', badPol, '--license', 'LD-TEST-KEY-1'], { env: { LOCKDIFF_LOCAL_LICENSE_OK: '1' } });
  assert.equal(r1.code, 2);
  assert.match(r1.stderr, /Could not load --policy: Policy Pack: "rules\.installScript\.severity"/);

  const badBl = path.join(TMP, 'bad-baseline.json');
  fs.writeFileSync(badBl, 'not json');
  const r2 = run([NPM_BASE, NPM_HEAD, '--baseline', badBl, '--license', 'LD-TEST-KEY-1'], { env: { LOCKDIFF_LOCAL_LICENSE_OK: '1' } });
  assert.equal(r2.code, 2);
  assert.match(r2.stderr, /Could not load --baseline/);

  const r3 = run(['--bogus-flag']);
  assert.equal(r3.code, 2);
  assert.match(r3.stderr, /Unknown option: --bogus-flag/);

  const r4 = run([path.join(TMP, 'does-not-exist.json'), NPM_HEAD]);
  assert.equal(r4.code, 2);
  assert.match(r4.stderr, /lockdiff: /);

  const broken = path.join(TMP, 'broken.json');
  fs.writeFileSync(broken, '{ "lockfileVersion": 3, "packages": ');
  const r5 = run([broken]);
  assert.equal(r5.code, 2);
  assert.match(r5.stderr, /not valid JSON/);

  const r6 = run([]);
  assert.equal(r6.code, 2);
  assert.match(r6.stderr, /No lockfile input/);
});

test('bin symlink (node_modules/.bin/lockdiff) runs the CLI — regression for symlink main-entry', () => {
  const bins = path.join(TMP, 'bin');
  fs.mkdirSync(bins, { recursive: true });
  const link = path.join(bins, 'lockdiff');
  fs.symlinkSync(CLI, link);
  const res = spawnSync(link, ['--version'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(res.status, 0);
  assert.equal(res.stdout.trim(), '0.1.0');
  const help = spawnSync(link, ['--help'], { encoding: 'utf8', timeout: 15000 });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /LockDiff 0\.1\.0/);
});

test('package.json declares the bin, build scripts and the GitHub-homepage fields', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'lockdiff');
  assert.equal(pkg.bin.lockdiff, './lib/cli/index.js');
  assert.equal(pkg.homepage, 'https://lockdiff.vercel.app');
  assert.equal(pkg.repository.url, 'git+https://github.com/lovesm0631-glitch/lockdiff.git');
  assert.ok(String(pkg.scripts.prepare).includes('scripts/build-lib.mjs'));
  assert.equal(pkg.files.includes('action.yml'), true);
  assert.equal(pkg.license, 'MIT');
});

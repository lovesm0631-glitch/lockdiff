// LockDiff unit tests — lockfile parsers (npm v1/v2/v3, pnpm, yarn v1/Berry), the five risk flags,
// the analyzer, the policy pack, baselines, the diff-only parser and the report renderers.
// Run: node --test tests/unit.test.mjs   (after `npm run build` / lib is built)
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  analyzeDiff,
  analyzeLockfiles,
  classifyLicense,
  DEFAULT_POLICY,
  detectNative,
  detectLockType,
  flagTotals,
  isPlatformBinaryOnly,
  matchGlob,
  normalizePolicy,
  parseLockfile,
  policyTemplate,
  renderHtmlReport,
  renderJson,
  renderMarkdown,
  renderTerminal,
  treeNames,
} from '../lib/core/index.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FIX = path.join(ROOT, 'tests/fixtures');
const read = (p) => fs.readFileSync(path.join(FIX, p), 'utf8');

const npmBaseText = read('npm/base/package-lock.json');
const npmHeadText = read('npm/head/package-lock.json');
const npmBase = parseLockfile(npmBaseText, { filename: 'package-lock.json' });
const npmHead = parseLockfile(npmHeadText, { filename: 'package-lock.json' });
const npmResult = analyzeLockfiles({ base: npmBase, head: npmHead, sources: { base: 'base/package-lock.json', head: 'package-lock.json' } });

const flag = (result, rule) => result.flags.find((f) => f.rule === rule);

/* ------------------------------- license classifier ----------------------- */

test('license classifier: permissive, copyleft, source-available and unknown', () => {
  assert.equal(classifyLicense('MIT').category, 'permissive');
  assert.equal(classifyLicense('Apache-2.0').category, 'permissive');
  assert.equal(classifyLicense('BSL-1.0').category, 'permissive'); // Boost, not Business Source
  assert.equal(classifyLicense('BSD-3-Clause').category, 'permissive');
  assert.equal(classifyLicense('CC0-1.0').category, 'public-domain');
  assert.equal(classifyLicense('LGPL-2.1-only').category, 'weak-copyleft');
  assert.equal(classifyLicense('MPL-2.0').category, 'weak-copyleft');
  assert.equal(classifyLicense('GPL-3.0-only').category, 'strong-copyleft');
  assert.equal(classifyLicense('GPL-2.0-or-later').category, 'strong-copyleft');
  assert.equal(classifyLicense('AGPL-3.0-or-later').category, 'network-copyleft');
  assert.equal(classifyLicense('BUSL-1.1').category, 'source-available');
  assert.equal(classifyLicense('SSPL-1.0').category, 'source-available');
  assert.equal(classifyLicense('CC-BY-NC-SA-4.0').category, 'source-available');
  assert.equal(classifyLicense('UNLICENSED').category, 'source-available');
  assert.equal(classifyLicense('').category, 'unknown');
  assert.equal(classifyLicense('').missing, true);
  assert.equal(classifyLicense('SEE LICENSE IN LICENSE.md').category, 'unknown');
  assert.equal(classifyLicense('Proprietary-Custom-Thing').category, 'unknown');
});

test('license classifier: SPDX expressions — OR is least restrictive, AND strictest', () => {
  assert.equal(classifyLicense('(MIT OR GPL-3.0-only)').category, 'permissive');
  assert.equal(classifyLicense('(MIT AND GPL-3.0-only)').category, 'strong-copyleft');
  assert.equal(classifyLicense('(Apache-2.0 OR LGPL-2.1-only)').category, 'permissive');
  assert.equal(classifyLicense('(LGPL-3.0-only AND MIT)').category, 'weak-copyleft');
  assert.equal(classifyLicense('MIT WITH Classpath-exception-2.0').category, 'permissive');
  const v = classifyLicense('(MIT OR GPL-3.0-only)');
  assert.ok(v.ids.includes('MIT') && v.ids.includes('GPL-3.0-only'));
});

test('glob matcher handles * and ? and is case-insensitive', () => {
  assert.equal(matchGlob('@northwind/*', '@northwind/pdf-worker'), true);
  assert.equal(matchGlob('react-?', 'react-a'), true);
  assert.equal(matchGlob('GPL-*', 'gpl-3.0-only'), true);
  assert.equal(matchGlob('GPL-*', 'LGPL-2.1'), false);
});

/* --------------------------------- parsers -------------------------------- */

test('npm v3 lockfile parses into packages with license, scripts, sources and native hints', () => {
  assert.equal(npmBase.type, 'npm');
  assert.equal(npmBase.lockfileVersion, '3');
  assert.equal(npmBase.packages.length, 38);
  assert.equal(npmHead.packages.length, 75);
  const byName = (list, n) => list.find((p) => p.name === n);

  const express = byName(npmHead.packages, 'express');
  assert.equal(express.direct, true);
  assert.equal(express.version, '4.19.0');
  assert.equal(express.license, 'MIT');
  assert.equal(express.sourceKind, 'registry');
  assert.equal(express.registryHost, 'registry.npmjs.org');
  assert.deepEqual(express.dependencies.slice().sort(), ['accepts', 'array-flatten', 'body-parser', 'cookie', 'debug', 'path-to-regexp', 'setprototypeof', 'statuses', 'type-is', 'utils-merge', 'vary'].sort());

  assert.equal(byName(npmHead.packages, 'accepts').direct, undefined);
  assert.equal(byName(npmHead.packages, 'typescript').direct, true);

  const sharp = byName(npmHead.packages, 'sharp');
  assert.equal(sharp.hasInstallScript, true);
  assert.equal(sharp.native, true);
  assert.ok(sharp.nativeReasons.includes('known native package'));

  const canvas = byName(npmHead.packages, 'canvas-native');
  assert.equal(canvas.native, true);
  assert.ok(canvas.nativeReasons.some((r) => r.includes('node-gyp')));

  const esbuildLinux = byName(npmHead.packages, '@esbuild/linux-x64');
  assert.equal(esbuildLinux.native, true);
  assert.equal(isPlatformBinaryOnly(esbuildLinux.nativeReasons), true);
  assert.equal(esbuildLinux.optional, true);

  const beacon = byName(npmHead.packages, 'analytics-beacon');
  assert.equal(beacon.registryHost, 'registry.example-mirror.dev');

  const fastCrc = byName(npmHead.packages, 'fast-crc');
  assert.equal(fastCrc.sourceKind, 'git');
  assert.match(fastCrc.resolved, /^git\+https:\/\/github\.com\//);

  const minimal = byName(npmHead.packages, 'node-gyp');
  assert.equal(minimal.native, true);

  assert.equal(byName(npmHead.packages, 'request-lite').deprecated, 'request-lite is deprecated — use the built-in fetch API.');
  assert.deepEqual(npmHead.root.dependencies.includes('@northwind/pdf-worker'), true);
});

test('npm v1 lockfile (nested dependencies tree) is parsed too', () => {
  const v1 = JSON.stringify({
    name: 'old-app',
    version: '1.0.0',
    lockfileVersion: 1,
    dependencies: {
      debug: {
        version: '2.6.9',
        resolved: 'https://registry.npmjs.org/debug/-/debug-2.6.9.tgz',
        integrity: 'sha512-x',
        requires: { ms: '2.0.0' },
        dependencies: { ms: { version: '2.0.0', resolved: 'https://registry.npmjs.org/ms/-/ms-2.0.0.tgz' } },
      },
    },
  });
  const parsed = parseLockfile(v1, { filename: 'package-lock.json' });
  assert.equal(parsed.lockfileVersion, '1');
  assert.equal(parsed.packages.length, 2);
  const debug = parsed.packages.find((p) => p.name === 'debug');
  assert.equal(debug.direct, true);
  assert.equal(debug.dependencies[0], 'ms');
  assert.equal(parsed.packages.find((p) => p.name === 'ms').direct, undefined);
  assert.ok(parsed.warnings.some((w) => /no license metadata/i.test(w)));
});

test('pnpm v9 lockfile parses importers, snapshots, requiresBuild, git/tarball sources and os/cpu', () => {
  const base = parseLockfile(read('pnpm/base/pnpm-lock.yaml'), { filename: 'pnpm-lock.yaml' });
  const head = parseLockfile(read('pnpm/head/pnpm-lock.yaml'), { filename: 'pnpm-lock.yaml' });
  assert.equal(base.type, 'pnpm');
  assert.equal(base.lockfileVersion, '9.0');
  assert.equal(base.packages.length, 3);
  assert.equal(head.packages.length, 9);

  const express = head.packages.find((p) => p.name === 'express');
  assert.equal(express.version, '4.19.0');
  assert.equal(express.direct, true);
  assert.deepEqual(express.dependencies.slice().sort(), ['cookie', 'debug']);
  assert.equal(express.sourceKind, 'registry');
  assert.equal(express.hasInstallScript, undefined);

  const worker = head.packages.find((p) => p.name === '@northwind/pdf-worker');
  assert.equal(worker.direct, true);
  assert.equal(worker.hasInstallScript, true);
  assert.equal(worker.requiresBuild, true);
  assert.deepEqual(worker.dependencies.slice().sort(), ['canvas-native', 'old-helper']);

  const nativeBin = head.packages.find((p) => p.name === 'native-binary');
  assert.equal(nativeBin.native, true);
  assert.equal(isPlatformBinaryOnly(nativeBin.nativeReasons), true);
  assert.deepEqual(nativeBin.os, ['linux']);

  const gitPkg = head.packages.find((p) => p.name === 'git-pkg');
  assert.equal(gitPkg.sourceKind, 'git');
  assert.match(gitPkg.resolved, /^git\+ssh:/);

  const hook = head.packages.find((p) => p.name === 'custom-hook');
  assert.equal(hook.registryHost, 'registry.example-mirror.dev');

  const old = head.packages.find((p) => p.name === 'old-helper');
  assert.match(old.deprecated, /no longer maintained/);

  assert.ok(head.warnings.some((w) => /do not record licenses/.test(w) || /does not record licenses/.test(w)));
});

test('yarn v1 lockfile parses blocks, descriptors, git sources and package.json direct deps', () => {
  const base = parseLockfile(read('yarn/base/yarn.lock'), { filename: 'yarn.lock' });
  const head = parseLockfile(read('yarn/head/yarn.lock'), {
    filename: 'yarn.lock',
    packageJson: read('yarn/head/package.json'),
  });
  assert.equal(base.type, 'yarn');
  assert.equal(base.lockfileVersion, '1');
  assert.equal(base.packages.length, 4);
  assert.equal(head.packages.length, 8);
  const cf = head.packages.find((p) => p.name === '@babel/code-frame');
  assert.equal(cf.version, '7.24.2');
  assert.equal(cf.resolved, 'https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.24.2.tgz#5853e3c4b3c5b9a3a3e0a6f1b7e2b2b9b2e2a1b1');
  assert.equal(cf.registryHost, 'registry.yarnpkg.com');
  assert.deepEqual(cf.dependencies.slice().sort(), ['@babel/highlight', 'picocolors']);

  const gitPkg = head.packages.find((p) => p.name === 'git-pkg');
  assert.equal(gitPkg.sourceKind, 'git');

  assert.equal(head.packages.find((p) => p.name === 'git-pkg').direct, true);
  assert.equal(head.packages.find((p) => p.name === 'lodash').direct, true);
  assert.equal(head.packages.find((p) => p.name === 'old-helper').direct, undefined);
  assert.ok(head.warnings.some((w) => /do not record|does not record/i.test(w)));
});

test('yarn Berry lockfile: resolution protocol and dependenciesMeta built flag', () => {
  const berry = `__metadata:
  version: 8
  cacheKey: 10c0

"@northwind/pdf-worker@npm:^1.2.0":
  version: 1.2.6
  resolution: "@northwind/pdf-worker@npm:1.2.6"
  dependencies:
    old-helper: "npm:^1.1.0"
  dependenciesMeta:
    "@northwind/pdf-worker":
      built: true
  checksum: 10c0/abc
  languageName: node
  linkType: hard

"old-helper@npm:^1.1.0":
  version: 1.1.0
  resolution: "old-helper@npm:1.1.1"
  languageName: node
  linkType: hard

"workspace-root@workspace:.":
  version: 0.0.0-use.local
  resolution: "workspace-root@workspace:."
  languageName: unknown
  linkType: soft
`;
  const parsed = parseLockfile(berry, { filename: 'yarn.lock' });
  assert.equal(parsed.lockfileVersion, 'berry');
  assert.equal(parsed.packages.length, 2, 'workspace entry is skipped');
  const w = parsed.packages.find((p) => p.name === '@northwind/pdf-worker');
  assert.equal(w.version, '1.2.6');
  assert.equal(w.hasInstallScript, true);
  assert.deepEqual(w.dependencies, ['old-helper']);
  assert.equal(w.sourceKind, 'registry');
  assert.equal(parsed.packages.find((p) => p.name === 'old-helper').hasInstallScript, undefined);
});

test('detectLockType and parse errors are readable', () => {
  assert.equal(detectLockType('apps/web/package-lock.json', ''), 'npm');
  assert.equal(detectLockType('pnpm-lock.yaml', ''), 'pnpm');
  assert.equal(detectLockType('sub/yarn.lock', ''), 'yarn');
  assert.equal(detectLockType('unknown.txt', '{\n "lockfileVersion": 3, "packages": {} }'), 'npm');
  assert.throws(() => parseLockfile('not a lockfile at all'), /Could not tell which lockfile type/);
  assert.throws(() => parseLockfile('{ broken json', { filename: 'package-lock.json' }), /not valid JSON/);
  assert.throws(() => parseLockfile('', { filename: 'package-lock.json' }), /empty/);
  assert.throws(() => parseLockfile('{}', { filename: 'package-lock.json' }), /neither "packages"/);
});

/* --------------------------------- analyzer -------------------------------- */

test('npm analyzer: summary counts', () => {
  const s = npmResult.summary;
  assert.equal(npmResult.mode, 'diff');
  assert.equal(s.lockType, 'npm');
  assert.equal(s.baseCount, 38);
  assert.equal(s.headCount, 75);
  assert.equal(s.added, 44);
  assert.equal(s.addedDirect, 5);
  assert.equal(s.addedTransitive, 39);
  assert.equal(s.updated, 7);
  assert.equal(s.updatedDirect, 2);
  assert.equal(s.removed, 7);
  assert.equal(s.removedDirect, 1);
  assert.equal(s.unchanged, 24);
  assert.equal(s.net, 37);
  assert.equal(s.addedPercent, 97.4);
  assert.equal(s.partial, false);
});

test('npm analyzer: flag #1 — install scripts (added + gained on update)', () => {
  const f = flag(npmResult, 'install-script');
  assert.ok(f, 'install-script flag exists');
  assert.equal(f.severity, 'high');
  assert.equal(f.count, 4);
  const names = f.items.map((i) => i.name).sort();
  assert.deepEqual(names, ['@northwind/pdf-worker', 'canvas-native', 'debug', 'sharp']);
  const debug = f.items.find((i) => i.name === 'debug');
  assert.equal(debug.kind, 'updated');
  assert.equal(debug.from, '2.6.9');
  assert.equal(debug.to, '2.6.10');
  assert.match(debug.detail, /gains an install script/);
  assert.deepEqual(debug.evidence, ['hasInstallScript: true']);
  const worker = f.items.find((i) => i.name === '@northwind/pdf-worker');
  assert.equal(worker.direct, true);
  assert.match(worker.detail, /runs an install script/);
  // unchanged base packages with install scripts do not show up
  assert.equal(f.items.some((i) => i.name === 'esbuild'), false);
});

test('npm analyzer: flag #2 — license changes (GPL/AGPL high, weak copyleft medium)', () => {
  const f = flag(npmResult, 'license-change');
  assert.ok(f);
  assert.equal(f.severity, 'high');
  assert.equal(f.count, 3);
  const byName = Object.fromEntries(f.items.map((i) => [i.name, i]));
  assert.equal(byName.qs.level, 'high');
  assert.match(byName.qs.detail, /MIT → GPL-3\.0-only/);
  assert.equal(byName.qs.kind, 'updated');
  assert.equal(byName['chart-render'].level, 'high');
  assert.match(byName['chart-render'].detail, /AGPL-3\.0-only/);
  assert.equal(byName['side-channel'].level, 'medium');
  assert.match(byName['side-channel'].detail, /MPL-2\.0/);
  // permissive → permissive updates and untouched packages are not licence flags
  assert.equal(f.items.some((i) => i.name === 'express'), false);
  assert.equal(f.items.some((i) => i.name === 'lodash'), false);
});

test('npm analyzer: flag #3 — native builds, platform binaries are low', () => {
  const f = flag(npmResult, 'native-build');
  assert.ok(f);
  assert.equal(f.severity, 'medium');
  assert.equal(f.count, 7);
  const byName = Object.fromEntries(f.items.map((i) => [i.name, i]));
  assert.equal(byName['canvas-native'].level, 'medium');
  assert.match(byName['canvas-native'].detail, /node-gyp/);
  assert.equal(byName.sharp.level, 'medium');
  assert.equal(byName['@esbuild/linux-x64'].level, 'low');
  assert.equal(byName['@img/sharp-darwin-arm64'].level, 'low');
  assert.equal('@esbuild/darwin-arm64' in byName, true);
  assert.equal('@img/sharp-linux-x64' in byName, true);
  assert.equal('node-gyp' in byName, true);
  // the flag severity is the highest item level (medium), not low
  assert.equal(f.newSeverity, 'medium');
});

test('npm analyzer: flag #4 — size surge on package count', () => {
  const f = flag(npmResult, 'size-surge');
  assert.ok(f);
  assert.equal(f.severity, 'medium');
  assert.equal(f.count, 1);
  assert.equal(f.metrics.added, 44);
  assert.equal(f.metrics.net, 37);
  assert.equal(f.metrics.percent, 97.4);
  assert.match(f.summary, /38 → 75 packages/);
  assert.match(f.summary, /threshold: 25/);
});

test('npm analyzer: flag #5 — registry / source switches', () => {
  const f = flag(npmResult, 'registry-change');
  assert.ok(f);
  assert.equal(f.severity, 'high');
  assert.equal(f.count, 3);
  const byName = Object.fromEntries(f.items.map((i) => [i.name, i]));
  assert.equal(byName['fast-crc'].level, 'high');
  assert.match(byName['fast-crc'].detail, /git source/);
  assert.equal(byName['analytics-beacon'].level, 'medium');
  assert.match(byName['analytics-beacon'].detail, /non-default registry: registry\.example-mirror\.dev/);
  assert.equal(byName.cookie.level, 'medium');
  assert.match(byName.cookie.detail, /registry host changed: registry\.npmjs\.org → registry\.npmmirror\.com/);
  assert.equal(byName.express, undefined, 'unchanged official registry is not flagged');
});

test('npm analyzer: deprecated flag, totals and gate', () => {
  const f = flag(npmResult, 'deprecated');
  assert.ok(f);
  assert.equal(f.severity, 'low');
  assert.equal(f.items[0].name, 'request-lite');
  const totals = flagTotals(npmResult.flags);
  assert.deepEqual(totals, { high: 3, medium: 2, low: 1, info: 0 });
  assert.equal(npmResult.gate.passed, false);
  assert.equal(npmResult.gate.triggered, 'high');
  assert.equal(npmResult.gate.failOn, 'high');
  assert.equal(npmResult.flags.length, 6);
  assert.deepEqual(
    npmResult.flags.map((x) => x.rule),
    ['install-script', 'license-change', 'registry-change', 'native-build', 'size-surge', 'deprecated']
  );
});

test('added dependency tree: direct roots and added children resolve through head lockfile', () => {
  assert.equal(npmResult.tree.length, 5);
  const roots = npmResult.tree.map((n) => n.name).sort();
  assert.deepEqual(roots, ['@northwind/pdf-worker', 'analytics-beacon', 'chart-render', 'fast-crc', 'pdf-export-kit']);
  const kit = npmResult.tree.find((n) => n.name === 'pdf-export-kit');
  assert.equal(kit.children.length, 13);
  assert.equal(kit.added, true);
  const names = treeNames(npmResult.tree);
  assert.equal(names.has('pdf-core@2.1.0'), true);
  assert.equal(names.has('sharp@0.33.2'), true);
  assert.equal(names.has('canvas-native@2.0.0'), true);
  // no cycles / duplicate identity in a single path
  const seen = new Set();
  const stack = [...npmResult.tree];
  while (stack.length) {
    const n = stack.pop();
    assert.ok(n.children.length <= 50);
    stack.push(...n.children);
    seen.add(`${n.name}@${n.version}`);
  }
  assert.ok(seen.size >= 30);
});

test('pnpm analyzer: flags, updates and no license rule without license metadata', () => {
  const pb = parseLockfile(read('pnpm/base/pnpm-lock.yaml'), { filename: 'pnpm-lock.yaml' });
  const ph = parseLockfile(read('pnpm/head/pnpm-lock.yaml'), { filename: 'pnpm-lock.yaml' });
  const r = analyzeLockfiles({ base: pb, head: ph });
  assert.equal(r.summary.lockType, 'pnpm');
  assert.equal(r.summary.baseCount, 3);
  assert.equal(r.summary.headCount, 9);
  assert.equal(r.summary.added, 6);
  assert.equal(r.summary.updated, 2);
  assert.equal(r.summary.removed, 0);
  assert.equal(r.summary.addedDirect, 1);
  assert.equal(r.summary.partial, false);

  const is = flag(r, 'install-script');
  assert.equal(is.severity, 'high');
  assert.deepEqual(is.items.map((i) => i.name).sort(), ['@northwind/pdf-worker', 'canvas-native']);
  assert.ok(is.items.every((i) => i.evidence[0] === 'requiresBuild: true'));

  assert.equal(flag(r, 'license-change'), undefined, 'pnpm lockfile carries no license data');
  assert.ok(r.warnings.some((w) => /does not record license metadata/.test(w)) || r.warnings.some((w) => /no license metadata/i.test(w)));

  const rc = flag(r, 'registry-change');
  assert.equal(rc.severity, 'high');
  const rcNames = Object.fromEntries(rc.items.map((i) => [i.name, i]));
  assert.equal(rcNames['git-pkg'].level, 'high');
  assert.equal(rcNames['custom-hook'].level, 'medium');
  assert.match(rcNames['custom-hook'].detail, /registry\.example-mirror\.dev/);

  const nb = flag(r, 'native-build');
  const nbNames = Object.fromEntries(nb.items.map((i) => [i.name, i]));
  assert.equal(nbNames['canvas-native'].level, 'medium');
  assert.equal(nbNames['native-binary'].level, 'low');
  assert.equal(nb.severity, 'medium');

  const dep = flag(r, 'deprecated');
  assert.equal(dep.items[0].name, 'old-helper');
  assert.equal(flag(r, 'size-surge'), undefined, 'only 6 packages added — below threshold');
  assert.equal(r.gate.triggered, 'high');
});

test('yarn analyzer: git source flagged, updated version counted, no license/script checks', () => {
  const yb = parseLockfile(read('yarn/base/yarn.lock'), { filename: 'yarn.lock' });
  const yh = parseLockfile(read('yarn/head/yarn.lock'), { filename: 'yarn.lock', packageJson: read('yarn/head/package.json') });
  const r = analyzeLockfiles({ base: yb, head: yh });
  assert.equal(r.summary.lockType, 'yarn');
  assert.equal(r.summary.baseCount, 4);
  assert.equal(r.summary.headCount, 8);
  assert.equal(r.summary.added, 4);
  assert.equal(r.summary.addedDirect, 2);
  assert.equal(r.summary.updated, 1);
  assert.equal(r.summary.unchanged, 3);
  const upd = r.changes.find((c) => c.kind === 'updated');
  assert.equal(upd.name, '@babel/code-frame');
  assert.equal(upd.from, '7.23.5');
  assert.equal(upd.to, '7.24.2');

  assert.equal(r.flags.length, 1);
  const rc = flag(r, 'registry-change');
  assert.equal(rc.severity, 'high');
  assert.equal(rc.items[0].name, 'git-pkg');
  assert.equal(flag(r, 'install-script'), undefined);
  assert.equal(flag(r, 'license-change'), undefined);
  assert.ok(r.warnings.some((w) => /yarn\.lock does not list root dependencies/.test(w)));
});

test('inventory mode (single lockfile) lists install scripts and blocked licenses, gate passes', () => {
  const r = analyzeLockfiles({ base: null, head: npmHead, sources: { head: 'package-lock.json' } });
  assert.equal(r.mode, 'inventory');
  assert.equal(r.summary.mode, 'inventory');
  assert.equal(r.summary.headCount, 75);
  assert.equal(r.summary.added, 0);
  assert.equal(r.summary.net, null);
  assert.equal(r.changes.length, 0);
  const is = flag(r, 'install-script');
  assert.ok(is);
  assert.equal(is.items.length, 4);
  assert.ok(is.items.every((i) => i.level === 'low'));
  const lc = flag(r, 'license-change');
  assert.ok(lc);
  const names = lc.items.map((i) => i.name).sort();
  assert.deepEqual(names, ['chart-render', 'qs', 'side-channel']);
  assert.equal(lc.severity, 'high');
  assert.equal(r.gate.passed, true);
  assert.equal(r.gate.triggered, null);
});

/* -------------------------------- policy pack ------------------------------- */

test('policy: invalid packs are rejected with readable errors', () => {
  assert.throws(() => normalizePolicy({ rules: { nope: {} } }), /rules\.nope/);
  assert.throws(() => normalizePolicy({ rules: { installScript: { severity: 'critical' } } }), /severity/);
  assert.throws(() => normalizePolicy({ failOn: 'sometimes' }), /failOn/);
  assert.throws(() => normalizePolicy({ version: 2 }), /version/);
  assert.throws(() => normalizePolicy({ ignore: [{ rule: 'x' }] }), /ignore\[0\]\.package/);
  assert.throws(() => normalizePolicy({ customRules: [{ id: 'a b', match: { name: 'x' } }] }), /customRules\[0\]\.id/);
  assert.throws(() => normalizePolicy({ customRules: [{ id: 'ok-1', match: {} }] }), /at least one matcher/);
  assert.throws(() => normalizePolicy({ customRules: [{ id: 'ok-1', match: { namePattern: '(' } }] }), /regular expression/);
  const p = normalizePolicy({ name: 'Acme', failOn: 'medium' });
  assert.equal(p.name, 'Acme');
  assert.equal(p.failOn, 'medium');
  assert.deepEqual(p.rules.registryChange.allowedHosts, ['registry.npmjs.org', 'registry.yarnpkg.com']);
  const tpl = JSON.parse(policyTemplate());
  assert.equal(tpl.version, 1);
  assert.equal(Array.isArray(tpl._readme), true);
});

test('policy: allow lists, ignore entries and custom rules change the outcome', () => {
  const policy = normalizePolicy({
    failOn: 'never',
    rules: {
      installScript: { allow: ['sharp', 'canvas-native', '*pdf-worker'] },
      licenseChange: { allow: ['GPL-3.0-only'] },
      sizeSurge: { maxAdded: 100, maxNetPercent: 1000 },
      registryChange: { allowedHosts: ['registry.npmjs.org', 'registry.yarnpkg.com', 'registry.example-mirror.dev', 'registry.npmmirror.com'] },
      deprecated: { enabled: false },
    },
    ignore: [{ rule: 'native-build', package: '@esbuild/*', reason: 'optional platform binaries' }],
    customRules: [
      { id: 'no-analytics-pkg', title: 'No analytics packages', severity: 'high', match: { namePattern: '^analytics-' }, message: 'analytics package added' },
      { id: 'no-direct-heavy', severity: 'medium', match: { kind: ['added'], direct: true, licensePattern: 'AGPL-*' } },
    ],
  });
  const r = analyzeLockfiles({ base: npmBase, head: npmHead, policy });
  assert.equal(r.gate.passed, true, 'failOn never always passes');
  assert.equal(r.gate.triggered, null);

  const is = flag(r, 'install-script');
  assert.ok(is);
  assert.deepEqual(is.items.map((i) => i.name), ['debug']);

  const lc = flag(r, 'license-change');
  assert.deepEqual(lc.items.map((i) => i.name).sort(), ['chart-render', 'side-channel']);

  assert.equal(flag(r, 'size-surge'), undefined);

  const rc = flag(r, 'registry-change');
  assert.deepEqual(rc.items.map((i) => i.name), ['fast-crc']);
  assert.equal(rc.severity, 'high');

  const nb = flag(r, 'native-build');
  assert.equal(nb.items.some((i) => i.name.startsWith('@esbuild/')), false);
  assert.ok(nb.items.some((i) => i.name === '@img/sharp-linux-x64'));

  assert.equal(flag(r, 'deprecated'), undefined);

  const c1 = flag(r, 'custom:no-analytics-pkg');
  assert.ok(c1);
  assert.equal(c1.source, 'custom');
  assert.equal(c1.items[0].name, 'analytics-beacon');
  assert.equal(c1.severity, 'high');

  const c2 = flag(r, 'custom:no-direct-heavy');
  assert.ok(c2);
  assert.deepEqual(c2.items.map((i) => i.name), ['chart-render']);
});

test('policy: severity override caps a rule, custom severity honoured', () => {
  const policy = normalizePolicy({
    rules: {
      installScript: { severity: 'medium' },
      licenseChange: { severity: 'medium' },
      registryChange: { severity: 'medium' },
    },
  });
  const r = analyzeLockfiles({ base: npmBase, head: npmHead, policy });
  const is = flag(r, 'install-script');
  assert.equal(is.severity, 'medium');
  const lc = flag(r, 'license-change');
  assert.equal(lc.severity, 'medium');
  assert.ok(lc.items.every((i) => i.level === 'medium'));
  assert.equal(flag(r, 'registry-change').severity, 'medium');
  // with every high rule capped, the gate (fail-on high) passes
  assert.equal(r.gate.passed, true);
  assert.equal(r.gate.counts.high, 0);
});

/* --------------------------------- baseline --------------------------------- */

test('baseline: items already in a previous report are marked known and do not trip the gate', () => {
  const baseline = JSON.parse(JSON.stringify(npmResult));
  const r2 = analyzeLockfiles({ base: npmBase, head: npmHead, baseline });
  assert.ok(r2.baseline);
  assert.equal(r2.baseline.matched, 19); // 4 + 3 + 3 + 7 + 1 (size) + 1 (deprecated)
  for (const f of r2.flags) {
    assert.equal(f.newCount, 0, `${f.rule} has no new items`);
    assert.ok(f.items.every((i) => i.known === true));
    assert.equal(f.newSeverity, 'info');
  }
  assert.equal(r2.gate.passed, true);
  assert.equal(r2.gate.triggered, null);
  // severity (total) is kept so the report still lists what exists
  assert.equal(flag(r2, 'install-script').severity, 'high');

  // drop one qs item from the baseline → only that item is new again
  const trimmed = JSON.parse(JSON.stringify(npmResult));
  const lcf = trimmed.flags.find((f) => f.rule === 'license-change');
  lcf.items = lcf.items.filter((i) => i.name !== 'qs');
  const r3 = analyzeLockfiles({ base: npmBase, head: npmHead, baseline: trimmed });
  const lc = flag(r3, 'license-change');
  assert.equal(lc.newCount, 1);
  assert.equal(lc.items.find((i) => i.name === 'qs').known, undefined);
  assert.equal(lc.newSeverity, 'high');
  assert.equal(r3.gate.triggered, 'high');
});

/* --------------------------------- diff-only -------------------------------- */

test('diff-only: a git diff of package-lock.json yields the same flags as the two files', () => {
  const diffText = read('npm/change.diff');
  const r = analyzeDiff(diffText, { name: 'change.diff' });
  assert.equal(r.mode, 'diff-only');
  assert.equal(r.summary.mode, 'diff-only');
  assert.equal(r.summary.partial, true);
  assert.equal(r.summary.baseCount, null);
  assert.equal(r.summary.headCount, null);
  assert.equal(r.summary.net, null);
  assert.equal(r.summary.added, 44);
  assert.equal(r.summary.removed, 7);
  assert.equal(r.summary.updated, 7);
  assert.equal(r.tree.length, 0, 'tree is omitted in diff-only mode');

  const is = flag(r, 'install-script');
  assert.equal(is.severity, 'high');
  assert.deepEqual(is.items.map((i) => i.name).sort(), ['@northwind/pdf-worker', 'canvas-native', 'debug', 'sharp']);

  const lc = flag(r, 'license-change');
  assert.equal(lc.severity, 'high');
  const lcNames = Object.fromEntries(lc.items.map((i) => [i.name, i]));
  assert.match(lcNames.qs.detail, /GPL-3\.0-only/);
  assert.match(lcNames['chart-render'].detail, /AGPL-3\.0-only/);
  assert.match(lcNames['side-channel'].detail, /MPL-2\.0/);

  const rc = flag(r, 'registry-change');
  assert.deepEqual(rc.items.map((i) => i.name).sort(), ['analytics-beacon', 'cookie', 'fast-crc']);

  const nb = flag(r, 'native-build');
  assert.equal(nb.count, 7);
  assert.ok(nb.items.some((i) => i.name === 'canvas-native' && i.level === 'medium'));

  assert.ok(flag(r, 'size-surge'));
  assert.equal(flag(r, 'deprecated').items[0].name, 'request-lite');
  assert.ok(r.warnings.some((w) => /Diff-only analysis/.test(w)));
  assert.equal(r.gate.triggered, 'high');
});

test('diff-only: pnpm and yarn diffs are recognized, and non-lockfile diffs are rejected', () => {
  const pnpmDiff = `diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml
--- a/pnpm-lock.yaml
+++ b/pnpm-lock.yaml
@@ -10,3 +10,18 @@ packages:
   express@4.19.0:
     resolution: {integrity: sha512-DDDD}
+  '@northwind/pdf-worker@1.2.6':
+    resolution: {integrity: sha512-FFFF}
+    requiresBuild: true
+  evil-tarball@0.1.0:
+    resolution: {tarball: 'https://registry.example-mirror.dev/evil-tarball/-/evil-tarball-0.1.0.tgz'}
+  git-dep@2.0.0:
+    resolution: {commit: abc123, repo: git+https://github.com/x/git-dep.git, type: git}
`;
  const pr = analyzeDiff(pnpmDiff);
  assert.equal(pr.summary.lockType, 'pnpm');
  assert.equal(pr.summary.added, 3);
  assert.equal(flag(pr, 'install-script').items[0].name, '@northwind/pdf-worker');
  assert.deepEqual(flag(pr, 'registry-change').items.map((i) => i.name).sort(), ['evil-tarball', 'git-dep']);

  const yarnDiff = `diff --git a/yarn.lock b/yarn.lock
--- a/yarn.lock
+++ b/yarn.lock
@@ -20,2 +20,8 @@ js-tokens@^4.0.0:
   version "4.0.0"
+git-pkg@^1.0.0:
+  version "1.0.0"
+  resolved "git+https://github.com/someone/git-pkg.git#3f2a1c9d"
+  integrity sha512-FFFF
+
 lodash@^4.17.21:
   version "4.17.21"
`;
  const yr = analyzeDiff(yarnDiff);
  assert.equal(yr.summary.lockType, 'yarn');
  assert.equal(yr.summary.added, 1);
  assert.equal(flag(yr, 'registry-change').items[0].name, 'git-pkg');

  assert.throws(() => analyzeDiff('hello world'), /No git diff hunks/);
  assert.throws(
    () =>
      analyzeDiff(`diff --git a/src/app.ts b/src/app.ts
--- a/src/app.ts
+++ b/src/app.ts
@@ -1,2 +1,2 @@
-const a = 1;
+const a = 2;
`),
    /no package-lock\.json, pnpm-lock\.yaml or yarn\.lock section/
  );
});

/* ---------------------------------- reports --------------------------------- */

test('markdown report: verdict, flag table and details', () => {
  const md = renderMarkdown(npmResult);
  assert.match(md, /^## 🔒 LockDiff — lockfile change report/m);
  assert.match(md, /3 high · 2 medium · 1 low risk flags/);
  assert.match(md, /\| Packages \| 38 → 75 \(\+37, \+97\.4%\) \|/);
  assert.match(md, /\| 🔴 HIGH \| Install script \|/);
  assert.match(md, /`@northwind\/pdf-worker@1\.2\.6`/);
  assert.match(md, /MIT → GPL-3\.0-only/);
  assert.match(md, /not\*\* a vulnerability scanner/);
  assert.match(md, /### Direct dependency changes/);
  assert.match(md, /All changed packages \(58\)/);
});

test('terminal report: plain and coloured output, gate line', () => {
  const plain = renderTerminal(npmResult, { color: false });
  assert.equal(/\x1b\[/.test(plain), false);
  assert.match(plain, /LockDiff v0\.1\.0 — package-lock\.json · npm v3 · diff/);
  assert.match(plain, /Packages\s+38 → 75\s+\+37 \(\+97\.4%\)/);
  assert.match(plain, /HIGH\s+Install script:/);
  assert.match(plain, /Gate: FAIL — 3 high, 2 medium, 1 low \(fail-on high\)/);
  const colored = renderTerminal(npmResult, { color: true });
  assert.equal(/\x1b\[/.test(colored), true);

  const okResult = analyzeLockfiles({ base: npmBase, head: npmBase });
  const plainOk = renderTerminal(okResult, { color: false });
  assert.match(plainOk, /No risk flags/);
  assert.match(plainOk, /Gate: PASS/);
});

test('html report: self-contained, printable and white-label', () => {
  const html = renderHtmlReport(npmResult);
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<title>LockDiff — Lockfile change report<\/title>/);
  assert.match(html, /@media print/);
  assert.match(html, /Gate|Install script/);
  assert.match(html, /@northwind\/pdf-worker/);
  assert.match(html, /LockDiff/);
  assert.equal(/<script src=/.test(html), false, 'no external scripts');
  assert.equal(/<(script|link|img|iframe)[^>]+(src|href)=["']https?:/.test(html), false, 'no external assets');
  assert.equal(/url\(\s*['"]?https?:/.test(html), false, 'no remote CSS urls');

  const ko = renderHtmlReport(npmResult, { lang: 'ko' });
  assert.match(ko, /<html lang="ko">/);
  assert.match(ko, /lockfile 변경 감사 리포트/);
  assert.match(ko, /위험 플래그/);

  const wl = renderHtmlReport(npmResult, {
    whitelabel: true,
    title: 'Northwind Q4 dependency audit',
    preparedFor: 'Northwind Labs',
    preparedBy: 'Sangmin Security',
    accent: '#0A7496',
    confidential: true,
  });
  assert.match(wl, /Northwind Q4 dependency audit/);
  assert.match(wl, /Northwind Labs/);
  assert.match(wl, /Sangmin Security/);
  assert.match(wl, /Confidential/);
  assert.match(wl, /--accent: #0A7496/);
  assert.equal(wl.includes('LockDiff'), false, 'white-label report carries no LockDiff brand');
  assert.equal(wl.includes('lockdiff.vercel.app'), false);

  // accent must be a plain hex colour — anything else falls back
  const evil = renderHtmlReport(npmResult, { accent: 'red;}</style><script>alert(1)</script>' });
  assert.equal(evil.includes('<script>alert(1)</script>'), false);
  assert.match(evil, /--accent: #4F46E5/);
});

test('json report is complete and round-trips', () => {
  const json = renderJson(npmResult);
  const back = JSON.parse(json);
  assert.equal(back.tool, 'lockdiff');
  assert.equal(back.version, '0.1.0');
  assert.equal(back.flags.length, 6);
  assert.equal(back.changes.length, 58);
  assert.equal(back.tree.length, 5);
  assert.ok(back.generatedAt);
  assert.equal(JSON.parse(renderJson(analyzeLockfiles({ base: npmBase, head: npmBase }))).flags.length, 0);
});

// Generates deterministic lockfile fixtures for the unit tests, the CLI tests, the diff-only test
// and the built-in web sample. Run: node tools/make-fixtures.mjs
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FIX = path.join(ROOT, 'tests/fixtures');

function fakeIntegrity(name, version) {
  const h = crypto.createHash('sha512').update(`${name}@${version}`).digest('base64');
  return `sha512-${h}`;
}

/* ---------------------------------- npm ---------------------------------- */

const NPM_BASE = {
  root: {
    dependencies: { axios: '^1.6.2', express: '^4.18.2', lodash: '^4.17.21', react: '^18.2.0', 'react-dom': '^18.2.0' },
    devDependencies: { typescript: '^5.3.3' },
  },
  packages: [
    { name: 'accepts', version: '1.3.8', deps: { 'mime-types': '~2.1.34', negotiator: '0.6.3' } },
    { name: 'array-flatten', version: '1.1.1' },
    { name: 'asynckit', version: '0.4.0' },
    { name: 'axios', version: '1.6.2', deps: { 'follow-redirects': '^1.15.0', 'form-data': '^4.0.0', 'proxy-from-env': '^1.1.0' } },
    { name: 'body-parser', version: '1.20.1', deps: { bytes: '3.1.2', debug: '2.6.9', qs: '6.11.0', 'raw-body': '2.5.1', 'type-is': '~1.6.18' } },
    { name: 'bytes', version: '3.1.2' },
    { name: 'combined-stream', version: '1.0.8', deps: { 'delayed-stream': '~1.0.0' } },
    { name: 'cookie', version: '0.5.0' },
    { name: 'debug', version: '2.6.9', deps: { ms: '2.0.0' } },
    { name: 'delayed-stream', version: '1.0.0' },
    { name: 'express', version: '4.18.2', deps: { accepts: '~1.3.8', 'array-flatten': '1.1.1', 'body-parser': '1.20.1', cookie: '0.5.0', debug: '2.6.9', 'path-to-regexp': '0.1.7', 'setprototypeof': '1.2.0', statuses: '2.0.1', 'type-is': '~1.6.18', 'utils-merge': '1.0.1', vary: '~1.1.2' } },
    { name: 'follow-redirects', version: '1.15.3' },
    { name: 'form-data', version: '4.0.0', deps: { asynckit: '^0.4.0', 'combined-stream': '^1.0.8', 'mime-types': '^2.1.12' } },
    { name: 'iconv-lite', version: '0.4.24', deps: { 'safer-buffer': '>= 2.1.2 < 3' } },
    { name: 'js-tokens', version: '4.0.0' },
    { name: 'lodash', version: '4.17.21' },
    { name: 'loose-envify', version: '1.4.0', deps: { 'js-tokens': '^3.0.0 || ^4.0.0' } },
    { name: 'media-typer', version: '0.3.0' },
    { name: 'mime-db', version: '1.52.0' },
    { name: 'mime-types', version: '2.1.35', deps: { 'mime-db': '1.52.0' } },
    { name: 'ms', version: '2.0.0' },
    { name: 'negotiator', version: '0.6.3' },
    { name: 'path-to-regexp', version: '0.1.7' },
    { name: 'proxy-from-env', version: '1.1.0' },
    { name: 'qs', version: '6.11.0', deps: { 'side-channel': '^1.0.4' } },
    { name: 'raw-body', version: '2.5.1', deps: { bytes: '3.1.2', 'iconv-lite': '0.4.24', unpipe: '1.0.0' } },
    { name: 'react', version: '18.2.0', deps: { 'loose-envify': '^1.1.1' } },
    { name: 'react-dom', version: '18.2.0', deps: { 'loose-envify': '^1.1.1', scheduler: '^0.23.0' } },
    { name: 'safer-buffer', version: '2.1.2' },
    { name: 'scheduler', version: '0.23.0', deps: { 'loose-envify': '^1.1.1' } },
    { name: 'setprototypeof', version: '1.2.0' },
    { name: 'side-channel', version: '1.0.4' },
    { name: 'statuses', version: '2.0.1' },
    { name: 'type-is', version: '1.6.18', deps: { 'media-typer': '0.3.0', 'mime-types': '~2.1.24' } },
    { name: 'typescript', version: '5.3.3', dev: true },
    { name: 'unpipe', version: '1.0.0' },
    { name: 'utils-merge', version: '1.0.1' },
    { name: 'vary', version: '1.1.2' },
  ],
};

// 30 small transitive helpers of pdf-export-kit (name, deps)
const PDF_FAMILY = [
  ['pdf-core', ['pdf-utils', 'pdf-colors']],
  ['pdf-layout', ['pdf-metrics', 'line-break']],
  ['fontkit-lite', ['ttf-parser', 'woff-parser']],
  ['pdf-utils', ['buffer-tools']],
  ['pdf-colors', ['color-name-map']],
  ['pdf-metrics', ['unicode-range']],
  ['line-break', ['bidi-util']],
  ['ttf-parser', ['crc32-mini']],
  ['woff-parser', ['crc32-mini', 'zlib-mini']],
  ['buffer-tools', ['base64-mini']],
  ['color-name-map', []],
  ['unicode-range', []],
  ['bidi-util', []],
  ['crc32-mini', []],
  ['zlib-mini', []],
  ['base64-mini', []],
  ['pdf-fonts', ['fontkit-lite', 'pdf-core']],
  ['pdf-shapes', ['svg-path-parser', 'pdf-colors']],
  ['pdf-tables', ['pdf-layout', 'pdf-utils']],
  ['pdf-svg', ['svg-path-parser', 'xml-lite']],
  ['svg-path-parser', []],
  ['xml-lite', []],
  ['pdf-images', ['png-encode', 'jpeg-encode']],
  ['png-encode', ['zlib-mini', 'crc32-mini']],
  ['jpeg-encode', ['zlib-mini']],
  ['stream-tools', ['buffer-tools']],
  ['data-uri-tools', ['base64-mini', 'mime-lite']],
  ['mime-lite', []],
  ['glyph-cache', ['pdf-metrics']],
  ['hyphenate', ['line-break']],
];

const NPM_HEAD = {
  root: {
    dependencies: {
      '@northwind/pdf-worker': '^1.2.0',
      'analytics-beacon': '^0.9.1',
      'chart-render': '^3.0.1',
      express: '^4.19.0',
      'fast-crc': '^1.0.0',
      lodash: '^4.17.21',
      'pdf-export-kit': '^2.4.0',
      react: '^18.2.0',
      'react-dom': '^18.2.0',
    },
    devDependencies: { typescript: '^5.4.2' },
  },
  // base packages kept, with edits applied below
  keep: [
    'accepts', 'array-flatten', 'body-parser', 'bytes', 'cookie', 'debug', 'express', 'iconv-lite', 'js-tokens', 'lodash',
    'loose-envify', 'media-typer', 'mime-db', 'mime-types', 'ms', 'negotiator', 'path-to-regexp', 'qs', 'raw-body', 'react',
    'react-dom', 'safer-buffer', 'scheduler', 'setprototypeof', 'side-channel', 'statuses', 'type-is', 'typescript', 'unpipe',
    'utils-merge', 'vary',
  ],
  edit: {
    express: { version: '4.19.0', deps: { accepts: '~1.3.8', 'array-flatten': '1.1.1', 'body-parser': '1.20.2', cookie: '0.5.1', debug: '2.6.10', 'path-to-regexp': '0.1.7', setprototypeof: '1.2.0', statuses: '2.0.1', 'type-is': '~1.6.18', 'utils-merge': '1.0.1', vary: '~1.1.2' } },
    'body-parser': { version: '1.20.2', deps: { bytes: '3.1.2', debug: '2.6.10', qs: '6.11.2', 'raw-body': '2.5.1', 'type-is': '~1.6.18' } },
    debug: { version: '2.6.10', deps: { ms: '2.0.0' }, hasInstallScript: true },
    qs: { version: '6.11.2', license: 'GPL-3.0-only', deps: { 'side-channel': '^1.0.4' } },
    'side-channel': { version: '1.0.5', license: 'MPL-2.0' },
    cookie: { version: '0.5.1', registryHost: 'registry.npmmirror.com' },
    typescript: { version: '5.4.2', dev: true },
  },
  add: [
    { name: '@northwind/pdf-worker', version: '1.2.6', direct: true, hasInstallScript: true, deps: { 'pdf-core': '^1.0.0', 'stream-tools': '^1.0.0' } },
    { name: 'pdf-export-kit', version: '2.4.0', direct: true, deps: { 'pdf-core': '^2.0.0', 'pdf-layout': '^2.0.0', 'pdf-fonts': '^2.0.0', 'pdf-shapes': '^2.0.0', 'pdf-tables': '^2.0.0', 'pdf-svg': '^2.0.0', 'pdf-images': '^2.0.0', 'glyph-cache': '^1.0.0', hyphenate: '^1.0.0', 'data-uri-tools': '^1.0.0', sharp: '^0.33.2', 'request-lite': '^0.2.0', 'canvas-native': '^2.0.0' } },
    ...PDF_FAMILY.map(([name, deps]) => ({ name, version: name === 'pdf-core' || name === 'pdf-layout' || name === 'pdf-fonts' || name === 'pdf-shapes' || name === 'pdf-tables' || name === 'pdf-svg' || name === 'pdf-images' ? '2.1.0' : '1.4.2', deps: Object.fromEntries(deps.map((d) => [d, '^1.0.0'])) })),
    { name: 'sharp', version: '0.33.2', hasInstallScript: true, optionalDeps: { '@img/sharp-linux-x64': '0.33.2', '@img/sharp-darwin-arm64': '0.33.2' } },
    { name: '@img/sharp-linux-x64', version: '0.33.2', optional: true, os: ['linux'], cpu: ['x64'] },
    { name: '@img/sharp-darwin-arm64', version: '0.33.2', optional: true, os: ['darwin'], cpu: ['arm64'] },
    { name: 'canvas-native', version: '2.0.0', hasInstallScript: true, deps: { 'node-gyp': '^10.0.0' } },
    { name: 'node-gyp', version: '10.1.0' },
    { name: 'chart-render', version: '3.0.1', direct: true, license: 'AGPL-3.0-only', deps: { '@esbuild/linux-x64': '0.19.8' } },
    { name: '@esbuild/linux-x64', version: '0.19.8', optional: true, os: ['linux'], cpu: ['x64'] },
    { name: '@esbuild/darwin-arm64', version: '0.19.8', optional: true, os: ['darwin'], cpu: ['arm64'] },
    { name: 'analytics-beacon', version: '0.9.1', direct: true, registryHost: 'registry.example-mirror.dev' },
    { name: 'fast-crc', version: '1.0.0', direct: true, resolved: 'git+https://github.com/someone/fast-crc.git#3f2a1c9d4e5f60718293a4b5c6d7e8f901234567' },
    { name: 'request-lite', version: '0.2.0', deprecated: 'request-lite is deprecated — use the built-in fetch API.' },
    { name: 'loose-envify-cjs', version: '1.4.0', license: 'MIT' },
  ],
};

function buildNpmLock(root, specs) {
  const packages = {};
  packages[''] = {
    name: 'northwind-web',
    version: '1.0.0',
    license: 'MIT',
    dependencies: root.dependencies,
    devDependencies: root.devDependencies,
  };
  const sorted = [...specs].sort((a, b) => a.name.localeCompare(b.name));
  for (const s of sorted) {
    const host = s.registryHost || 'registry.npmjs.org';
    const short = s.name.includes('/') ? s.name.split('/')[1] : s.name;
    const resolved = s.resolved || `https://${host}/${s.name}/-/${short}-${s.version}.tgz`;
    const e = { version: s.version, resolved };
    if (s.noIntegrity !== true) e.integrity = fakeIntegrity(s.name, s.version);
    if (s.dev) e.dev = true;
    if (s.optional) e.optional = true;
    if (s.hasInstallScript) e.hasInstallScript = true;
    if (s.license !== null) e.license = s.license || 'MIT';
    if (s.deprecated) e.deprecated = s.deprecated;
    if (s.deps && Object.keys(s.deps).length) e.dependencies = s.deps;
    if (s.optionalDeps && Object.keys(s.optionalDeps).length) e.optionalDependencies = s.optionalDeps;
    if (s.os) e.os = s.os;
    if (s.cpu) e.cpu = s.cpu;
    packages[`node_modules/${s.name}`] = e;
  }
  return JSON.stringify({ name: 'northwind-web', version: '1.0.0', lockfileVersion: 3, requires: true, packages }, null, 2) + '\n';
}

function makeNpm() {
  const baseSpecs = NPM_BASE.packages.map((p) => ({ ...p }));
  const baseLock = buildNpmLock(NPM_BASE.root, baseSpecs);

  const baseByName = new Map(NPM_BASE.packages.map((p) => [p.name, p]));
  const headSpecs = [];
  for (const name of NPM_HEAD.keep) {
    const b = { ...baseByName.get(name) };
    const e = NPM_HEAD.edit[name] || {};
    headSpecs.push({ ...b, ...e });
  }
  for (const a of NPM_HEAD.add) headSpecs.push({ ...a });
  const headLock = buildNpmLock(NPM_HEAD.root, headSpecs);

  const dirB = path.join(FIX, 'npm/base');
  const dirH = path.join(FIX, 'npm/head');
  fs.mkdirSync(dirB, { recursive: true });
  fs.mkdirSync(dirH, { recursive: true });
  fs.writeFileSync(path.join(dirB, 'package-lock.json'), baseLock);
  fs.writeFileSync(path.join(dirH, 'package-lock.json'), headLock);

  // web sample module
  fs.mkdirSync(path.join(ROOT, 'src/web'), { recursive: true });
  fs.writeFileSync(
    path.join(ROOT, 'src/web/sample.ts'),
    `// Generated by tools/make-fixtures.mjs — the built-in sample diff (npm package-lock v3).\n` +
      `export const SAMPLE_BASE_NAME = 'package-lock.base.json';\n` +
      `export const SAMPLE_HEAD_NAME = 'package-lock.json';\n` +
      `export const SAMPLE_BASE = ${JSON.stringify(baseLock)};\n` +
      `export const SAMPLE_HEAD = ${JSON.stringify(headLock)};\n`
  );
  console.log('npm fixtures written · base', NPM_BASE.packages.length, 'head', headSpecs.length);
}

function makeNpmDiff() {
  const dirB = path.join(FIX, 'npm/base');
  const dirH = path.join(FIX, 'npm/head');
  // Use git diff --no-index for a real unified diff (exit code 1 when files differ).
  let out = '';
  try {
    out = execFileSync('git', ['diff', '--no-index', '--no-color', '-U3', '--src-prefix=a/', '--dst-prefix=b/', path.join('base', 'package-lock.json'), path.join('head', 'package-lock.json')], {
      cwd: path.join(FIX, 'npm'),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (e) {
    out = e.stdout || '';
  }
  // rewrite paths so the diff looks like a normal repo diff
  out = out.replace(/a\/base\/package-lock\.json/g, 'a/package-lock.json').replace(/b\/head\/package-lock\.json/g, 'b/package-lock.json');
  out = out.replace(/^diff --git .*$/gm, 'diff --git a/package-lock.json b/package-lock.json');
  fs.writeFileSync(path.join(FIX, 'npm/change.diff'), out);
  console.log('npm diff written ·', out.length, 'bytes');
}

/* ---------------------------------- pnpm ---------------------------------- */

const PNPM_BASE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    dependencies:
      express:
        specifier: ^4.18.2
        version: 4.18.2
      react:
        specifier: ^18.2.0
        version: 18.2.0
    devDependencies:
      typescript:
        specifier: ^5.3.3
        version: 5.3.3

packages:

  express@4.18.2:
    resolution: {integrity: sha512-AAAA}
    engines: {node: '>= 0.10.0'}

  react@18.2.0:
    resolution: {integrity: sha512-BBBB}
    engines: {node: '>=0.10.0'}

  typescript@5.3.3:
    resolution: {integrity: sha512-CCCC}
    hasBin: true

snapshots:

  express@4.18.2:
    dependencies:
      cookie: 0.5.0
      debug: 2.6.9

  cookie@0.5.0: {}

  debug@2.6.9:
    dependencies:
      ms: 2.0.0

  ms@2.0.0: {}

  react@18.2.0: {}

  typescript@5.3.3: {}
`;

const PNPM_HEAD = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true

importers:

  .:
    dependencies:
      express:
        specifier: ^4.19.0
        version: 4.19.0
      react:
        specifier: ^18.2.0
        version: 18.2.0
      '@northwind/pdf-worker':
        specifier: ^1.2.0
        version: 1.2.6
    devDependencies:
      typescript:
        specifier: ^5.4.2
        version: 5.4.2

packages:

  express@4.19.0:
    resolution: {integrity: sha512-DDDD}
    engines: {node: '>= 0.10.0'}

  react@18.2.0:
    resolution: {integrity: sha512-BBBB}
    engines: {node: '>=0.10.0'}

  typescript@5.4.2:
    resolution: {integrity: sha512-EEEE}
    hasBin: true

  '@northwind/pdf-worker@1.2.6':
    resolution: {integrity: sha512-FFFF}
    hasBin: true
    requiresBuild: true

  canvas-native@2.0.0:
    resolution: {integrity: sha512-GGGG}
    requiresBuild: true

  native-binary@0.9.0:
    resolution: {integrity: sha512-HHHH}
    os: [linux]
    cpu: [x64]

  git-pkg@1.0.0:
    resolution: {commit: 3f2a1c9d4e5f60718293a4b5c6d7e8f901234567, repo: git+ssh://git@github.com/someone/git-pkg.git, type: git}

  custom-hook@0.3.0:
    resolution: {tarball: 'https://registry.example-mirror.dev/custom-hook/-/custom-hook-0.3.0.tgz', integrity: sha512-IIII}

  old-helper@1.1.0:
    resolution: {integrity: sha512-JJJJ}
    deprecated: old-helper is no longer maintained

snapshots:

  express@4.19.0:
    dependencies:
      cookie: 0.5.1
      debug: 2.6.10

  cookie@0.5.1: {}

  debug@2.6.10:
    dependencies:
      ms: 2.0.0

  ms@2.0.0: {}

  react@18.2.0: {}

  typescript@5.4.2: {}

  '@northwind/pdf-worker@1.2.6':
    dependencies:
      old-helper: 1.1.0
      canvas-native: 2.0.0

  canvas-native@2.0.0:
    dependencies:
      node-gyp: 10.1.0

  node-gyp@10.1.0: {}

  native-binary@0.9.0: {}

  git-pkg@1.0.0: {}

  custom-hook@0.3.0: {}

  old-helper@1.1.0: {}
`;

function makePnpm() {
  fs.mkdirSync(path.join(FIX, 'pnpm/base'), { recursive: true });
  fs.mkdirSync(path.join(FIX, 'pnpm/head'), { recursive: true });
  fs.writeFileSync(path.join(FIX, 'pnpm/base/pnpm-lock.yaml'), PNPM_BASE);
  fs.writeFileSync(path.join(FIX, 'pnpm/head/pnpm-lock.yaml'), PNPM_HEAD);
  console.log('pnpm fixtures written');
}

/* ---------------------------------- yarn ---------------------------------- */

const YARN_BASE = `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@babel/code-frame@^7.0.0":
  version "7.23.5"
  resolved "https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.23.5.tgz#5853e3c4b3c5b9a3a3e0a6f1b7e2b2b9b2e2a1b1"
  integrity sha512-AAAA
  dependencies:
    "@babel/highlight" "^7.23.4"

"@babel/highlight@^7.23.4":
  version "7.23.4"
  resolved "https://registry.yarnpkg.com/@babel/highlight/-/highlight-7.23.4.tgz#abcdef"
  integrity sha512-BBBB
  dependencies:
    js-tokens "^4.0.0"

js-tokens@^4.0.0:
  version "4.0.0"
  resolved "https://registry.yarnpkg.com/js-tokens/-/js-tokens-4.0.0.tgz#111111"
  integrity sha512-CCCC

lodash@^4.17.21:
  version "4.17.21"
  resolved "https://registry.yarnpkg.com/lodash/-/lodash-4.17.21.tgz#222222"
  integrity sha512-DDDD
`;

const YARN_HEAD = `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@babel/code-frame@^7.0.0":
  version "7.24.2"
  resolved "https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.24.2.tgz#5853e3c4b3c5b9a3a3e0a6f1b7e2b2b9b2e2a1b1"
  integrity sha512-EEEE
  dependencies:
    "@babel/highlight" "^7.23.4"
    picocolors "^1.0.0"

"@babel/highlight@^7.23.4":
  version "7.23.4"
  resolved "https://registry.yarnpkg.com/@babel/highlight/-/highlight-7.23.4.tgz#abcdef"
  integrity sha512-BBBB
  dependencies:
    js-tokens "^4.0.0"

"@northwind/pdf-worker@^1.2.0":
  version "1.2.6"
  resolved "https://registry.yarnpkg.com/@northwind/pdf-worker/-/pdf-worker-1.2.6.tgz#333333"
  integrity sha512-FFFF
  dependencies:
    old-helper "^1.1.0"

git-pkg@^1.0.0:
  version "1.0.0"
  resolved "git+https://github.com/someone/git-pkg.git#3f2a1c9d4e5f60718293a4b5c6d7e8f901234567"

js-tokens@^4.0.0:
  version "4.0.0"
  resolved "https://registry.yarnpkg.com/js-tokens/-/js-tokens-4.0.0.tgz#111111"
  integrity sha512-CCCC

lodash@^4.17.21:
  version "4.17.21"
  resolved "https://registry.yarnpkg.com/lodash/-/lodash-4.17.21.tgz#222222"
  integrity sha512-DDDD

old-helper@^1.1.0:
  version "1.1.0"
  resolved "https://registry.yarnpkg.com/old-helper/-/old-helper-1.1.0.tgz#444444"
  integrity sha512-GGGG

picocolors@^1.0.0:
  version "1.0.0"
  resolved "https://registry.yarnpkg.com/picocolors/-/picocolors-1.0.0.tgz#555555"
  integrity sha512-HHHH
`;

const YARN_PKG = JSON.stringify(
  { name: 'northwind-web', version: '1.0.0', dependencies: { '@northwind/pdf-worker': '^1.2.0', 'git-pkg': '^1.0.0', lodash: '^4.17.21' }, devDependencies: {} },
  null,
  2
);

function makeYarn() {
  fs.mkdirSync(path.join(FIX, 'yarn/base'), { recursive: true });
  fs.mkdirSync(path.join(FIX, 'yarn/head'), { recursive: true });
  fs.writeFileSync(path.join(FIX, 'yarn/base/yarn.lock'), YARN_BASE);
  fs.writeFileSync(path.join(FIX, 'yarn/head/yarn.lock'), YARN_HEAD);
  fs.writeFileSync(path.join(FIX, 'yarn/head/package.json'), YARN_PKG);
  console.log('yarn fixtures written');
}

makeNpm();
makeNpmDiff();
makePnpm();
makeYarn();

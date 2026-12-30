// LockDiff CLI — reads lockfile diffs and explains them in plain words.
// Run: npx --yes github:lovesm0631-glitch/lockdiff <base> <head> | --diff file | --base-ref origin/main
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  analyzeLockfiles,
  analyzeDiff,
  DEFAULT_POLICY,
  normalizePolicy,
  parseLockfile,
  policyTemplate,
  renderHtmlReport,
  renderJson,
  renderMarkdown,
  renderTerminal,
  VERSION,
  type AnalysisResult,
  type HtmlReportOptions,
  type LockType,
  type ParsedLockfile,
  type Policy,
  type Severity,
} from '../core/index';

const REPO = 'lovesm0631-glitch/lockdiff';
const SITE = 'https://lockdiff.vercel.app';
const GUMROAD_VERIFY_URL = 'https://api.gumroad.com/v2/licenses/verify';

interface CliArgs {
  _: string[];
  format: string;
  out: string;
  failOn: string | null;
  policy: string | null;
  baseline: string | null;
  license: string | null;
  type: LockType | null;
  packageJson: string | null;
  baseRef: string | null;
  headRef: string | null;
  diff: string | null;
  title: string | null;
  preparedFor: string | null;
  preparedBy: string | null;
  accent: string | null;
  confidential: boolean;
  registry: boolean;
  lang: 'en' | 'ko';
  noColor: boolean;
  help: boolean;
  version: boolean;
  template: boolean;
}

const VALUE_FLAGS = new Set([
  'format',
  'out',
  'fail-on',
  'policy',
  'baseline',
  'license',
  'type',
  'package-json',
  'base-ref',
  'head-ref',
  'diff',
  'title',
  'for',
  'by',
  'accent',
  'lang',
]);
const BOOL_FLAGS = new Set(['registry', 'no-color', 'confidential', 'help', 'version', 'template', 'h', 'v']);

function parseArgs(argv: string[]): CliArgs {
  const a: CliArgs = {
    _: [],
    format: 'terminal',
    out: '',
    failOn: null,
    policy: null,
    baseline: null,
    license: null,
    type: null,
    packageJson: null,
    baseRef: null,
    headRef: null,
    diff: null,
    title: null,
    preparedFor: null,
    preparedBy: null,
    accent: null,
    confidential: false,
    registry: false,
    lang: 'en',
    noColor: false,
    help: false,
    version: false,
    template: false,
  };
  const list = argv.slice(2);
  for (let i = 0; i < list.length; i++) {
    const tok = list[i];
    if (tok === '--') {
      a._.push(...list.slice(i + 1));
      break;
    }
    if (!tok.startsWith('-') || tok === '-') {
      a._.push(tok);
      continue;
    }
    let key = tok.replace(/^--?/, '');
    let val: string | undefined;
    const eq = key.indexOf('=');
    if (eq > 0) {
      val = key.slice(eq + 1);
      key = key.slice(0, eq);
    }
    if (BOOL_FLAGS.has(key)) {
      const on = val === undefined ? true : !/^(false|0|no)$/i.test(val);
      if (key === 'help' || key === 'h') a.help = on;
      else if (key === 'version' || key === 'v') a.version = on;
      else if (key === 'registry') a.registry = on;
      else if (key === 'no-color') a.noColor = on;
      else if (key === 'confidential') a.confidential = on;
      else if (key === 'template') a.template = on;
      continue;
    }
    if (!VALUE_FLAGS.has(key)) {
      throw new UsageError(`Unknown option: ${tok}. Run lockdiff --help for the list of options.`);
    }
    if (val === undefined) {
      val = list[++i];
      if (val === undefined) throw new UsageError(`Option ${tok} needs a value.`);
    }
    switch (key) {
      case 'format':
        a.format = val.toLowerCase();
        break;
      case 'out':
        a.out = val;
        break;
      case 'fail-on':
        a.failOn = val.toLowerCase();
        break;
      case 'policy':
        a.policy = val;
        break;
      case 'baseline':
        a.baseline = val;
        break;
      case 'license':
        a.license = val;
        break;
      case 'type':
        if (!['npm', 'pnpm', 'yarn'].includes(val)) throw new UsageError('--type must be npm, pnpm or yarn.');
        a.type = val as LockType;
        break;
      case 'package-json':
        a.packageJson = val;
        break;
      case 'base-ref':
        a.baseRef = val;
        break;
      case 'head-ref':
        a.headRef = val;
        break;
      case 'diff':
        a.diff = val;
        break;
      case 'title':
        a.title = val;
        break;
      case 'for':
        a.preparedFor = val;
        break;
      case 'by':
        a.preparedBy = val;
        break;
      case 'accent':
        a.accent = val;
        break;
      case 'lang':
        a.lang = val.toLowerCase().startsWith('ko') ? 'ko' : 'en';
        break;
    }
  }
  return a;
}

class UsageError extends Error {}

const HELP = `LockDiff ${VERSION} — read a lockfile diff in plain English.

Usage
  npx --yes github:${REPO} <base-lockfile> <head-lockfile> [options]
  npx --yes github:${REPO} <lockfile>                      inventory audit of one lockfile
  npx --yes github:${REPO} --diff change.diff             analyze a unified diff (git diff output)
  npx --yes github:${REPO} --base-ref origin/main [--head-ref HEAD]
  git diff -- package-lock.json | npx --yes github:${REPO}
  (inside a clone after npm install: npx lockdiff …)

Input
  <lockfile>            package-lock.json (v1/v2/v3), pnpm-lock.yaml (v5/v6/v9) or yarn.lock (v1/Berry)
  --diff <file|->       unified diff text (git diff -- package-lock.json pnpm-lock.yaml yarn.lock)
  --base-ref <ref>      git ref for the base; lockfiles are read with git show
  --head-ref <ref>      git ref for the head (default: the files in the working tree)
  --package-json <f>    package.json next to yarn.lock (to tell direct from transitive)
  --type <t>            npm | pnpm | yarn (when the file name is unusual)

Output
  --format <fmt>        terminal (default) | markdown | json | html  — what is printed to stdout
  --out <dir>           also write <dir>/lockdiff-report.md · .json · .html
  --fail-on <sev>       CI gate: high (default) | medium | low | info | never
  --no-color            plain terminal output (NO_COLOR is respected too)

Pro ($9 once — ${SITE}/pro, key via --license or LOCKDIFF_LICENSE)
  --policy <file>       Policy Pack: custom severities, allow/ignore lists, custom match rules
  --baseline <file>     previous LockDiff JSON report — items already there are marked known
  --title/--for/--by/--accent/--confidential/--lang   white-label HTML audit report (print to PDF)
  --template            print a Policy Pack template (free) and exit

Rules evaluated: install scripts · license changes · native builds · size surge · registry/source switch · deprecated
Deterministic lockfile rules only — LockDiff is not a vulnerability scanner.
`;

/* ------------------------------ Pro license ------------------------------- */

interface LicenseVerdict {
  valid: boolean;
  reason: string;
  email?: string;
}

async function verifyCliLicense(key: string | null | undefined, env: NodeJS.ProcessEnv, fetchImpl: typeof fetch): Promise<LicenseVerdict> {
  const licenseKey = String(key || '').trim();
  if (!licenseKey) return { valid: false, reason: 'missing' };
  if (env.LOCKDIFF_LOCAL_LICENSE_OK === '1' && /^LD-TEST-/.test(licenseKey)) {
    return { valid: true, reason: 'test', email: 'test@lockdiff.local' };
  }
  const productId = String(env.LOCKDIFF_GUMROAD_PRODUCT_ID || '').trim();
  if (!productId) return { valid: false, reason: 'not_configured' };
  if (licenseKey.length > 128) return { valid: false, reason: 'not_found' };
  try {
    const body = new URLSearchParams({ product_id: productId, license_key: licenseKey, increment_uses_count: 'false' });
    const signal = typeof AbortSignal !== 'undefined' && (AbortSignal as any).timeout ? (AbortSignal as any).timeout(12000) : undefined;
    const res = await fetchImpl(GUMROAD_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
      signal,
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data || !data.success) {
      const text = String((data && data.message) || '').toLowerCase();
      if (text.includes('refund')) return { valid: false, reason: 'refunded' };
      if (text.includes('chargeback') || text.includes('dispute')) return { valid: false, reason: 'chargebacked' };
      if (res.status >= 500) return { valid: false, reason: 'failed' };
      return { valid: false, reason: 'not_found' };
    }
    const p = data.purchase || {};
    if (p.refunded) return { valid: false, reason: 'refunded' };
    if (p.chargebacked || p.disputed) return { valid: false, reason: 'chargebacked' };
    if (p.subscription_ended_at) return { valid: false, reason: 'ended' };
    return { valid: true, reason: 'ok', email: p.email };
  } catch {
    return { valid: false, reason: 'failed' };
  }
}

async function requirePro(args: CliArgs): Promise<void> {
  const key = args.license || process.env.LOCKDIFF_LICENSE || '';
  const v = await verifyCliLicense(key, process.env, fetch);
  if (v.valid) return;
  const why =
    v.reason === 'missing'
      ? 'no license key given (--license or LOCKDIFF_LICENSE)'
      : v.reason === 'not_configured'
        ? 'this build has no Gumroad product id configured (LOCKDIFF_GUMROAD_PRODUCT_ID)'
        : v.reason === 'failed'
          ? 'could not reach Gumroad to check the key'
          : `key rejected (${v.reason})`;
  throw new UsageError(
    `--policy, --baseline and the white-label report are LockDiff Pro features — ${why}.\nGet a key at ${SITE}/pro ($9 once) and pass --license <key> or set LOCKDIFF_LICENSE.`
  );
}

/* ------------------------------ registry metadata --------------------------- */

interface RegMeta {
  license?: string;
  size?: number;
  deprecated?: string;
}

async function fetchRegistryMeta(name: string, version: string, fetchImpl: typeof fetch): Promise<RegMeta | null> {
  const pkgPart = name.startsWith('@') ? name.replace('/', '%2F') : encodeURIComponent(name);
  const url = `https://registry.npmjs.org/${pkgPart}/${encodeURIComponent(version)}`;
  try {
    const signal = typeof AbortSignal !== 'undefined' && (AbortSignal as any).timeout ? (AbortSignal as any).timeout(5000) : undefined;
    const res = await fetchImpl(url, { headers: { Accept: 'application/json' }, signal });
    if (!res.ok) return null;
    const data: any = await res.json();
    let license: string | undefined;
    if (typeof data.license === 'string') license = data.license;
    else if (data.license && typeof data.license.type === 'string') license = data.license.type;
    else if (Array.isArray(data.licenses)) license = data.licenses.map((l: any) => l && l.type).filter(Boolean).join(' OR ');
    const size = data.dist && typeof data.dist.unpackedSize === 'number' ? data.dist.unpackedSize : undefined;
    return { license, size, deprecated: typeof data.deprecated === 'string' ? data.deprecated : undefined };
  } catch {
    return null;
  }
}

async function enrichParsed(list: { pkg: ParsedLockfile | null }[], fetchImpl: typeof fetch, max = 150): Promise<boolean> {
  const jobs: { p: any }[] = [];
  const seen = new Set<string>();
  for (const { pkg } of list) {
    if (!pkg) continue;
    for (const p of pkg.packages) {
      if (!p.version || p.sourceKind !== 'registry') continue;
      const key = `${p.name}@${p.version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push({ p });
      if (jobs.length >= max) break;
    }
    if (jobs.length >= max) break;
  }
  if (!jobs.length) return false;
  const fetched = new Map<string, RegMeta | null>();
  let i = 0;
  const workers = Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (i < jobs.length) {
      const job = jobs[i++];
      const k = `${job.p.name}@${job.p.version}`;
      if (!fetched.has(k)) fetched.set(k, await fetchRegistryMeta(job.p.name, job.p.version, fetchImpl));
    }
  });
  await Promise.all(workers);
  let any = false;
  for (const job of jobs) {
    const meta = fetched.get(`${job.p.name}@${job.p.version}`);
    if (!meta) continue;
    any = true;
    if (!job.p.license && meta.license) job.p.license = meta.license;
    if (meta.size != null) job.p.size = meta.size;
    if (!job.p.deprecated && meta.deprecated) job.p.deprecated = meta.deprecated;
  }
  return any;
}

async function applyRegistry(base: ParsedLockfile | null, head: ParsedLockfile, policy: Policy, baseline: any, sources: any, fetchImpl: typeof fetch) {
  const prelim = analyzeLockfiles({ base, head, policy, baseline, sources });
  if (prelim.mode === 'inventory') {
    // inventory: prefer packages with install scripts / native builds, then the rest (max 150)
    const sorted = [...head.packages].sort((a, b) => Number(!!b.hasInstallScript || !!b.native) - Number(!!a.hasInstallScript || !!a.native));
    const subset: ParsedLockfile = { ...head, packages: sorted.slice(0, 150) };
    await enrichParsed([{ pkg: subset }], fetchImpl, 150);
    return prelim;
  }
  const wanted = new Map<string, string[]>();
  for (const c of prelim.changes) {
    if (c.kind === 'removed') continue;
    const ver = c.to || '';
    if (!ver) continue;
    const arr = wanted.get(c.name) || [];
    arr.push(ver);
    if (c.kind === 'updated' && c.from) arr.push(c.from);
    wanted.set(c.name, arr);
  }
  const pick = (pkg: ParsedLockfile | null, onlyNames?: Map<string, string[]>) => {
    if (!pkg) return null;
    const patched: ParsedLockfile = { ...pkg, packages: pkg.packages.map((p) => ({ ...p })) };
    for (const p of patched.packages) {
      if (onlyNames && !onlyNames.has(p.name)) continue;
      // mark for fetching: handled below by name/version match
    }
    return patched;
  };
  const basePatched = pick(base);
  const headPatched = pick(head);
  const jobs: { p: any }[] = [];
  const seen = new Set<string>();
  const addJobs = (pkg: ParsedLockfile | null) => {
    if (!pkg) return;
    for (const p of pkg.packages) {
      const vers = wanted.get(p.name);
      if (!vers || !vers.includes(p.version)) continue;
      const key = `${p.name}@${p.version}`;
      if (seen.has(key)) continue;
      seen.add(key);
      jobs.push({ p });
    }
  };
  addJobs(basePatched);
  addJobs(headPatched);

  let any = false;
  const fetched = new Map<string, RegMeta | null>();
  let idx = 0;
  const workers = Array.from({ length: Math.min(6, jobs.length) }, async () => {
    while (idx < jobs.length) {
      const job = jobs[idx++];
      const k = `${job.p.name}@${job.p.version}`;
      if (!fetched.has(k)) fetched.set(k, await fetchRegistryMeta(job.p.name, job.p.version, fetchImpl));
    }
  });
  await Promise.all(workers);
  for (const job of jobs) {
    const meta = fetched.get(`${job.p.name}@${job.p.version}`);
    if (!meta) continue;
    any = true;
    if (!job.p.license && meta.license) job.p.license = meta.license;
    if (meta.size != null) job.p.size = meta.size;
    if (!job.p.deprecated && meta.deprecated) job.p.deprecated = meta.deprecated;
  }
  if (any) return analyzeLockfiles({ base: basePatched, head: headPatched, policy, baseline, sources });
  return prelim;
}

/* --------------------------------- inputs ---------------------------------- */

function readInput(p: string): string {
  if (p === '-') return fs.readFileSync(0, 'utf8');
  return fs.readFileSync(p, 'utf8');
}

function looksLikeDiff(text: string): boolean {
  return /^(diff --git |--- )/m.test(text) && /^@@/m.test(text);
}

function gitShow(cwd: string, ref: string, rel: string): string | null {
  try {
    return execFileSync('git', ['show', `${ref}:${rel}`], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

function emptyLock(type: LockType): ParsedLockfile {
  return { type, lockfileVersion: '', packages: [], root: { dependencies: [], devDependencies: [], optionalDependencies: [], peerDependencies: [] }, warnings: [] };
}

function readDisk(cwd: string, rel: string): string | null {
  try {
    return fs.readFileSync(path.join(cwd, rel), 'utf8');
  } catch {
    return null;
  }
}

const CANDIDATES = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'npm-shrinkwrap.json'];

function parsePair(
  baseText: string | null,
  headText: string | null,
  filename: string,
  basePj: string | null,
  headPj: string | null,
  forcedType: LockType | null
): { base: ParsedLockfile | null; head: ParsedLockfile } {
  const head = parseLockfile(headText as string, { filename, type: forcedType || undefined, packageJson: headPj || undefined });
  if (baseText == null) return { base: null, head };
  const base = parseLockfile(baseText, { filename, type: head.type, packageJson: basePj || undefined });
  return { base, head };
}

/* ---------------------------------- main ----------------------------------- */

function writeReports(result: AnalysisResult, outDir: string, htmlOpts: HtmlReportOptions): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'lockdiff-report.md'), renderMarkdown(result));
  fs.writeFileSync(path.join(outDir, 'lockdiff-report.json'), renderJson(result));
  fs.writeFileSync(path.join(outDir, 'lockdiff-report.html'), renderHtmlReport(result, htmlOpts));
  process.stderr.write(`wrote ${path.join(outDir, 'lockdiff-report.{md,json,html}')}\n`);
}

async function main(): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(process.argv);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(e.message + '\n');
      return 2;
    }
    throw e;
  }

  if (args.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (args.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  if (args.template) {
    process.stdout.write(policyTemplate() + '\n');
    return 0;
  }
  if (!['terminal', 'markdown', 'json', 'html'].includes(args.format)) {
    process.stderr.write(`Unknown --format "${args.format}". Use terminal, markdown, json or html.\n`);
    return 2;
  }

  const whiteLabelRequested = !!(args.preparedFor || args.preparedBy || args.title || args.accent || args.confidential);
  const proRequested = !!(args.policy || args.baseline || whiteLabelRequested);
  try {
    if (proRequested) await requirePro(args);
  } catch (e) {
    if (e instanceof UsageError) {
      process.stderr.write(e.message + '\n');
      return 2;
    }
    throw e;
  }

  // policy
  let policy: Policy;
  try {
    if (args.policy) {
      const raw = JSON.parse(readInput(args.policy));
      policy = normalizePolicy(raw);
    } else {
      policy = normalizePolicy(null);
    }
  } catch (e) {
    process.stderr.write(`Could not load --policy: ${(e as Error).message}\n`);
    return 2;
  }
  if (args.failOn) {
    if (!['high', 'medium', 'low', 'info', 'never'].includes(args.failOn)) {
      process.stderr.write('--fail-on must be high, medium, low, info or never.\n');
      return 2;
    }
    policy = { ...policy, failOn: args.failOn as Severity | 'never' };
  }
  let baseline: any = null;
  if (args.baseline) {
    try {
      baseline = JSON.parse(readInput(args.baseline));
    } catch (e) {
      process.stderr.write(`Could not load --baseline: ${(e as Error).message}\n`);
      return 2;
    }
  }

  const htmlOpts: HtmlReportOptions = {
    lang: args.lang,
    whitelabel: whiteLabelRequested,
    title: args.title || undefined,
    preparedFor: args.preparedFor || undefined,
    preparedBy: args.preparedBy || undefined,
    accent: args.accent || undefined,
    confidential: args.confidential,
    siteUrl: SITE,
  };

  let result: AnalysisResult;
  const cwd = process.cwd();

  try {
    if (args.baseRef) {
      // ---- git refs mode ----
      const baseRef = args.baseRef;
      const headRef = args.headRef; // null → working tree
      let chosen = '';
      let baseText: string | null = null;
      let headText: string | null = null;
      for (const c of CANDIDATES) {
        const b = gitShow(cwd, baseRef, c);
        const h = headRef ? gitShow(cwd, headRef, c) : readDisk(cwd, c);
        const differs = (b ?? null) !== (h ?? null);
        if (!differs) continue;
        if (!h && b) continue; // deleted lockfile — skip unless nothing else
        chosen = c;
        baseText = b;
        headText = h;
        break;
      }
      if (!chosen) {
        process.stdout.write(`No lockfile changes between ${baseRef} and ${headRef || 'the working tree'}.\n`);
        return 0;
      }
      const isYarn = chosen === 'yarn.lock';
      const basePj = isYarn ? gitShow(cwd, baseRef, 'package.json') : null;
      const headPj = isYarn ? (headRef ? gitShow(cwd, headRef, 'package.json') : readDisk(cwd, 'package.json')) : null;
      const parsed = parsePair(baseText, headText, chosen, basePj, headPj, args.type);
      const base = parsed.base || (baseText == null ? emptyLock(parsed.head.type) : null);
      const sources = { base: `${baseRef}:${chosen}`, head: `${headRef || 'working tree'}:${chosen}` };
      if (args.registry) result = await applyRegistry(base, parsed.head, policy, baseline, sources, fetch);
      else result = analyzeLockfiles({ base, head: parsed.head, policy, baseline, sources });
    } else if (args.diff) {
      const text = readInput(args.diff);
      result = analyzeDiff(text, { policy, baseline, name: args.diff === '-' ? 'stdin' : args.diff });
    } else if (args._.length >= 2) {
      const baseText = readInput(args._[0]);
      const headText = readInput(args._[1]);
      const basePj = args.packageJson ? readInput(args.packageJson) : null;
      const parsed = parsePair(baseText, headText, path.basename(args._[1]), null, basePj, args.type);
      const sources = { base: args._[0], head: args._[1] };
      if (args.registry) result = await applyRegistry(parsed.base, parsed.head, policy, baseline, sources, fetch);
      else result = analyzeLockfiles({ base: parsed.base, head: parsed.head, policy, baseline, sources });
    } else if (args._.length === 1) {
      const text = readInput(args._[0]);
      if (looksLikeDiff(text)) {
        result = analyzeDiff(text, { policy, baseline, name: args._[0] });
      } else {
        const headPj = args.packageJson ? readInput(args.packageJson) : null;
        const head = parseLockfile(text, { filename: path.basename(args._[0]), type: args.type || undefined, packageJson: headPj || undefined });
        const sources = { head: args._[0] };
        if (args.registry) result = await applyRegistry(null, head, policy, baseline, sources, fetch);
        else result = analyzeLockfiles({ base: null, head, policy, baseline, sources });
      }
    } else if (!process.stdin.isTTY) {
      const text = fs.readFileSync(0, 'utf8');
      if (text.trim() && looksLikeDiff(text)) {
        result = analyzeDiff(text, { policy, baseline, name: 'stdin' });
      } else {
        process.stderr.write('No lockfile input. Run lockdiff --help for usage.\n');
        return 2;
      }
    } else {
      process.stderr.write('No lockfile input. Run lockdiff --help for usage.\n');
      return 2;
    }
  } catch (e) {
    process.stderr.write(`lockdiff: ${(e as Error).message}\n`);
    return 2;
  }

  // ---- output ----
  const color = !args.noColor && !process.env.NO_COLOR && !!process.stdout.isTTY;
  if (args.format === 'terminal') process.stdout.write(renderTerminal(result, { color }));
  else if (args.format === 'markdown') process.stdout.write(renderMarkdown(result));
  else if (args.format === 'json') process.stdout.write(renderJson(result));
  else if (args.format === 'html') process.stdout.write(renderHtmlReport(result, htmlOpts));

  if (args.out) writeReports(result, args.out, htmlOpts);

  if (result.mode !== 'inventory' && !result.gate.passed) return 1;
  return 0;
}

function isMainEntry(): boolean {
  try {
    const a = fs.realpathSync(process.argv[1] || '');
    const b = fs.realpathSync(fileURLToPath(import.meta.url));
    return a === b;
  } catch {
    return false;
  }
}

if (isMainEntry()) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((e) => {
      process.stderr.write(`lockdiff: ${(e && e.stack) || e}\n`);
      process.exitCode = 2;
    });
}

export { main, parseArgs, verifyCliLicense };
